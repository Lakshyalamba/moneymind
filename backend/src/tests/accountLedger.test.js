import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import test from 'node:test';
import { PrismaClient } from '@prisma/client';
import { getBalance } from '../modules/ledger/ledgerReads.js';
import { assignTransaction, correctOpening, createAccount, createTransfer, ledgerDb, reverseEvent, updateAccount } from '../modules/ledger/postingService.js';
import { transactionData } from '../modules/transactions/transactionContract.js';
import { fetchBudgetsWithForecast } from '../modules/budgets/budgetsService.js';
import { waitForServer } from './fixtures/serverReady.mjs';

const origin = 'http://localhost:5173';
const openingDate = '2024-02-28';
const leapDay = '2024-02-29';
const today = () => new Date().toISOString().slice(0, 10);

function call(socketPath, path, { method = 'GET', headers = {}, body, discard = false } = {}) {
  return new Promise((resolve, reject) => {
    const input = body === undefined ? undefined : JSON.stringify(body);
    const req = request({
      socketPath, path, method,
      headers: { Origin: origin, ...headers, ...(input && {
        'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(input)
      }) }
    }, response => {
      if (discard) {
        response.destroy();
        return resolve({ status: response.statusCode });
      }
      let output = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { output += chunk; });
      response.on('end', () => {
        const data = response.headers['content-type']?.includes('json') ? JSON.parse(output) : output;
        resolve({ status: response.statusCode, data, headers: response.headers });
      });
      response.on('error', reject);
    });
    req.setTimeout(4000, () => req.destroy(new Error('Local ledger request timed out')));
    req.on('error', reject);
    req.end(input);
  });
}

function cookieMap(values = []) {
  return Object.fromEntries(values.map(cookie => cookie.split(';')[0].split('=')));
}

