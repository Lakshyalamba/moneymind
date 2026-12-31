import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserOrigins } from '../modules/auth/browserPolicy.js';
import test from 'node:test';
import { PrismaClient } from '@prisma/client';
import { waitForServer } from './fixtures/serverReady.mjs';
import jwt from 'jsonwebtoken';
import { getAccessSigningKey, issueAccessToken, readAccessToken } from '../modules/auth/accessToken.js';

const backend = fileURLToPath(new URL('../../', import.meta.url));
const signingKey = randomBytes(32).toString('hex');
process.env.AUTH_ACCESS_TOKEN_KEY = signingKey;

test('production rejects absent, non-HTTPS, loopback and non-canonical origins', () => {
  for (const value of [undefined, 'http://money.fixture.invalid', 'https://localhost',
    'https://127.0.0.1', 'https://money.fixture.invalid/', '*', 'null']) {
    assert.throws(() => browserOrigins({ NODE_ENV: 'production', FRONTEND_URL: value }));
  }
  assert.deepEqual([...browserOrigins({ NODE_ENV: 'production', FRONTEND_URL: 'https://money.fixture.invalid' })],
    ['https://money.fixture.invalid']);
});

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

function request(socketPath, url, { method = 'GET', cookie, bearer, body, headers: extraHeaders } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { ...extraHeaders };
    if (cookie) headers.Cookie = cookie;
    if (bearer) headers.Authorization = 'Bearer ' + bearer;
    if (body) headers['Content-Type'] = 'application/json';
    const req = http.request({ socketPath, path: url, method, headers }, res => {
      res.setEncoding('utf8');
      let text = '';
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => {
        try {
          const isHtml = res.headers['content-type']?.startsWith('text/html');
          resolve({ status: res.statusCode, headers: res.headers, body: text && !isHtml ? JSON.parse(text) : text || null });
        } catch {
          reject(new Error('Authentication endpoint returned invalid JSON'));
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('Authentication request timed out')));
    req.end(typeof body === 'string' ? body : body && JSON.stringify(body));
  });
}

function cookieValue(response, name) {
  const cookie = response.headers['set-cookie']?.find(value => value.startsWith(name + '='));
  assert.ok(cookie, 'expected a session cookie');
  assert.ok(/; HttpOnly(?:;|$)/i.test(cookie), 'session cookie must be HttpOnly');
  return cookie.split(';')[0].slice(name.length + 1);
}

