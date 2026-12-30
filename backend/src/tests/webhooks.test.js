import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { waitForServer } from './fixtures/serverReady.mjs';
import { validateDestination, parseDestination, publicAddress } from '../modules/webhooks/destination.js';
import { deliverWebhook } from '../modules/webhooks/webhookTransport.js';
import { createWebhookService } from '../modules/webhooks/webhookService.js';
import { decryptSigningSecret } from '../modules/webhooks/webhookSecrets.js';

const url = 'https://delivery.fixture.invalid/hook';
const testKey = randomBytes(32).toString('hex');
const prisma = process.env.DATABASE_URL ? new PrismaClient() : null;
const publicDNS = async () => ['8.8.8.8', '2606:4700:4700::1111'];

test('destination accepts canonical public HTTPS DNS names and validates all DNS results', async () => {
  const result = await validateDestination('https://bücher.example:443/hook', { resolve: publicDNS });
  assert.equal(result.url.href, 'https://xn--bcher-kva.example/hook');
  assert.equal(result.address, '8.8.8.8');
  for (const input of [
    'http://example.test', 'https://example.test:444/', 'https://user:pass@example.test/',
    'https://@example.test/', 'https://example.test/#', 'https://localhost/', 'https://example.test./',
    'https://127.0.0.1/', 'https://2130706433/', 'https://0x7f000001/', 'https://[::1]/',
    'https://example.test\\path', 'https://example%2etest/', 'https://example.test/' + 'a'.repeat(2048)
  ]) {
    assert.throws(() => parseDestination(input), { code: 'destination-url' });
  }
  for (const address of ['127.0.0.1', '10.0.0.2', '172.16.0.1', '192.168.1.1', '169.254.169.254',
    '100.64.0.1', '0.0.0.0', '240.0.0.2', '224.0.0.1', '198.18.0.1', '192.0.2.1',
    '::1', '::', 'fc00::1', 'fe80::1', 'ff00::1', '3fff::1', '2001:db8::1', '::ffff:10.0.0.1']) {
    assert.throws(() => publicAddress(address), { code: 'destination-address' });
  }
  assert.deepEqual(publicAddress('::ffff:8.8.8.8'), { address: '8.8.8.8', family: 4 });
  await assert.rejects(validateDestination(url, { resolve: async () => ['8.8.8.8', '::1'] }), { code: 'destination-address' });
  await assert.rejects(validateDestination(url, { resolve: async () => [] }), { code: 'destination-dns' });
  await assert.rejects(validateDestination(url, { resolve: async () => { throw new Error('injected DNS outage'); } }), { code: 'destination-dns' });
});

function fixtureTransport({ statusCode = 204, responseHeaders = {}, chunks = [], remoteAddress = '8.8.8.8',
  authorized = true, wait = false, abort = false } = {}) {
  const state = { requests: 0, connected: 0, cleaned: 0, sent: 0 };
  const connect = options => {
    state.connection = options;
    state.connected++;
    const socket = new EventEmitter();
    socket.remoteAddress = remoteAddress;
    socket.authorized = authorized;
    socket.destroy = () => { if (!socket.destroyed) state.cleaned++; socket.destroyed = true; };
    if (!wait) queueMicrotask(() => socket.emit('secureConnect'));
    return socket;
  };
  const request = (target, options, callback) => {
    state.requests++;
    state.target = target;
    state.options = options;
    const outbound = new EventEmitter();
    outbound.destroy = () => { if (!outbound.destroyed) state.cleaned++; outbound.destroyed = true; };
    outbound.end = () => options.agent.createConnection({}, () => {
      state.sent++;
      const response = Readable.from(chunks);
      Object.assign(response, { statusCode, headers: responseHeaders });
      callback(response);
      if (abort) response.emit('aborted');
    });
    return outbound;
  };
  return { state, connect, request, resolve: publicDNS, connectMs: 1000, totalMs: 5000 };
}

