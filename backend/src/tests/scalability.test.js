import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { PrismaClient } from '@prisma/client';
import { cleanupRateLimits, consumeQuota } from '../shared/middleware/rateLimit.js';
import { fetchTransactions } from '../modules/transactions/transactionsService.js';
import { summarizeTransactions } from '../modules/transactions/transactionReports.js';
import { transactionData } from '../modules/transactions/transactionContract.js';
import { waitForServer } from './fixtures/serverReady.mjs';

function request(socketPath, path, { method = 'GET', token, raw, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath, path, method, headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : { 'X-MoneyMind-Client': 'bearer' }),
      ...(raw !== undefined && { 'Content-Type': 'application/json' }),
      ...headers
    } }, res => {
      let body = '';
      res.setEncoding('utf8').on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers,
        body: res.headers['content-type']?.includes('json') ? JSON.parse(body) : null }));
    });
    req.setTimeout(6000, () => req.destroy(new Error('HTTP fixture deadline')));
    req.on('error', reject);
    req.end(raw);
  });
}

test('shared quota enforces one policy across real API processes, both prefixes and process restart', {
  skip: !process.env.MONEYMIND_TEST_LIMITER_DENIED_URL, timeout: 30_000
}, async t => {
  const db = new PrismaClient();
  const dir = await mkdtemp('/tmp/mm-quota-');
  const apps = [];
  const authKey = randomBytes(32).toString('hex');
  async function stop(child) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const done = once(child, 'exit');
    child.kill();
    await done;
  }
  t.after(async () => {
    await Promise.all(apps.map(stop));
    await db.$disconnect();
    await rm(dir, { recursive: true, force: true });
  });
  async function app(database = process.env.DATABASE_URL) {
    const socket = dir + '/api-' + apps.length + '.sock';
    const child = spawn(process.execPath, ['src/bootstrap.js'], {
      env: { PATH: process.env.PATH, NODE_ENV: 'development', DATABASE_URL: database, PORT: socket,
        AUTH_ACCESS_TOKEN_KEY: authKey, MONEYMIND_SKIP_ENV_FILE: '1' },
      stdio: ['ignore', 'pipe', 'ignore']
    });
    apps.push(child);
    await waitForServer(child, socket, t.signal);
    return { child, request: (path, opts) => request(socket, path, opts) };
  }

  const one = await app();
  const two = await app();
  async function owner(api) {
    const result = await api.request('/api/signup', { method: 'POST',
      raw: JSON.stringify({ name: 'Quota fixture', email: randomUUID() + '@fixture.invalid', password: randomUUID() })
    });
    assert.equal(result.status, 201);
    return { token: result.body.token, id: result.body.user.id };
  }
  const first = await owner(one);
  const second = await owner(two);
  // Avoid straddling a legitimate fixed-window reset in the following concurrent assertions.
  const [{ remainder }] = await db.$queryRaw`SELECT mod(extract(epoch FROM statement_timestamp())::int, 60) AS remainder`;
  if (remainder > 56) await delay((61 - remainder) * 1000);
  const across = (index, route, opts) => (index % 2 ? one : two).request(
    (index % 2 ? '/api/v1' : '/api') + route, opts);
  const attempt = token => ({ method: 'POST', token, raw: '{' });
  const blockedLogin = await Promise.all(Array.from({ length: 34 }, (_, i) =>
    across(i, '/login', { method: 'POST', raw: JSON.stringify({}),
      headers: { 'X-Forwarded-For': '192.0.2.' + (i + 1) } })));
  assert.equal(blockedLogin.filter(response => response.status === 400).length, 30);
  assert.equal(blockedLogin.filter(response => response.status === 429).length, 4);
  assert.ok(blockedLogin.filter(response => response.status === 429)
    .every(response => Number(response.headers['retry-after']) >= 1 && Number(response.headers['retry-after']) <= 60));

  const pdf = await Promise.all(Array.from({ length: 9 }, (_, i) => across(i, '/transactions/import/extract', attempt(first.token))));
  assert.equal(pdf.filter(response => response.status === 400).length, 6);
  assert.equal(pdf.filter(response => response.status === 429).length, 3);
  assert.equal((await one.request('/api/transactions/import/extract', {
    ...attempt(first.token), headers: { 'Content-Encoding': 'gzip' }
  })).status, 429);
  assert.equal((await db.importBatch.count({ where: { userId: first.id } })), 0);

  const ai = await Promise.all(Array.from({ length: 12 }, (_, i) => across(i, '/ai/chat', attempt(first.token))));
  assert.equal(ai.filter(response => response.status === 400).length, 10);
  assert.equal(ai.filter(response => response.status === 429).length, 2);
  assert.equal((await two.request('/api/ai/chat', attempt(second.token))).status, 400);

  const status = await Promise.all(Array.from({ length: 62 }, (_, i) =>
    across(i, '/processing/jobs', { token: first.token })));
  assert.equal(status.filter(response => response.status === 200).length, 60);
  assert.equal(status.filter(response => response.status === 429).length, 2);
  await stop(two.child);
  const restarted = await app();
  assert.equal((await restarted.request('/api/v1/processing/jobs', { token: first.token })).status, 429);

  const locked = Promise.withResolvers();
  const release = Promise.withResolvers();
  const held = db.$transaction(async tx => {
    await tx.$queryRaw`SELECT policy FROM "RateLimitCounter" WHERE policy = 'http-ip' FOR UPDATE`;
    locked.resolve();
    await release.promise;
  });
  try {
    await locked.promise;
    const started = performance.now();
    const [blocked, health] = await Promise.all([
      one.request('/api/transactions', { token: first.token }), restarted.request('/api/v1/health')
    ]);
    assert.equal(blocked.status, 503);
    assert.equal(blocked.body.code, 'RATE_LIMIT_UNAVAILABLE');
    assert.equal(health.status, 200);
    assert.ok(performance.now() - started < 2500, 'Quota maintenance lock must release request capacity promptly');
  } finally {
    release.resolve();
    await held;
  }

  const worker = spawn(process.execPath, ['src/worker.js'], { env: {
    PATH: process.env.PATH, NODE_ENV: 'development', MONEYMIND_WORKER_ENABLED: '1',
    MONEYMIND_WORKER_DATABASE_URL: process.env.MONEYMIND_TEST_LIMITER_DENIED_URL
  }, stdio: ['ignore', 'pipe', 'ignore'] });
  apps.push(worker);
  worker.stdout.resume();
  const today = new Date().toISOString().slice(0, 10);
  const write = (path, body, key = randomUUID()) => ({ path, options: {
    token: first.token, method: 'POST', headers: { 'Idempotency-Key': key }, raw: JSON.stringify(body)
  } });
  const accountInput = write('/api/accounts', {
    name: 'Concurrent synthetic account', type: 'CHECKING', currency: 'INR', openingDate: '2024-01-01', openingBalance: '100'
  });
  const account = await one.request(accountInput.path, accountInput.options);
  assert.equal(account.status, 201);
  const scheduleInput = write('/api/v1/recurring', {
    name: 'Concurrent synthetic schedule', category: 'Fixture', accountId: account.body.id, currency: 'INR',
    kind: 'expense', amount: '1.25', frequency: 'MONTHLY', startDate: today, endDate: today
  });
  const transaction = write('/api/transactions', {
    accountId: account.body.id, amount: '0.32', currency: 'INR', type: 'expense', date: today, category: 'Fixture'
  });
  const [schedule, posted, replay] = await Promise.all([
    restarted.request(scheduleInput.path, scheduleInput.options),
    one.request(transaction.path, transaction.options),
    restarted.request('/api/v1/transactions', transaction.options),
    cleanupRateLimits(db)
  ]);
  assert.equal(schedule.status, 201);
  assert.equal(posted.status, 201);
  assert.equal(replay.status, 201);
  assert.equal(posted.body.id, replay.body.id);
  const due = () => db.recurringOccurrence.findMany({
    where: { scheduleId: schedule.body.id, userId: first.id }, select: { transactionId: true }
  });
  const deadline = performance.now() + 8000;
  let occurrences = await due();
  while (!occurrences.length && performance.now() < deadline) {
    await delay(50);
    occurrences = await due();
  }
  assert.equal(occurrences.length, 1);
  const ids = [posted.body.id, occurrences[0].transactionId];
  assert.equal(await db.outboxEvent.count({
    where: { userId: first.id, eventType: 'transaction.created', transactionId: { in: ids } }
  }), 2);
  const exportResponse = await one.request('/api/transactions/export?format=json&from=' + today + '&to=' + today,
    { token: first.token });
  assert.equal(exportResponse.status, 200);
  assert.deepEqual(exportResponse.body.map(row => row.postingStatus), ['posted', 'posted']);
  await stop(worker);

  const degraded = await app(process.env.MONEYMIND_TEST_LIMITER_DENIED_URL);
  assert.equal((await degraded.request('/api/v1/health')).status, 200);
  const failure = await degraded.request('/api/login', { method: 'POST', raw: '{' });
  assert.equal(failure.status, 503);
  assert.equal(failure.body.code, 'RATE_LIMIT_UNAVAILABLE');
  assert.equal(failure.headers['retry-after'], '5');
});

