import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { lstat } from 'node:fs/promises';
import http from 'node:http';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Prisma, PrismaClient } from '@prisma/client';
import { WebhookError } from '../../modules/webhooks/destination.js';
import { signPayload } from '../../modules/webhooks/webhookService.js';
import { encryptSigningSecret } from '../../modules/webhooks/webhookSecrets.js';
import { runWorker } from '../../modules/processing/worker.js';
import { metrics } from '../../modules/processing/queue.js';
import { createSchedule } from '../../modules/recurrence/scheduleService.js';
import { reportCash } from '../../modules/transactions/reportingQueries.js';
import { waitForServer } from './serverReady.mjs';

const root = process.env.SYSTEM_ROOT;
assert.match(root, /^\/tmp\/mm-system-[a-z0-9_]+$/);
assert.equal((await lstat(root)).isDirectory(), true);
const workerUrl = new URL(process.env.SYSTEM_WORKER_URL);
const observerUrl = process.env.SYSTEM_OBSERVER_URL ? new URL(process.env.SYSTEM_OBSERVER_URL) : null;
const apiUrl = new URL(process.env.DATABASE_URL);
for (const url of [workerUrl, apiUrl, observerUrl].filter(Boolean)) {
  assert.equal(url.hostname, 'localhost');
  assert.equal(url.pathname, '/system_fixture');
  assert.equal(url.searchParams.get('host'), join(root, 'socket'));
}
const receiverPath = join(root, 'receiver.sock');
const destination = 'https://receiver.fixture.invalid';
const date = new Date().toISOString().slice(0, 10);
const report = fields => console.log(JSON.stringify(fields));

function request(socketPath, path, { method = 'GET', headers = {}, raw } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath, path, method, headers }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('error', reject);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, headers: res.headers, body: body ? JSON.parse(body) : null });
        } catch (error) { reject(error); }
      });
    });
    req.on('error', reject);
    req.setTimeout(6000, () => req.destroy(new Error('Fixture request timed out')));
    req.end(raw);
  });
}

async function worker() {
  workerUrl.searchParams.set('connection_limit', '4');
  const db = new PrismaClient({ datasourceUrl: workerUrl.toString() });
  const stop = new AbortController();
  process.once('SIGTERM', () => stop.abort());
  try {
    await db.$connect();
    report({ event: 'fixture_worker_started' });
    await runWorker(db, {
      signal: stop.signal, delivery: true, encryptionKey: Buffer.from(process.env.WEBHOOK_ENCRYPTION_KEY, 'hex'),
      async transport(url, raw, headers) {
        assert.equal(url, destination);
        const response = await request(receiverPath, '/', { method: 'POST', raw, headers });
        if (response.status !== 204) {
          const error = new WebhookError('delivery-status');
          error.httpStatus = response.status;
          throw error;
        }
      }
    });
  } finally {
    await db.$disconnect();
  }
}