test('direct TLS pins one approved address, verifies peer and refuses redirects, stale DNS and proxy diversion', async () => {
  const prior = process.env.HTTPS_PROXY;
  process.env.HTTPS_PROXY = 'http://unused-proxy.fixture.invalid:80';
  try {
    let resolutions = 0;
    const fixture = fixtureTransport();
    const resolve = async () => ++resolutions === 1 ? ['8.8.8.8'] : ['::1'];
    await deliverWebhook(url, '{}', {}, { ...fixture, resolve });
    assert.equal(fixture.state.connection.host, '8.8.8.8');
    assert.equal(fixture.state.connection.servername, 'delivery.fixture.invalid');
    assert.equal(fixture.state.target.hostname, 'delivery.fixture.invalid');
    assert.equal(fixture.state.connection.rejectUnauthorized, true);
    assert.equal(fixture.state.connection.port, 443);
    assert.equal(fixture.state.options.agent.keepAlive, false);
    assert.equal(fixture.state.cleaned, 2);
    await assert.rejects(deliverWebhook(url, '{}', {}, { ...fixture, resolve }), { code: 'destination-address' });
    assert.equal(fixture.state.requests, 1);

    for (const rejected of [fixtureTransport({ remoteAddress: '1.1.1.1' }), fixtureTransport({ authorized: false })]) {
      await assert.rejects(deliverWebhook(url, '{}', {}, rejected), { code: 'delivery-address-mismatch' });
      assert.equal(rejected.state.sent, 0);
      assert.equal(rejected.state.cleaned, 2);
    }
    const redirect = fixtureTransport({ statusCode: 307, responseHeaders: { location: 'https://other.fixture.invalid/' } });
    await assert.rejects(deliverWebhook(url, '{}', {}, redirect), { code: 'delivery-status' });
    assert.equal(redirect.state.requests, 1);
    assert.equal(redirect.state.cleaned, 2);
  } finally {
    if (prior === undefined) delete process.env.HTTPS_PROXY;
    else process.env.HTTPS_PROXY = prior;
  }
});

test('transport preserves 429 Retry-After with a bounded delay and ignores headers on other errors', async () => {
  const check = (statusCode, value) => deliverWebhook(url, '{}', {}, fixtureTransport({
    statusCode, responseHeaders: { 'retry-after': value }
  }));
  await assert.rejects(check(429, '10'), { code: 'delivery-status', httpStatus: 429, retryAfterMs: 10_000 });
  await assert.rejects(check(429, '999999'), { httpStatus: 429, retryAfterMs: 900_000 });
  await assert.rejects(check(429, 'invalid'), { httpStatus: 429, retryAfterMs: 0 });
  await assert.rejects(check(400, '10'), { httpStatus: 400, retryAfterMs: 0 });
  await assert.rejects(check(429, new Date(Date.now() + 120_000).toUTCString()), error =>
    error.httpStatus === 429 && error.retryAfterMs > 115_000 && error.retryAfterMs <= 120_000);
});

test('transport enforces connect timeout, overall deadline, request and response bounds and cleanup', async () => {
  const slow = fixtureTransport({ wait: true });
  await assert.rejects(deliverWebhook(url, '{}', {}, { ...slow, connectMs: 25 }), { code: 'delivery-connect-timeout' });
  assert.equal(slow.state.cleaned, 2);
  const deadline = fixtureTransport({ wait: true });
  await assert.rejects(deliverWebhook(url, '{}', {}, { ...deadline, connectMs: 2000, totalMs: 10 }),
    { code: 'delivery-deadline' });
  assert.equal(deadline.state.cleaned, 2);
  const noCall = fixtureTransport();
  await assert.rejects(deliverWebhook(url, 'a'.repeat(16385), {}, noCall), { code: 'payload-too-large' });
  assert.equal(noCall.state.requests, 0);
  for (const large of [fixtureTransport({ responseHeaders: { 'content-length': '8193' } }),
    fixtureTransport({ chunks: [Buffer.alloc(8193)] })]) {
    await assert.rejects(deliverWebhook(url, '{}', {}, large), { code: 'delivery-response-too-large' });
    assert.equal(large.state.cleaned, 2);
  }
  const incomplete = fixtureTransport({ abort: true });
  await assert.rejects(deliverWebhook(url, '{}', {}, incomplete), { code: 'delivery-response-incomplete' });
  assert.equal(incomplete.state.cleaned, 2);
});

const backend = fileURLToPath(new URL('../../', import.meta.url));

