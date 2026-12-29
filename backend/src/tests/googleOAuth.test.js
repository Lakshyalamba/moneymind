import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { PrismaClient } from '@prisma/client';
import { waitForServer } from './fixtures/serverReady.mjs';
import { googleConfiguration, googleIdentity } from '../modules/auth/googleProvider.js';

const origin = 'https://oauth.fixture.invalid';

test('Google config pins the callback to an exact trusted origin', () => {
  const env = { NODE_ENV: 'production', FRONTEND_URL: origin, GOOGLE_CLIENT_ID: 'fixture', GOOGLE_CLIENT_SECRET: 'fixture' };
  assert.equal(googleConfiguration({}), null);
  assert.equal(googleConfiguration({ ...env, BACKEND_URL: origin }).redirectUri, origin + '/api/auth/google/callback');
  for (const url of [undefined, '//oauth.fixture.invalid', origin + '/other', 'https://other.invalid']) {
    assert.throws(() => googleConfiguration({ ...env, BACKEND_URL: url }), /trusted browser origin/);
  }
});

test('missing PKCE verifier and malformed Google token responses fail before UserInfo', async () => {
  const config = { clientId: 'fixture', secret: 'fixture', redirectUri: origin + '/api/auth/google/callback' };
  const invalidTransport = () => { throw new Error('Unexpected outbound request'); };
  await assert.rejects(() => googleIdentity(config, 'code', undefined, invalidTransport), /invalid google exchange input/i);
  let calls = 0;
  await assert.rejects(() => googleIdentity(config, 'code', randomBytes(32).toString('base64url'), async () => {
    calls++;
    return Response.json({ token_type: 'Bearer', access_token: 'malformed token' });
  }), /invalid access credential/i);
  assert.equal(calls, 1);
});