async function stop(server) {
  if (!server?.pid || server.exitCode !== null || server.signalCode !== null) return;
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
    server = spawn(process.execPath, ['--import', './src/tests/fixtures/coverageOnExit.mjs', 'src/bootstrap.js'], {
      cwd: backend,
      env: {
        PATH: process.env.PATH,
        ...(process.env.NODE_V8_COVERAGE && { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE }),
        NODE_ENV: 'production',
        WEBHOOK_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
        FRONTEND_URL: 'https://money.fixture.invalid',
        MONEYMIND_SKIP_ENV_FILE: '1',
        DATABASE_URL: process.env.DATABASE_URL,
        AUTH_ACCESS_TOKEN_KEY: signingKey,
        PORT: socketPath
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    server.stdout.on('data', chunk => output.push(chunk.toString()));
    server.stderr.on('data', chunk => output.push(chunk.toString()));
    await waitForServer(server, t.signal);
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
  const trusted = 'https://money.fixture.invalid';
  const accessName = '__Host-mm_access';
  const refreshName = '__Host-mm_refresh';
  const nonceName = '__Host-mm_csrf';
  const csrf = async (cookie, entry = false, prefix = '/api') => {
    const response = await request(socketPath, prefix + '/auth/csrf' + (entry ? '?intent=entry' : ''), {
      cookie, headers: { Origin: trusted }
    });
    assert.equal(response.status, 200);
    return {
      cookie: [cookie, nonceName + '=' + cookieValue(response, nonceName)].filter(Boolean).join('; '),
      headers: { Origin: trusted, 'X-CSRF-Token': response.body.csrfToken }
    };
  };
  const post = async (url, options = {}) => {
    if (options.bearer) return request(socketPath, url, { ...options, method: 'POST' });
    const setup = await csrf(options.cookie, /\/(login|signup)$/.test(url), url.startsWith('/api/v1/') ? '/api/v1' : '/api');
    return request(socketPath, url, { ...options, ...setup, method: 'POST' });
  };
  const profile = (prefix, bearer) => request(socketPath, prefix + '/profile', { bearer });
  const refresh = (token, prefix = '/api') =>
    post(prefix + '/auth/refresh-token', { cookie: refreshName + '=' + token });
  const readCredentials = result => {
    const access = cookieValue(result, accessName);
    const refreshToken = cookieValue(result, refreshName);
    for (const name of [accessName, refreshName]) {
      const cookie = result.headers['set-cookie'].find(value => value.startsWith(name + '='));
      assert.ok(cookie.includes('; Path=/') && cookie.includes('; Secure') && cookie.includes('; SameSite=Lax'));
      assert.ok(!cookie.includes('; Domain=') && cookie.includes('; Max-Age='));
    }
    const context = result.headers['x-moneymind-session-context'];
    assert.match(context, /^[a-f0-9]{64}$/);
    const marker = result.headers['set-cookie'].find(value => value.startsWith('__Host-mm_context='));
    assert.ok(marker.startsWith('__Host-mm_context=' + context + ';') &&
      marker.includes('; Secure; SameSite=Lax') && marker.includes('; Path=/') && !marker.includes('; HttpOnly'));
    assert.notEqual(context, jwt.decode(access).sid);
    credentials.push(access, refreshToken);
    assert.ok(!JSON.stringify(result.body).includes(refreshToken) && !('token' in result.body));
    assert.equal(result.headers['cache-control'], 'no-store');
    return { access, refreshToken, context };
  };
  await start();
  await t.test('API and Swagger responses have separate CSPs and nonce isolation', async () => {
    const spec = await request(socketPath, '/api/openapi.json');
    assert.equal(spec.status, 200);
    assert.match(spec.headers['content-security-policy'], /default-src 'none'/);
    assert.equal(spec.headers['x-content-type-options'], 'nosniff');
    let previous;
    for (const path of ['/api/docs', '/api/v1/docs']) {
      const docs = await request(socketPath, path);
      assert.equal(docs.status, 200);
      assert.equal(docs.headers['cache-control'], 'no-store');
      const policy = docs.headers['content-security-policy'];
      const nonce = /script-src 'nonce-([A-Za-z0-9+/]+)'/.exec(policy)?.[1];
      assert.ok(nonce && nonce !== previous);
      assert.ok(docs.body.includes(`<script nonce="${nonce}">`));
      assert.ok(!policy.includes("'unsafe-eval'"));
      previous = nonce;
    }
  });

  await t.test('malformed JSON does not enter application handlers or leak request content', async () => {
    for (const prefix of ['/api', '/api/v1']) {
      const response = await request(socketPath, prefix + '/login', {
        method: 'POST', headers: { Origin: trusted }, body: '{"password":"' + password
      });
      assert.equal(response.status, 400);
      assert.deepEqual(response.body, { error: 'Invalid JSON body' });
    }
  });

  const signup = await post('/api/signup', { body: { email, name: 'Synthetic', password } });
  assert.equal(signup.status, 201);
  const userId = signup.body.user.id;
  const first = readCredentials(signup);
  const login = async () => {
    const response = await post('/api/v1/login', { body: { email, password } });
    assert.equal(response.status, 200);
    return readCredentials(response);
  };
  await t.test('both prefixes validate exact writes and isolate transaction summaries', async () => {
    const row = { amount: '0.10', currency: 'USD', type: 'income', category: 'Custom fixture', date: '2024-02-29' };
    const send = (url, method, body, bearer = first.access) => request(socketPath, url, { method, body, bearer });
    for (const prefix of ['/api', '/api/v1']) {
      for (const bad of [
        { amount: 0.10 }, { amount: '0.001' }, { currency: 'BAD' }, { type: 'transfer' },
        { date: '2023-02-29' }, { userId: 999 }
      ]) assert.equal((await send(prefix + '/transactions', 'POST', { ...row, ...bad })).status, 400);
    }
    const created = await send('/api/transactions', 'POST', row);
    assert.equal(created.status, 201);
    assert.equal(created.body.amount, '0.10');
    const endpoint = '/api/v1/transactions/' + created.body.id;
    assert.equal((await send(endpoint, 'PUT', { currency: 'JPY' })).status, 400);
    assert.equal((await send(endpoint, 'PUT', { amount: '1e1' })).status, 400);
    const updated = await send(endpoint, 'PUT', { amount: '0.20' });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.amount, '0.20');
    const report = await send('/api/v1/transactions/summary?from=2024-02-01&to=2024-02-29', 'GET');
    assert.deepEqual(report.body.totals, [{ currency: 'USD', income: '0.20', expenses: '0.00', netCashFlow: '0.20', count: 1 }]);
    assert.equal((await send('/api/budgets', 'GET')).body.code, 'FINANCIAL_REPORT_UNSUPPORTED');
    assert.equal((await send(endpoint, 'DELETE')).status, 200);
    const date = new Date().toISOString().slice(0, 7) + '-01';
    const historical = await prisma.transaction.create({ data: {
      userId, legacy: true, amount: '0.30', type: ' Expense ', category: 'Fixture', date
    } });
    for (const prefix of ['/api', '/api/v1']) {
      const blocked = await send(prefix + '/analytics', 'GET');
      assert.equal(blocked.status, 409);
      assert.equal(blocked.body.reporting.unresolvedCount, 1);
    }
    assert.equal((await send('/api/v1/transactions/' + historical.id + '/reconcile', 'POST', { currency: 'INR' })).status, 200);
    for (const prefix of ['/api', '/api/v1']) {
      const dashboard = await send(prefix + '/analytics', 'GET');
      assert.equal(dashboard.status, 200);
      assert.equal(dashboard.body.summary.totalExpense, '0.30');
      const canonical = await send(prefix + '/transactions/summary', 'GET');
      assert.equal(canonical.body.totals[0].expenses, dashboard.body.summary.totalExpense);
    }
  });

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

  await t.test('browser cookies, origins and CSRF enforce both prefixes', async () => {
    const firstCookies = accessName + '=' + first.access + '; ' + refreshName + '=' + first.refreshToken;
    const otherCookies = accessName + '=' + independent.access + '; ' + refreshName + '=' + independent.refreshToken;
    for (const prefix of ['/api', '/api/v1']) {
      const profileUrl = prefix + '/profile';
      assert.equal((await request(socketPath, profileUrl, { cookie: firstCookies })).status, 200);
      const seed = await csrf(firstCookies, false, prefix);
      const nonce = seed.cookie.split('; ').at(-1);
      const entry = await csrf(undefined, true, prefix);
      const entryResponse = await request(socketPath, prefix + '/LoGiN/', {
        ...entry, method: 'POST', body: { email, password }
      });
      assert.equal(entryResponse.status, 200);
      readCredentials(entryResponse);
      const send = (url, options) => request(socketPath, url, { method: 'POST', ...options });
      const update = { method: 'PUT', cookie: seed.cookie, body: { bio: 'synthetic' } };
      const updateProfile = options => request(socketPath, profileUrl, { ...update, ...options });
      assert.equal((await updateProfile({ headers: { Origin: trusted } })).status, 403);
      assert.equal((await updateProfile({ headers: { ...seed.headers, 'X-CSRF-Token': 'invalid' } })).status, 403);
      assert.equal((await updateProfile({ headers: { ...seed.headers, Origin: 'https://untrusted.invalid' } })).status, 403);
      assert.equal((await updateProfile({ headers: { ...seed.headers, Origin: 'null' } })).status, 403);
      assert.equal((await updateProfile({ headers: { 'X-CSRF-Token': seed.headers['X-CSRF-Token'] } })).status, 403);
      assert.equal((await updateProfile({ cookie: otherCookies + '; ' + nonce, headers: seed.headers })).status, 403);
      assert.equal((await updateProfile({ bearer: independent.access, headers: seed.headers })).status, 400);
      assert.equal((await updateProfile({ headers: seed.headers })).status, 200);
      const variant = await request(socketPath, prefix + '/PrOfIlE/', { ...update, headers: { Origin: trusted } });
      assert.equal(variant.status, 403);
      assert.equal(variant.body.code, 'CSRF_INVALID');
      assert.equal((await request(socketPath, prefix + '/PrOfIlE/', { ...update, headers: seed.headers })).status, 200);
      for (const unmatched of [prefix + '/pro%66ile', prefix + '/profile%2f', prefix + '/v2/profile']) {
        const refused = await request(socketPath, unmatched, { ...update, headers: { Origin: trusted } });
        assert.equal(refused.status, 403);
        assert.equal(refused.body.code, 'CSRF_INVALID');
        assert.equal((await request(socketPath, unmatched, { ...update, headers: seed.headers })).status, 404);
      }
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        assert.equal((await request(socketPath, prefix + '/unmatched', {
          method, cookie: seed.cookie, headers: { Origin: trusted }
        })).status, 403);
      }
      for (const [method, path] of [
        ['POST', '/auth/google'], ['POST', '/auth/google/link'],
        ['POST', '/webhooks'], ['POST', '/webhooks/1/rotate'],
        ['PUT', '/webhooks/1'], ['DELETE', '/webhooks/1']
      ]) {
        const response = await request(socketPath, prefix + path, {
          method, cookie: firstCookies, headers: { Origin: trusted }
        });
        assert.equal(response.status, 403);
        assert.equal(response.body.code, 'CSRF_INVALID');
      }
      for (const action of ['/auth/refresh-token', '/auth/logout']) {
        assert.equal((await send(prefix + action, { cookie: firstCookies, headers: { Origin: trusted } })).status, 403);
      }
      for (const action of ['/login', '/signup']) {
        assert.equal((await send(prefix + action, { headers: { Origin: trusted } })).status, 403);
      }
      for (const path of ['/transactions', '/accounts', '/transactions/import/batches', '/ai/copilot', '/simulations']) {
        const destination = prefix + path;
        const absent = await send(destination, { cookie: seed.cookie, body: {},
          headers: { Origin: trusted } });
        assert.equal(absent.status, 403);
        assert.equal(absent.body.code, 'CSRF_INVALID');
        const foreign = await send(destination, { body: {}, cookie: otherCookies + '; ' + nonce,
          headers: seed.headers });
        assert.equal(foreign.status, 403);
        assert.equal(foreign.body.code, 'CSRF_INVALID');
      }
      const preflight = await request(socketPath, profileUrl, { method: 'OPTIONS', headers: {
        Origin: trusted, 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'x-csrf-token'
      }});
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers['access-control-allow-origin'], trusted);
      assert.match(preflight.headers.vary, /Origin/i);
      assert.match(preflight.headers['access-control-allow-headers'], /X-CSRF-Token/i);
      assert.match(preflight.headers['access-control-allow-headers'], /X-MoneyMind-Session-Context/i);
      assert.equal((await request(socketPath, profileUrl, {
        method: 'PUT', bearer: first.access, body: { bio: 'bearer' }
      })).status, 200);
    }
    const cli = await request(socketPath, '/api/login', { method: 'POST',
      headers: { 'X-MoneyMind-Client': 'bearer' }, body: { email, password }
    });
    assert.equal(cli.status, 200);
    assert.ok(typeof cli.body.token === 'string' && !cli.headers['set-cookie']);
    credentials.push(cli.body.token);
    assert.equal((await profile('/api', cli.body.token)).status, 200);
  });

  await t.test('browser context guards protected data, writes and auth operations on both prefixes', async () => {
    assert.notEqual(first.context, independent.context);
    const otherCookies = accessName + '=' + independent.access + '; ' + refreshName + '=' + independent.refreshToken;
    const header = 'X-MoneyMind-Session-Context';
    const otherId = jwt.decode(independent.access).sid;
    const before = await prisma.authRefreshCredential.count({ where: { sessionId: otherId } });
    for (const prefix of ['/api', '/api/v1']) {
      const profileUrl = prefix + '/profile';
      const wrong = { Origin: trusted, [header]: first.context };
      const same = { Origin: trusted, [header]: independent.context };
      const claimed = await request(socketPath, profileUrl, { headers: same });
      assert.equal(claimed.status, 401);
      assert.equal(claimed.headers[header.toLowerCase()], undefined);

      const visible = await request(socketPath, profileUrl, { cookie: otherCookies, headers: same });
      assert.equal(visible.status, 200);
      assert.equal(visible.headers[header.toLowerCase()], independent.context);
      assert.match(visible.headers['access-control-expose-headers'], /X-MoneyMind-Session-Context/i);
      const hidden = await request(socketPath, profileUrl, { cookie: otherCookies, headers: wrong });
      assert.equal(hidden.status, 409);
      assert.equal(hidden.body.code, 'SESSION_CONTEXT_CHANGED');
      assert.equal(hidden.body.user, undefined);
      assert.equal(hidden.headers[header.toLowerCase()], undefined);

      const setup = await csrf(otherCookies, false, prefix);
      for (const [method, path, body] of [
        ['PUT', '/profile', { bio: 'must not be applied' }],
        ['POST', '/auth/refresh-token'], ['POST', '/auth/logout']
      ]) {
        const refused = await request(socketPath, prefix + path, {
          ...setup, method, body, headers: { ...setup.headers, [header]: first.context }
        });
        assert.equal(refused.status, 409);
        assert.equal(refused.body.code, 'SESSION_CONTEXT_CHANGED');
        assert.ok(!(refused.headers['set-cookie'] ?? []).some(cookie =>
          cookie.startsWith(accessName + '=') || cookie.startsWith(refreshName + '=')));
      }
      const unchanged = await request(socketPath, profileUrl, { cookie: otherCookies, headers: same });
      assert.equal(unchanged.status, 200);
      assert.equal(unchanged.body.user.bio, visible.body.user.bio);
    }
    assert.equal(await prisma.authRefreshCredential.count({ where: { sessionId: otherId } }), before);
  });

  await t.test('rotation stores only digests and replay revokes the family', async () => {
    const original = await csrf(accessName + '=' + first.access + '; ' + refreshName + '=' + first.refreshToken);
    const result = await refresh(first.refreshToken, '/api/v1');
    assert.equal(result.status, 200);
    const rotated = readCredentials(result);
    assert.ok(rotated.refreshToken !== first.refreshToken, 'rotation must issue a distinct credential');
    assert.equal(rotated.context, first.context);
    const stored = await prisma.authRefreshCredential.findMany({ where: { sessionId: firstId } });
    assert.equal(stored.length, 2);
    for (const value of [first.refreshToken, rotated.refreshToken]) {
      const digest = createHash('sha256').update(value).digest('hex');
      assert.ok(stored.some(record => record.digest === digest));
      assert.ok(!JSON.stringify(stored).includes(value));
    }
    assert.equal(stored.filter(record => record.consumedAt).length, 1);
    const nonce = original.cookie.split('; ').at(-1);
    const rotatedCookies = accessName + '=' + rotated.access + '; ' + refreshName + '=' + rotated.refreshToken;
    const proposedUpdate = { method: 'PUT', body: { bio: 'current session' } };
    for (const prefix of ['/api', '/api/v1']) {
      const denied = await request(socketPath, prefix + '/profile', {
        ...proposedUpdate, cookie: rotatedCookies + '; ' + nonce, headers: original.headers
      });
      assert.equal(denied.status, 403);
      assert.equal(denied.body.code, 'CSRF_INVALID');
    }
    const current = await csrf(rotatedCookies);
    assert.equal((await request(socketPath, '/api/profile', { ...proposedUpdate, ...current })).status, 200);
    assert.equal((await refresh(first.refreshToken)).status, 401);
    const revoked = await request(socketPath, '/api/v1/profile', { ...proposedUpdate, ...current });
    assert.equal(revoked.status, 401);
    assert.equal(revoked.body.code, 'SESSION_REQUIRED');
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
    assert.ok(logout.headers['set-cookie'].some(value => value.startsWith(accessName + '=') && /Expires=/.test(value)));
    assert.ok(logout.headers['set-cookie'].every(value => /Expires=/i.test(value)));
    assert.equal((await post('/api/auth/logout', { cookie: refreshName + '=' + independent.refreshToken })).status, 200);
    await stop(server);
    await start();
    assert.equal((await profile('/api/v1', independent.access)).status, 403);
    assert.equal((await refresh(independent.refreshToken)).status, 401);
    assert.equal((await profile('/api', survivor.access)).status, 200);
    const refreshOnlyLogout = await post('/api/auth/logout', { cookie: refreshName + '=' + survivor.refreshToken });
    assert.equal(refreshOnlyLogout.status, 200);
    assert.equal((await profile('/api', survivor.access)).status, 403);
    assert.equal((await refresh(survivor.refreshToken)).status, 401);
  });
});
