import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { setTimeout as pause } from 'node:timers/promises';
import test from 'node:test';
import { prisma } from '../shared/database/client.js';
import { formatDate, shiftDays } from '../shared/utils/date.js';
import { createAccount, createTransfer, postTransaction, reverseEvent, updateAccount } from '../modules/ledger/postingService.js';
import { processDue } from '../modules/recurrence/processor.js';
import { changeStatus, createSchedule } from '../modules/recurrence/scheduleService.js';
import { confirmLegacyCurrency } from '../modules/transactions/transactionReports.js';
import { transactionData } from '../modules/transactions/transactionContract.js';
import { getPredictiveIntelligence } from '../modules/predictive/service.js';
import { runSimulation } from '../modules/simulation/service.js';
import { waitForServer } from './fixtures/serverReady.mjs';

const dbOnly = { skip: !process.env.DATABASE_URL, timeout: 45_000 };
const now = new Date();
const dateAt = offset => formatDate(shiftDays(now, offset));
const ownerFixture = () => prisma.user.create({ data: { name: 'Synthetic simulation owner', email: randomUUID() + '@fixture.invalid' } });

async function journal(owner, initial = '2000.00', currency = 'USD') {
  return createAccount(owner, { name: 'Synthetic ledger', type: 'CHECKING', openingBalance: initial,
    openingDate: dateAt(-120), currency }, randomUUID(), prisma);
}

function post(owner, accountId, date, amount, type, currency = 'USD') {
  return postTransaction(prisma, owner, accountId, randomUUID(), randomUUID(),
    transactionData({ date, amount, currency, type, category: 'Synthetic settlement' }));
}

function schedule(owner, accountId, input) {
  return createSchedule(owner, { name: 'Synthetic schedule', accountId, currency: 'USD',
    amount: '23.40', category: 'Utility', kind: 'expense', frequency: 'WEEKLY', startDate: dateAt(3), ...input }, randomUUID(), prisma);
}

async function financialState(owner) {
  const tables = ['transaction', 'financialAccount', 'ledgerEvent', 'ledgerRequest', 'recurringSchedule', 'recurringOccurrence', 'budget', 'goal'];
  return Promise.all(tables.map(table => prisma[table].findMany({ where: { userId: owner } })));
}

const scenarios = (name, assumptions) => [{ name, assumptions }];