function request(socketPath, path, options = {}) {
  return new Promise((resolve, reject) => {
    const { method = 'GET', cookie, csrf, body, headers = {} } = options;
    const req = http.request({ socketPath, path, method, headers: {
      ...headers, ...(cookie ? { Cookie: cookie } : {}),
      ...(method === 'POST' ? { Origin: origin, 'Content-Type': 'application/json' } : {}),
      ...(csrf ? { 'X-CSRF-Token': csrf } : {})
    } }, res => {
      res.setEncoding('utf8');
      let raw = '';
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        try {
          resolve({
            status: res.statusCode, headers: res.headers,
            body: String(res.headers['content-type']).includes('application/json') ? JSON.parse(raw) : null
          });
        } catch {
          reject(new Error('OAuth fixture response was not valid JSON'));
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(4000, () => req.destroy(new Error('OAuth test request timed out')));
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

const cookies = response => (response.headers['set-cookie'] ?? [])
  .filter(value => !value.split(';')[0].endsWith('=')).map(value => value.split(';')[0]).join('; ');
const joinCookies = (...parts) => parts.filter(Boolean).join('; ');


// Keep assertions strict while preventing TAP from printing cookies, secrets or response bodies.
const safeValue = value => value == null || typeof value === 'boolean' || Number.isSafeInteger(value)
  ? String(value) : '[redacted]';
const browserAssert = Object.fromEntries(['equal', 'ok', 'match', 'deepEqual'].map(method => [
  method, function check(...args) {
    try {
      assert[method](...args);
    } catch (error) {
      const failure = new Error(`OAuth assertion ${method}: expected ${safeValue(error.expected)}, actual ${safeValue(error.actual)}`);
      failure.code = 'ERR_ASSERTION';
      Error.captureStackTrace(failure, check);
      throw failure;
    }
  }
]));

test('Google flow uses actual routes, persistent state and a controlled provider', {
  skip: !process.env.DATABASE_URL, timeout: 30000
}, async t => {
  const assert = browserAssert;
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const calls = [];
  let phase = 'creating-fixture';
  let inFlight = 0;
  let peak = 0;
  let serverError = false;
  const prisma = new PrismaClient();
  const scratch = await mkdtemp('/tmp/mm-google-');
  const socket = join(scratch, 'api.sock');
  const fixtureFile = join(scratch, 'google.json');
  const fixture = {};
  const emails = new Set();
  const secrets = [];
  const logs = [];
  const backend = fileURLToPath(new URL('../../', import.meta.url));
  const clientSecret = randomBytes(24).toString('hex');
  secrets.push(clientSecret);
  await writeFile(fixtureFile, '{}');
  const server = spawn(process.execPath, ['--import', './src/tests/fixtures/googleMock.mjs', '--import', './src/tests/fixtures/coverageOnExit.mjs', 'src/bootstrap.js'], {
    cwd: backend, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: process.env.PATH,
      ...(process.env.NODE_V8_COVERAGE && { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE }), NODE_ENV: 'production', FRONTEND_URL: origin, BACKEND_URL: origin,
      MONEYMIND_SKIP_ENV_FILE: '1', PORT: socket, DATABASE_URL: process.env.DATABASE_URL,
      AUTH_ACCESS_TOKEN_KEY: randomBytes(32).toString('hex'), WEBHOOK_ENCRYPTION_KEY: randomBytes(32).toString('hex'), GOOGLE_CLIENT_ID: 'synthetic-client',
      GOOGLE_CLIENT_SECRET: clientSecret, MONEYMIND_GOOGLE_MOCK_FILE: fixtureFile
    }
  });
  phase = 'waiting-for-socket';
  server.on('error', () => { serverError = true; });
  server.stdout.on('data', chunk => logs.push(chunk.toString()));
  server.stderr.on('data', chunk => logs.push(chunk.toString()));
  t.after(async () => {
    t.diagnostic(`oauth fixture phase=${phase} elapsed_ms=${elapsed()} peak_http=${peak} child_exit=${server.exitCode ?? 'none'} spawn_error=${serverError}`);
    for (const call of calls) t.diagnostic(`oauth http ${call}`);
    if (server.pid && server.exitCode === null && server.signalCode === null) {
      await new Promise(resolve => { server.once('exit', resolve); server.kill(); });
    }
    await prisma.user.deleteMany({ where: { email: { in: [...emails] } } });
    await prisma.$disconnect();
    await rm(scratch, { recursive: true, force: true });
    t.diagnostic(`oauth fixture cleanup=complete users=${emails.size} elapsed_ms=${elapsed()}`);
    assert.ok(secrets.every(secret => !logs.join('').includes(secret)), 'Provider credentials must never enter logs');
  });
  await waitForServer(server, socket, t.signal);

  phase = 'running';
  t.diagnostic(`oauth fixture socket_ready_ms=${elapsed()}`);
  const call = async (path, opts) => {
    const begin = performance.now();
    const pathname = path.split('?')[0];
    let status = 'error';
    peak = Math.max(peak, ++inFlight);
    try {
      const reply = await request(socket, path, opts);
      status = reply.status;
      return reply;
    } finally {
      inFlight--;
      calls.push(`${opts?.method === 'POST' ? 'POST' : 'GET'} ${pathname} status=${status} duration_ms=${Math.round(performance.now() - begin)}`);
      if (calls.length > 16) calls.shift();
    }
  };
  const newEmail = () => {
    const email = 'google-' + randomUUID() + '@fixture.invalid';
    emails.add(email);
    return email;
  };
  const identity = (email = newEmail(), subject = randomUUID()) => ({
    sub: subject, email, email_verified: true, name: 'Synthetic provider user'
  });
  async function mutate(path, body, cookie, entry = false) {
    const proof = await call('/api/auth/csrf' + (entry ? '?intent=entry' : ''), { cookie });
    assert.equal(proof.status, 200);
    return call(path, { method: 'POST', cookie: joinCookies(cookie, cookies(proof)), csrf: proof.body.csrfToken, body });
  }
  async function start(path = '/api/auth/google', body = {}, session) {
    const response = await mutate(path, body, session);
    assert.equal(response.status, 200);
    const url = new URL(response.body.authorizationUrl);
    assert.equal(url.origin, 'https://accounts.google.com');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(url.searchParams.get('redirect_uri'), origin + '/api/auth/google/callback');
    assert.equal(url.searchParams.has('code_verifier'), false);
    assert.equal(url.searchParams.has('client_secret'), false);
    assert.match(response.headers['set-cookie'][0], /^__Host-mm_google=.*; Max-Age=300; Path=\/.*; HttpOnly; Secure; SameSite=Lax$/);
    return {
      state: url.searchParams.get('state'), challenge: url.searchParams.get('code_challenge'),
      browser: cookies(response), session
    };
  }
  async function authorize(flow, account, challenge = flow.challenge) {
    const code = randomBytes(24).toString('hex');
    secrets.push(code);
    fixture[code] = { profile: account, challenge };
    await writeFile(fixtureFile, JSON.stringify(fixture));
    return code;
  }
  const callback = (flow, query, browser = flow.browser, prefix = '/api') =>
    call(prefix + '/auth/google/callback?' + new URLSearchParams(query), {
      cookie: joinCookies(flow.session, browser)
    });
  function redirect(response, path) {
    assert.equal(response.status, 303);
    // Avoid echoing a provider-supplied Location in assertion output.
    assert.ok(response.headers.location === origin + path, 'Unexpected OAuth redirect');
    assert.equal(response.headers['referrer-policy'], 'no-referrer');
    assert.equal(response.headers['cache-control'], 'no-store');
  }
  async function passwordAccount() {
    const email = newEmail();
    const password = randomBytes(18).toString('hex');
    const response = await mutate('/api/signup', { email, password, name: 'Synthetic password user' }, undefined, true);
    assert.equal(response.status, 201);
    return { email, password, userId: response.body.user.id, session: cookies(response) };
  }

  await t.test('state is unique, browser-bound, short-lived, single use and consumed on cancellation', async () => {
    const flow = await start();
    const other = await start('/api/v1/auth/google');
    assert.ok(flow.state !== other.state && flow.challenge !== other.challenge);
    const code = await authorize(flow, identity());
    const failed = '/login?google=failed';
    redirect(await callback(flow, { code }), failed);
    redirect(await callback(flow, { code, state: randomBytes(32).toString('base64url') }), failed);
    redirect(await callback(flow, { code, state: flow.state }, other.browser), failed);
    const digest = createHash('sha256').update(other.state).digest('hex');
    await prisma.googleOAuthTransaction.update({ where: { stateDigest: digest }, data: { expiresAt: new Date(0) } });
    redirect(await callback(other, { code, state: other.state }), failed);
    redirect(await callback(flow, { error: 'access_denied', state: flow.state, error_description: clientSecret }), failed);
    redirect(await callback(flow, { code, state: flow.state }), failed);
  });

  await t.test('valid Google sign-in and concurrent callbacks use standard browser sessions', async () => {
    const account = identity();
    const flow = await start();
    const code = await authorize(flow, account);
    const replies = await Promise.all(Array.from({ length: 2 }, () =>
      callback(flow, { state: flow.state, code }, flow.browser, '/api/v1')));
    const success = replies.find(reply => reply.headers.location === origin + '/dashboard?session=established');
    assert.equal(replies.filter(reply => reply.headers.location === origin + '/dashboard?session=established').length, 1);
    redirect(success, '/dashboard?session=established');
    assert.equal(success.body, null);
    const browserSession = cookies(success);
    assert.ok(browserSession.includes('__Host-mm_access=') && browserSession.includes('__Host-mm_refresh=') &&
      browserSession.includes('__Host-mm_csrf='));
    const protectedCookies = success.headers['set-cookie'].filter(value => /^__Host-mm_(?:access|refresh|csrf)=/.test(value));
    assert.equal(protectedCookies.length, 3);
    assert.ok(protectedCookies.every(cookie => cookie.includes('HttpOnly; Secure; SameSite=Lax')));
    const context = success.headers['x-moneymind-session-context'];
    assert.match(context, /^[a-f0-9]{64}$/);
    const marker = success.headers['set-cookie'].find(value => value.startsWith('__Host-mm_context='));
    assert.ok(marker.startsWith('__Host-mm_context=' + context + ';') &&
      marker.includes('Secure; SameSite=Lax') && marker.includes('Path=/') && !marker.includes('HttpOnly'));
    const who = await call('/api/profile', { cookie: browserSession });
    assert.equal(who.status, 200);
    assert.equal(who.body.user.email, account.email);
    assert.equal(await prisma.user.count({ where: { googleId: account.sub } }), 1);
    const stored = await prisma.authRefreshCredential.findMany({ where: { session: { userId: who.body.user.id } } });
    const refresh = /__Host-mm_refresh=([^;]+)/.exec(browserSession)[1];
    assert.ok(stored.some(item => item.digest === createHash('sha256').update(refresh).digest('hex')));
    const next = await start();
    const nextCode = await authorize(next, { ...account, email: newEmail() });
    const second = await callback(next, { state: next.state, code: nextCode });
    redirect(second, '/dashboard?session=established');
    assert.equal((await call('/api/v1/profile', { cookie: cookies(second) })).body.user.id, who.body.user.id);
    const logout = await mutate('/api/auth/logout', {}, browserSession);
    assert.equal(logout.status, 200);
    assert.equal((await call('/api/profile', { cookie: browserSession })).status, 401);
    assert.equal((await call('/api/profile', { cookie: cookies(second) })).status, 200);
  });

  await t.test('separate concurrent sign-in transactions cannot duplicate a provider identity', async () => {
    const account = identity();
    const a = await start();
    const b = await start('/api/v1/auth/google');
    const codeA = await authorize(a, account);
    const codeB = await authorize(b, account);
    const responses = await Promise.all([
      callback(a, { code: codeA, state: a.state }),
      callback(b, { code: codeB, state: b.state })
    ]);
    assert.ok(responses.some(response => response.headers.location === origin + '/dashboard?session=established'));
    assert.equal(await prisma.user.count({ where: { googleId: account.sub } }), 1);
    assert.equal(await prisma.user.count({ where: { email: account.email } }), 1);
  });

  await t.test('PKCE, malformed profiles, email verification, collisions and redirect policy fail closed', async () => {
    const owner = await passwordAccount();
    for (const [account, wrongPkce] of [
      [identity(), true], [{ ...identity(), email_verified: false }, false],
      [{ ...identity(), sub: ['invalid'] }, false], [identity(owner.email.toUpperCase()), false]
    ]) {
      const flow = await start();
      const code = await authorize(flow, account, wrongPkce ? 'wrong-challenge' : flow.challenge);
      const response = await callback(flow, { state: flow.state, code });
      redirect(response, '/login?google=failed');
      assert.equal(response.headers['set-cookie'], undefined);
      assert.equal(await prisma.user.count({ where: { googleId: typeof account.sub === 'string' ? account.sub : 'invalid' } }), 0);
    }
    assert.equal((await mutate('/api/auth/google', { returnTo: '//untrusted.invalid' })).status, 400);
    const flow = await start();
    const code = await authorize(flow, identity());
    redirect(await callback(flow, { code, state: flow.state, returnTo: 'https://untrusted.invalid' }), '/login?google=failed');
    redirect(await callback(flow, { code, state: flow.state }), '/login?google=failed');
  });

  await t.test('explicit linking needs a current browser session, CSRF and password step-up', async () => {
    const one = await passwordAccount();
    const two = await passwordAccount();
    assert.equal((await mutate('/api/auth/google/link', { password: one.password })).status, 401);
    assert.equal((await call('/api/auth/google/link', { method: 'POST', body: {}, cookie: one.session })).status, 403);
    assert.equal((await mutate('/api/auth/google/link', {}, one.session)).status, 403);
    assert.equal((await mutate('/api/auth/google/link', { password: two.password }, one.session)).status, 403);
    const revoked = await start('/api/auth/google/link', { password: one.password }, one.session);
    assert.equal((await mutate('/api/auth/logout', {}, one.session)).status, 200);
    const code = await authorize(revoked, identity());
    redirect(await callback(revoked, { code, state: revoked.state }), '/profile?google=failed');
    const replaced = await start('/api/auth/google/link', { password: two.password }, two.session);
    const replacedCode = await authorize(replaced, identity());
    const freshLogin = await mutate('/api/login', { email: two.email, password: two.password }, undefined, true);
    redirect(await callback({ ...replaced, session: cookies(freshLogin) }, { code: replacedCode, state: replaced.state }), '/profile?google=failed');
  });

  await t.test('competing link requests do not transfer identities or modify financial data', async () => {
    const a = await passwordAccount();
    const b = await passwordAccount();
    const money = await prisma.transaction.create({
      data: { userId: a.userId, amount: '31.24', type: 'expense', category: 'Fixture', date: '2026-01-01', currency: 'INR', kind: 'expense', financialDate: new Date('2026-01-01') }
    });
    // Link authorization intentionally comes from local password proof, not provider email equality.
    const provider = identity();
    const first = await start('/api/v1/auth/google/link', { password: a.password }, a.session);
    const second = await start('/api/auth/google/link', { password: b.password }, b.session);
    const codeA = await authorize(first, provider);
    const codeB = await authorize(second, provider);
    const [linked, other] = await Promise.all([
      callback(first, { code: codeA, state: first.state }),
      callback(second, { code: codeB, state: second.state })
    ]);
    assert.equal([linked, other].filter(reply => reply.headers.location === origin + '/profile?google=linked').length, 1);
    assert.ok([linked, other].every(reply => reply.headers['set-cookie'] === undefined));
    const owner = await prisma.user.findUnique({ where: { googleId: provider.sub }, select: { id: true } });
    assert.ok([a.userId, b.userId].includes(owner.id));
    const loser = owner.id === a.userId ? b : a;
    const retry = await start('/api/auth/google/link', { password: loser.password }, loser.session);
    const retryCode = await authorize(retry, provider);
    redirect(await callback(retry, { code: retryCode, state: retry.state }), '/profile?google=failed');
    const signIn = await start('/api/auth/google', { purpose: 'LINK' }, loser.session);
    const signInCode = await authorize(signIn, provider);
    redirect(await callback(signIn, { code: signInCode, state: signIn.state }), '/dashboard?session=established');
    assert.equal((await prisma.user.findUnique({ where: { googleId: provider.sub } })).id, owner.id);
    assert.deepEqual(await prisma.transaction.findUnique({ where: { id: money.id } }), money);
  });
});
