import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { prisma } from '../shared/database/client.js';
import { add, serializeAmount, sum } from '../shared/finance/money.js';
import { formatDate, shiftDays } from '../shared/utils/date.js';
import { getPredictiveIntelligence } from '../modules/predictive/service.js';
import { readFeatures } from '../modules/predictive/features.js';
import { correctOpening, createAccount, createTransfer, postTransaction, reverseEvent, updateAccount } from '../modules/ledger/postingService.js';
import { processDue } from '../modules/recurrence/processor.js';
import { changeStatus, createSchedule, editSchedule } from '../modules/recurrence/scheduleService.js';
import { transactionData } from '../modules/transactions/transactionContract.js';
import { confirmLegacyCurrency, spendingByCurrency, summarizeTransactions } from '../modules/transactions/transactionReports.js';
import { getBalance } from '../modules/ledger/ledgerReads.js';
import { calendarDate } from '../shared/finance/calendar.js';
import { waitForServer } from './fixtures/serverReady.mjs';

const today = new Date();
const dateAt = offset => formatDate(shiftDays(today, offset));
const dbOnly = { skip: !process.env.DATABASE_URL, timeout: 40_000 };
const ownerFixture = () => prisma.user.create({ data: { name: 'Predictive fixture', email: randomUUID() + '@fixture.invalid' } });

function open(owner, name, amount, currency = 'USD') {
  return createAccount(owner, { name, type: 'CHECKING', openingBalance: amount, currency, openingDate: dateAt(-100) },
    randomUUID(), prisma);
}

async function post(owner, accountId, amount, offset, type = 'expense', currency = 'USD') {
  const data = transactionData({ date: dateAt(offset), currency, type, amount, category: type === 'income' ? 'Pay' : 'Food' });
  return (await postTransaction(prisma, owner, accountId, randomUUID(), randomUUID(), data)).result;
}

async function counts(owner) {
  return Promise.all(['transaction', 'financialAccount', 'ledgerEvent', 'ledgerRequest', 'recurringSchedule',
    'recurringOccurrence', 'budget'].map(model => prisma[model].count({ where: { userId: owner } })));
}