test('quota expiration, bounded cleanup and persisted identity preserve active counters', {
  skip: !process.env.DATABASE_URL
}, async () => {
  const db = new PrismaClient();
  try {
    const policy = 'quota-fixture';
    const first = await consumeQuota(db, policy, 'ip:192.0.2.1', 1);
    assert.equal(first.allowed, true);
    assert.equal((await consumeQuota(db, policy, 'ip:192.0.2.1', 1)).allowed, false);
    await db.rateLimitCounter.updateMany({ where: { policy }, data: { expiresAt: new Date('2000-01-01') } });
    const [refilled] = await Promise.all([consumeQuota(db, policy, 'ip:192.0.2.1', 1), cleanupRateLimits(db)]);
    assert.equal(refilled.allowed, true);
    const expired = 'expired-fixture';
    await db.$executeRaw`
      INSERT INTO "RateLimitCounter" (policy, identity, "expiresAt", used)
      SELECT ${expired}, lpad(to_hex(n), 64, '0'), '2000-01-01'::timestamptz, 1 FROM generate_series(1, 260) n
    `;
    const counts = await Promise.all([cleanupRateLimits(db), cleanupRateLimits(db)]);
    assert.ok(counts.every(count => count <= 250));
    assert.equal(await db.rateLimitCounter.count({ where: { policy: expired } }), 0);
    assert.equal((await consumeQuota(db, policy, 'ip:192.0.2.1', 1)).allowed, false);
  } finally { await db.$disconnect(); }
});