test('account ledger HTTP, allocation, exact balances and concurrent writes', {
  skip: !process.env.DATABASE_URL, timeout: 45000
}, async t => {
  const db = new PrismaClient();
  const dir = await mkdtemp('/tmp/mm-ledger-');
  let socket;
  let serverNumber = 0;
  const signingKey = randomBytes(32).toString('hex');
  let server;
  async function stop() {
    if (server && server.exitCode === null && server.signalCode === null) {
      const exited = once(server, 'exit');
      server.kill();
      await exited;
    }
  }
  async function start() {
    socket = dir + '/app-' + ++serverNumber + '.sock';
    server = spawn(process.execPath, ['--import', './src/tests/fixtures/coverageOnExit.mjs', 'src/bootstrap.js'], {
      env: {
        PATH: process.env.PATH, DATABASE_URL: process.env.DATABASE_URL, FRONTEND_URL: origin,
        ...(process.env.NODE_V8_COVERAGE && { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE }),
        NODE_ENV: 'development', PORT: socket, AUTH_ACCESS_TOKEN_KEY: signingKey, MONEYMIND_SKIP_ENV_FILE: '1'
      }, stdio: ['ignore', 'pipe', 'ignore']
    });
    await waitForServer(server, socket, t.signal);
  }
  t.after(async () => {
    await stop();
    await db.$disconnect();
    await ledgerDb.$disconnect();
    await rm(dir, { recursive: true, force: true });
  });
  await start();

  async function owner() {
    const entry = await call(socket, '/api/auth/csrf?intent=entry');
    const cookies = cookieMap(entry.headers['set-cookie']);
    const jar = () => Object.entries(cookies).map(([name, value]) => name + '=' + value).join('; ');
    const signup = await call(socket, '/api/signup', {
      method: 'POST', body: { name: 'Ledger fixture', email: randomUUID() + '@fixture.invalid', password: randomUUID() },
      headers: { Cookie: jar(), 'X-CSRF-Token': entry.data.csrfToken }
    });
    assert.equal(signup.status, 201);
    Object.assign(cookies, cookieMap(signup.headers['set-cookie']));
    const session = signup.headers['x-moneymind-session-context'];
    assert.match(session, /^[a-f0-9]{64}$/);
    const get = (path, headers) => call(socket, path, {
      headers: { Cookie: jar(), 'X-MoneyMind-Session-Context': session, ...headers }
    });
    const csrf = await get('/api/auth/csrf');
    const main = await get('/api/profile');
    assert.equal(main.status, 200);
    const mutate = (path, body, options = {}) => call(socket, path, {
      method: options.method ?? 'POST', body, discard: options.discard,
      headers: {
        Cookie: jar(), 'X-MoneyMind-Session-Context': session,
        'X-CSRF-Token': csrf.data.csrfToken, 'Idempotency-Key': randomUUID(), ...options.headers
      }
    });
    return { id: main.data.user.id, get, mutate, session, jar };
  }
  const first = await owner();
  const second = await owner();
  const makeAccount = (name, currency, openingBalance, effective = openingDate) =>
    ({ name, type: 'CHECKING', currency, openingBalance, openingDate: effective });
  async function accounts(client, ...bodies) {
    const responses = await Promise.all(bodies.map(body => client.mutate('/api/accounts', body)));
    for (const response of responses) assert.equal(response.status, 201, JSON.stringify(response.data));
    return responses.map(response => response.data);
  }
  const balance = async (client, id, suffix = '') => {
    const result = await client.get('/api/v1/accounts/' + id + '/balance' + suffix);
    assert.equal(result.status, 200, JSON.stringify(result.data));
    return result.data;
  };
  const transfer = (source, destination, amount, date = leapDay) =>
    ({ sourceId: source.id, destinationId: destination.id, currency: source.currency, amount, date });
  const summary = async (client = first) => (await client.get('/api/transactions/summary')).data;
  const [checking, savings, euros, yen] = await accounts(first,
    makeAccount('Checking', 'INR', '65000'), makeAccount('Savings', 'INR', '7000.00'),
    makeAccount('EUR account', 'EUR', '10.04'), makeAccount('JPY cash', 'JPY', '50'));
  const [foreign] = await accounts(second, makeAccount('Other owner', 'INR', '100'));

  await t.test('validations and opening balances use exact denominations and as-of dates', async () => {
    for (const [currency, amount, field] of [['GBP','1','currency'], ['USD','1.001','openingBalance'],
      ['JPY','1.00','openingBalance'], ['INR','-5','openingBalance']]) {
      const result = await first.mutate('/api/accounts', makeAccount('Invalid', currency, amount));
      assert.equal(result.status, 400);
      assert.equal(result.data.field, field);
    }
    assert.equal((await first.mutate('/api/accounts', makeAccount('Bad date','INR','0','2024-02-30'))).status, 400);
    assert.equal((await first.mutate('/api/accounts', { ...makeAccount('Extra','INR','0'), userId: second.id })).status, 400);
    assert.equal((await balance(first, checking.id)).opening, '65000.00');
    assert.equal((await balance(first, checking.id, '?asOf=2024-02-27')).balance, '0.00');
    assert.equal((await balance(first, checking.id, '?asOf=2024-02-28')).balance, '65000.00');
    assert.equal((await balance(first, yen.id)).balance, '50');
    assert.equal((await first.get('/api/accounts/' + euros.id + '/balance?asOf=2024-02-30')).status, 400);
    assert.deepEqual((await summary()).totals, []);
    assert.deepEqual((await first.get('/api/v1/accounts')).data.trackedAssets, [
      { currency: 'EUR', balance: '10.04' }, { currency: 'INR', balance: '72000.00' }, { currency: 'JPY', balance: '50' }
    ]);
  });

  let original;
  await t.test('one immutable transfer yields two movements without altering cash flow or budgets', async () => {
    original = await first.mutate('/api/v1/transfers', transfer(checking, savings, '5000.00'));
    assert.equal(original.status, 201, JSON.stringify(original.data));
    assert.equal((await balance(first, checking.id)).balance, '60000.00');
    assert.equal((await balance(first, savings.id)).balance, '12000.00');
    assert.equal((await balance(first, savings.id, '?asOf=2024-02-28')).balance, '7000.00');
    assert.equal((await first.get('/api/accounts')).data.trackedAssets.find(row => row.currency === 'INR').balance, '72000.00');
    const moves = await db.$queryRaw`SELECT "delta" FROM "AccountMovement" WHERE "id" = ${original.data.id}::uuid ORDER BY "delta"`;
    assert.deepEqual(moves.map(row => row.delta.toFixed(2)), ['-5000.00', '5000.00']);
    assert.deepEqual((await summary()).totals, []);
    await db.budget.create({ data: { userId: first.id, category: 'Fixture', limit: '40.00' } });
    assert.equal((await fetchBudgetsWithForecast(first.id))[0].spent, '0.00');
    assert.equal((await first.mutate('/api/transfers/' + original.data.id, { amount: '1' }, { method: 'PATCH' })).status, 404);
    assert.equal((await first.mutate('/api/transactions/' + original.data.id, {}, { method: 'DELETE' })).status, 400);
  });

  await t.test('rejects owner, currency, account, date, amount, CSRF and session mismatches', async () => {
    const attempts = [
      [transfer(foreign, savings, '1'), 404], [transfer(checking, foreign, '1'), 404],
      [transfer(checking, checking, '1'), 400], [transfer(checking, euros, '1'), 409],
      [transfer(checking, savings, '0'), 400], [transfer(checking, savings, '-1'), 400],
      [transfer(checking, savings, '0.001'), 400], [transfer(checking, savings, '1','2024-02-27'), 409],
      [transfer(checking, savings, '99999999.99'), 409]
    ];
    for (const prefix of ['/api','/api/v1']) {
      for (const [payload, status] of attempts) {
        const result = await first.mutate(prefix + '/transfers', payload);
        assert.equal(result.status, status, JSON.stringify(result.data));
      }
      const payload = transfer(checking, savings, '0.10');
      assert.equal((await first.mutate(prefix + '/transfers', payload, { headers: { 'X-CSRF-Token': '' } })).status, 403);
      assert.equal((await first.mutate(prefix + '/transfers', payload, { headers: { 'X-MoneyMind-Session-Context': second.session } })).status, 409);
      assert.equal((await first.mutate(prefix + '/transfers', payload, { headers: { 'Idempotency-Key': '' } })).status, 400);
      assert.equal((await second.get(prefix + '/accounts/' + checking.id + '/activity')).status, 404);
      const missingTag = await call(socket, prefix + '/accounts', { headers: { Cookie: first.jar() } });
      assert.equal(missingTag.status, 409);
      assert.equal(missingTag.headers['x-moneymind-session-context'], undefined);
      const denied = await call(socket, prefix + '/accounts', { headers: { 'X-MoneyMind-Session-Context': first.session } });
      assert.equal(denied.status, 401);
    }
  });

  await t.test('exact posting, immutable assigned history and dated account corrections', async () => {
    const date = today();
    const payload = { accountId: checking.id, currency: 'INR', date, category: 'Fixture' };
    const headers = { 'Idempotency-Key': randomUUID() };
    const income = await first.mutate('/api/transactions', { ...payload, amount: '100.00', type: 'income' }, { headers });
    const retry = await first.mutate('/api/v1/transactions', { ...payload, amount: '100', type: 'income' }, { headers });
    const expense = await first.mutate('/api/transactions', { ...payload, amount: '40.00', type: 'expense' });
    assert.equal(income.status, 201, JSON.stringify(income.data));
    assert.deepEqual(income.data, retry.data);
    assert.equal(expense.status, 201);
    assert.deepEqual((await summary()).totals, [
      { currency: 'INR', income: '100.00', expenses: '40.00', netCashFlow: '60.00', count: 2 }
    ]);
    assert.equal((await fetchBudgetsWithForecast(first.id))[0].spent, '40.00');
    assert.equal((await balance(first, checking.id)).balance, '60060.00');
    assert.equal((await first.mutate('/api/transactions/' + expense.data.id, { note: 'Quiet edit' }, { method: 'PUT' })).status, 409);
    assert.equal((await first.mutate('/api/transactions/' + expense.data.id, {}, { method: 'DELETE' })).status, 409);
    const reversal = await first.mutate('/api/account-postings/' + expense.data.postingId + '/reverse', { reason: 'Correct original expense' });
    assert.equal(reversal.status, 201);
    assert.equal((await summary()).totals[0].expenses, '0.00');
    assert.equal((await fetchBudgetsWithForecast(first.id))[0].spent, '0.00');
    assert.equal((await balance(first, checking.id)).corrections, '40.00');
    const retained = await db.transaction.findUniqueOrThrow({ where: { id: expense.data.id } });
    assert.equal(retained.amount.toFixed(2), '40.00');
    const evidence = await first.get('/api/transactions/export?format=json');
    assert.equal(evidence.data.find(row => row.amount === '40.00').postingStatus, 'reversed');
    assert.equal((await first.mutate('/api/accounts/' + euros.id + '/opening-corrections',
      { openingBalance: '9.99', reason: 'Correct opening statement' })).status, 201);
    assert.equal((await balance(first, euros.id)).opening, '9.99');
    assert.equal((await first.get('/api/analytics')).status, 200);
  });

  await t.test('assignment is explicit, isolated, idempotent and preserves original history', async () => {
    const legacy = await db.transaction.create({
      data: { userId: first.id, amount: '0.20', type: ' Expense ', date: leapDay, category: 'History', legacy: true, note: 'Evidence' }
    });
    const candidate = await db.transaction.create({
      data: { userId: first.id, ...transactionData({ amount: '0.30', type: 'income', date: leapDay, category: 'History', currency: 'INR' }) }
    });
    assert.deepEqual((await first.get('/api/accounts')).data.completeness, { complete: false, unassignedCount: 1, unresolvedCount: 1 });
    assert.equal((await first.mutate('/api/transactions/' + legacy.id + '/assignment', { accountId: checking.id })).status, 409);
    assert.equal((await first.mutate('/api/transactions/' + candidate.id + '/assignment', { accountId: euros.id })).status, 409);
    assert.equal((await second.mutate('/api/transactions/' + candidate.id + '/assignment', { accountId: foreign.id })).status, 404);
    assert.equal((await first.mutate('/api/transactions/' + legacy.id + '/reconcile', { currency: 'INR' })).status, 200);
    const before = await db.transaction.findUniqueOrThrow({ where: { id: legacy.id } });
    const assigned = await first.mutate('/api/transactions/' + legacy.id + '/assignment', { accountId: checking.id });
    assert.equal(assigned.status, 200, JSON.stringify(assigned.data));
    const repeated = await first.mutate('/api/v1/transactions/' + legacy.id + '/assignment', { accountId: checking.id });
    assert.equal(repeated.data.id, assigned.data.id);
    assert.equal((await first.mutate('/api/transactions/' + legacy.id + '/assignment', { accountId: savings.id })).status, 409);
    assert.deepEqual(await db.transaction.findUniqueOrThrow({ where: { id: legacy.id } }), before);
    assert.equal((await first.mutate('/api/transactions/' + candidate.id + '/assignment', { accountId: checking.id })).status, 200);
    assert.deepEqual((await first.get('/api/accounts')).data.completeness, { complete: true, unassignedCount: 0, unresolvedCount: 0 });
  });

  await t.test('concurrent idempotency, retry after response loss, conflicting payload and API restart', async () => {
    const headers = { 'Idempotency-Key': randomUUID() };
    const payload = transfer(checking, savings, '0.10');
    const duplicates = await Promise.all(Array.from({ length: 6 }, () => first.mutate('/api/transfers', payload, { headers })));
    assert.ok(duplicates.every(item => item.status === 201 && item.data.id === duplicates[0].data.id), JSON.stringify(duplicates.map(x => x.data)));
    const lost = { 'Idempotency-Key': randomUUID() };
    assert.equal((await first.mutate('/api/transfers', { ...payload, amount: '0.01' }, { headers: lost, discard: true })).status, 201);
    await stop();
    await start();
    const afterLoss = await first.mutate('/api/v1/transfers', { ...payload, amount: '0.01' }, { headers: lost });
    assert.equal(afterLoss.status, 201);
    assert.equal(await db.ledgerEvent.count({ where: { kind: 'TRANSFER', userId: first.id, amount: '0.01' } }), 1);
    const result = await first.mutate('/api/v1/transfers', { ...payload, amount: '0.1' }, { headers });
    assert.deepEqual(result.data, duplicates[0].data);
    assert.equal((await first.mutate('/api/transfers', { ...payload, amount: '0.11' }, { headers })).status, 409);
    assert.equal((await balance(first, savings.id)).balance, '12000.11');
    assert.equal((await db.ledgerEvent.count({ where: { id: result.data.id } })), 1);
  });

  await t.test('failed transaction rolls back both sides and the persisted key', async () => {
    const source = await createAccount(first.id, makeAccount('Rollback source','INR','2'), randomUUID(), db);
    const target = await createAccount(first.id, makeAccount('Rollback target','INR','0'), randomUUID(), db);
    const payload = transfer(source, target, '1.01');
    const requestKey = randomUUID();
    const injectedFailure = new Error('Synthetic failure before commit');
    const failingDatabase = {
      $transaction: (work, options) => db.$transaction(async tx => {
        const outcome = await work(tx);
        const pair = await tx.$queryRaw`SELECT COUNT(*)::int AS sides FROM "AccountMovement" WHERE id = ${outcome.result.id}::uuid`;
        assert.equal(pair[0].sides, 2);
        throw injectedFailure;
      }, options)
    };
    await assert.rejects(createTransfer(first.id, payload, requestKey, failingDatabase), error => error === injectedFailure);
    assert.equal((await getBalance(first.id, source.id, {})).balance, '2.00');
    assert.equal((await getBalance(first.id, target.id, {})).balance, '0.00');
    assert.equal(await db.ledgerRequest.count({ where: { key: requestKey, userId: first.id } }), 0);
    assert.equal((await createTransfer(first.id, payload, requestKey, db)).amount, '1.01');
  });

  await t.test('row locks serialize concurrent outflows and archive decisions', async () => {
    const [source, one, two] = await accounts(second,
      makeAccount('Limited', 'INR', '1.00'), makeAccount('Target A', 'INR', '0'), makeAccount('Target B', 'INR', '0'));
    const outcomes = await Promise.all([one, two].map(destination => second.mutate('/api/transfers', transfer(source, destination, '0.70'))));
    assert.deepEqual(outcomes.map(row => row.status).sort(), [201,409]);
    const before = (await balance(second, source.id)).balance;
    assert.equal(before, '0.30');
    const [archived, switched] = await Promise.all([
      second.mutate('/api/accounts/' + source.id, { archived: true }, { method: 'PATCH' }),
      second.mutate('/api/transfers', transfer(source, one, '0.05'))
    ]);
    assert.equal(archived.status, 200);
    assert.ok([201,409].includes(switched.status));
    assert.equal((await balance(second, source.id)).balance, switched.status === 201 ? '0.25' : before);
    assert.equal((await second.mutate('/api/transfers', transfer(source, two, '0.05'))).data.code, 'ACCOUNT_ARCHIVED');
    assert.equal((await second.mutate('/api/transactions', {
      accountId: source.id, category: 'Fixture', type: 'expense', currency: 'INR', amount: '0.10', date: today()
    })).data.code, 'ACCOUNT_ARCHIVED');
    assert.equal((await second.mutate('/api/accounts/' + source.id, { currency: 'USD' }, { method: 'PATCH' })).status, 400);
    assert.equal((await second.mutate('/api/accounts/' + source.id, { archived: false }, { method: 'PATCH' })).status, 200);
    const changes = (await second.get('/api/accounts/' + source.id + '/activity')).data.items.filter(event => event.direction === null);
    assert.deepEqual(changes.map(event => event.kind).sort(), ['ACCOUNT_ARCHIVED', 'ACCOUNT_REACTIVATED']);
    const [expense, move] = await Promise.all([
      second.mutate('/api/transactions', {
        accountId: source.id, category: 'Fixture', type: 'expense', currency: 'INR', amount: '0.10', date: leapDay
      }), second.mutate('/api/transfers', transfer(source, two, '0.05'))
    ]);
    assert.equal(expense.status, 201);
    assert.equal(move.status, 201);
    assert.equal((await balance(second, source.id)).balance, switched.status === 201 ? '0.10' : '0.15');
  });

  await t.test('future unassigned data cannot enter the journal by assignment', async () => {
    const date = '9999-12-31';
    const created = await first.mutate('/api/transactions', { type: 'income', currency: 'INR', amount: '1.00', date });
    assert.equal(created.status, 201);
    const result = await first.mutate('/api/transactions/' + created.data.id + '/assignment', { accountId: checking.id });
    assert.equal(result.status, 400, 'Assignment must follow the same financial date policy as new postings');
    assert.equal(result.data.field, 'date');
    assert.equal(await db.ledgerEvent.count({ where: { transactionId: created.data.id } }), 0);
    assert.equal((await first.mutate('/api/transactions/' + created.data.id, {}, { method: 'DELETE' })).status, 200);
  });

  await t.test('historical transfers use the minimum daily balance through today', async () => {
    const [source, target] = await Promise.all([
      createAccount(first.id, makeAccount('Historical position','INR','10','2023-12-31'), randomUUID(), db),
      createAccount(first.id, makeAccount('Historical destination','INR','0','2023-12-31'), randomUUID(), db)
    ]);
    const native = (type, amount, date) => first.mutate('/api/transactions', {
      accountId: source.id, category: 'Historical', currency: 'INR', type, amount, date
    });
    assert.equal((await native('expense','9','2024-01-31')).status, 201);
    assert.equal((await native('income','20','2024-02-29')).status, 201);
    assert.equal((await native('expense','1','2024-02-29')).status, 201);
    assert.equal((await native('income','1','9999-12-31')).status, 400);
    assert.equal((await balance(first, source.id, '?asOf=2023-12-30')).balance, '0.00');
    assert.equal((await balance(first, source.id, '?asOf=2023-12-31')).balance, '10.00');
    assert.equal((await balance(first, source.id, '?asOf=2024-01-31')).balance, '1.00');
    assert.equal((await balance(first, source.id, '?asOf=2024-02-29')).balance, '20.00');
    await assert.rejects(createTransfer(first.id, transfer(source,target,'2','2024-01-01'), randomUUID(), db),
      { code: 'INSUFFICIENT_BALANCE' });
    const moved = await createTransfer(first.id, transfer(source,target,'1','2024-01-01'), randomUUID(), db);
    assert.equal((await balance(first, source.id, '?asOf=2024-01-31')).balance, '0.00');
    const reversed = await reverseEvent(first.id, moved.id, { date: leapDay, reason: 'Restore original allocation' }, randomUUID(), true, db);
    assert.equal(reversed.amount, '1.00');
    assert.equal((await balance(first, source.id, '?asOf=2024-01-31')).balance, '0.00');
    assert.equal((await balance(first, source.id, '?asOf=2024-02-29')).balance, '20.00');
    await correctOpening(first.id, source.id, { openingBalance: '8', reason: 'Correct statement balance' }, randomUUID(), db);
    assert.equal((await balance(first, source.id, '?asOf=2023-12-31')).opening, '8.00');
    assert.equal((await balance(first, source.id, '?asOf=2024-01-31')).balance, '-2.00');
    assert.equal((await balance(first, source.id)).balance, '18.00');
    const grouped = await db.$queryRaw`SELECT SUM("delta") balance FROM "AccountMovement" WHERE "accountId" = ${source.id}::uuid`;
    assert.equal(grouped[0].balance.toFixed(2), '18.00');
  });

  await t.test('opposite moves, corrections and competing assignments preserve one serial outcome', async () => {
    const [source, target] = await Promise.all([
      createAccount(second.id, makeAccount('Concurrent source','INR','15'), randomUUID(), db),
      createAccount(second.id, makeAccount('Concurrent target','INR','5'), randomUUID(), db)
    ]);
    const a = await Promise.all([
      createTransfer(second.id, transfer(source,target,'3'), randomUUID(), db),
      createTransfer(second.id, transfer(target,source,'2'), randomUUID(), db)
    ]);
    assert.equal(a.length, 2);
    assert.equal((await getBalance(second.id, source.id, {})).balance, '14.00');
    const [corrected, competing] = await Promise.allSettled([
      correctOpening(second.id, source.id, { openingBalance: '2', reason: 'Restate opening' }, randomUUID(), db),
      createTransfer(second.id, transfer(source,target,'6'), randomUUID(), db)
    ]);
    assert.equal(corrected.status, 'fulfilled');
    if (competing.status === 'rejected') assert.equal(competing.reason.code, 'INSUFFICIENT_BALANCE');
    assert.equal((await getBalance(second.id, source.id, {})).balance, competing.status === 'fulfilled' ? '-5.00' : '1.00');
    const evidence = await db.transaction.create({ data: { userId: second.id,
      ...transactionData({ type: 'income', amount: '0.20', currency: 'INR', date: leapDay, category: 'Evidence' })
    } });
    const results = await Promise.allSettled([source,target].map(account =>
      assignTransaction(second.id, evidence.id, { accountId: account.id }, randomUUID(), db)
    ));
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(results.find(result => result.status === 'rejected').reason.code, 'ASSIGNMENT_CONFLICT');
    assert.equal(await db.ledgerEvent.count({ where: { transactionId: evidence.id } }), 1);
  });

  await t.test('persisted request keys are owner and operation scoped and replay before mutable state checks', async () => {
    const scoped = randomUUID();
    const [source, target] = await Promise.all([
      createAccount(second.id, makeAccount('Replay source','INR','1'), scoped, db),
      createAccount(second.id, makeAccount('Replay target','INR','0'), randomUUID(), db)
    ]);
    const moved = await createTransfer(second.id, transfer(source,target,'1'), scoped, db);
    await updateAccount(second.id, source.id, { archived: true }, db);
    const replay = await createTransfer(second.id, transfer(source,target,'1.00'), scoped, db);
    assert.deepEqual(replay, moved);
    await assert.rejects(createTransfer(first.id, transfer(source,target,'1'), scoped, db), { code: 'LEDGER_NOT_FOUND' });
    assert.equal(await db.ledgerRequest.count({ where: { key: scoped, userId: second.id } }), 2);
    assert.equal(await db.ledgerRequest.count({ where: { key: scoped, userId: first.id } }), 0);
    await assert.rejects(reverseEvent(second.id, moved.id, { date: leapDay, reason: 'Retire movement' }, randomUUID(), true, db),
      { code: 'ACCOUNT_ARCHIVED' });
    await updateAccount(second.id, source.id, { archived: false }, db);
    const spending = await second.mutate('/api/transactions', {
      accountId: target.id, currency: 'INR', amount: '1', type: 'expense', date: leapDay
    });
    assert.equal(spending.status, 201);
    const reversed = await reverseEvent(second.id, moved.id, { date: leapDay, reason: 'Retire movement' }, randomUUID(), true, db);
    assert.equal((await getBalance(second.id, target.id, {})).balance, '-1.00');
    await assert.rejects(reverseEvent(second.id, reversed.id, { date: leapDay, reason: 'Unsupported' }, randomUUID(), true, db),
      { code: 'LEDGER_NOT_FOUND' });
  });

  await t.test('the restricted database role preserves structural ledger and transaction evidence', async () => {
    const [source, target] = await Promise.all([
      createAccount(first.id, makeAccount('Permission source','INR','1'), randomUUID(), db),
      createAccount(first.id, makeAccount('Permission target','INR','0'), randomUUID(), db)
    ]);
    const movement = await createTransfer(first.id, transfer(source, target, '0.02'), randomUUID(), db);
    const updateEvent = () => db.$executeRaw`UPDATE "LedgerEvent" SET amount = 0 WHERE id = ${movement.id}::uuid`;
    const deleteEvent = () => db.$executeRaw`DELETE FROM "LedgerEvent" WHERE id = ${movement.id}::uuid`;
    const updateSide = () => db.$executeRaw`UPDATE "AccountMovement" SET delta = 0 WHERE id = ${movement.id}::uuid`;
    const updateCurrency = () => db.$executeRaw`UPDATE "FinancialAccount" SET currency = 'EUR' WHERE id = ${checking.id}::uuid`;
    const posted = await db.ledgerEvent.findFirstOrThrow({ where: { userId: first.id, kind: 'INCOME' } });
    const updateEvidence = () => db.$executeRaw`UPDATE "Transaction" SET amount = 0.01 WHERE id = ${posted.transactionId}`;
    const deleteEvidence = () => db.$executeRaw`DELETE FROM "Transaction" WHERE id = ${posted.transactionId}`;
    const insert = (destinationId, amount) => db.$executeRaw`
      INSERT INTO "LedgerEvent" ("id","userId","currency","kind","amount","financialDate","accountId","destinationId")
      VALUES (${randomUUID()}::uuid,${first.id},'INR','TRANSFER',${amount}::numeric,${leapDay}::date,
        ${checking.id}::uuid,${destinationId}::uuid)
    `;
    for (const [work, codes] of [
      [updateEvent, ['42501','23514']], [deleteEvent, ['42501','23514']], [updateSide, ['42501','55000']],
      [updateCurrency, ['23514']], [updateEvidence, ['23514']], [deleteEvidence, ['23001','23503']],
      [() => insert(checking.id, '1'), ['23514']], [() => insert(savings.id, '0'), ['23514']],
      [() => insert(euros.id, '1'), ['23503']], [() => insert(foreign.id, '1'), ['23503']]
    ]) {
      await assert.rejects(work(), error => error.code === 'P2010' && codes.includes(error.meta?.code));
    }
    const pair = await db.$queryRaw`SELECT count(*)::int sides, sum(delta) total FROM "AccountMovement" WHERE id = ${movement.id}::uuid`;
    assert.equal(pair[0].sides, 2);
    assert.equal(pair[0].total.toFixed(2), '0.00');
    await reverseEvent(first.id, movement.id, { date: leapDay, reason: 'Finish permission fixture' }, randomUUID(), true, db);
  });

  await t.test('transfer reversal is paired, retained and cannot be repeated', async () => {
    const key = randomUUID();
    const data = { date: leapDay, reason: 'Correct recorded transfer' };
    const endpoint = '/api/transfers/' + original.data.id + '/reverse';
    const response = await first.mutate(endpoint, data, { headers: { 'Idempotency-Key': key } });
    assert.equal(response.status, 201, JSON.stringify(response.data));
    assert.equal(response.data.accountId, savings.id);
    assert.equal(response.data.destinationId, checking.id);
    assert.equal(response.data.reversesId, original.data.id);
    assert.deepEqual((await first.mutate(endpoint, data, { headers: { 'Idempotency-Key': key } })).data, response.data);
    assert.equal((await first.mutate(endpoint, data)).data.code, 'ALREADY_REVERSED');
    assert.equal((await balance(first, savings.id)).balance, '7000.11');
    const events = await first.get('/api/transfers');
    assert.equal(events.data.items.find(row => row.id === original.data.id).reversedBy, response.data.id);
    assert.ok(events.data.items.some(row => row.id === response.data.id));
  });
});

test('ledger contract accepts exact canonical values and rejects ambiguous identifiers', async () => {
  const { exact, identifier, pagination, key } = await import('../modules/ledger/ledgerContract.js');
  assert.equal(exact('000.10', 'INR'), '0.10');
  assert.equal(exact('0', 'JPY', 'openingBalance', true), '0');
  assert.throws(() => exact('0.00', 'JPY', 'openingBalance', true), { code: 'INVALID_LEDGER_INPUT' });
  assert.throws(() => identifier({ id: randomUUID() }), { code: 'INVALID_LEDGER_INPUT' });
  assert.throws(() => pagination({ limit: '101' }), { code: 'INVALID_LEDGER_INPUT' });
  assert.throws(() => key('a'), { code: 'INVALID_LEDGER_INPUT' });
});