test('predictive snapshots retain exact canonical totals and charge future recurrences once without mutation', dbOnly, async () => {
  const [self, foreign] = await Promise.all([ownerFixture(), ownerFixture()]);
  const owner = self.id;
  const [checking, savings, foreignBank] = await Promise.all([
    open(owner, 'Checking fixture', '100.00'), open(owner, 'Savings fixture', '50.00'), open(foreign.id, 'Foreign marker', '923.17')
  ]);
  for (let pos = 0; pos < 9; pos++) await post(owner, checking.id, '10.10', -55 + 5 * pos);
  for (let pos = 0; pos < 5; pos++) await post(owner, checking.id, '100.00', -50 + 8 * pos, 'income');
  const voided = await post(owner, checking.id, '2.10', -19);
  await reverseEvent(owner, voided.postingId, { reason: 'Fixture correction' }, randomUUID(), false, prisma);
  await post(foreign.id, foreignBank.id, '243.71', -20);
  await createTransfer(owner, { sourceId: checking.id, destinationId: savings.id, amount: '11.05', currency: 'USD',
    date: dateAt(-12) }, randomUUID(), prisma);
  const legacy = await prisma.transaction.create({ data: { userId: owner, amount: '3.19', type: 'expense',
    category: 'Reconciled fixture', date: dateAt(-13), legacy: true } });
  await confirmLegacyCurrency(prisma, legacy.id, owner, { currency: 'USD' });
  await prisma.budget.create({ data: { userId: owner, category: 'Food', limit: '500.00' } });
  const schedule = options => createSchedule(owner, {
    name: 'Fixture schedule', accountId: checking.id, currency: 'USD', kind: 'expense', amount: '13.01', category: 'Utilities',
    ...options
  }, randomUUID(), prisma);
  const old = await schedule({ startDate: dateAt(-25), endDate: dateAt(-24), frequency: 'DAILY' });
  await processDue(owner, { scheduleId: old.id, limit: 3 }, randomUUID(), prisma);
  await schedule({ startDate: dateAt(1), frequency: 'WEEKLY' });
  await schedule({ startDate: dateAt(2), frequency: 'WEEKLY', kind: 'income', amount: '19.20' });
  const before = await counts(owner);
  const options = { horizon: '7d', currency: 'USD', asOf: dateAt(0) };
  const extracted = await readFeatures(prisma, owner, options, dateAt(7));
  assert.equal(extracted.balance, 53308n);
  assert.equal(extracted.daily.reduce((total, row) => total + row.trackedExpense, 0n), 9090n);
  assert.equal(extracted.daily.reduce((total, row) => total + row.expense, 0n), 12011n);
  assert.equal(extracted.daily.reduce((total, row) => total + row.income, 0n), 50000n);
  const forecast = await getPredictiveIntelligence(owner, options, { now: today });
  assert.equal(forecast.expense.status, 'ready');
  assert.equal(forecast.cash.status, 'partial');
  assert.equal(forecast.cash.asOfBalance, '533.08');
  assert.deepEqual([forecast.obligations.income, forecast.obligations.expense], ['19.20', '13.01']);
  assert.equal(forecast.cash.daily.filter(row => row.confirmedExpense !== '0.00').length, 1);
  assert.equal(forecast.cash.daily.filter(row => row.confirmedIncome !== '0.00').length, 1);
  assert.equal(forecast.cash.estimatedClosingBalance, serializeAmount(add(forecast.cash.asOfBalance,
    sum(forecast.cash.daily.map(row => row.estimatedNet))), 'USD'));
  assert.deepEqual(await counts(owner), before);
  assert.ok(!JSON.stringify(forecast).includes('Foreign marker'));
  const empty = await getPredictiveIntelligence(owner, { ...options, currency: 'JPY' }, { now: today });
  assert.equal(empty.expense.reason, 'no_history');
  assert.equal(empty.history.daily.every(row => row.expense === null), true);
  const newOwner = (await ownerFixture()).id;
  for (const currency of ['INR', 'USD', 'EUR', 'JPY']) {
    const cold = await getPredictiveIntelligence(newOwner, { ...options, currency }, { now: today });
    assert.equal(cold.expense.reason, 'no_history');
    assert.equal(cold.anomalies.reason, 'insufficient_anomaly_history');
  }
  assert.equal(forecast.expense.categories.find(row => row.category === 'Reconciled fixture').reason,
    'insufficient_category_history');
  assert.equal(forecast.expense.categories.find(row => row.category === 'Food').status, 'ready');
  const past = await getPredictiveIntelligence(owner, { ...options, asOf: dateAt(-1) }, { now: today });
  assert.equal(past.reason, 'historical_snapshot_unavailable');
  assert.equal(past.history, undefined);

  const future = dateAt(3);
  await prisma.transaction.create({ data: { userId: owner, amount: '123.45', type: 'expense', category: 'Future fixture',
    currency: 'USD', kind: 'expense', date: future, financialDate: new Date(future) } });
  const afterFuture = await getPredictiveIntelligence(owner, options, { now: today });
  assert.deepEqual({ ...afterFuture, dataCutoffAt: forecast.dataCutoffAt }, forecast);

  await prisma.transaction.create({ data: { userId: owner, amount: '7.00', type: 'expense',
    category: 'Unresolved fixture', date: 'unresolved', legacy: true } });
  const unresolved = await getPredictiveIntelligence(owner, options, { now: today });
  assert.equal(unresolved.expense.reason, 'incomplete_records');
  assert.equal(unresolved.source.unresolved, 1);
});

