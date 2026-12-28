import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import http from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { getAccessSigningKey, issueAccessToken, readAccessToken } from '../modules/auth/accessToken.js';

const backend = fileURLToPath(new URL('../../', import.meta.url));
const signingKey = randomBytes(32).toString('hex');
process.env.AUTH_ACCESS_TOKEN_KEY = signingKey;

test('access credentials require a configured key and enforce purpose, scope and expiration', () => {
  const session = { id: randomUUID(), userId: 7, expiresAt: new Date(Date.now() + 120_000) };
  const token = issueAccessToken(session);
  assert.deepEqual(readAccessToken(token), { sessionId: session.id, userId: 7 });
  const claims = jwt.decode(token);
  const withoutExpiry = { ...claims };
  delete withoutExpiry.exp;
  const key = Buffer.from(signingKey, 'hex');
  const sign = (changes, secret = key, algorithm = 'HS256') =>
    jwt.sign({ ...claims, ...changes }, secret, { algorithm, header: { typ: 'at+jwt' } });

  for (const invalid of [
    'malformed', 'mmr_' + randomBytes(32).toString('base64url'),
    sign({ purpose: 'refresh' }), sign({ iss: 'other' }), sign({ aud: 'other' }),
    sign({ exp: claims.iat - 1 }), sign({}, randomBytes(32)), sign({}, key, 'HS384'),
    jwt.sign(withoutExpiry, key, { header: { typ: 'at+jwt' } }), jwt.sign({ userId: 7 }, key, { expiresIn: '1h' })
  ]) {
    assert.ok(readAccessToken(invalid) === null, 'invalid access credential must be rejected');
  }

  delete process.env.AUTH_ACCESS_TOKEN_KEY;
  try {
    assert.throws(() => getAccessSigningKey(), /AUTH_ACCESS_TOKEN_KEY/);
  } finally {
    process.env.AUTH_ACCESS_TOKEN_KEY = signingKey;
  }
});

function request(socketPath, url, { method = 'GET', cookie, bearer, body } = {}) {
  return new Promise((resolve, reject) => {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (bearer) headers.Authorization = 'Bearer ' + bearer;
    if (body) headers['Content-Type'] = 'application/json';
    const req = http.request({ socketPath, path: url, method, headers }, res => {
      res.setEncoding('utf8');
      let text = '';
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(text) });
        } catch {
          reject(new Error('Authentication endpoint returned invalid JSON'));
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('Authentication request timed out')));
    req.end(body && JSON.stringify(body));
  });
}

function cookieValue(response, name) {
  const cookie = response.headers['set-cookie']?.find(value => value.startsWith(name + '='));
  assert.ok(cookie, 'expected a session cookie');
  assert.ok(/; HttpOnly(?:;|$)/i.test(cookie), 'session cookie must be HttpOnly');
  return cookie.split(';')[0].slice(name.length + 1);
}

async function stop(server) {
  if (!server || server.exitCode !== null || server.signalCode !== null) return;
  await new Promise(resolve => {
    server.once('exit', resolve);
    server.kill();
  });
}