async function main() {
  apiUrl.searchParams.set('connection_limit', '2');
  const db = new PrismaClient({ datasourceUrl: apiUrl.toString() });
  if (observerUrl) observerUrl.searchParams.set('connection_limit', '1');
  const observer = observerUrl && new PrismaClient({ datasourceUrl: observerUrl.toString() });
  const authKey = randomBytes(32).toString('hex');
  const key = randomBytes(32);
  const secret = randomBytes(32).toString('hex');
  const children = [];
  const accepted = new Map();
  let invalidDeliveries = 0;
  const seen = new Map();
  const receiver = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString();
    const id = req.headers['x-moneymind-event-id'];
    const delivery = req.headers['x-moneymind-delivery-id'];
    const attempt = Number(req.headers['x-moneymind-attempt']);
    const signature = signPayload(raw, secret, req.headers['x-moneymind-timestamp']);
    const previous = seen.get(id);
    if (req.headers['x-moneymind-signature'] !== signature || req.headers['x-moneymind-signature-version'] !== '2' ||
        req.headers['x-moneymind-event'] !== 'transaction.created' ||
        (previous ? previous.delivery !== delivery || previous.attempt + 1 !== attempt || previous.raw !== raw : attempt !== 1)) {
      invalidDeliveries++;
      return res.writeHead(400).end();
    }
    seen.set(id, { delivery, raw, attempt });
    if (attempt === 1) return res.writeHead(503).end();
    accepted.set(id, (accepted.get(id) ?? 0) + 1);
    return res.writeHead(204).end();
  });
  const runtime = {
    PATH: process.env.PATH, DATABASE_URL: process.env.DATABASE_URL, SYSTEM_ROOT: root,
    SYSTEM_WORKER_URL: workerUrl.toString(), AUTH_ACCESS_TOKEN_KEY: authKey,
    WEBHOOK_ENCRYPTION_KEY: key.toString('hex'), MONEYMIND_SKIP_ENV_FILE: '1'
  };
  function child(script, env = {}) {
    const proc = spawn(process.execPath, [script], { env: { ...runtime, ...env }, stdio: ['ignore', 'pipe', 'ignore'] });
    let output = '';
    proc.stdout.on('data', chunk => { output = (output + chunk.toString()).slice(-128_000); });
    const instance = { proc, output: () => output };
    children.push(instance);
    return instance;
  }
  async function stop({ proc }, signal = 'SIGTERM') {
    if (proc.exitCode !== null || proc.signalCode !== null) return proc.exitCode;
    const exited = once(proc, 'exit');
    proc.kill(signal);
    return (await exited)[0];
  }
  async function api(database = runtime.DATABASE_URL) {
    const socket = join(root, 'api-' + children.length + '.sock');
    const instance = child('src/bootstrap.js', { PORT: socket, DATABASE_URL: database });
    await waitForServer(instance.proc, AbortSignal.timeout(6000));
    return { ...instance, request: (path, options) => request(socket, '/api' + path, options) };
  }
  function call(instance, path, status, { owner, body, key: idem, method = body === undefined ? 'GET' : 'POST', includeMetadata = false } = {}) {
    const headers = owner ? { Authorization: 'Bearer ' + owner.token } : { 'X-MoneyMind-Client': 'bearer' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (idem) headers['Idempotency-Key'] = idem;
    return instance.request(path, { method, headers, raw: body === undefined ? undefined : JSON.stringify(body) }).then(response => {
      assert.equal(response.status, status, method + ' ' + path.split('?')[0] + ' returned ' + (response.body?.code ?? response.status));
      assert.match(response.headers['x-request-id'], /^[a-f0-9-]{36}$/);
      return includeMetadata ? response : response.body;
    });
  }
  let sampler;
  let observing = false;
  let poll;
  const measured = (instance, path, status, options) => call(instance, path, status, { ...options, includeMetadata: true });
  try {
    receiver.listen(receiverPath);
    await once(receiver, 'listening');
    const one = await api();
    let two = await api();
    const ready = await call(one, '/health/ready', 200);
    assert.deepEqual(ready, { status: 'ready', database: 'available', quotaStore: 'available' });
    assert.deepEqual(await call(two, '/v1/health/ready', 200), ready);
    for (const prefix of ['', '/v1']) {
      const { paths } = await call(two, prefix + '/openapi.json', 200);
      assert.ok(paths['/api/health/live'].get.responses[200]);
      assert.ok(paths['/api/health/ready'].get.responses[503]);
    }
    const denied = await api(workerUrl.toString());
    assert.deepEqual(await call(denied, '/health/ready', 503),
      { status: 'unavailable', database: 'available', quotaStore: 'unavailable' });
    assert.equal(await stop(denied), 0);

    const marker = 'financial-marker-never-in-logs';
    const signup = async (instance, name) => {
      const { token, user } = await call(instance, '/signup', 201, {
        body: { name, email: name + '@fixture.invalid', password: randomUUID() }
      });
      return { token, id: user.id };
    };
    const owner = await signup(one, marker);
    const high = await signup(two, 'synthetic-volume');
    const account = (instance, user, name) => call(instance, '/accounts', 201, {
      owner: user, key: randomUUID(), body: { name, currency: 'INR', type: 'CHECKING', openingDate: '2001-01-01', openingBalance: '100.00' }
    });
    const source = await account(one, owner, 'Synthetic source');
    const target = await account(two, owner, 'Synthetic target');
    const other = await account(one, high, 'Synthetic schedule account');
    const archived = await account(two, high, 'Synthetic archived account');
    await call(two, '/accounts/' + source.id + '/balance', 404, { owner: high });
    await call(one, '/budgets', 201, { owner, body: { category: 'Fixtures', limit: 100 } });
    await call(two, '/transfers', 201, {
      owner, key: randomUUID(), body: { sourceId: source.id, destinationId: target.id, currency: 'INR', date, amount: '5.00' }
    });
    await db.$executeRaw`
      INSERT INTO "Transaction" ("userId", amount, type, category, date, note, "updatedAt", currency, kind, "financialDate")
      SELECT ${high.id}, 1.00, entry.kind, 'Fixtures', ${date}, 'Synthetic load', statement_timestamp(),
        'INR', entry.kind::"TransactionKind", ${date}::date
      FROM generate_series(1, 10000) n,
      LATERAL (SELECT CASE WHEN n % 2 = 0 THEN 'income' ELSE 'expense' END AS kind) entry
    `;
    const schedule = (accountId, name, startDate, endDate) => createSchedule(high.id, {
      name, kind: 'expense', frequency: 'MONTHLY', amount: '0.01', category: 'Recurrences',
      startDate, endDate, currency: 'INR', accountId
    }, randomUUID(), db);
    const reversing = await call(one, '/transactions', 201, { owner: high, key: randomUUID(), body: {
      accountId: other.id, amount: '10.17', type: 'expense', currency: 'INR', category: 'Fixtures', date
    } });
    await call(two, '/account-postings/' + reversing.postingId + '/reverse', 201, {
      owner: high, key: randomUUID(), body: { reason: 'Synthetic correction' }
    });
    const beforeWorker = await call(one, '/analytics?period=current-month', 200, { owner: high });
    assert.equal(beforeWorker.summary.totalExpense, '5000.00');
    const broken = await schedule(archived.id, 'Invalid overdue', '2002-01-01', date);
    await call(two, '/accounts/' + archived.id, 200, { owner: high, method: 'PATCH', body: { archived: true } });
    const backlogged = await schedule(other.id, 'Valid overdue', '2001-02-01', date);
    const due = [];
    for (let index = 0; index < 25; index++) due.push((await schedule(other.id, 'One due ' + index, date, date)).id);

    const subscription = await db.webhookSubscription.create({
      data: { userId: owner.id, url: destination, events: ['transaction.created'], isActive: false }
    });
    await db.webhookSubscription.update({ where: { id: subscription.id }, data: {
      isActive: true, encryptedSecret: encryptSigningSecret(secret, subscription, key)
    } });
    const importPath = '/transactions/import';
    const upload = { format: 'csv', mime: 'text/csv', adapter: 'generic',
      config: { accountId: source.id, confirmed: true, currency: 'INR' } };
    await call(two, importPath + '/extract', 400, { owner, body: { ...upload, file: marker } });
    const preview = await call(one, importPath + '/extract', 201, {
      owner, body: { ...upload, file: Buffer.from(
        'Date,Description,Source Reference,Debit,Credit,Running Balance\n' +
        '2024-02-29,UPI Swiggy synthetic,R1,0.41,,99.59'
      ).toString('base64') }
    });
    const batch = importPath + '/batches/' + preview.id;
    await call(two, batch + '/rows', 404, { owner: high });
    const { items } = await call(one, batch + '/rows', 200, { owner });
    assert.equal(items.length, 1);
    const reviewed = await call(two, batch + '/review', 200, {
      owner, body: { revision: preview.revision, digest: preview.digest,
        changes: [{ rowId: items[0].id, action: 'SELECT' }] }
    });
    const confirm = { owner, key: randomUUID(), body: { revision: reviewed.revision, digest: reviewed.digest } };
    const write = { owner, key: randomUUID(), body: {
      accountId: source.id, amount: '0.32', type: 'expense', currency: 'INR', category: 'Fixtures', date, note: marker
    } };
    const backlogBefore = await metrics(db);
    async function startWorker() {
      const instance = child('src/tests/fixtures/systemReadiness.mjs', { SYSTEM_MODE: 'worker' });
      const deadline = performance.now() + 5000;
      while (!instance.output().includes('"event":"fixture_worker_started"')) {
        assert.equal(instance.proc.exitCode, null, 'Synthetic worker exited during startup');
        assert.ok(performance.now() < deadline, 'Synthetic worker startup deadline');
        await delay(25);
      }
      return instance;
    }
    let job = await startWorker();
    let highWater = { queue: backlogBefore.pending, connections: 0 };
    const sample = async () => {
      const [queue, [connection]] = await Promise.all([metrics(db), db.$queryRaw`
        SELECT count(*)::int AS total FROM pg_stat_activity WHERE datname = current_database()
      `]);
      highWater = { queue: Math.max(queue.pending, highWater.queue), connections: Math.max(connection.total, highWater.connections) };
    };
    const samples = [];
    sampler = setInterval(() => {
      if (samples.length < 80) samples.push(sample().catch(() => {}));
    }, 200);
    observing = true;
    const waitSamples = {};
    poll = observer && (async () => {
      while (observing) {
        const rows = await observer.$queryRaw`
          SELECT usename, coalesce(wait_event_type, 'CPU-or-runnable') AS event, count(*)::int AS count
          FROM pg_stat_activity
          WHERE datname = current_database() AND pid <> pg_backend_pid() AND state = 'active'
          GROUP BY 1, 2
        `;
        for (const row of rows) {
          const label = row.usename + ':' + row.event;
          waitSamples[label] = (waitSamples[label] ?? 0) + row.count;
        }
        await delay(80);
      }
      return true;
    })().catch(() => false);
    let committed;
    for (const concurrency of [2, 4, 8]) {
      const started = performance.now();
      let index = 0;
      const times = [];
      const timing = [];
      const operations = Array.from({ length: 24 }, (_, index) => {
        const instance = index % 4 < 2 ? one : two;
        if (index % 2) return async () => {
          const response = await measured(instance, '/transactions?pagination=cursor&limit=25', 200, { owner: high });
          const page = response.body;
          assert.equal(page.transactions.length, 25);
          assert.ok(page.nextCursor);
          return response;
        };
        return async () => {
          const response = await measured(instance, '/analytics?period=current-month', 200, { owner: high });
          const { summary } = response.body;
          assert.equal(summary.totalIncome, '5000.00');
          assert.ok(/^5000\.\d{2}$/.test(summary.totalExpense));
          return response;
        };
      });
      let results;
      if (concurrency === 8) {
        operations.push(
          () => measured(one, batch + '/confirm', 200, confirm),
          () => measured(two, batch + '/confirm', 200, confirm),
          () => measured(one, '/transactions', 201, write),
          () => measured(two, '/transactions', 201, write)
        );
      }
      results = await Promise.all(Array.from({ length: concurrency }, async () => {
        const responses = [];
        while (index < operations.length) {
          const next = index++;
          const began = performance.now();
          const response = await operations[next]();
          const elapsed = performance.now() - began;
          responses.push([next, response.body]);
          const operation = next >= 26 ? 'post' : next >= 24 ? 'confirm' : next % 2 ? 'page' : 'dashboard';
          timing.push({ operation, requestId: response.headers['x-request-id'], clientMs: Math.round(elapsed) });
          times.push(elapsed);
        }
        return responses;
      }));
      if (concurrency === 8) {
        const byIndex = new Map(results.flat());
        assert.deepEqual(byIndex.get(24).result, byIndex.get(25).result);
        assert.notEqual(byIndex.get(24).replayed, byIndex.get(25).replayed);
        assert.equal(byIndex.get(26).id, byIndex.get(27).id);
        committed = { imported: byIndex.get(24).result.postings[0], manual: byIndex.get(26).id };
      }
      const elapsed = performance.now() - started;
      times.sort((a, b) => a - b);
      const percentile = fraction => Math.round(times[Math.ceil(times.length * fraction) - 1] * 10) / 10;
      await new Promise(resolve => setImmediate(resolve));
      const serverTiming = new Map([one, two].flatMap(instance => instance.output().split('\n').flatMap(line => {
        try {
          const entry = JSON.parse(line);
          return entry.event === 'http_request' ? [[entry.requestId, entry.durationMs]] : [];
        } catch { return []; }
      })));
      for (const sample of timing) sample.serverMs = serverTiming.get(sample.requestId);
      assert.ok(timing.some(sample => Number.isFinite(sample.serverMs)), 'Missing API timing correlation');
      report({ event: 'operation_timing', concurrency, timing });
      await sample();
      const rssKiB = [one, two, job].map(({ proc }) =>
        Number(execFileSync('ps', ['-o', 'rss=', '-p', String(proc.pid)], { encoding: 'utf8' }).trim()));
      report({ event: 'http_load', concurrency, requests: times.length, successful: times.length, expected429: 0,
        unexpected: 0, p50Ms: percentile(0.5), p95Ms: percentile(0.95), requestsPerSecond: Math.round(times.length * 1000 / elapsed),
        rssKiB, ...highWater });
    }
    observing = false;
    if (observer) {
      assert.equal(await poll, true, 'Disposable wait sampling failed');
      const rows = await observer.$queryRaw`
        SELECT CASE
          WHEN query LIKE '%RateLimitCounter%' THEN 'quota'
          WHEN query LIKE '%fixed%' AND query LIKE '%RecurringOccurrence%' THEN 'dashboard_expense_breakdown'
          WHEN query LIKE '%Transaction%' AND query LIKE '%SUM%' THEN 'report_sum'
          WHEN query LIKE '%FinancialAccount%' AND query LIKE '%FOR UPDATE%' THEN 'account_lock'
          WHEN query LIKE '%ImportBatch%' AND query LIKE '%FOR UPDATE%' THEN 'import_lock'
          ELSE 'other'
        END AS operation, calls::int, round(total_exec_time::numeric, 2)::text AS total_ms,
          round(max_exec_time::numeric, 2)::text AS max_ms,
          round(coalesce(jit_generation_time + jit_inlining_time + jit_optimization_time + jit_emission_time,0)::numeric,2)::text AS jit_ms
        FROM pg_stat_statements WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
        ORDER BY max_exec_time DESC LIMIT 15
      `;
      report({ event: 'database_timing', waitSamples, rows });
      await reportCash({ async $queryRaw(strings, ...parameters) {
        const query = Prisma.sql(strings, ...parameters);
        const [row] = await observer.$queryRaw`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${query}`;
        const plan = row['QUERY PLAN'][0];
        const counts = [];
        function visit(node) {
          if (node['Relation Name'] === 'LedgerEvent') counts.push(node['Actual Loops']);
          for (const child of node.Plans ?? []) visit(child);
        }
        visit(plan.Plan);
        assert.ok(counts.every(count => count < 1000), 'The 10,000-row report repeatedly rescanned the ledger');
        report({ event: 'dashboard_report_plan', executionMs: plan['Execution Time'],
          sharedHits: plan.Plan['Shared Hit Blocks'], ledgerScanLoops: counts });
        return db.$queryRaw(query);
      } }, high.id, { start: date, end: date });
      await observer.$disconnect();
    }
    assert.equal(await stop(two), 0);
    assert.ok(two.output().includes('api_stopped'));
    two = await api();
    assert.equal((await call(two, '/accounts/' + source.id + '/balance', 200, { owner })).balance, '94.27');
    const advice = await call(two, '/ai/chat', 200, { owner, body: { message: 'Summarize expenses' } });
    assert.equal(advice.success, true);

    const [{ second }] = await db.$queryRaw`SELECT floor(mod(extract(epoch FROM statement_timestamp()), 60))::int AS second`;
    if (second >= 54) await delay((61 - second) * 1000);
    const quotaStarted = performance.now();
    const quotaTimes = [];
    const quotaStatuses = [];
    for (let offset = 0; offset < 62; offset += 8) {
      await Promise.all(Array.from({ length: Math.min(8, 62 - offset) }, async (_, index) => {
        const start = performance.now();
        const { status } = await (index % 2 ? one : two).request('/processing/jobs', {
          headers: { Authorization: 'Bearer ' + owner.token }
        });
        quotaTimes.push(performance.now() - start);
        quotaStatuses.push(status);
      }));
    }
    const successful = quotaStatuses.filter(status => status === 200).length;
    const limited = quotaStatuses.filter(status => status === 429).length;
    assert.equal(successful, 60);
    assert.equal(limited, 2);
    quotaTimes.sort((a, b) => a - b);
    report({ event: 'http_quota_load', concurrency: 8, requests: quotaTimes.length, successful, expected429: limited,
      unexpected: 0, p50Ms: Math.round(quotaTimes[30] * 10) / 10, p95Ms: Math.round(quotaTimes[58] * 10) / 10,
      requestsPerSecond: Math.round(quotaTimes.length * 1000 / (performance.now() - quotaStarted)) });

    const [budget] = await call(one, '/budgets', 200, { owner });
    assert.equal(budget.spent, '0.32');
    assert.equal(budget.remaining, '99.68');
    const summary = await call(two, '/transactions/summary', 200, { owner });
    assert.equal(summary.count, 2);
    assert.equal(summary.totals[0].expenses, '0.73');

    const lockAcquired = Promise.withResolvers();
    const releaseLock = Promise.withResolvers();
    const hold = db.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 FROM "RateLimitCounter" WHERE policy = 'http-ip' FOR UPDATE`;
      lockAcquired.resolve();
      await releaseLock.promise;
    }, { timeout: 5000 });
    try {
      await Promise.race([lockAcquired.promise, hold]);
      const started = performance.now();
      const blocked = await call(one, '/transactions', 503, { owner });
      assert.equal(blocked.code, 'RATE_LIMIT_UNAVAILABLE');
      const elapsed = Math.round(performance.now() - started);
      assert.ok(elapsed < 2500);
      report({ event: 'quota_lock_timeout', durationMs: elapsed });
    } finally {
      releaseLock.resolve();
      await hold;
    }

    const restartStarted = performance.now();
    await stop(job, 'SIGKILL');
    const recoveredSchedule = await schedule(other.id, 'Due during worker outage', date, date);
    job = await startWorker();
    const racedSchedule = await schedule(other.id, 'Worker and manual process race', date, date);
    const processManually = {
      owner: high, key: randomUUID(), body: { scheduleId: racedSchedule.id }
    };
    const manualResult = await call(one, '/recurring/process', 200, processManually);
    assert.deepEqual(await call(two, '/recurring/process', 200, processManually), manualResult);
    const deadline = performance.now() + 25_000;
    let posted = 0;
    let invalid = 0;
    let postedAfterRestart = 0;
    while (performance.now() < deadline) {
      [posted, invalid, postedAfterRestart] = await Promise.all([
        db.recurringOccurrence.count({ where: { scheduleId: { in: due } } }),
        db.durableJob.count({ where: { state: 'DEAD', kind: 'RECURRENCE', payload: { path: ['scheduleId'], equals: broken.id } } }),
        db.recurringOccurrence.count({ where: { scheduleId: recoveredSchedule.id } })
      ]);
      if (accepted.size === 2 && posted === due.length && invalid === 1 && postedAfterRestart === 1) break;
      await delay(150);
    }
    assert.equal(await stop(job), 0);
    clearInterval(sampler);
    await Promise.all(samples);
    assert.equal(posted, due.length);
    assert.equal(postedAfterRestart, 1);
    assert.equal(await db.recurringOccurrence.count({ where: { scheduleId: racedSchedule.id } }), 1);
    assert.equal(invalid, 1);
    assert.equal(invalidDeliveries, 0);
    assert.deepEqual([...accepted.values()], [1, 1]);
    assert.equal(await db.durableJob.count({ where: { kind: 'WEBHOOK_DELIVERY', state: 'SUCCEEDED', attempts: 2 } }), 2);
    const { imported, manual } = committed;
    const receipt = await call(two, batch + '/receipt', 200, { owner });
    await call(one, batch + '/receipt', 404, { owner: high });
    assert.deepEqual(receipt.postings, [imported]);
    const records = await db.importedRecord.findMany({ where: { userId: owner.id, batchId: preview.id } });
    assert.equal(await db.importReceipt.count({ where: { userId: owner.id } }), 1);
    assert.equal(records.length, 1);
    assert.deepEqual([records[0].rowId, records[0].transactionId, records[0].accountId], [items[0].id, imported.transactionId, source.id]);
    const messages = await db.outboxEvent.findMany({ where: { userId: owner.id, eventType: 'transaction.created' } });
    assert.deepEqual(messages.map(event => event.transactionId).sort(), [imported.transactionId, manual].sort());
    for (const event of messages) {
      const delivery = seen.get(event.id);
      assert.equal(JSON.parse(delivery.raw).data.transactionId, event.transactionId);
      assert.equal(delivery.attempt, 2);
    }
    const overdueCount = await db.recurringOccurrence.count({ where: { scheduleId: backlogged.id } });
    assert.ok(overdueCount >= 3 && overdueCount < 75);
    const [{ missing }] = await db.$queryRaw`
      SELECT count(*)::int AS missing FROM "RecurringOccurrence" o
      WHERE o."userId" = ${high.id} AND 1 <> (
        SELECT count(*) FROM "OutboxEvent" e WHERE e."userId" = o."userId"
          AND e."transactionId" = o."transactionId" AND e."eventType" = 'transaction.created'
      )
    `;
    assert.equal(missing, 0);
    report({ event: 'worker_restart', recoveryMs: Math.round(performance.now() - restartStarted),
      eligibleSchedulesCompleted: posted, invalidSchedulesTerminal: invalid, overdueOccurrences: overdueCount,
      verifiedWebhookDeliveries: accepted.size, queueAfter: await metrics(db), ...highWater });

    const log = children.map(instance => instance.output()).join('');
    for (const sensitive of [marker, owner.token, high.token, secret, key.toString('hex'), 'receiver.fixture.invalid']) {
      assert.ok(!log.includes(sensitive), 'Sensitive fixture content reached operational logs');
    }
    assert.ok(log.includes('"event":"statement_extraction_failed"'));
    assert.ok(log.includes('"event":"api_dependency_readiness"'));
    assert.ok(log.includes('"event":"http_request"'));
    assert.ok(log.includes('"outcome":"rejected"'));
    assert.ok(log.includes('"outcome":"timeout"'));
    await db.$disconnect();
    // Use the private cluster only. Keep the same API processes through the outage and recovery.
    execFileSync('pg_ctl', ['-D', join(root, 'data'), '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' });
    assert.deepEqual(await call(one, '/health/live', 200), { status: 'live' });
    assert.deepEqual(await call(two, '/health/ready', 503),
      { status: 'unavailable', database: 'unavailable', quotaStore: 'unknown' });
    assert.deepEqual(await call(one, '/transactions', 503, { owner }), {
      code: 'RATE_LIMIT_UNAVAILABLE', error: 'Request quota temporarily unavailable. Try again shortly.'
    });
    execFileSync('pg_ctl', ['-D', join(root, 'data'), '-l', join(root, 'server.log'),
      '-o', "-c listen_addresses='' -k " + join(root, 'socket'), '-w', 'start'], { stdio: 'ignore' });
    const restartedAt = performance.now();
    for (const instance of [one, two]) {
      let probe;
      do {
        probe = await instance.request('/health/ready');
        if (probe.status === 200) break;
        assert.equal(probe.status, 503);
        await delay(150);
      } while (performance.now() - restartedAt < 10_000);
      assert.equal(probe.body.status, 'ready');
    }
    report({ event: 'database_reconnect', readyAfterMs: Math.round(performance.now() - restartedAt) });
    assert.equal((await call(one, '/accounts/' + source.id + '/balance', 200, { owner })).balance, '94.27');
    for (const instance of [one, two]) assert.equal(await stop(instance), 0);
    const [{ sessions }] = await db.$queryRaw`
      SELECT count(*)::int AS sessions FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()
    `;
    assert.ok(sessions <= 1, 'API, worker, and readiness connections must close on shutdown');
    report({ event: 'system_readiness_passed', thirdPartyEgress: false });
  } finally {
    observing = false;
    await poll;
    clearInterval(sampler);
    await Promise.all(children.map(instance => stop(instance, 'SIGKILL')));
    receiver.close();
    await observer?.$disconnect();
    await db.$disconnect();
  }
}

if (process.env.SYSTEM_MODE === 'worker') await worker();
else await main();
