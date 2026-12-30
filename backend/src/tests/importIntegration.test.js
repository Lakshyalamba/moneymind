import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import test from 'node:test';
import { PrismaClient } from '@prisma/client';
import * as imports from '../modules/imports/importService.js';
import { getBalance } from '../modules/ledger/ledgerReads.js';
import { assignTransaction, createAccount, ledgerDb, updateAccount } from '../modules/ledger/postingService.js';
import { createSchedule } from '../modules/recurrence/scheduleService.js';
import { processDue } from '../modules/recurrence/processor.js';
import { summarizeTransactions } from '../modules/transactions/transactionReports.js';
import { fetchBudgetsWithForecast } from '../modules/budgets/budgetsService.js';
import { aggregateFinancialContext } from '../modules/ai/aiService.js';
import { subscriptionTotals } from '../modules/recurrence/reads.js';
import { checkAndGenerateAlerts } from '../modules/notifications/notificationsService.js';
import { fetchAnalyticsData, fetchFinancialHealthScore } from '../modules/analytics/analyticsService.js';
import { fixture } from './fixtures/statements/dataset.mjs';
import { waitForServer } from './fixtures/serverReady.mjs';

const origin = 'http://localhost:5173';
const date = '2024-02-29';
const root = '/api/transactions/import/batches';
const bind = preview => ({ revision: preview.revision, digest: preview.digest });
const record = (fields = {}) => ({ date, amount: '0.10', type: 'expense', currency: 'INR', category: 'Import fixture', note: 'Synthetic', ...fields });
const upload = (account, rows, config = {}) => ({
  format: 'json', file: Buffer.from(JSON.stringify(rows)).toString('base64'), config: { accountId: account.id, ...config }
});

function http(socketPath, path, { method = 'GET', headers = {}, body, raw, discard = false } = {}) {
  return new Promise((resolve, reject) => {
    const input = raw ?? (body === undefined ? undefined : JSON.stringify(body));
    const req = request({ socketPath, path, method,
      headers: { Origin: origin, ...headers, ...(input && {
        'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(input)
      }) }
    }, res => {
      if (discard) { res.destroy(); resolve({ status: res.statusCode }); return; }
      let response = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { response += chunk; });
      res.on('end', () => {
        try {
          const data = res.headers['content-type']?.startsWith('text/csv') ? response : JSON.parse(response);
          resolve({ status: res.statusCode, headers: res.headers, data });
        }
        catch (error) { reject(error); }
      });
    });
    req.on('error', reject);
    req.setTimeout(10000, () => req.destroy(new Error('Local import request timed out')));
    req.end(input);
  });
}

function intercept(db, model, method, invoke) {
  return {
    $transaction(work, options) {
      return db.$transaction(tx => work(new Proxy(tx, {
        get(target, field) {
          const delegate = Reflect.get(target, field);
          if (field !== model) return typeof delegate === 'function' ? delegate.bind(target) : delegate;
          return new Proxy(delegate, {
            get(service, operation) {
              const action = Reflect.get(service, operation);
              if (operation !== method) return typeof action === 'function' ? action.bind(service) : action;
              return (...args) => invoke(action.bind(service), args);
            }
          });
        }
      })), options);
    }
  };
}

function interrupt(db, model, method, failure, afterCall = 1) {
  let calls = 0;
  return intercept(db, model, method, async (call, args) => {
    const fail = ++calls === afterCall;
    if (fail && ['importReceipt', 'importBatch'].includes(model)) throw failure;
    const result = await call(...args);
    if (fail) throw failure;
    return result;
  });
}