test('persistent sessions enforce rotation and revocation through both HTTP prefixes', {
  skip: !process.env.DATABASE_URL,
  timeout: 30000
}, async t => {
  const prisma = new PrismaClient();
  const temp = await mkdtemp('/tmp/mm-auth-');
  const output = [];
  const credentials = [];
  let server;
  let socketPath;
  let serverNumber = 0;
  const start = async () => {
    socketPath = join(temp, 'server-' + ++serverNumber + '.sock');
    server = spawn(process.execPath, ['src/bootstrap.js'], {
      cwd: backend,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: 'test',
        MONEYMIND_SKIP_ENV_FILE: '1',
        DATABASE_URL: process.env.DATABASE_URL,
        AUTH_ACCESS_TOKEN_KEY: signingKey,
        PORT: socketPath
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    server.stdout.on('data', chunk => output.push(chunk.toString()));
    server.stderr.on('data', chunk => output.push(chunk.toString()));
    for (let attempt = 0; attempt < 100; attempt++) {
      if (server.exitCode !== null) throw new Error('Authentication server exited before listening');
      if (await stat(socketPath).then(() => true, () => false)) return;
      await delay(25);
    }
    throw new Error('Authentication server did not start');
  };
  const password = randomBytes(24).toString('hex');
  credentials.push(password);
  const email = 'auth-' + randomUUID() + '@fixture.invalid';
  t.after(async () => {
    await stop(server);
    await prisma.user.deleteMany({ where: { email } });
    await prisma.$disconnect();
    await rm(temp, { recursive: true, force: true });
    assert.ok(credentials.every(value => !output.join('').includes(value)), 'server logs must omit credentials');
  });
  const post = (url, options) => request(socketPath, url, { ...options, method: 'POST' });
  const profile = (prefix, bearer) => request(socketPath, prefix + '/profile', { bearer });
  const refresh = (token, prefix = '/api') =>
    post(prefix + '/auth/refresh-token', { cookie: 'refreshToken=' + token });
  const readCredentials = result => {
    const access = result.body.token;
    const refreshToken = cookieValue(result, 'refreshToken');
    assert.ok(typeof access === 'string' && cookieValue(result, 'accessToken') === access);
    credentials.push(access, refreshToken);
    assert.ok(!JSON.stringify(result.body).includes(refreshToken), 'refresh credential must remain cookie-only');
    assert.equal(result.headers['cache-control'], 'no-store');
    return { access, refreshToken };
  };
  await start();
  const signup = await post('/api/signup', { body: { email, name: 'Synthetic', password } });
  assert.equal(signup.status, 201);
  const userId = signup.body.user.id;
  const first = readCredentials(signup);
  const login = async () => {
    const response = await post('/api/v1/login', { body: { email, password } });
    assert.equal(response.status, 200);
    return readCredentials(response);
  };
  const independent = await login();
  const firstId = jwt.decode(first.access).sid;

  await t.test('both prefixes use the same ownership and credential checks', async () => {
    for (const prefix of ['/api', '/api/v1']) {
      const active = await profile(prefix, first.access);
      assert.equal(active.status, 200);
      assert.equal(active.body.user.id, userId);
      assert.ok(!('password' in active.body.user) && !('refreshToken' in active.body.user));
      assert.equal((await profile(prefix, first.refreshToken)).status, 403);
      assert.equal((await refresh(first.access, prefix)).status, 401);
      const legacy = jwt.sign({ userId }, Buffer.from(signingKey, 'hex'), { expiresIn: '1h' });
      assert.equal((await profile(prefix, legacy)).status, 403);
      assert.equal((await refresh(legacy, prefix)).status, 401);
    }
  });

  await t.test('rotation stores only digests and replay revokes the family', async () => {
    const result = await refresh(first.refreshToken, '/api/v1');
    assert.equal(result.status, 200);
    const rotated = readCredentials(result);
    assert.ok(rotated.refreshToken !== first.refreshToken, 'rotation must issue a distinct credential');
    const stored = await prisma.authRefreshCredential.findMany({ where: { sessionId: firstId } });
    assert.equal(stored.length, 2);
    for (const value of [first.refreshToken, rotated.refreshToken]) {
      const digest = createHash('sha256').update(value).digest('hex');
      assert.ok(stored.some(record => record.digest === digest));
      assert.ok(!JSON.stringify(stored).includes(value));
    }
    assert.equal(stored.filter(record => record.consumedAt).length, 1);
    assert.equal((await refresh(first.refreshToken)).status, 401);
    assert.equal((await profile('/api', rotated.access)).status, 403);
    assert.equal((await refresh(rotated.refreshToken)).status, 401);
    assert.equal((await profile('/api', independent.access)).status, 200);
  });

  await t.test('concurrent refresh creates one successor and revokes on duplicate use', async () => {
    const current = await login();
    const replies = await Promise.all([refresh(current.refreshToken), refresh(current.refreshToken)]);
    assert.deepEqual(replies.map(reply => reply.status).sort(), [200, 401]);
    const winner = readCredentials(replies.find(reply => reply.status === 200));
    const sessionId = jwt.decode(current.access).sid;
    assert.equal(await prisma.authRefreshCredential.count({ where: { sessionId } }), 2);
    assert.equal((await profile('/api/v1', winner.access)).status, 403);
    assert.equal((await refresh(winner.refreshToken)).status, 401);
  });

  await t.test('expired registry entries reject access and refresh', async () => {
    const current = await login();
    await prisma.authSession.update({
      where: { id: jwt.decode(current.access).sid }, data: { expiresAt: new Date(Date.now() - 1000) }
    });
    assert.equal((await profile('/api', current.access)).status, 403);
    assert.equal((await refresh(current.refreshToken)).status, 401);
  });

  await t.test('logout persists after restart and leaves a separate session usable', async () => {
    const survivor = await login();
    const logout = await post('/api/v1/auth/logout', { bearer: independent.access });
    assert.equal(logout.status, 200);
    assert.equal(logout.headers['set-cookie'].length, 2);
    assert.ok(logout.headers['set-cookie'].every(value => /Expires=/i.test(value)));
    assert.equal((await post('/api/auth/logout', { cookie: 'refreshToken=' + independent.refreshToken })).status, 200);
    await stop(server);
    await start();
    assert.equal((await profile('/api/v1', independent.access)).status, 403);
    assert.equal((await refresh(independent.refreshToken)).status, 401);
    assert.equal((await profile('/api', survivor.access)).status, 200);
    const refreshOnlyLogout = await post('/api/auth/logout', { cookie: 'refreshToken=' + survivor.refreshToken });
    assert.equal(refreshOnlyLogout.status, 200);
    assert.equal((await profile('/api', survivor.access)).status, 403);
    assert.equal((await refresh(survivor.refreshToken)).status, 401);
  });
});