test('owner-scoped date cursors traverse ties and exact cash flow across four denominations', {
  skip: !process.env.DATABASE_URL
}, async () => {
  const db = new PrismaClient();
  const owners = [];
  try {
    for (let i = 0; i < 2; i++) owners.push((await db.user.create({
      data: { name: 'Cursor fixture', email: randomUUID() + '@fixture.invalid' }
    })).id);
    const [userId, other] = owners;
    const dates = ['2024-02-28', '2024-02-29', '2024-02-29', '2024-02-29'];
    for (const currency of ['INR', 'EUR', 'USD', 'JPY']) {
      for (const [i, date] of dates.entries()) {
        await db.transaction.create({ data: { userId, ...transactionData({
          currency, amount: currency === 'JPY' ? '3' : '0.30', date, type: i ? 'expense' : 'income', category: 'Fixture'
        }) } });
      }
    }
    const options = { pagination: 'cursor', from: '2024-02-29', to: '2024-02-29', limit: '5' };
    const first = await fetchTransactions(userId, options, db);
    assert.equal(first.transactions.length, 5);
    assert.ok(first.nextCursor);
    await assert.rejects(fetchTransactions(other, { ...options, cursor: first.nextCursor }, db), { field: 'cursor' });
    await assert.rejects(fetchTransactions(userId, { ...options, currency: 'EUR', cursor: first.nextCursor }, db), { field: 'cursor' });
    await assert.rejects(fetchTransactions(userId, { ...options, limit: '101' }, db), { status: 400 });
    const offset = await fetchTransactions(userId, { from: options.from, to: options.to, limit: '5', page: '2' }, db);
    assert.equal(offset.totalCount, 12);
    assert.equal(offset.totalPages, 3);
    assert.equal(offset.currentPage, 2);
    await assert.rejects(fetchTransactions(userId, { ...options, cursor: 'invalid' }, db), { field: 'cursor' });
    const ids = [];
    let cursor;
    do {
      const page = await fetchTransactions(userId, { ...options, cursor }, db);
      ids.push(...page.transactions.map(row => row.id));
      cursor = page.nextCursor;
    } while (cursor);
    assert.equal(ids.length, 12);
    assert.deepEqual(ids, [...new Set(ids)].sort((a, b) => b - a));
    const totals = await summarizeTransactions(db, userId, {});
    assert.equal(totals.count, 16);
    assert.equal(totals.totals.length, 4);
    assert.ok(totals.totals.every(item => item.count === 4));
    for (const row of totals.totals) {
      const expected = row.currency === 'JPY' ? ['3', '9', '-6'] : ['0.30', '0.90', '-0.60'];
      assert.deepEqual([row.income, row.expenses, row.netCashFlow], expected);
    }
    const late = await db.transaction.create({ data: { userId, ...transactionData({
      currency: 'INR', amount: '0.31', date: '2024-02-29', type: 'expense', category: 'Concurrent insert'
    }) } });
    const continuation = await fetchTransactions(userId, { ...options, cursor: first.nextCursor }, db);
    assert.ok(continuation.transactions.every(row => !first.transactions.some(prior => row.id === prior.id) && row.id !== late.id));
    assert.equal((await fetchTransactions(userId, options, db)).transactions[0].id, late.id);
    assert.equal((await summarizeTransactions(db, other, {})).count, 0);
    const unresolved = await db.transaction.create({ data: {
      userId, date: 'legacy date', type: ' Expense ', legacy: true, category: 'Fixture', amount: '0.51'
    } });
    const ascending = { pagination: 'cursor', sortOrder: 'asc', limit: '4' };
    const datesAndNulls = [];
    let boundary;
    do {
      const page = await fetchTransactions(userId, { ...ascending, cursor: boundary }, db);
      datesAndNulls.push(...page.transactions.map(row => row.id));
      boundary = page.nextCursor;
    } while (boundary);
    assert.equal(datesAndNulls.length, 18);
    assert.equal(new Set(datesAndNulls).size, 18);
    assert.equal(datesAndNulls.at(-1), unresolved.id);

  } finally {
    if (owners.length) await db.user.deleteMany({ where: { id: { in: owners } } });
    await db.$disconnect();
  }
});