test('account simulation reads one snapshot, matches P4, and preserves two owners’ full financial state', dbOnly, async () => {
  const [self, foreign] = await Promise.all([ownerFixture(), ownerFixture()]);
  const [account, oldBank, otherBank] = await Promise.all([
    journal(self.id), journal(self.id, '22.00'), journal(foreign.id, '90000.00')
  ]);
  for (let i = 1; i <= 56; i += 2) {
    await post(self.id, account.id, dateAt(-i), '11.13', 'expense');
    if (i % 7 === 1) await post(self.id, account.id, dateAt(-i), '140.30', 'income');
  }
  const posted = await schedule(self.id, account.id, { amount: '10.00', startDate: dateAt(-10), endDate: dateAt(-10) });
  await processDue(self.id, { scheduleId: posted.id, limit: 1 }, randomUUID(), prisma);
  const rent = await schedule(self.id, account.id, { amount: '40.00', endDate: dateAt(3) });
  const salary = await schedule(self.id, account.id, { startDate: dateAt(3), kind: 'income', amount: '80.00', endDate: dateAt(3) });
  const overdue = await schedule(self.id, account.id, { startDate: dateAt(-2), endDate: dateAt(-2), amount: '12.00' });
  const yearly = await schedule(self.id, account.id, { amount: '25.00', frequency: 'YEARLY',
    startDate: dateAt(35), endDate: dateAt(35) });
  const inactive = await schedule(self.id, account.id, { amount: '100.00' });
  await changeStatus(self.id, inactive.id, 'pause', { version: inactive.version }, randomUUID(), prisma);
  await schedule(self.id, oldBank.id, { amount: '59.14' });
  await updateAccount(self.id, oldBank.id, { archived: true }, prisma);
  const other = await schedule(foreign.id, otherBank.id, { amount: '999.00' });
  await prisma.budget.create({ data: { userId: self.id, category: 'Fixture', limit: '100.00' } });
  await prisma.goal.create({ data: { userId: self.id, title: 'Fixture goal', targetAmount: '40.00',
    currentAmount: '10.00', deadline: dateAt(30) } });
  const state = await financialState(self.id);
  const foreignState = await financialState(foreign.id);
  let reads = 0;
  const db = { $transaction(...args) { reads++; return prisma.$transaction(...args); } };
  const config = { currency: 'USD', mode: 'account', horizon: '7d', reserves: { initial: '20.00', threshold: '300.00' } };
  const body = { ...config, scenarios: [
    { name: 'Same snapshot', assumptions: [] },
    { name: 'Combinations', assumptions: [
      { id: 'rent', type: 'expenseChange', scope: 'schedule', operation: 'replace', start: dateAt(1), scheduleId: rent.id, amount: '30.00' },
      { id: 'salary', type: 'incomeChange', scope: 'schedule', operation: 'decrease', start: dateAt(1), scheduleId: salary.id, amount: '15.00' },
      { id: 'overdue', type: 'settleOverdue', scheduleId: overdue.id, due: dateAt(-2), date: dateAt(1) },
      { id: 'reserve', type: 'allocation', direction: 'deposit', start: dateAt(4), frequency: 'ONCE', amount: '25.00' },
      { id: 'purchase', type: 'purchase', date: dateAt(2), amount: '10.00' }
    ] }
  ] };
  const result = await runSimulation(self.id, body, { db, now });
  assert.equal(reads, 1);
  assert.equal(result.status, 'ready');
  assert.equal(result.source.startingBalance, '2261.56');
  assert.equal(result.source.forecastVersion, 'predictive-v1');
  assert.equal(result.source.quality.status, 'partial');
  assert.equal(result.source.quality.archivedSchedules, 1);
  assert.equal(result.baseline.summary.reconciled, true);
  assert.deepEqual(result.scenarios[0].path, result.baseline.path);
  assert.equal(result.scenarios[1].summary.finalReserve, '45.00');
  assert.equal(result.scenarios[1].closingDifference, '-27.00');
  assert.equal(result.scenarios[1].summary.reconciled, true);
  assert.deepEqual(result.obligations.overdue.map(item => [item.id, item.amount]), [[overdue.id, '12.00']]);
  assert.deepEqual(result.obligations.schedules.map(item => item.id).sort(), [salary.id, rent.id].sort());
  const predictive = await getPredictiveIntelligence(self.id, { currency: 'USD', horizon: '7d' }, { now });
  assert.equal(predictive.cash.status, 'partial');
  assert.equal(result.baseline.summary.closing, predictive.cash.estimatedClosingBalance);
  assert.deepEqual(result.baseline.path.slice(1).map(row => [row.date, row.tracked]),
    predictive.cash.daily.map(row => [row.date, row.estimatedBalance]));
  assert.deepEqual(await financialState(self.id), state);
  assert.deepEqual(await financialState(foreign.id), foreignState);
  await assert.rejects(runSimulation(self.id, { ...config, scenarios: scenarios('Unowned', [
    { id: 'foreign', type: 'expenseChange', scope: 'schedule', scheduleId: other.id, start: dateAt(1), operation: 'pause' }
  ]) }, { now }), { code: 'SIMULATION_SCHEDULE_UNAVAILABLE' });
  assert.equal((await runSimulation(foreign.id, { ...config, scenarios: scenarios('Sparse', []) }, { now })).reason,
    'forecast_history_insufficient');
  const extension = await runSimulation(self.id, { ...config, horizon: '90d',
    continuation: { dailyIncome: '9.19', dailyExpense: '3.43', excludesConfirmed: true }, scenarios: scenarios('What if', []) }, { now });
  assert.equal(extension.baseline.path.length, 91);
  assert.equal(extension.baseline.path[30].provenance, 'predictive');
  assert.equal(extension.baseline.path[31].provenance, 'assumption');
  assert.equal(extension.baseline.path[31].estimatedIncome, '9.19');
  assert.equal(extension.baseline.path[31].estimatedExpenses, '3.43');
  assert.equal(extension.source.forecastThrough, dateAt(30));
  assert.deepEqual(extension.baseline.path.slice(29, 32).map(day => day.date), [dateAt(29), dateAt(30), dateAt(31)]);
  assert.equal(extension.baseline.path[35].confirmedExpenses, '25.00');
  assert.equal(extension.baseline.path[35].estimatedExpenses, '3.43');
  assert.equal(extension.obligations.schedules.find(row => row.id === yearly.id).occurrences, 1);
  const p4Month = await getPredictiveIntelligence(self.id, { currency: 'USD', horizon: 'next-month' }, { now });
  const p5Month = await runSimulation(self.id, { ...config, horizon: 'next-month', scenarios: scenarios('Same', []) }, { now });
  assert.deepEqual(p5Month.baseline.path.slice(1).map(row => [row.date, row.tracked]),
    p4Month.cash.daily.map(row => [row.date, row.estimatedBalance]));
  const p4Thirty = await getPredictiveIntelligence(self.id, { currency: 'USD', horizon: '30d' }, { now });
  assert.deepEqual(extension.baseline.path.slice(1, 31).map(row => [row.date, row.tracked]),
    p4Thirty.cash.daily.map(row => [row.date, row.estimatedBalance]));
  assert.deepEqual(await financialState(self.id), state);
  assert.deepEqual(await financialState(foreign.id), foreignState);
});