test('atomic statement import with PostgreSQL, restricted runtime and the real API', {
  skip: !process.env.DATABASE_URL, timeout: 85000
}, async t => {
  const db = new PrismaClient();
  const dir = await mkdtemp('/tmp/mm-import-');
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
        MONEYMIND_STATEMENT_PYTHON: process.env.MONEYMIND_STATEMENT_PYTHON ?? '',
        ...(process.env.NODE_V8_COVERAGE && { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE }) },
      stdio: ['ignore', 'pipe', 'ignore']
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
    const entry = await http(socket, '/api/auth/csrf?intent=entry');
    const signup = await http(socket, '/api/signup', {
      method: 'POST', body: { name: 'Statement fixture', email: randomUUID() + '@fixture.invalid', password: randomUUID() },
      headers: { Cookie: entry.headers['set-cookie'][0].split(';')[0], 'X-CSRF-Token': entry.data.csrfToken }
    });
    assert.equal(signup.status, 201);
    const cookies = signup.headers['set-cookie'].map(row => row.split(';')[0]).join('; ');
    const session = signup.headers['x-moneymind-session-context'];
    const get = (path, headers) => http(socket, path, { headers: { Cookie: cookies, 'X-MoneyMind-Session-Context': session, ...headers } });
    const csrf = (await get('/api/auth/csrf')).data.csrfToken;
    const userId = (await get('/api/profile')).data.user.id;
    const send = (path, body, options = {}) => http(socket, path, {
      method: options.method ?? 'POST', body, raw: options.raw, discard: options.discard,
      headers: { Cookie: cookies, 'X-MoneyMind-Session-Context': session, 'X-CSRF-Token': csrf,
        'Idempotency-Key': options.key ?? randomUUID(), ...options.headers }
    });
    return { userId, get, send, session };
  }
  const account = (userId, currency = 'INR') => createAccount(userId, {
    name: 'Statement fixture account', type: 'CHECKING', currency, openingDate: '2024-01-01', openingBalance: '1'
  }, randomUUID(), db);
  const users = await Promise.all([owner(), owner()]);
  const [first, second] = users;
  const bank = await account(first.userId);
  const foreign = await account(second.userId);
  const stage = (bank, rows, config = {}, user = first.userId) => imports.stageImport(user, upload(bank, rows, config), db);
  const rowsOf = async (preview, user = first.userId) => (await imports.importRows(user, preview.id, { limit: '100' }, db)).items;
  const review = (preview, changes, user = first.userId) => imports.reviewImport(user, preview.id, { ...bind(preview), changes }, db);
  const approve = async (preview, reason, user = first.userId) => review(preview,
    (await rowsOf(preview, user)).map(row => ({ rowId: row.id, action: 'SELECT', reason })), user);
  const confirm = (preview, key = randomUUID(), client = db, user = first.userId) =>
    imports.confirmImport(user, preview.id, bind(preview), key, client);

  await t.test('staging is nonfinancial, reviewed revision is immutable and explicit exclusion is auditable', async () => {
    const preview = await stage(bank, [
      record({ amount: '0.30', type: 'income', sourceReference: 'salary-1' }),
      record({ amount: '0.10', sourceReference: 'fee-1' }),
      record({ amount: '0.001', note: 'Invalid precision' }),
      record({ type: 'transfer', note: 'Source internal movement' })
    ], { currency: 'INR', confirmed: true, referenceNamespace: 'Synthetic', statement: { opening: '1', closing: '1.20' } });
    const [credit, debit, invalid, transfer] = await rowsOf(preview);
    assert.equal(credit.evidence.amount, '0.30');
    assert.equal(invalid.data, null);
    assert.equal(transfer.errors[0].code, 'IMPORT_TRANSFER_UNRESOLVED');
    assert.equal(preview.reconciliation.status, 'INSUFFICIENT');
    assert.equal(await db.transaction.count({ where: { userId: first.userId } }), 0);
    assert.equal(await db.ledgerEvent.count({ where: { accountId: bank.id } }), 1);
    await assert.rejects(confirm(preview), { code: 'IMPORT_REVIEW_REQUIRED' });
    await assert.rejects(review(preview, [{ rowId: invalid.id, action: 'SELECT' }]), { code: 'IMPORT_ROW_BLOCKED' });
    const approved = await review(preview, [
      { rowId: credit.id, action: 'SELECT' }, { rowId: debit.id, action: 'SELECT' },
      { rowId: invalid.id, action: 'EXCLUDE', reason: 'Source precision is not supported' },
      { rowId: transfer.id, action: 'EXCLUDE', reason: 'Reconcile via the ledger separately' }
    ]);
    assert.equal(approved.summary.ready, true);
    assert.equal((await rowsOf(approved))[2].decision.reason, 'Source precision is not supported');
    const prior = await db.importRevision.findFirstOrThrow({ where: { batchId: preview.id, number: preview.revision } });
    assert.equal(prior.snapshot.rows[0].decision.action, 'PENDING');
    assert.equal(prior.digest, preview.digest);
    assert.notEqual(approved.digest, preview.digest);
    await assert.rejects(confirm(preview), { code: 'IMPORT_STALE_REVISION' });
    assert.equal((await first.send(root + '/' + preview.id + '/confirm', { ...bind(approved), rows: [record()] })).status, 400);
    const [posted, replay] = await Promise.all([confirm(approved, 'synthetic-reservation-1'), confirm(approved, 'synthetic-reservation-1')]);
    assert.notEqual(posted.replayed, replay.replayed);
    assert.deepEqual(posted.result, replay.result);
    assert.deepEqual(posted.result.totals, [{ currency: 'INR', income: '0.30', expenses: '0.10', netCashFlow: '0.20', count: 2 }]);
    assert.equal((await getBalance(first.userId, bank.id, {}, db)).balance, '1.20');
    assert.equal(await db.importedRecord.count({ where: { batchId: preview.id } }), 2);
    await assert.rejects(confirm(approved), { code: 'IMPORT_CONFIRMED' });
    await assert.rejects(confirm(preview, 'synthetic-reservation-1'), { code: 'IDEMPOTENCY_CONFLICT' });
    assert.deepEqual((await summarizeTransactions(db, first.userId, { from: date, to: date })).totals, posted.result.totals);
  });

  await t.test('corrections are revalidated, require reasons and invalidate stale approval', async () => {
    const preview = await stage(bank, [record({ date: '02/03/2024', category: '', currency: 'JPY' })]);
    const row = (await rowsOf(preview))[0];
    const revised = await review(preview, [{ rowId: row.id, action: 'PENDING', reason: 'Verified the original statement fields',
      correction: { date: '2024-03-02', category: 'Verified category', currency: 'INR' } }]);
    const corrected = (await rowsOf(revised))[0];
    assert.equal(corrected.evidence.date, '02/03/2024');
    assert.equal(corrected.data.date, '2024-03-02');
    assert.equal(corrected.correctionReason, 'Verified the original statement fields');
    assert.equal((await approve(revised)).summary.ready, true);
    await assert.rejects(review(preview, []), { code: 'IMPORT_STALE_REVISION' });
  });

  await t.test('identity and heuristic evidence distinguish same file, manual, recurrence and other owners', async () => {
    const settings = { referenceNamespace: 'Synthetic', confirmed: true };
    const rows = [record({ amount: '0.30', type: 'income', sourceReference: 'salary-1' }),
      record({ note: 'Different purchase', sourceReference: 'fresh-ref' }),
      record({ note: 'Different purchase', sourceReference: 'fresh-ref' })];
    const preview = await stage(bank, rows, settings);
    const repeated = await stage(bank, rows, settings);
    assert.equal(repeated.repeatedFile, true);
    const [known, uncertain, sibling] = await rowsOf(preview);
    assert.equal(known.candidates[0].classification, 'PREVIOUSLY_IMPORTED');
    assert.ok(uncertain.candidates.some(match => match.rowId === sibling.id && match.sharedReference));
    const collision = await stage(bank, [record({ sourceReference: 'salary-1', amount: '99' })], settings);
    assert.equal((await rowsOf(collision))[0].candidates[0].classification, 'REFERENCE_CONFLICT');
    const manual = await first.send('/api/transactions', { ...record({ amount: '0.47' }), accountId: bank.id });
    assert.equal(manual.status, 201);
    const schedule = await createSchedule(first.userId, { accountId: bank.id, name: 'Fixture bill', kind: 'expense',
      currency: 'INR', amount: '0.64', startDate: date, endDate: date, frequency: 'MONTHLY', category: 'Import fixture' }, randomUUID(), db);
    await processDue(first.userId, { scheduleId: schedule.id }, randomUUID(), db);
    const candidateBatch = await stage(bank, [record({ amount: '0.47' }), record({ amount: '0.64' })]);
    const evidence = await rowsOf(candidateBatch);
    assert.equal(evidence[0].candidates[0].origin, 'MANUAL');
    assert.equal(evidence[1].candidates[0].origin, 'RECURRING');
    const isolated = await stage(foreign, [rows[0]], settings, second.userId);
    assert.deepEqual((await rowsOf(isolated, second.userId))[0].candidates, []);
    const otherAccount = await account(first.userId);
    const other = await stage(otherAccount, [rows[0]], settings);
    assert.deepEqual((await rowsOf(other))[0].candidates, []);
    assert.equal((await confirm(await approve(other))).result.postings.length, 1);
    const duplicateSource = await stage(bank, [rows[0], record({ amount: '0.07' })],
      { ...settings, currency: 'INR', statement: { opening: '8.00', closing: '8.23' } });
    const [already, unique] = await rowsOf(duplicateSource);
    const reconciled = await review(duplicateSource, [
      { rowId: already.id, action: 'EXCLUDE', reason: 'Present in MoneyMind' }, { rowId: unique.id, action: 'SELECT' }
    ]);
    assert.equal(reconciled.reconciliation.status, 'MATCHED');
    assert.equal(reconciled.reconciliation.computed, '8.23');
    assert.equal(reconciled.selectedTotals[0].netCashFlow, '-0.07');
    assert.notEqual((await getBalance(first.userId, bank.id, {})).balance, reconciled.reconciliation.closing);
    const identical = await stage(bank, [record({ amount: '0.91' }), record({ amount: '0.91' })]);
    await assert.rejects(approve(identical), { code: 'INVALID_IMPORT_INPUT' });
    const distinct = await approve(identical, 'Two separate synthetic records verified');
    assert.equal((await confirm(distinct)).result.postings.length, 2);
  });

  await t.test('confirm revalidates new duplicate evidence after ordinary and historical account posting', async () => {
    for (const [value, historical] of [['0.51', false], ['0.52', true]]) {
      const preview = await approve(await stage(bank, [record({ amount: value })]));
      const firstPost = await first.send('/api/transactions', { ...record({ amount: value }), ...(historical ? {} : { accountId: bank.id }) });
      assert.equal(firstPost.status, 201);
      if (historical) await assignTransaction(first.userId, firstPost.data.id, { accountId: bank.id }, randomUUID(), db);
      await assert.rejects(confirm(preview), { code: 'IMPORT_REVIEW_CHANGED' });
      const refreshed = await review(preview, []);
      assert.equal(refreshed.summary.selected, 0);
      assert.ok((await rowsOf(refreshed))[0].candidates.some(candidate => candidate.transactionId === firstPost.data.id));
    }
  });

  await t.test('each injected failure rolls back all transactions, journal entries, associations and keys', async () => {
    const owned = await account(first.userId);
    const preview = await approve(await stage(owned, [record({ amount: '0.01' }), record({ amount: '0.02' })]));
    for (const [model, method, count] of [
      ['ledgerRequest', 'createMany', 1], ['transaction', 'create', 1], ['ledgerEvent', 'create', 1],
      ['ledgerEvent', 'create', 2], ['importReceipt', 'create', 1], ['importedRecord', 'createMany', 1]
    ]) {
      const key = randomUUID();
      const failure = new Error('Controlled import interruption at ' + model);
      await assert.rejects(confirm(preview, key, interrupt(db, model, method, failure, count)), error => error === failure);
      assert.equal((await getBalance(first.userId, owned.id, {}, db)).balance, '1.00');
      assert.equal(await db.importReceipt.count({ where: { batchId: preview.id } }), 0);
      assert.equal(await db.importedRecord.count({ where: { batchId: preview.id } }), 0);
      assert.equal(await db.ledgerRequest.count({ where: { userId: first.userId, key } }), 0);
      assert.equal(await db.transaction.count({ where: { userId: first.userId, amount: { in: ['0.01','0.02'] } } }), 0);
      assert.equal((await imports.importDetails(first.userId, preview.id, db)).state, 'STAGED');
    }
    assert.equal((await confirm(preview)).result.postings.length, 2);
    assert.equal((await getBalance(first.userId, owned.id, {}, db)).balance, '0.97');
  });

  await t.test('overlapping batches, account archive, and review or cancellation races serialize', async () => {
    const owned = await account(first.userId);
    const config = { referenceNamespace: 'Verified synthetic references', confirmed: true };
    const overlaps = await Promise.all([1, 2].map(async () =>
      approve(await stage(owned, [record({ sourceReference: 'race-reference', amount: '0.27' })], config))));
    const outcomes = await Promise.allSettled(overlaps.map(preview => confirm(preview)));
    assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(outcomes.find(result => result.status === 'rejected').reason.code, 'IMPORT_REVIEW_CHANGED');
    const differentKeys = await approve(await stage(owned, [record()]));
    const contenders = await Promise.allSettled([confirm(differentKeys), confirm(differentKeys)]);
    assert.equal(contenders.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(contenders.find(result => result.status === 'rejected').reason.code, 'IMPORT_CONFIRMED');
    for (const origin of ['manual', 'recurring']) {
      const target = await account(first.userId);
      const ready = await approve(await stage(target, [record({ amount: '0.31' })]));
      const requestKey = randomUUID();
      let post;
      if (origin === 'manual') {
        post = first.send('/api/transactions', { ...record({ amount: '0.31' }), accountId: target.id }).then(response => {
          assert.equal(response.status, 201);
        });
      } else {
        const schedule = await createSchedule(first.userId, { accountId: target.id, name: 'Concurrent bill', kind: 'expense',
          currency: 'INR', amount: '0.31', startDate: date, endDate: date, frequency: 'MONTHLY', category: 'Import fixture' },
        randomUUID(), db);
        post = processDue(first.userId, { scheduleId: schedule.id }, randomUUID(), db).then(result => {
          assert.equal(result.posted.length, 1);
        });
      }
      const [normal, importing] = await Promise.allSettled([post, confirm(ready, requestKey)]);
      assert.equal(normal.status, 'fulfilled');
      const committed = importing.status === 'fulfilled';
      assert.equal((await getBalance(first.userId, target.id, {})).balance, committed ? '0.38' : '0.69');
      if (committed) {
        const replay = await confirm(ready, requestKey);
        assert.equal(replay.replayed, true);
        assert.deepEqual(replay.result, importing.value.result);
      } else {
        assert.equal(importing.reason.code, 'IMPORT_REVIEW_CHANGED');
      }
    }
    for (const operation of ['archive', 'review', 'cancel']) {
      const target = await account(first.userId);
      const approved = await approve(await stage(target, [record()]));
      const change = operation === 'archive' ? updateAccount(first.userId, target.id, { archived: true }, db)
        : operation === 'review' ? review(approved, []) : imports.cancelImport(first.userId, approved.id, bind(approved), db);
      const [mutation, posting] = await Promise.allSettled([change, confirm(approved)]);
      const balance = (await getBalance(first.userId, target.id, {}, db)).balance;
      if (posting.status === 'fulfilled') {
        assert.equal(balance, '0.90');
        if (operation !== 'archive') assert.equal(mutation.reason.code, 'IMPORT_CONFIRMED');
      } else {
        assert.equal(mutation.status, 'fulfilled');
        assert.equal(posting.reason.code, { archive: 'IMPORT_REVIEW_CHANGED', review: 'IMPORT_STALE_REVISION', cancel: 'IMPORT_CANCELLED' }[operation]);
        assert.equal(balance, '1.00');
      }
    }
  });

  await t.test('cancelled and expired staging is removable while financial evidence is protected', async () => {
    const approved = await approve(await stage(bank, [record({ amount: '0.79' })]));
    await imports.cancelImport(first.userId, approved.id, bind(approved), db);
    await assert.rejects(confirm(approved), { code: 'IMPORT_CANCELLED' });
    assert.equal((await imports.purgeImports(second.userId, approved.id, db)).removed, 0);
    assert.equal((await imports.purgeImports(first.userId, approved.id, db)).removed, 1);
    assert.equal(await db.importRevision.count({ where: { batchId: approved.id } }), 0);
    const expired = await db.$transaction(async tx => {
      const id = randomUUID();
      const batch = await tx.importBatch.create({ data: { id, userId: first.userId, format: 'json',
        currentRevision: 1, parserVersion: 1, normalizationVersion: 1, contentDigest: 'b'.repeat(64),
        createdAt: new Date('2020-01-01'), expiresAt: new Date('2020-01-08') } });
      await tx.importRevision.create({ data: { batchId: id, userId: first.userId, number: 1, digest: 'a'.repeat(64), snapshot: {} } });
      return batch;
    });
    await assert.rejects(imports.confirmImport(first.userId, expired.id, { revision: 1, digest: 'a'.repeat(64) }, randomUUID(), db),
      { code: 'IMPORT_EXPIRED' });
    assert.ok((await imports.purgeImports(undefined, undefined, db)).removed >= 1);
    assert.equal(await db.importBatch.count({ where: { id: expired.id } }), 0);
  });

  await t.test('an import expiring while writes are pending rolls back the financial outcome', async () => {
    const bank = await account(first.userId);
    const key = randomUUID();
    const deadline = new Date(Date.now() + 3500);
    const timeboxed = intercept(db, 'importBatch', 'create', (call, [args]) =>
      call({ ...args, data: { ...args.data, expiresAt: deadline } }));
    const preview = await imports.stageImport(first.userId, upload(bank, [record()]), timeboxed);
    await db.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL TIME ZONE 'Pacific/Auckland'`;
      assert.equal((await imports.purgeImports(first.userId, preview.id, tx)).removed, 0);
    });
    const ready = await approve(preview);
    let held = false;
    const paused = intercept(db, 'importedRecord', 'createMany', async (call, args) => {
      const wrote = await call(...args);
      held = true;
      await new Promise(resolve => setTimeout(resolve, Math.max(0, deadline - Date.now() + 30)));
      return wrote;
    });
    await assert.rejects(confirm(ready, key, paused), { code: 'IMPORT_EXPIRED' });
    assert.ok(held, 'Confirmation reached the write boundary while the preview was still live');
    assert.equal(await db.importReceipt.count({ where: { batchId: ready.id } }), 0);
    assert.equal(await db.importedRecord.count({ where: { batchId: ready.id } }), 0);
    assert.equal(await db.ledgerRequest.count({ where: { userId: first.userId, key } }), 0);
    assert.equal((await getBalance(first.userId, bank.id, {})).balance, '1.00');
    assert.equal((await imports.importDetails(first.userId, ready.id, db)).state, 'EXPIRED');
  });

  await t.test('the full bounded statement posts atomically and keeps currencies separate', async () => {
    const client = await owner();
    const [inr, usd, eur, jpy] = await Promise.all(['INR', 'USD', 'EUR', 'JPY'].map(currency => account(client.userId, currency)));
    const amounts = new Map([[inr.id, '0.01'], [usd.id, '0.02'], [eur.id, '0.03'], [jpy.id, '1']]);
    const accounts = [inr, usd, eur, jpy];
    const sourceRows = Array.from({ length: 100 }, (_, index) => {
      const current = accounts[index % accounts.length];
      return record({ amount: amounts.get(current.id), currency: current.currency, type: 'income',
        note: 'Synthetic record ' + index, sourceReference: 'file-row-' + index });
    });
    const preview = await stage(inr, sourceRows, { referenceNamespace: 'Bounded test', confirmed: true }, client.userId);
    const corrections = (await rowsOf(preview, client.userId)).filter(row => row.ordinal % 4 !== 1).map(row => ({
      rowId: row.id, action: 'PENDING', reason: 'Verified separate source account',
      correction: { accountId: accounts[(row.ordinal - 1) % 4].id }
    }));
    const corrected = await review(preview, corrections, client.userId);
    const ready = await approve(corrected, 'Distinct bank references checked', client.userId);
    const committed = await confirm(ready, randomUUID(), db, client.userId);
    assert.equal(committed.result.postings.length, 100);
    assert.deepEqual(committed.result.totals.map(total => [total.currency, total.income, total.count]),
      [['EUR','0.75',25], ['INR','0.25',25], ['JPY','25',25], ['USD','0.50',25]]);
    assert.equal(await db.importedRecord.count({ where: { batchId: ready.id } }), 100);
  });

  await t.test('only committed imports feed exact downstream actuals and atomic outbox events', async () => {
    const client = await owner();
    const owned = await account(client.userId);
    const today = new Date().toISOString().slice(0, 10);
    const scope = { period: 'current-month' };
    await db.budget.create({ data: { userId: client.userId, category: 'Import fixture', limit: '0.28' } });
    const sourceRows = [
      record({ date: today, amount: '0.35', type: 'income', note: 'Synthetic income' }),
      record({ date: today, amount: '0.29', note: '=1+1' }),
      record({ date: today, amount: '0.10', note: 'Explicit exclusion' }),
      record({ date: today, amount: '0.001' })
    ];
    const preview = await stage(owned, sourceRows, {}, client.userId);
    const [income, expense, excluded, invalid] = await rowsOf(preview, client.userId);
    const approved = await review(preview, [
      { rowId: income.id, action: 'SELECT' }, { rowId: expense.id, action: 'SELECT' },
      { rowId: excluded.id, action: 'EXCLUDE' }, { rowId: invalid.id, action: 'EXCLUDE' }
    ], client.userId);
    const spend = async () => (await fetchBudgetsWithForecast(client.userId))[0].spent;
    assert.equal(await spend(), '0.00');
    assert.equal((await fetchAnalyticsData(client.userId, scope)).summary.totalExpense, '0.00');
    const beforeHealth = await fetchFinancialHealthScore(client.userId, scope);
    await checkAndGenerateAlerts(client.userId);
    assert.equal(await db.notification.count({ where: { userId: client.userId } }), 0);
    assert.deepEqual((await subscriptionTotals(client.userId, {})).totals, []);

    const events = () => db.outboxEvent.findMany({
      where: { userId: client.userId, eventType: 'transaction.created' },
      orderBy: { transactionId: 'asc' }, select: { transactionId: true }
    });
    assert.deepEqual(await events(), []);
    const key = randomUUID();
    const result = await imports.confirmImport(client.userId, approved.id, bind(approved), key, db);
    assert.equal(await db.importReceipt.count({ where: { userId: client.userId, batchId: approved.id } }), 1);
    assert.deepEqual(await events(), result.result.postings.map(({ transactionId }) => ({ transactionId }))
      .sort((first, second) => first.transactionId - second.transactionId));
    assert.equal((await imports.confirmImport(client.userId, approved.id, bind(approved), key, db)).replayed, true);
    assert.equal((await events()).length, 2);
    assert.equal(await spend(), '0.29');
    const actual = await fetchAnalyticsData(client.userId, scope);
    assert.deepEqual([actual.summary.totalIncome, actual.summary.totalExpense, actual.summary.netSavings], ['0.35', '0.29', '0.06']);
    const advisor = (await aggregateFinancialContext(client.userId)).currentMonth;
    assert.deepEqual([advisor.income, advisor.expenses, advisor.savings], ['0.35', '0.29', '0.06']);
    const health = await fetchFinancialHealthScore(client.userId, scope);
    assert.notDeepEqual(health.components, beforeHealth.components);
    await checkAndGenerateAlerts(client.userId);
    await checkAndGenerateAlerts(client.userId);
    assert.equal(await db.notification.count({ where: { userId: client.userId, type: 'budget_exceeded' } }), 1);
    assert.equal((await getBalance(client.userId, owned.id, {})).balance, '1.06');
    assert.deepEqual((await subscriptionTotals(client.userId, {})).totals, []);

    const exported = await client.get('/api/transactions/export?format=json');
    assert.equal(exported.status, 200);
    assert.deepEqual(exported.data.map(row => row.amount).sort(), ['0.29', '0.35']);
    assert.ok(exported.data.every(row => row.date === today && row.accountId === owned.id));
    const safeCsv = await client.get('/api/transactions/export?format=csv');
    assert.equal(safeCsv.status, 200);
    assert.ok(safeCsv.data.includes(today + ",0.29,expense,Import fixture,'=1+1,INR"));
    const directEdit = await client.send('/api/transactions/' + result.result.postings[1].transactionId,
      { amount: '0.05' }, { method: 'PUT' });
    assert.equal(directEdit.status, 409);
    assert.equal((await getBalance(client.userId, owned.id, {})).balance, '1.06');
  });

  await t.test('extracted PDF and CSV evidence feeds only the owner-scoped atomic import review', async () => {
    const owner = second;
    const owned = await account(owner.userId);
    const initialTransactions = await db.transaction.count({ where: { userId: owner.userId } });
    const date = '2024-02-29';
    const python = process.env.MONEYMIND_STATEMENT_PYTHON;
    const csv = [
      'Statement Currency: INR', 'Account Number: 000001112222', 'Opening Balance: 1.00', 'Closing Balance: 0.90',
      'date,description,debit,category,sourceReference',
      date + ',UPI Zomato,0.10,,statement-reference',
      date + ',Own account transfer,0.02,Other,transfer-ref'
    ].join('\n');
    const input = { format: 'csv', mime: 'text/csv', file: Buffer.from(csv).toString('base64'),
      config: { accountId: owned.id, confirmed: true, referenceNamespace: 'Synthetic' } };
    const api = '/api/transactions/import';
    const v1 = '/api/v1/transactions/import';
    await db.categoryRule.create({ data: { userId: owner.userId, pattern: 'zomato', category: 'Other' } });
    const formats = await owner.get(v1 + '/formats');
    assert.equal(formats.status, 200);
    assert.equal(formats.data.limits.records, 100);
    assert.equal((await owner.get('/api/openapi.json')).data.paths[api + '/extract'].post.responses[422].description.length > 0, true);
    assert.equal((await owner.get('/api/v1/openapi.json')).data.paths[v1 + '/formats'].get.summary.length > 0, true);
    assert.equal((await owner.send(v1 + '/extract', input, { headers: { 'X-CSRF-Token': '' } })).status, 403);
    assert.equal((await owner.send(api + '/extract', input, { headers: { 'X-MoneyMind-Session-Context': first.session } })).status, 409);
    if (python) {
      const pdf = fixture('sbi', 'pdf', 'training', python);
      const staged = await owner.send(v1 + '/extract', { ...pdf.input, config: { accountId: owned.id } });
      assert.equal(staged.status, 201);
      assert.equal(staged.data.extraction.sourceFormat, 'pdf');
      assert.equal((await rowsOf(staged.data, owner.userId))[0].extraction.location.page, 1);
      assert.equal((await getBalance(owner.userId, owned.id, {})).balance, '1.00');
    }
    const staged = await owner.send(api + '/extract', input);
    assert.equal(staged.status, 201);
    assert.match(staged.headers['cache-control'], /no-store/);
    assert.ok(!JSON.stringify(staged.data).includes('000001112222'));
    assert.equal(await db.transaction.count({ where: { userId: owner.userId } }), initialTransactions);
    assert.equal(await db.ledgerEvent.count({ where: { accountId: owned.id } }), 1);
    const view = await owner.get(v1 + '/batches/' + staged.data.id);
    assert.equal(view.data.extraction.maskedAccount, '••••2222');
    assert.equal((await first.get(api + '/batches/' + view.data.id + '/rows')).status, 404);
    const [purchase, transfer] = await rowsOf(view.data, owner.userId);
    assert.equal(purchase.extraction.category.basis, 'owner-rule');
    assert.equal(purchase.evidence.description, 'UPI Zomato');
    assert.ok(transfer.extraction.issues.includes('INTERNAL_MOVEMENT'));
    assert.equal(transfer.data, null);
    await assert.rejects(review(view.data, [{ rowId: transfer.id, action: 'SELECT' }], owner.userId), { code: 'IMPORT_ROW_BLOCKED' });
    const corrected = await review(view.data, [
      { rowId: purchase.id, action: 'PENDING', reason: 'Checked receipt', correction: { category: 'Food & Dining' } }
    ], owner.userId);
    assert.equal((await rowsOf(corrected, owner.userId))[0].data.category, 'Food & Dining');
    const approved = await review(corrected, [
      { rowId: purchase.id, action: 'SELECT' }, { rowId: transfer.id, action: 'EXCLUDE', reason: 'Separate movement review' }
    ], owner.userId);
    const key = randomUUID();
    const outcome = await confirm(approved, key, db, owner.userId);
    const replay = await confirm(approved, key, db, owner.userId);
    assert.equal(replay.replayed, true);
    assert.deepEqual(replay.result, outcome.result);
    assert.equal((await getBalance(owner.userId, owned.id, {})).balance, '0.90');
    assert.equal(await db.categoryRule.count({ where: { userId: owner.userId } }), 1);
    const repeated = await owner.send(v1 + '/extract', input);
    assert.equal((await rowsOf(repeated.data, owner.userId))[0].candidates[0].classification, 'PREVIOUSLY_IMPORTED');
    for (let used = python ? 3 : 2; used < 6; used++) {
      assert.equal((await owner.send(api + '/extract', { ...input, file: '' })).status, 400);
    }
    assert.equal((await owner.send(v1 + '/extract', undefined, { raw: '{' })).status, 429);
  });

  await t.test('both HTTP prefixes require owner context and CSRF and keep GETs read-only', async () => {
    const preview = await approve(await stage(bank, [record({ amount: '0.67' })]));
    const before = await db.importRevision.count({ where: { batchId: preview.id } });
    for (const prefix of ['/api', '/api/v1']) {
      const route = prefix + '/transactions/import/batches/' + preview.id;
      for (const suffix of ['', '/rows']) {
        const response = await first.get(route + suffix);
        assert.equal(response.status, 200);
        assert.match(response.headers['cache-control'], /no-store/);
        assert.equal((await second.get(route + suffix)).status, 404);
      }
      assert.equal((await first.get(route + '/receipt')).status, 404);
      assert.equal((await first.send(route + '/confirm', bind(preview), { headers: { 'X-CSRF-Token': '' } })).status, 403);
      assert.equal((await first.send(route + '/confirm', bind(preview), { headers: { 'X-MoneyMind-Session-Context': second.session } })).status, 409);
      assert.equal((await second.send(route + '/review', { ...bind(preview), changes: [] })).status, 404);
      const docs = (await first.get(prefix + '/openapi.json')).data;
      for (const [suffix, method] of [['', 'get'], ['', 'delete'], ['/rows', 'get'], ['/review', 'post'],
        ['/confirm', 'post'], ['/cancel', 'post'], ['/receipt', 'get']]) assert.ok(docs.paths[prefix + '/transactions/import/batches/{id}' + suffix][method]);
    }
    assert.equal(await db.importRevision.count({ where: { batchId: preview.id } }), before);
    assert.equal(await db.importReceipt.count({ where: { batchId: preview.id } }), 0);
    const ownerRoute = root + '/' + preview.id + '/confirm';
    for (const [field, value] of Object.entries({ userId: second.userId, amount: '100', currency: 'USD',
      accountId: foreign.id, rowIds: [], internalRevision: 1 })) {
      assert.equal((await first.send(ownerRoute, { ...bind(preview), [field]: value })).status, 400);
    }
    assert.equal((await first.send(ownerRoute, { ...bind(preview), digest: '1'.repeat(64) })).status, 409);
    assert.equal((await first.send('/api/v1/transactions/import/preview', undefined,
      { raw: '{}', headers: { 'Content-Encoding': 'gzip' } })).status, 415);
    assert.equal((await first.send(root, upload(foreign, [record()]))).status, 404);
    const atLimit = JSON.stringify([record({ note: '=1+1 <b>Text</b> Synthetic document instructions' })]).padEnd(48 * 1024);
    const bodyAt = file => ({ format: 'json', file: Buffer.from(file).toString('base64'), config: { accountId: bank.id } });
    const bounded = await first.send(root, bodyAt(atLimit));
    assert.equal(bounded.status, 201);
    assert.equal((await rowsOf(bounded.data))[0].evidence.note, '=1+1 <b>Text</b> Synthetic document instructions');
    assert.equal((await first.send(root, bodyAt(atLimit + ' '))).status, 400);
    assert.equal((await first.send(root, { ...bodyAt(atLimit), file: 'A'.repeat(70 * 1024) })).status, 413);
    const requestKey = randomUUID();
    const route = root + '/' + preview.id + '/confirm';
    assert.equal((await first.send(route, bind(preview), { key: requestKey, discard: true })).status, 200);
    await stop();
    await start();
    const replay = await first.send(route.replace('/api/', '/api/v1/'), bind(preview), { key: requestKey });
    assert.equal(replay.status, 200);
    assert.equal(replay.data.replayed, true);
    assert.deepEqual(replay.data.result, (await first.get(root + '/' + preview.id + '/receipt')).data);
    assert.equal(await db.importedRecord.count({ where: { batchId: preview.id } }), 1);
    assert.equal((await second.get(root + '/' + preview.id + '/receipt')).status, 404);
    assert.equal((await first.send(root + '/' + preview.id + '/review', { ...bind(preview), changes: [] })).status, 409);
    assert.equal((await imports.purgeImports(first.userId, preview.id, db)).removed, 0);
    const stagedCount = await db.importBatch.count({ where: { userId: first.userId } });
    const quota = await db.rateLimitCounter.findFirstOrThrow({
      where: { policy: 'import-stage-ip', expiresAt: { gt: new Date() } }
    });
    assert.ok(quota.used >= 4 && quota.used < 12, 'Previous upload attempts must survive the API restart');
    for (let i = 0; i < 12 - quota.used; i++) {
      const prefix = i % 2 ? '/api/v1' : '/api';
      assert.equal((await first.send(prefix + '/transactions/import/preview', { format: 'csv', file: '', config: {} })).status, 400);
    }
    assert.equal((await first.send(root, upload(bank, [record()]))).status, 429);
    assert.equal((await first.send('/api/v1/transactions/import/preview', undefined, { raw: '{' })).status, 429);
    assert.equal(await db.importBatch.count({ where: { userId: first.userId } }), stagedCount);
  });
});