test('independent feature totals match canonical reports and archived journal balances in every currency', dbOnly, async () => {
  const { id: owner } = await ownerFixture();
  for (const currency of ['INR', 'USD', 'EUR', 'JPY']) {
    const jpy = currency === 'JPY';
    const account = await open(owner, currency + ' fixture', jpy ? '87' : '87.13', currency);
    await correctOpening(owner, account.id, { openingBalance: jpy ? '100' : '100.01', reason: 'Synthetic correction' },
      randomUUID(), prisma);
    await post(owner, account.id, jpy ? '19' : '19.43', -34, 'income', currency);
    await post(owner, account.id, jpy ? '6' : '6.19', -29, 'expense', currency);
    await post(owner, undefined, jpy ? '3' : '3.02', -4, 'expense', currency);
    await updateAccount(owner, account.id, { archived: true }, prisma);
    const options = { currency, horizon: '7d', asOf: dateAt(0) };
    const result = await getPredictiveIntelligence(owner, options);
    const history = result.history;
    const exact = history.daily.find(row => row.date === dateAt(-29));
    assert.equal(exact.expense, jpy ? '6' : '6.19');
    assert.equal(exact.weekday, calendarDate(dateAt(-29)).getUTCDay());
    assert.equal(exact.count, 1);
    assert.equal(history.daily.find(row => row.date === dateAt(-33)).expense, jpy ? '0' : '0.00');
    assert.equal(history.daily.find(row => row.date === dateAt(-35)).expense, null);
    const bucketDates = ['weekly', 'monthly'];
    for (const name of bucketDates) {
      for (const bucket of history[name].filter(row => row.count > 0)) {
        const start = calendarDate(bucket.start);
        const end = name === 'weekly' ? shiftDays(start, 6) : new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
        const from = bucket.start;
        const to = [formatDate(end), dateAt(-1)].sort()[0];
        const report = (await summarizeTransactions(prisma, owner, { from, to }, { currency })).totals[0];
        assert.deepEqual([bucket.income, bucket.expense, bucket.net, bucket.count],
          [report.income, report.expenses, report.netCashFlow, report.count]);
      }
    }
    const categories = await spendingByCurrency(prisma, owner, { from: dateAt(-50), to: dateAt(-1), limit: 10 }, [currency]);
    assert.deepEqual(history.categories, categories.rows.map(row => ({ category: row.category, count: row.count, expense: row.amount })));
    for (const offset of [-30, -29, 0]) {
      const balance = await getBalance(owner, account.id, { asOf: dateAt(offset) });
      assert.equal(history.balances.find(row => row.date === dateAt(offset)).balance, balance.balance);
    }
    assert.equal(result.source.unassigned, 1);
    assert.equal(result.expense.reason, 'sparse_activity');
  }
});

test('independent recurrence snapshot uses current edits, same-date flows and overdue disclosure with no writes', dbOnly, async () => {
  const { id: owner } = await ownerFixture();
  const [bank, archival] = await Promise.all([open(owner, 'Owned bills', '1000.00'), open(owner, 'Archived bills', '100.00')]);
  for (let i = 0; i < 8; i++) {
    await post(owner, bank.id, '10.00', -64 + i * 7);
    if (i % 2 === 0) await post(owner, bank.id, '40.00', -63 + i * 7, 'income');
  }
  const create = (name, extra) => createSchedule(owner, {
    name, accountId: bank.id, currency: 'USD', category: 'Bills', kind: 'expense',
    frequency: 'YEARLY', amount: '9.12', startDate: dateAt(2), ...extra
  }, randomUUID(), prisma);
  const edited = await create('Edited bill', {});
  await editSchedule(owner, edited.id, { version: edited.version, amount: '8.31' }, randomUUID(), prisma);
  await create('Same day extra', { amount: '2.29', endDate: dateAt(2) });
  await create('Same day income', { kind: 'income', amount: '5.10' });
  const paused = await create('Paused bill', { amount: '90.20' });
  await changeStatus(owner, paused.id, 'pause', { version: paused.version }, randomUUID(), prisma);
  const ended = await create('Ended bill', { amount: '91.20' });
  await changeStatus(owner, ended.id, 'end', { version: ended.version, reason: 'Synthetic end', forfeitBacklog: true }, randomUUID(), prisma);
  await create('Archived bill', { accountId: archival.id, amount: '92.20' });
  await updateAccount(owner, archival.id, { archived: true }, prisma);
  await create('Overdue separately', { startDate: dateAt(-1), endDate: dateAt(1), frequency: 'DAILY', amount: '3.55' });
  const before = await counts(owner);
  const forecast = await getPredictiveIntelligence(owner, { currency: 'USD', horizon: '7d' }, { now: today });
  assert.deepEqual(forecast.obligations.overdue.map(row => [row.name, row.amount]), [['Overdue separately', '3.55']]);
  assert.equal(forecast.obligations.archivedSchedules, 1);
  assert.equal(forecast.cash.status, 'partial');
  assert.deepEqual(forecast.cash.daily.filter(row => row.confirmedExpense !== '0.00')
    .map(row => [row.date, row.confirmedExpense, row.confirmedIncome]), [
    [dateAt(1), '3.55', '0.00'], [dateAt(2), '10.60', '5.10']
  ]);
  assert.deepEqual(await counts(owner), before);
});