test('currency-separated journal totals use one repeatable snapshot despite a committed posting', dbOnly, async () => {
  const owner = (await ownerFixture()).id;
  for (const [currency, opening, starting] of [
    ['INR', '1000.00', '1036.00'], ['USD', '200.00', '236.00'], ['EUR', '300.00', '336.00'], ['JPY', '400', '436']
  ]) {
    const [source, destination] = await Promise.all([journal(owner, opening, currency), journal(owner, '10', currency)]);
    for (const offset of [-50, -40, -30, -20, -10, -5, -3]) {
      await post(owner, source.id, dateAt(offset), '3', 'expense', currency);
    }
    for (const offset of [-46, -26, -6]) await post(owner, source.id, dateAt(offset), '19', 'income', currency);
    await post(owner, source.id, dateAt(-4), '10', 'expense', currency);
    const voided = await post(owner, source.id, dateAt(-2), '17', 'expense', currency);
    await reverseEvent(owner, voided.result.postingId, { reason: 'Synthetic reversal' }, randomUUID(), false, prisma);
    await createTransfer(owner, { sourceId: source.id, destinationId: destination.id, date: dateAt(-2),
      amount: '5', currency }, randomUUID(), prisma);
    const legacy = await prisma.transaction.create({ data: { userId: owner, amount: '11', type: 'expense',
      category: 'Synthetic legacy amount', date: dateAt(-12), legacy: true } });
    await confirmLegacyCurrency(prisma, legacy.id, owner, { currency });
    await updateAccount(owner, destination.id, { archived: true }, prisma);
    const config = { currency, mode: 'account', horizon: '7d', scenarios: scenarios('No changes', []) };
    const result = await runSimulation(owner, config, { now });
    assert.equal(result.status, 'ready');
    assert.equal(result.source.startingBalance, starting);
    assert.equal(result.source.quality.unassigned, 1);
    assert.equal(result.source.quality.historicalRows, 12);
    assert.deepEqual(result.baseline.path, result.scenarios[0].path);
    if (currency !== 'USD') continue;
    let transactions = 0;
    const db = {
      $transaction(callback, options) {
        assert.equal(options.isolationLevel, 'RepeatableRead');
        transactions++;
        return prisma.$transaction(async tx => {
          await tx.transaction.count({ where: { userId: owner, currency } });
          await post(owner, source.id, dateAt(-1), '12.34', 'income', currency);
          return callback(tx);
        }, options);
      }
    };
    const raced = await runSimulation(owner, config, { now, db });
    assert.equal(transactions, 1);
    assert.equal(raced.source.startingBalance, '236.00');
    assert.deepEqual(raced.baseline.path, result.baseline.path);
    assert.deepEqual(raced.baseline.path, raced.scenarios[0].path);
    const refreshed = await runSimulation(owner, config, { now });
    assert.equal(refreshed.source.startingBalance, '248.34');
    assert.equal(refreshed.source.quality.historicalRows, 13);
  }
});

