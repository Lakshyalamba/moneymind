import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import test from 'node:test';
import { PrismaClient } from '@prisma/client';
import { calendarDate } from '../shared/finance/calendar.js';
import { getBalance } from '../modules/ledger/ledgerReads.js';
import { createAccount, ledgerDb, reverseEvent, updateAccount } from '../modules/ledger/postingService.js';
import { waitForServer as readiness } from './fixtures/serverReady.mjs';
import { occurrenceHistory, subscriptionTotals } from '../modules/recurrence/reads.js';
import { createSchedule, changeStatus, editSchedule } from '../modules/recurrence/scheduleService.js';
import { processDue } from '../modules/recurrence/processor.js';
import { fetchAnalyticsData } from '../modules/analytics/analyticsService.js';
import { aggregateFinancialContext } from '../modules/ai/aiService.js';
import { fetchBudgetsWithForecast } from '../modules/budgets/budgetsService.js';
import { summarizeTransactions } from '../modules/transactions/transactionReports.js';

const origin = 'http://localhost:5173';
const now = new Date().toISOString().slice(0, 10);
const firstDate = '2024-01-31';
const config = (account, overrides) => ({
  name: 'Fixture schedule', accountId: account.id, currency: account.currency,
  category: 'Fixtures', amount: '1.10', kind: 'expense', frequency: 'MONTHLY', startDate: firstDate, ...overrides
});

function http(socketPath, path, { method = 'GET', headers = {}, body, discard = false } = {}) {
  return new Promise((resolve, reject) => {
    const input = body === undefined ? undefined : JSON.stringify(body);
    const req = request({ socketPath, path, method,
      headers: { Origin: origin, ...headers, ...(input && {
        'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(input)
      }) }
    }, res => {
      if (discard) { res.destroy(); return resolve({ status: res.statusCode }); }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, headers: res.headers, data: JSON.parse(body) }); }
        catch (error) { reject(error); }
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('Local recurrence request timed out')));
    req.end(input);
  });
}

function interruptAfter(db, model, method, error, call = 1) {
  return {
    $transaction: (work, options) => db.$transaction(tx => {
      let seen = 0;
      return work(new Proxy(tx, {
        get(target, member) {
          const delegate = Reflect.get(target, member);
          if (member !== model) return typeof delegate === 'function' ? delegate.bind(target) : delegate;
          return new Proxy(delegate, { get(service, operation) {
            const callable = Reflect.get(service, operation);
            if (operation !== method) return typeof callable === 'function' ? callable.bind(service) : callable;
            return async (...args) => {
              const result = await callable.apply(service, args);
              if (++seen === call) throw error;
              return result;
            };
          } });
        }
      }));
    }, options)
  };
}