function request(socket, path, { token, body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath: socket, path, method: body ? 'POST' : 'GET', headers: {
      ...(body && { 'Content-Type': 'application/json' }), ...(token && { Authorization: 'Bearer ' + token }), ...headers
    } }, res => {
      let raw = '';
      res.setEncoding('utf8').on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(raw) }); } catch (error) { reject(error); }
      });
    });
    req.on('error', reject);
    req.setTimeout(7000, () => req.destroy(new Error('Predictive request timed out')));
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

function metric(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const pick = percentile => Number(sorted[Math.ceil(percentile * sorted.length) - 1].toFixed(1));
  return { samples: sorted.length, p50: pick(.5), p95: pick(.95) };
}

test('predictive API scopes both prefixes, proves browser context and benchmarks concurrent synthetic requests', dbOnly, async t => {
  const dir = await mkdtemp('/tmp/mm-p4-');
  const socket = dir + '/api.sock';
  const child = spawn(process.execPath, ['--import', './src/tests/fixtures/coverageOnExit.mjs', 'src/bootstrap.js'], {
    env: { PATH: process.env.PATH, NODE_ENV: 'development', DATABASE_URL: process.env.DATABASE_URL,
      PORT: socket, AUTH_ACCESS_TOKEN_KEY: randomBytes(32).toString('hex'), MONEYMIND_SKIP_ENV_FILE: '1',
      ...(process.env.NODE_V8_COVERAGE && { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE }) },
    stdio: ['ignore', 'pipe', 'ignore']
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child, 'exit');
      child.kill();
      await exit;
    }
    await rm(dir, { force: true, recursive: true });
    await prisma.$disconnect();
  });
  await waitForServer(child, t.signal);
  child.stdout.resume();
  const call = (path, options) => request(socket, path, options);
  const signup = () => ({ name: 'Synthetic predictive HTTP', email: randomUUID() + '@fixture.invalid', password: randomUUID() });
  const bearer = async () => {
    const result = await call('/api/signup', { headers: { 'X-MoneyMind-Client': 'bearer' }, body: signup() });
    assert.equal(result.status, 201);
    return result.body;
  };
  const [heavy, small] = [await bearer(), await bearer()];
  const records = (owner, rows, amount) => Array.from({ length: rows }, (_, index) => {
    const date = dateAt(-1 - index % 100);
    return { userId: owner.user.id, amount, type: 'expense', kind: 'expense', currency: 'EUR',
      category: 'Fixture ' + index % 4, date, financialDate: new Date(date) };
  });
  await prisma.transaction.createMany({ data: records(heavy, 10_000, '2.22') });
  await prisma.transaction.createMany({ data: records(small, 100, '8.81') });
  for (const prefix of ['/api', '/api/v1']) {
    const doc = await call(prefix + '/openapi.json');
    assert.ok(doc.body.paths[prefix + '/predictive'].get.responses[429]);
  }
  const headers = { Origin: 'http://localhost:5173' };
  const csrf = await call('/api/auth/csrf?intent=entry', { headers });
  const browser = await call('/api/signup', { headers: { ...headers, Cookie: csrf.headers['set-cookie'][0].split(';')[0],
    'X-CSRF-Token': csrf.body.csrfToken }, body: signup() });
  assert.equal(browser.status, 201);
  const cookie = { ...headers, Cookie: browser.headers['set-cookie'].map(value => value.split(';')[0]).join('; ') };
  const contextHeader = 'X-MoneyMind-Session-Context';
  const context = browser.headers[contextHeader.toLowerCase()];
  for (const prefix of ['/api', '/api/v1']) {
    assert.equal((await call(prefix + '/predictive')).status, 401);
    assert.equal((await call(prefix + '/predictive', { headers: cookie })).status, 409);
    assert.equal((await call(prefix + '/predictive', { headers: { ...cookie, [contextHeader]: 'stale' } })).status, 409);
    const cold = await call(prefix + '/predictive', { headers: { ...cookie, [contextHeader]: context } });
    assert.equal(cold.status, 200);
    assert.equal(cold.body.expense.reason, 'no_history');
    const validContext = { headers: { ...cookie, [contextHeader]: context } };
    const past = await call(prefix + '/predictive?asOf=' + dateAt(-5), validContext);
    assert.equal(past.status, 200);
    assert.deepEqual([past.body.reason, past.body.history], ['historical_snapshot_unavailable', undefined]);
    const input = prefix === '/api' ? '?horizon=forever' : '?currency=EUR&currency=JPY';
    const invalid = await call(prefix + '/predictive' + input, validContext);
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.code, 'INVALID_PREDICTIVE_INPUT');
  }
  const elapsedMinute = Date.now() % 60_000;
  if (elapsedMinute > 50_000) await delay(60_100 - elapsedMinute);
  const durations = { http: [], feature: [], model: [], projection: [], cold: [] };
  const warm = async (prefix, owner, rows, expense) => {
    const started = performance.now();
    const result = await call(prefix + '/predictive?currency=EUR&horizon=7d', { token: owner.token });
    durations.http.push(performance.now() - started);
    assert.equal(result.status, 200);
    assert.equal(result.headers['cache-control'], 'no-store');
    assert.equal(result.body.source.rows, rows);
    assert.equal(result.body.history.daily.at(-1).expense, expense);
    for (const element of result.headers['server-timing'].split(', ')) {
      const [name, value] = element.split(';dur=');
      durations[name].push(Number(value));
    }
  };
  const rssBefore = process.memoryUsage().rss;
  const local = [];
  for (let round = 0; round < 6; round++) {
    await Promise.all([
      warm(round % 2 ? '/api/v1' : '/api', heavy, 10_000, '222.00'),
      warm(round % 2 ? '/api' : '/api/v1', small, 100, '8.81')
    ]);
    if (round < 3) {
      const result = await getPredictiveIntelligence(heavy.user.id, { currency: 'EUR', horizon: '30d' }, { now: today });
      assert.equal(result.source.rows, 10_000);
      local.push(process.memoryUsage().rss);
    }
  }
  for (let round = 0; round < 4; round++) {
    const started = performance.now();
    const result = await call('/api/predictive?currency=JPY', { token: small.token });
    durations.cold.push(performance.now() - started);
    if (result.status === 429) {
      assert.ok(Number(result.headers['retry-after']) > 0);
      assert.equal(result.body.code, 'RATE_LIMITED');
      break;
    }
    assert.equal(result.status, 200);
    assert.equal(result.body.expense.reason, 'no_history');
  }
  const counter = await prisma.rateLimitCounter.findFirstOrThrow({ where: { ownerId: small.user.id, policy: 'predictive-owner' } });
  assert.equal(counter.used, 8);
  assert.equal((await call('/api/v1/predictive?ownerId=' + small.user.id, { token: heavy.token })).status, 400);
  await prisma.transaction.createMany({ data: records(heavy, 2001, '2.22') });
  const oversized = await call('/api/predictive?currency=EUR', { token: heavy.token });
  assert.equal(oversized.status, 200);
  assert.deepEqual([oversized.body.status, oversized.body.reason, oversized.body.history], ['unavailable', 'source_limit', undefined]);
  t.diagnostic(JSON.stringify({ predictive: Object.fromEntries(Object.entries(durations).map(([key, values]) => [key, metric(values)])),
    concurrentOwners: 2, maxRows: 10000, inProcessRssBytesBefore: rssBefore, inProcessRssBytesMax: Math.max(...local) }));
});