function request(socket, path, { token, body, raw, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const bytes = raw ?? (body === undefined ? undefined : JSON.stringify(body));
    const req = httpRequest({ socketPath: socket, path, method: bytes === undefined ? 'GET' : 'POST', headers: {
      ...(bytes !== undefined && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: 'Bearer ' + token }), ...headers
    } }, res => {
      let content = '';
      res.setEncoding('utf8').on('data', chunk => { content += chunk; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(content) }); } catch (error) { reject(error); }
      });
    });
    req.on('error', reject);
    req.setTimeout(10000, () => req.destroy(new Error('Local simulation fixture timed out')));
    req.end(bytes);
  });
}

const percentile = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const at = fraction => Number(sorted[Math.ceil(sorted.length * fraction) - 1].toFixed(2));
  return { samples: values.length, p50: at(.5), p95: at(.95) };
};

test('both simulation prefixes enforce browser proof, strict bodies, PostgreSQL quotas and bounded parallel comparisons', dbOnly, async t => {
  const dir = await mkdtemp('/tmp/mm-twin-');
  const sockets = [dir + '/a.sock', dir + '/b.sock'];
  const signingKey = randomBytes(32).toString('hex');
  const children = sockets.map(socket => spawn(process.execPath, ['--import', './src/tests/fixtures/coverageOnExit.mjs', 'src/bootstrap.js'], {
    env: {
      PATH: process.env.PATH, DATABASE_URL: process.env.DATABASE_URL, NODE_ENV: 'development',
      PORT: socket, AUTH_ACCESS_TOKEN_KEY: signingKey, MONEYMIND_SKIP_ENV_FILE: '1',
      ...(process.env.NODE_V8_COVERAGE && { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE })
    }, stdio: ['ignore', 'pipe', 'ignore']
  }));
  t.after(async () => {
    await Promise.all(children.map(async child => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exit = once(child, 'exit');
      child.kill();
      await exit;
    }));
    await rm(dir, { force: true, recursive: true });
    await prisma.$disconnect();
  });
  await Promise.all(children.map(child => waitForServer(child, t.signal)));
  const events = [];
  for (const child of children) child.stdout.on('data', chunk => events.push(chunk.toString()));
  const call = (path, options, replica = 0) => request(sockets[replica], path, options);
  const origin = { Origin: 'http://localhost:5173' };
  const signup = () => ({ name: 'Synthetic simulation HTTP', email: randomUUID() + '@fixture.invalid', password: randomUUID() });
  const makeBearer = async () => {
    const response = await call('/api/signup', { headers: { 'X-MoneyMind-Client': 'bearer' }, body: signup() });
    assert.equal(response.status, 201);
    return response.body;
  };
  const [heavy, small, quotaOwner] = [await makeBearer(), await makeBearer(), await makeBearer()];
  const body = { currency: 'EUR', mode: 'account', horizon: '12m', continuation: { dailyIncome: '7.11', dailyExpense: '4.05', excludesConfirmed: true },
    scenarios: [0, 1, 2].map(index => ({ name: 'Synthetic plan ' + index, assumptions: [
      { id: 'p', type: 'purchase', amount: '11.00', date: dateAt(2 + index) }
    ] })) };
  let foreignSchedule;
  for (const [user, count, balance] of [[heavy, 10_000, '85000.00'], [small, 100, '5000.00']]) {
    const bank = await journal(user.user.id, balance, 'EUR');
    if (user === small) foreignSchedule = await schedule(user.user.id, bank.id, { currency: 'EUR' });
    await prisma.transaction.createMany({ data: Array.from({ length: count }, (_, i) => {
      const date = dateAt(-1 - i % 100);
      return { userId: user.user.id, amount: '1.00', type: 'expense', kind: 'expense',
        currency: 'EUR', category: 'Synthetic volume', date, financialDate: new Date(date) };
    }) });
    for (let i = 1; i <= 18; i += 2) {
      await post(user.user.id, bank.id, dateAt(-i), '1.03', 'expense', 'EUR');
      if (i % 3 === 1) await post(user.user.id, bank.id, dateAt(-i), '30.03', 'income', 'EUR');
    }
  }
  const anon = await call('/api/simulations', { body });
  assert.equal(anon.status, 403);
  assert.equal(anon.headers['server-timing'], undefined);
  const csrf = await call('/api/auth/csrf?intent=entry', { headers: origin });
  const browser = await call('/api/signup', { headers: { ...origin, Cookie: csrf.headers['set-cookie'][0].split(';')[0],
    'X-CSRF-Token': csrf.body.csrfToken }, body: signup() });
  const cookie = { ...origin, Cookie: browser.headers['set-cookie'].map(row => row.split(';')[0]).join('; ') };
  const context = browser.headers['x-moneymind-session-context'];
  const current = await call('/api/auth/csrf', { headers: cookie });
  const secure = { ...cookie, 'X-CSRF-Token': current.body.csrfToken };
  const manual = { currency: 'USD', mode: 'assumptions', horizon: '7d', manual: { startingBalance: '100.00', dailyIncome: '0', dailyExpense: '0' },
    scenarios: scenarios('PRIVATE_SIM_SENTINEL_926', []) };
  for (const prefix of ['/api', '/api/v1']) {
    const route = prefix + '/simulations';
    const docs = await call(prefix + '/openapi.json');
    assert.ok(docs.body.paths[route].post.responses[429]);
    assert.equal((await call(route, { body: manual, headers: cookie })).status, 403);
    assert.equal((await call(route, { body: manual, headers: secure })).status, 409);
    assert.equal((await call(route, { body: manual, headers: { ...secure, 'X-MoneyMind-Session-Context': 'stale' } })).status, 409);
    const bearerMissing = await call(route, { body, token: 'invalid.acceptance.token' });
    assert.equal(bearerMissing.status, 403);
    assert.equal(bearerMissing.headers['server-timing'], undefined);
    const authorized = await call(route, { body: manual, headers: { ...secure, 'X-MoneyMind-Session-Context': context } });
    assert.equal(authorized.status, 200);
    assert.equal(authorized.body.baseline.summary.closing, '100.00');
    assert.equal((await call(route, { body: { ...manual, ownerId: small.user.id }, token: quotaOwner.token })).status, 400);
  }
  const oversized = await call('/api/v1/simulations', {
    raw: JSON.stringify({ marker: 'x'.repeat(25 * 1024) }), token: quotaOwner.token
  });
  assert.equal(oversized.status, 413);
  assert.equal(oversized.headers['server-timing'], undefined);
  assert.equal((await call('/api/simulations?ownerId=1', { body: manual, token: quotaOwner.token })).status, 400);
  const malformed = await call('/api/simulations', { raw: '{"PRIVATE_SIM_SENTINEL_926":', token: quotaOwner.token });
  assert.equal(malformed.status, 400);
  assert.doesNotMatch(JSON.stringify(malformed.body), /PRIVATE_SIM_SENTINEL_926/);
  const foreignReference = await call('/api/v1/simulations', { token: heavy.token, body: { ...body,
    scenarios: scenarios('Foreign schedule', [{ id: 'wrong-owner', type: 'expenseChange', scope: 'schedule',
      scheduleId: foreignSchedule.id, start: dateAt(1), operation: 'pause' }])
  } });
  assert.equal(foreignReference.status, 404);
  assert.equal(foreignReference.body.code, 'SIMULATION_SCHEDULE_UNAVAILABLE');
  assert.ok(!JSON.stringify(foreignReference.body).includes(foreignSchedule.id));
  const elapsedMinute = Date.now() % 60000;
  if (elapsedMinute > 47_000) await pause(60_100 - elapsedMinute);
  const stats = { http: [], feature: [], baseline: [], simulation: [] };
  const rssStart = process.memoryUsage().rss;
  const rss = [];
  for (let index = 0; index < 5; index++) {
    await Promise.all([[heavy, 10012], [small, 112]].map(async ([owner, rows], side) => {
      const started = performance.now();
      const response = await call((index % 2 ? '/api/v1' : '/api') + '/simulations', { body, token: owner.token }, side);
      stats.http.push(performance.now() - started);
      assert.equal(response.status, 200);
      assert.equal(response.body.status, 'ready');
      assert.equal(response.body.source.quality.historicalRows, rows);
      assert.equal(response.body.baseline.path.length, windowLength());
      assert.equal(response.body.scenarios.length, 3);
      assert.ok(response.body.scenarios.every(row => row.summary.reconciled && row.closingDifference === '-11.00'));
      assert.equal(response.headers['cache-control'], 'no-store');
      for (const entry of response.headers['server-timing'].split(', ')) {
        const [field, value] = entry.split(';dur=');
        stats[field].push(Number(value));
      }
    }));
    rss.push(process.memoryUsage().rss);
  }
  let limited;
  for (let i = 0; i < 9; i++) {
    limited = await call((i % 2 ? '/api/v1' : '/api') + '/simulations', { body: manual, token: small.token }, i % 2);
    if (limited.status === 429) break;
    assert.equal(limited.status, 200);
  }
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers['retry-after']) > 0);
  const counter = await prisma.rateLimitCounter.findFirstOrThrow({ where: { policy: 'simulation-owner', ownerId: small.user.id } });
  assert.equal(counter.used, 8);
  let ipLimited;
  for (let index = 0; index <= 30; index++) {
    const alias = index % 2 ? '/api' : '/api/v1';
    ipLimited = await call(alias + '/simulations', { body: manual, token: 'invalid.acceptance.token' }, index % 2);
    if (ipLimited.status === 429) break;
    assert.equal(ipLimited.status, 403);
  }
  assert.equal(ipLimited.status, 429);
  assert.equal(ipLimited.headers['server-timing'], undefined);
  assert.equal((await prisma.rateLimitCounter.findFirstOrThrow({ where: { policy: 'simulation-ip' } })).used, 30);
  assert.doesNotMatch(events.join(''), /PRIVATE_SIM_SENTINEL_926/);
  t.diagnostic(JSON.stringify({ simulation: Object.fromEntries(Object.entries(stats).map(([name, values]) => [name, percentile(values)])),
    dayRows: windowLength(), scenarios: 3, concurrentOwners: 2, rows: [10012, 112],
    httpFixtureRssBefore: rssStart, httpFixtureRssMax: Math.max(...rss) }));
});

function windowLength() {
  const anniversary = new Date(now);
  const month = anniversary.getUTCMonth();
  anniversary.setUTCFullYear(anniversary.getUTCFullYear() + 1);
  if (anniversary.getUTCMonth() !== month) anniversary.setUTCDate(0);
  return Math.round((anniversary - now) / 86400000) + 1;
}