test('durable owner-scoped recurrence through PostgreSQL and the real API', {
  skip: !process.env.DATABASE_URL, timeout: 45000
}, async t => {
  const db = new PrismaClient();
  const dir = await mkdtemp('/tmp/mm-recurrence-');
  const signingKey = randomBytes(32).toString('hex');
  let server;
  let socket;
  let counter = 0;
  async function stop() {
    if (server?.exitCode === null && server.signalCode === null) {
      const exit = once(server, 'exit');
      server.kill();
      await exit;
    }
  }
  async function start() {
    socket = dir + '/run-' + ++counter + '.sock';
    server = spawn(process.execPath, ['--import', './src/tests/fixtures/coverageOnExit.mjs', 'src/bootstrap.js'], {
      env: { PATH: process.env.PATH, FRONTEND_URL: origin, NODE_ENV: 'development', PORT: socket,
        DATABASE_URL: process.env.DATABASE_URL, AUTH_ACCESS_TOKEN_KEY: signingKey, MONEYMIND_SKIP_ENV_FILE: '1',
        ...(process.env.NODE_V8_COVERAGE && { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE }) },
      stdio: ['ignore','pipe','ignore']
    });
    await readiness(server, socket, t.signal);
  }
  t.after(async () => {
    await stop();
    await db.$disconnect();
    await ledgerDb.$disconnect();
    await rm(dir, { recursive: true, force: true });
  });
  await start();

  async function owner() {
    const entry = await http(socket, '/api/auth/csrf?intent=entry');
    const signup = await http(socket, '/api/signup', { method: 'POST',
      body: { name: 'Recurring fixture', email: randomUUID()+'@fixture.invalid', password: randomUUID() },
      headers: { Cookie: entry.headers['set-cookie'][0].split(';')[0], 'X-CSRF-Token': entry.data.csrfToken }
    });
    assert.equal(signup.status, 201);
    const cookies = signup.headers['set-cookie'].map(row => row.split(';')[0]).join('; ');
    const session = signup.headers['x-moneymind-session-context'];
    const get = (path, headers) => http(socket, path, { headers: { Cookie: cookies, 'X-MoneyMind-Session-Context': session, ...headers } });
    const csrf = (await get('/api/auth/csrf')).data.csrfToken;
    const userId = (await get('/api/profile')).data.user.id;
    const send = (path, body, options = {}) => http(socket, path, {
      method: options.method ?? 'POST', body, discard: options.discard,
      headers: { Cookie: cookies, 'X-MoneyMind-Session-Context': session, 'X-CSRF-Token': csrf,
        'Idempotency-Key': options.key ?? randomUUID(), ...options.headers }
    });
    return { userId, get, send, session };
  }
  const a = await owner();
  const b = await owner();
  const account = (userId, currency, openingBalance = '0') => createAccount(userId, {
    name: 'Recurrence test account', type: 'CHECKING', currency, openingDate: '2023-12-31', openingBalance
  }, randomUUID(), db);
  const [checking, foreign, usd, yen] = await Promise.all([
    account(a.userId, 'INR', '10'), account(b.userId, 'INR'), account(a.userId, 'USD'), account(a.userId, 'JPY')
  ]);
  const create = (account, overrides) => createSchedule(a.userId, config(account, overrides), randomUUID(), db);
  const run = (schedule, limit, key = randomUUID(), database = db) =>
    processDue(a.userId, { scheduleId: schedule.id, limit }, key, database);

  await t.test('posting uses anchored historical dates, exact balances and bounded catch-up', async () => {
    const salary = await create(checking, { amount: '10.20', kind: 'income', endDate: '2024-04-30' });
    assert.deepEqual((await summarizeTransactions(db, a.userId, {})).totals, []);
    const preview = await a.get('/api/v1/recurring/upcoming');
    assert.deepEqual(preview.data.items[0].dates.map(row => row.scheduledDate), ['2024-01-31','2024-02-29','2024-03-31','2024-04-30']);
    const key = randomUUID();
    const first = await a.send('/api/v1/recurring/process', { scheduleId: salary.id, limit: 2 }, { key });
    assert.equal(first.status, 200, JSON.stringify(first.data));
    assert.equal(first.data.backlog, true);
    assert.deepEqual(first.data.posted.map(row => row.scheduledDate), ['2024-01-31','2024-02-29']);
    await stop();
    await start();
    assert.deepEqual((await a.send('/api/recurring/process', { scheduleId: salary.id, limit: 2 }, { key })).data, first.data);
    assert.equal((await a.send('/api/recurring/process', { scheduleId: salary.id, limit: 1 }, { key })).status, 409);
    const nextKey = randomUUID();
    assert.equal((await a.send('/api/recurring/process', { scheduleId: salary.id }, { key: nextKey, discard: true })).status, 200);
    const retry = await a.send('/api/recurring/process', { scheduleId: salary.id }, { key: nextKey });
    assert.deepEqual(retry.data.posted.map(row => row.scheduledDate), ['2024-03-31','2024-04-30']);
    assert.equal((await run(salary)).posted.length, 0);
    assert.equal((await a.get('/api/recurring/' + salary.id)).data.status, 'ENDED');
    assert.equal(await db.recurringOccurrence.count({ where: { scheduleId: salary.id } }), 4);
    assert.equal((await getBalance(a.userId, checking.id, { asOf: '2024-02-28' })).balance, '20.20');
    assert.equal((await getBalance(a.userId, checking.id, { asOf: '2024-02-29' })).balance, '30.40');
    const expense = await create(checking, { amount: '55.01', endDate: firstDate });
    assert.equal((await run(expense)).posted.length, 1);
    const totals = await summarizeTransactions(db, a.userId, {});
    assert.deepEqual(totals.totals, [{ currency: 'INR', income: '40.80', expenses: '55.01', netCashFlow: '-14.21', count: 5 }]);
    assert.equal((await getBalance(a.userId, checking.id, {})).balance, '-4.21');
    const exported = await a.get('/api/transactions/export?format=json');
    assert.equal(exported.data.length, 5);
    assert.ok(exported.data.every(row => row.postingStatus === 'posted'));
  });

  await t.test('concurrent processors reserve one occurrence; failed writes leave no financial trace', async () => {
    const schedule = await create(checking, { endDate: firstDate });
    const operations = await Promise.all(Array.from({ length: 5 }, () => run(schedule)));
    assert.equal(operations.flatMap(row => row.posted).length, 1);
    const linked = await db.recurringOccurrence.findFirstOrThrow({ where: { scheduleId: schedule.id } });
    assert.ok(linked.postingId && linked.transactionId && linked.processedAt);
    await assert.rejects(db.recurringOccurrence.create({ data: {
      scheduleId: schedule.id, userId: a.userId, dueDate: linked.dueDate, currency: 'INR'
    } }), { code: 'P2002' });

    for (const [model, method] of [
      ['recurringOccurrence','create'], ['transaction','create'], ['ledgerEvent','create'], ['recurringOccurrence','update']
    ]) {
      const candidate = await create(checking, { endDate: firstDate });
      const token = randomUUID();
      const injected = new Error('Controlled interruption after ' + model + '.' + method);
      const failing = interruptAfter(db, model, method, injected);
      const before = await db.transaction.count({ where: { userId: a.userId } });
      const journal = await db.ledgerEvent.count({ where: { userId: a.userId } });
      await assert.rejects(run(candidate, 1, token, failing), error => error === injected);
      assert.equal(await db.recurringOccurrence.count({ where: { scheduleId: candidate.id } }), 0);
      assert.equal(await db.transaction.count({ where: { userId: a.userId } }), before);
      assert.equal(await db.ledgerEvent.count({ where: { userId: a.userId } }), journal);
      assert.equal(await db.ledgerRequest.count({ where: { userId: a.userId, key: token } }), 0);
      assert.equal((await db.recurringSchedule.findUniqueOrThrow({ where: { id: candidate.id } })).nextDue.toISOString().slice(0,10), firstDate);
      assert.equal((await run(candidate, 1, token)).posted.length, 1);
    }
  });

  await t.test('pause retains missed dates, revisions cannot regenerate history, and archive failure is recoverable', async () => {
    const schedule = await create(checking, { frequency: 'DAILY', endDate: '2024-02-03' });
    const paused = await changeStatus(a.userId, schedule.id, 'pause', { version: schedule.version }, randomUUID(), db);
    await assert.rejects(run(schedule), { code: 'SCHEDULE_PAUSED' });
    await assert.rejects(editSchedule(a.userId,schedule.id,{ version: paused.version, amount: '3' },randomUUID(),db),
      { code: 'SCHEDULE_HAS_BACKLOG' });
    await changeStatus(a.userId, schedule.id, 'resume', { version: paused.version }, randomUUID(), db);
    const settled = await Promise.allSettled([
      run(schedule, 2), updateAccount(a.userId, checking.id, { archived: true }, db)
    ]);
    assert.equal(settled[1].status, 'fulfilled');
    const result = settled[0];
    if (result.status === 'fulfilled') assert.equal(result.value.posted.length, 2);
    else assert.equal(result.reason.code, 'ACCOUNT_ARCHIVED');
    const retryKey = randomUUID();
    await assert.rejects(run(schedule, 5, retryKey), { code: 'ACCOUNT_ARCHIVED' });
    const current = (await a.get('/api/recurring/' + schedule.id)).data;
    assert.ok(current.backlog);
    const replacement = await account(a.userId, 'INR');
    const repaired = await editSchedule(a.userId, schedule.id, {
      version: current.version, accountId: replacement.id, repairAccount: true
    }, randomUUID(), db);
    assert.equal(repaired.nextDue, current.nextDue);
    await run(schedule, 5, retryKey);
    const dates = (await occurrenceHistory(a.userId, schedule.id, {})).items.map(row => row.scheduledDate).reverse();
    assert.deepEqual(dates, ['2024-01-31','2024-02-01','2024-02-02','2024-02-03']);
    await updateAccount(a.userId, checking.id, { archived: false }, db);
    const editable = await create(checking, { startDate: now });
    const [processor, editor] = await Promise.allSettled([
      run(editable, 1), editSchedule(a.userId, editable.id, { version: editable.version, amount: '3' },randomUUID(),db)
    ]);
    assert.equal(processor.status, 'fulfilled');
    assert.ok(['SCHEDULE_CHANGED','SCHEDULE_HAS_BACKLOG'].includes(editor.reason.code));
    const newDate = new Date(calendarDate(now).getTime()+86_400_000).toISOString().slice(0,10);
    const latest = (await a.get('/api/recurring/' + editable.id)).data;
    const changed = await editSchedule(a.userId, editable.id, {
      version: latest.version, frequency: 'WEEKLY', anchorDate: newDate, amount: '3'
    }, randomUUID(), db);
    assert.equal(changed.nextDue, newDate);
    assert.equal((await run(editable)).posted.length, 0);
    assert.equal((await occurrenceHistory(a.userId, editable.id, {})).items[0].amount, '1.10');
    await changeStatus(a.userId, editable.id, 'end', { version: changed.version, reason: 'Cancelled', forfeitBacklog: false },randomUUID(),db);
    assert.equal((await run(editable)).posted.length, 0);
  });

  await t.test('read-only outlook stays separate from posted budget, analytics and advisor cash flow', async () => {
    const future = new Date(calendarDate(now).getTime() + 86_400_000).toISOString().slice(0,10);
    const scopedAccount = await account(b.userId,'INR');
    const schedule = await createSchedule(b.userId, config(scopedAccount, { name: 'Scheduled Food', category: 'Food', startDate: now, endDate: now }), randomUUID(), db);
    await createSchedule(b.userId, config(scopedAccount, { name: 'Upcoming Food', category: 'Food', startDate: future, endDate: future, amount: '9.00' }), randomUUID(), db);
    await db.budget.create({ data: { userId: b.userId, category: 'Food', limit: '25.00' } });
    const before = await db.transaction.count({ where: { userId: b.userId } });
    for (const path of ['/recurring','/recurring/upcoming','/recurring/subscription-totals','/recurring/' + schedule.id,
      '/recurring/' + schedule.id + '/occurrences','/notifications','/analytics']) {
      assert.equal((await b.get('/api' + path)).status, 200);
    }
    assert.equal(await db.transaction.count({ where: { userId: b.userId } }), before);
    assert.equal((await fetchBudgetsWithForecast(b.userId)).find(row => row.category === 'Food').spent, '0.00');
    const key = randomUUID();
    const same = await Promise.all(Array.from({ length: 4 }, () => processDue(b.userId,{ scheduleId: schedule.id, limit: 1 },key,db)));
    assert.deepEqual(same.flatMap(row => row.posted.map(item => item.transactionId)),
      Array(4).fill(same[0].posted[0].transactionId));
    assert.equal(await db.recurringOccurrence.count({ where: { scheduleId: schedule.id } }), 1);
    assert.equal((await fetchBudgetsWithForecast(b.userId)).find(row => row.category === 'Food').spent, '1.10');
    const dashboard = await fetchAnalyticsData(b.userId, { period: 'custom', startDate: now, endDate: now });
    assert.equal(dashboard.breakdowns.recurringExpenses, '1.10');
    const advisor = await aggregateFinancialContext(b.userId);
    assert.ok(advisor.recurringTransactions.some(row => row.name === 'Upcoming Food' && row.expectedAmount === '9.00'));
    assert.equal(await db.transaction.count({ where: { userId: b.userId } }), before + 1);
  });

  await t.test('catch-up exhausts more than five dates and never keeps a partially completed batch', async () => {
    const client = await owner();
    const eur = await account(client.userId, 'EUR');
    const schedule = await createSchedule(client.userId, config(eur, {
      frequency: 'DAILY', amount: '0.10', endDate: '2024-02-09'
    }), randomUUID(), db);
    const input = { scheduleId: schedule.id };
    const token = randomUUID();
    assert.equal((await client.send('/api/recurring/process', { ...input, limit: 6 })).status, 400);
    const first = await processDue(client.userId, input, token, db);
    assert.deepEqual(first.posted.map(row => row.scheduledDate), ['2024-01-31','2024-02-01','2024-02-02']);
    assert.equal(first.backlog, true);
    const interruption = new Error('Controlled interruption after the second journal event');
    const failureKey = randomUUID();
    const max = { ...input, limit: 5 };
    await assert.rejects(processDue(client.userId, max, failureKey, interruptAfter(db,'ledgerEvent','create',interruption,2)),
      error => error === interruption);
    assert.equal(await db.recurringOccurrence.count({ where: { scheduleId: schedule.id } }), 3);
    assert.equal(await db.transaction.count({ where: { userId: client.userId } }), 3);
    assert.equal((await getBalance(client.userId, eur.id, {})).balance, '-0.30');
    assert.equal((await client.get('/api/recurring/' + schedule.id)).data.nextDue, '2024-02-03');
    assert.equal(await db.ledgerRequest.count({ where: { userId: client.userId, key: failureKey } }), 0);
    assert.deepEqual(await processDue(client.userId, input, token, db), first);
    const batch = await processDue(client.userId, max, failureKey, db);
    assert.equal(batch.posted.length, 5);
    assert.equal(batch.nextDue, '2024-02-08');
    assert.equal(batch.backlog, true);
    const end = await processDue(client.userId, max, randomUUID(), db);
    assert.deepEqual(end.posted.map(row => row.scheduledDate), ['2024-02-08','2024-02-09']);
    assert.equal(end.backlog, false);
    const history = (await occurrenceHistory(client.userId, schedule.id, {})).items.slice().reverse();
    assert.deepEqual(history.map(row => row.scheduledDate), [...first.posted,...batch.posted,...end.posted].map(row => row.scheduledDate));
    assert.equal(new Set(history.map(row => row.transactionId)).size, 10);
    assert.equal((await getBalance(client.userId, eur.id, {})).balance, '-1.00');
    assert.deepEqual(await processDue(client.userId, input, token, db), first);
  });

  await t.test('pause races with posting, ordinary ledger activity shares account locks, and ending records forfeiture', async () => {
    const client = await owner();
    const credit = await account(client.userId, 'INR', '1');
    const schedule = await createSchedule(client.userId, config(credit, {
      kind: 'expense', amount: '0.25', frequency: 'DAILY', endDate: '2024-02-04'
    }), randomUUID(), db);
    const [processed, paused, ordinary] = await Promise.allSettled([
      processDue(client.userId, { scheduleId: schedule.id, limit: 1 }, randomUUID(), db),
      changeStatus(client.userId, schedule.id, 'pause', { version: schedule.version }, randomUUID(), db),
      client.send('/api/transactions', { type: 'income', currency: 'INR', date: firstDate,
        amount: '0.20', category: 'Ordinary', accountId: credit.id })
    ]);
    assert.equal(ordinary.value.status, 201);
    const winner = (await client.get('/api/recurring/' + schedule.id)).data;
    if (paused.status === 'fulfilled') {
      assert.equal(processed.reason.code, 'SCHEDULE_PAUSED');
      assert.equal(winner.nextDue, firstDate);
      assert.equal((await getBalance(client.userId, credit.id, {})).balance, '1.20');
    } else {
      assert.equal(paused.reason.code, 'SCHEDULE_CHANGED');
      assert.equal(processed.value.posted.length, 1);
      assert.equal((await getBalance(client.userId, credit.id, {})).balance, '0.95');
    }
    await assert.rejects(changeStatus(client.userId, schedule.id, 'end', {
      version: winner.version, reason: 'Stop recurring activity', forfeitBacklog: false
    }, randomUUID(), db), { code: 'SCHEDULE_HAS_BACKLOG' });
    const ended = await changeStatus(client.userId, schedule.id, 'end', {
      version: winner.version, reason: 'Stop recurring activity', forfeitBacklog: true
    }, randomUUID(), db);
    assert.equal(ended.unprocessedFrom, winner.nextDue);
    assert.equal(ended.endReason, 'Stop recurring activity');
    assert.equal((await processDue(client.userId, { scheduleId: schedule.id }, randomUUID(), db)).posted.length, 0);
  });

  await t.test('subscription outlook includes future dates behind backlog without treating arrears as future bills', async () => {
    const client = await owner();
    const [euro, jpy] = await Promise.all([account(client.userId, 'EUR'), account(client.userId, 'JPY')]);
    const cutoff = calendarDate(now);
    const offset = days => new Date(cutoff.getTime() + days * 86_400_000).toISOString().slice(0,10);
    const sub = (bank, fields) => createSchedule(client.userId, config(bank, { subscription: true, ...fields }), randomUUID(), db);
    const daily = await sub(euro, { amount: '0.12', frequency: 'DAILY', startDate: offset(-7) });
    await sub(euro, { amount: '1.20', frequency: 'WEEKLY', startDate: offset(2) });
    await sub(euro, { amount: '10', frequency: 'MONTHLY', startDate: offset(-2) });
    await sub(euro, { amount: '120', frequency: 'YEARLY', startDate: offset(3) });
    await sub(euro, { amount: '90', frequency: 'DAILY', startDate: offset(-4), endDate: now });
    const paused = await sub(euro, { amount: '99', startDate: offset(1) });
    await changeStatus(client.userId, paused.id, 'pause', { version: paused.version }, randomUUID(), db);
    await sub(jpy, { amount: '30', frequency: 'YEARLY', startDate: offset(2) });
    const first = await subscriptionTotals(client.userId, {});
    assert.deepEqual(first.totals, [
      { currency: 'EUR', estimatedMonthly: '2766.35', actualMonth: '0.00', nextFutureBills: '131.32' },
      { currency: 'JPY', estimatedMonthly: '2', actualMonth: '0', nextFutureBills: '30' }
    ]);
    assert.equal((await db.recurringSchedule.findUniqueOrThrow({ where: { id: daily.id } })).nextIndex, 0);
    assert.equal(await db.recurringOccurrence.count({ where: { userId: client.userId } }), 0);
  });

  await t.test('legacy activation, subscription denomination separation and both API security boundaries', async () => {
    const legacy = await db.recurringTransaction.create({ data: {
      userId: a.userId, amount: '1.99', name: 'Legacy bill', category: 'Fixtures', type: 'expense', frequency: 'monthly',
      startDate: '2024-01-31', nextOccurrence: '2024-02-31', lastProcessedDate: firstDate, isSubscription: true
    } });
    const endpoint = '/api/v1/recurring/legacy/' + legacy.id + '/resolve';
    const dates = new Date(calendarDate(now).getTime()+86_400_000).toISOString().slice(0,10);
    const input = config(checking, { subscription: true, startDate: dates, confirmed: true });
    assert.equal((await a.get('/api/recurring/legacy?isSubscription=true')).data.items[0].classification, 'UNRESOLVED');
    assert.equal((await a.send(endpoint, { ...input, startDate: firstDate })).status, 409);
    assert.equal((await a.send(endpoint, { ...input, confirmed: false })).status, 400);
    assert.equal((await b.send(endpoint, { ...input, accountId: foreign.id })).status, 404);
    const keys = [randomUUID(), randomUUID()];
    const attempts = await Promise.all(keys.map(key => a.send(endpoint, input, { key })));
    assert.deepEqual(attempts.map(result => result.status).sort(), [201,409]);
    const winner = attempts.findIndex(result => result.status === 201);
    const resolved = attempts[winner];
    assert.deepEqual((await a.send(endpoint, input, { key: keys[winner] })).data, resolved.data);
    assert.equal(await db.recurringSchedule.count({ where: { legacyId: legacy.id } }), 1);
    assert.equal((await a.send(endpoint, input)).status, 409);
    assert.equal((await a.send('/api/recurring/process', { scheduleId: resolved.data.id })).data.posted.length, 0);
    assert.deepEqual(await db.recurringTransaction.findUniqueOrThrow({ where: { id: legacy.id } }), legacy);
    assert.equal((await a.send('/api/recurring', config(foreign))).status, 404);
    assert.equal((await a.send('/api/recurring', config(usd, { currency: 'INR' }))).status, 409);
    assert.equal((await a.send('/api/recurring', config(yen))).status, 400);
    const jpy = await create(yen, { amount: '50', startDate: dates, subscription: true });
    const sub = await create(usd, { amount: '12', startDate: now, subscription: true });
    const persisted = await run(sub);
    assert.equal((await run(sub)).posted.length, 0);
    const totals = await subscriptionTotals(a.userId, {});
    assert.equal(totals.totals.find(t => t.currency === 'USD').actualMonth, '12.00');
    assert.equal(totals.totals.find(t => t.currency === 'JPY').actualMonth, '0');
    assert.equal((await getBalance(a.userId, usd.id, {})).balance, '-12.00');
    await reverseEvent(a.userId, persisted.posted[0].postingId, { reason: 'Correct subscription expense' },randomUUID(),false,db);
    assert.equal((await subscriptionTotals(a.userId, {})).totals.find(t => t.currency === 'USD').actualMonth, '0.00');
    for (const prefix of ['/api','/api/v1']) {
      assert.equal((await b.get(prefix + '/recurring/' + sub.id)).status, 404);
      assert.equal((await b.get(prefix + '/recurring/' + sub.id + '/occurrences')).status, 404);
      assert.equal((await b.send(prefix + '/recurring/process', { scheduleId: sub.id })).status, 404);
      assert.equal((await a.send(prefix + '/recurring/process', { scheduleId: sub.id }, { headers: { 'X-CSRF-Token': '' } })).status, 403);
      assert.equal((await a.send(prefix + '/recurring/process', { scheduleId: sub.id },
        { headers: { 'X-MoneyMind-Session-Context': b.session } })).status, 409);
      assert.equal((await a.get(prefix + '/recurring?limit=101')).status, 400);
      assert.equal((await a.get(prefix + '/openapi.json')).status, 200);
    }
    assert.equal(await db.recurringOccurrence.count({ where: { scheduleId: jpy.id } }), 0);
  });
});