function request(socketPath, path, { method = 'GET', token, body } = {}) {
  return new Promise((resolve, reject) => {
    const headers = token ? { Authorization: 'Bearer ' + token } : { 'X-MoneyMind-Client': 'bearer' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const req = http.request({ socketPath, path, method, headers }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => {
        const body = res.headers['content-type']?.startsWith('application/json') ? JSON.parse(text) : undefined;
        resolve({ status: res.statusCode, headers: res.headers, body });
      });
    });
    req.on('error', reject);
    req.setTimeout(4000, () => req.destroy(new Error('Webhook fixture API timed out')));
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

test('Webhook Pipeline - CRUD operations, legacy rotation, tenant routes and read-only GETs', {
  skip: !prisma, timeout: 30000
}, async t => {
  const temp = await mkdtemp('/tmp/mm-hook-');
  const socket = join(temp, 'api.sock');
  const attempts = join(temp, 'outbound');
  const emails = [];
  const server = spawn(process.execPath, ['--import', './src/tests/fixtures/webhookNetworkMock.mjs', '--import', './src/tests/fixtures/coverageOnExit.mjs', 'src/bootstrap.js'], {
    cwd: backend, stdio: ['ignore', 'pipe', 'ignore'],
    env: {
      PATH: process.env.PATH,
      ...(process.env.NODE_V8_COVERAGE && { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE }), NODE_ENV: 'production', FRONTEND_URL: 'https://app.fixture.invalid',
      MONEYMIND_SKIP_ENV_FILE: '1', DATABASE_URL: process.env.DATABASE_URL, PORT: socket,
      AUTH_ACCESS_TOKEN_KEY: randomBytes(32).toString('hex'), WEBHOOK_ENCRYPTION_KEY: testKey,
      WEBHOOK_TEST_ATTEMPTS: attempts
    }
  });
  t.after(async () => {
    if (server.pid && server.exitCode === null && server.signalCode === null) {
      await new Promise(resolve => { server.once('exit', resolve); server.kill(); });
    }
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await prisma.$disconnect();
    await rm(temp, { recursive: true, force: true });
  });
  await waitForServer(server, socket, t.signal);

  const call = (path, opts) => request(socket, path, opts);
  async function signup() {
    const email = 'hook-' + randomUUID() + '@fixture.invalid';
    emails.push(email);
    const response = await call('/api/signup', {
      method: 'POST', body: { email, name: 'Webhook fixture', password: randomBytes(18).toString('hex') }
    });
    assert.equal(response.status, 201);
    return { token: response.body.token, userId: response.body.user.id };
  }
  const owner = await signup();
  const other = await signup();
  const create = await call('/api/webhooks', {
    method: 'POST', token: owner.token, body: { url, events: ['budget.exceeded'] }
  });
  assert.equal(create.status, 201);
  assert.equal(create.headers['cache-control'], 'no-store');
  const { id, secret } = create.body;
  const stored = await prisma.webhookSubscription.findUniqueOrThrow({ where: { id } });
  assert.equal(stored.secret, null);
  assert.ok(!stored.encryptedSecret.includes(secret));
  assert.ok(decryptSigningSecret(stored.encryptedSecret, stored, Buffer.from(testKey, 'hex')) === secret);
  assert.equal((await call('/api/webhooks', {
    method: 'POST', token: owner.token, body: { url, events: ['budget.exceeded'], secret: 'browser-supplied' }
  })).status, 400);

  for (const prefix of ['/api', '/api/v1']) {
    const list = await call(prefix + '/webhooks', { token: owner.token });
    assert.equal(list.status, 200);
    assert.equal(list.body[0].id, id);
    assert.ok(!('secret' in list.body[0]) && !('encryptedSecret' in list.body[0]));
    assert.deepEqual((await call(prefix + '/webhooks', { token: other.token })).body, []);
    for (const [suffix, method] of [['', 'PUT'], ['', 'DELETE'], ['/rotate', 'POST']]) {
      assert.equal((await call(prefix + '/webhooks/' + id + suffix,
        { token: other.token, method, body: method === 'PUT' ? { isActive: false } : undefined })).status, 404);
    }
  }

  const legacy = await prisma.webhookSubscription.create({ data: {
    userId: owner.userId, url, events: ['budget.exceeded'], secret: 'legacy-fixture-secret'
  }});
  const service = createWebhookService({ database: prisma, resolve: publicDNS });
  const legacyOnly = await prisma.webhookSubscription.create({ data: {
    userId: other.userId, url, events: ['budget.exceeded'], secret: 'other-fixture-secret'
  }});
  assert.equal((await service.listSubscriptions(other.userId))[0].status, 'rotation_required');
  const rotation = await call('/api/v1/webhooks/' + legacy.id + '/rotate', { method: 'POST', token: owner.token });
  assert.equal(rotation.status, 200);
  assert.ok(rotation.body.secret !== 'legacy-fixture-secret');
  assert.equal((await prisma.webhookSubscription.findUniqueOrThrow({ where: { id: legacy.id } })).secret, null);
  assert.equal((await prisma.webhookSubscription.findUniqueOrThrow({ where: { id: legacyOnly.id } })).secret, 'other-fixture-secret');

  const currentDate = new Date().toISOString().slice(0, 10);
  await prisma.budget.create({ data: { userId: owner.userId, category: 'Fixture', limit: '1.00' } });
  await prisma.transaction.create({ data: {
    userId: owner.userId, type: 'expense', category: 'Fixture', amount: '2.00', date: currentDate, currency: 'INR', kind: 'expense', financialDate: new Date(currentDate)
  }});
  for (const prefix of ['/api', '/api/v1']) {
    for (const name of ['budgets', 'notifications']) {
      assert.equal((await call(prefix + '/' + name, { token: owner.token })).status, 200);
    }
  }
  assert.equal(await prisma.notification.count({ where: { userId: owner.userId } }), 0);
  assert.equal(await readFile(attempts, 'utf8').catch(() => ''), '');
  const refresh = await call('/api/notifications/refresh', { method: 'POST', token: owner.token });
  assert.equal(refresh.status, 200);
  assert.ok(refresh.body.some(item => item.type === 'budget_exceeded'));
  assert.equal(await readFile(attempts, 'utf8').catch(() => ''), '');
  assert.equal(await prisma.outboxEvent.count({ where: { userId: owner.userId, eventType: 'budget.exceeded' } }), 1);

  const recorded = await call('/api/transactions', { method: 'POST', token: owner.token, body: {
    amount: '1.25', type: 'income', currency: 'INR', date: currentDate, category: 'Fixture'
  } });
  assert.equal(recorded.status, 201);
  const transactionId = recorded.body.id;
  for (const amount of ['1.50', '1.75']) {
    const changed = await call('/api/transactions/' + transactionId, {
      method: 'PUT', token: owner.token, body: { amount }
    });
    assert.equal(changed.status, 200);
  }
  assert.equal((await call('/api/transactions/' + transactionId, { method: 'DELETE', token: owner.token })).status, 200);
  const recordedEvents = await prisma.outboxEvent.findMany({
    where: { transactionId, userId: owner.userId },
    orderBy: { occurredAt: 'asc' }, select: { eventType: true }
  });
  assert.deepEqual(recordedEvents.map(row => row.eventType),
    ['transaction.created', 'transaction.updated', 'transaction.updated', 'transaction.deleted']);

  const updated = await call('/api/webhooks/' + id, { method: 'PUT', token: owner.token, body: { isActive: false } });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.isActive, false);
  for (const prefix of ['/api', '/api/v1']) {
    const path = prefix + '/processing/jobs';
    const specification = await call(prefix + '/openapi.json');
    assert.equal(specification.status, 200);
    assert.equal(specification.body.openapi, '3.0.0');
    assert.deepEqual(Object.keys(specification.body.paths['/api/processing/jobs']), ['get']);
    assert.ok(specification.body.paths['/api/processing/jobs'].get.responses[429]);
    const count = await prisma.durableJob.count({ where: { userId: owner.userId } });
    assert.equal((await call(path)).status, 401);
    const status = await call(path, { token: owner.token });
    assert.equal(status.status, 200);
    assert.equal(status.headers['cache-control'], 'no-store');
    assert.ok(status.body.items.some(row => row.kind === 'WEBHOOK_FANOUT' && row.state === 'PENDING'));
    assert.ok(status.body.items.every(row => !('payload' in row || 'leaseOwner' in row || 'userId' in row)));
    assert.deepEqual((await call(path, { token: other.token })).body, { items: [] });
    assert.equal((await call(path, { method: 'POST', token: owner.token, body: {} })).status, 404);
    assert.equal((await call(path + '?userId=' + other.userId, { token: owner.token })).status, 400);
    assert.equal(await prisma.durableJob.count({ where: { userId: owner.userId } }), count);
  }

  assert.equal((await call('/api/v1/webhooks/' + id, { method: 'DELETE', token: owner.token })).status, 200);
  assert.equal(await prisma.webhookSubscription.findUnique({ where: { id } }), null);

  let throttled;
  for (let request = 0; request <= 60; request++) {
    const prefix = request % 2 === 0 ? '/api' : '/api/v1';
    const response = await call(prefix + '/processing/jobs', { token: owner.token });
    if (response.status === 429) {
      throttled = response;
      break;
    }
    assert.equal(response.status, 200);
  }
  assert.equal(throttled?.body.error, 'Too many processing status requests. Try again shortly.');
  assert.equal((await call('/api/processing/jobs')).status, 429);
  assert.equal((await call('/api/v1/processing/jobs')).status, 429);
});
