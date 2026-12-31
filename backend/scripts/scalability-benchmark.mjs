import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';

const { PrismaClient } = createRequire(resolve('package.json'))('@prisma/client');

const url = new URL(process.env.DATABASE_URL);
const socket = process.env.MONEYMIND_BENCHMARK_SOCKET;
assert.ok(socket?.startsWith('/tmp/mm-bench-') && url.searchParams.get('host') === socket && url.pathname === '/perf');
assert.ok((await lstat(socket)).isDirectory());
const services = path => import(pathToFileURL(resolve('src/modules', path)));
const { fetchTransactions, transactionSummary } = await services('transactions/transactionsService.js');
const { fetchAnalyticsData, fetchFinancialHealthScore } = await services('analytics/analyticsService.js');
const { fetchBudgetsWithForecast } = await services('budgets/budgetsService.js');
const { aggregateFinancialContext } = await services('ai/aiService.js');
const { createAccount } = await services('ledger/postingService.js');
const { getBalance } = await services('ledger/ledgerReads.js');
const { createSchedule } = await services('recurrence/scheduleService.js');
const { subscriptionTotals } = await services('recurrence/reads.js');
const { fetchNotifications } = await services('notifications/notificationsService.js');
const { confirmImport, importRows, reviewImport, stageImport } = await services('imports/importService.js');
const quota = await import(pathToFileURL(resolve('src/shared/middleware/rateLimit.js')));
const { claimJobs, settleJob } = await services('processing/queue.js');
const { publishEvent } = await services('processing/outbox.js');
const { duplicateEvidence } = await services('imports/duplicates.js');
const { scheduleRecurrence } = await services('processing/scheduler.js');

const db = new PrismaClient();
const now = new Date();
const today = now.toISOString().slice(0, 10);
const monthStart = today.slice(0, 7) + '-01';
const sizes = [100, 1000, 10000];
const runs = 50;
const rounded = value => Math.round(value * 100) / 100;
const owners = [];
async function queryCount() {
  const [row] = await db.$queryRaw`
    SELECT COALESCE(sum(calls), 0)::int AS calls FROM pg_stat_statements
      WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
        AND query !~* 'pg_stat_statements|^(BEGIN|COMMIT|ROLLBACK|SET)'
  `;
  return row.calls;
}
try {
  const system = await db.$queryRaw`SELECT version(), current_setting('shared_buffers') AS buffers,
    current_setting('max_connections') AS "maxConnections"`;
  console.log(JSON.stringify({ node: process.version, platform: process.platform, cpu: process.arch,
    system: system[0], clientPoolLimit: 6, benchmarkProcesses: 1, apiProcesses: 0, workerProcesses: 0,
    method: 'serial service calls, one first sample and 50 warm samples per workload; size counts unassigned transactions per owner' }));
  for (let owner = 0; owner < 4; owner++) {
    const { id } = await db.user.create({ data: { name: 'Synthetic benchmark', email: 'scale-' + owner + '@fixture.invalid' } });
    const currency = ['INR', 'USD', 'EUR', 'JPY'][owner];
    const account = await createAccount(id, { name: 'Synthetic opening', type: 'CHECKING', currency,
      openingDate: '2020-01-01', openingBalance: '100' }, randomUUID(), db);
    await createSchedule(id, { name: 'Synthetic monthly', accountId: account.id, currency, kind: 'expense',
      amount: '5', category: 'Fixtures', startDate: monthStart, frequency: 'MONTHLY', subscription: true }, randomUUID(), db);
    owners.push({ id, currency, account: account.id });
  }
  const [{ id, account }] = owners;
  await db.budget.create({ data: { userId: id, category: 'Fixtures', limit: '200.00' } });
  for (const owner of owners) await db.notification.createMany({
    data: Array.from({ length: 120 }, (_, n) => ({
      userId: owner.id, type: 'budget_warning', title: 'Synthetic warning', message: 'Synthetic',
      createdAt: new Date(now.getTime() - n * 1000)
    }))
  });
  await db.$executeRaw`ANALYZE "Notification"`;
  const staged = await stageImport(id, { format: 'json', config: { accountId: account }, file: Buffer.from(JSON.stringify([
    { date: today, type: 'expense', currency: 'INR', category: 'Fixtures', amount: '0.99', note: 'Synthetic statement' }
  ])).toString('base64') }, db);
  const { items: [row] } = await importRows(id, staged.id, {}, db);
  const reviewed = await reviewImport(id, staged.id, { revision: staged.revision, digest: staged.digest,
    changes: [{ rowId: row.id, action: 'SELECT' }] }, db);
  await confirmImport(id, staged.id, { revision: reviewed.revision, digest: reviewed.digest }, randomUUID(), db);
  const sampleImport = { id: randomUUID(), sourceIdentity: null,
    data: { date: today, accountId: account, currency: 'INR', amount: '0.99', type: 'expense', note: 'Synthetic statement' } };
  await db.$transaction(tx => publishEvent(tx, { userId: id, eventType: 'goal.completed', reference: 'bench-completed' }));
  const { jobs: [fanout] } = await claimJobs(db, randomUUID(), { limit: 1 });
  await settleJob(db, fanout, { count: 0 });
  await db.$transaction(tx => publishEvent(tx, { userId: id, eventType: 'goal.completed', reference: 'bench-pending' }));
  const workloads = {
    transactionList: () => fetchTransactions(id, { limit: '25' }),
    exactSummary: () => transactionSummary(id, {}),
    dashboard: () => fetchAnalyticsData(id, { period: 'current-month' }),
    health: () => fetchFinancialHealthScore(id, { period: 'current-month' }),
    budgets: () => fetchBudgetsWithForecast(id),
    advisor: () => aggregateFinancialContext(id),
    balance: () => getBalance(id, account, {}),
    subscriptions: () => subscriptionTotals(id, {}),
    notifications: () => fetchNotifications(id),
    jobStatusRead: () => db.durableJob.findMany({ where: { userId: id }, take: 25,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, state: true, kind: true, attempts: true } }),
    dueDiscovery: () => scheduleRecurrence(db),
    importDuplicateRead: async () => {
      const candidate = { ...sampleImport, candidates: [] };
      await duplicateEvidence(db, id, [candidate]);
      return candidate.candidates;
    }
  };
  let prior = 0;
  for (const size of sizes) {
    for (const owner of owners) {
      // Bulk rows represent valid unassigned cash flow, with no fabricated journal, import or delivery.
      await db.$executeRaw`
        INSERT INTO "Transaction" ("userId", amount, type, category, date, note, "updatedAt", currency, kind, "financialDate")
        SELECT ${owner.id}, CASE WHEN ${owner.currency} = 'JPY' THEN (n % 30 + 1)::numeric ELSE (n % 30 + 1)::numeric / 100 END,
          entry.kind, 'Fixtures', entry.day::text, 'Synthetic transaction', statement_timestamp(),
          ${owner.currency}::"TransactionCurrency", entry.kind::"TransactionKind", entry.day
        FROM generate_series(${prior + 1}::integer, ${size}::integer) n,
        LATERAL (SELECT CASE WHEN n % 3 = 0 THEN 'income' ELSE 'expense' END AS kind,
          CASE WHEN n % 2 = 0 THEN ${today}::date ELSE ${monthStart}::date - (n % 365) - 1 END AS day) entry
      `;
    }
    prior = size;
    await db.$executeRaw`ANALYZE "Transaction"`;
    const plans = await db.$queryRaw`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
      SELECT id FROM "Transaction" WHERE "userId" = ${id}
      ORDER BY "financialDate" DESC NULLS LAST, id DESC LIMIT 25`;
    const guard = await db.$queryRaw`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
      SELECT 1 FROM "Transaction" t WHERE t."userId" = ${id} AND t.currency IS DISTINCT FROM 'INR'::"TransactionCurrency"
      AND NOT EXISTS (SELECT 1 FROM "LedgerEvent" posting JOIN "LedgerEvent" reversal ON reversal."reversesId" = posting.id
        WHERE posting."transactionId" = t.id AND posting."userId" = t."userId") LIMIT 1`;
    const notices = await db.$queryRaw`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
      SELECT id, title FROM "Notification" WHERE "userId" = ${id} ORDER BY "createdAt" DESC, id DESC LIMIT 100`;
    const [edge] = await db.$queryRaw`SELECT id, to_char("financialDate", 'YYYY-MM-DD') AS day
      FROM "Transaction" WHERE "userId" = ${id}
      ORDER BY "financialDate" DESC NULLS LAST, id DESC OFFSET ${Math.floor(size * 0.75)} LIMIT 1`;
    const continued = await db.$queryRaw`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
      SELECT id FROM "Transaction" WHERE "userId" = ${id}
        AND ("financialDate" < ${edge.day}::date OR ("financialDate" = ${edge.day}::date AND id < ${edge.id})
          OR "financialDate" IS NULL)
      ORDER BY "financialDate" DESC NULLS LAST, id DESC LIMIT 25`;
    const dateTie = await db.$queryRaw`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
      SELECT id FROM "Transaction" WHERE "userId" = ${id} AND "financialDate" = ${edge.day}::date AND id < ${edge.id}
      ORDER BY "financialDate" DESC NULLS LAST, id DESC LIMIT 25`;
    const followingDates = await db.$queryRaw`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
      SELECT id FROM "Transaction" WHERE "userId" = ${id} AND "financialDate" < ${edge.day}::date
      ORDER BY "financialDate" DESC NULLS LAST, id DESC LIMIT 25`;
    const summaryPlan = await db.$queryRaw`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
      SELECT t.currency, t.kind, SUM(t.amount), COUNT(*) FROM "Transaction" t
      WHERE t."userId" = ${id} AND t.currency IS NOT NULL AND t."financialDate" IS NOT NULL
        AND t.kind IN ('income','expense')
        AND NOT EXISTS (SELECT 1 FROM "LedgerEvent" p JOIN "LedgerEvent" r ON r."reversesId" = p.id
          WHERE p."transactionId" = t.id AND p."userId" = t."userId")
      GROUP BY t.currency, t.kind`;
    console.log(JSON.stringify({ size, owners: owners.length, plan: plans[0]['QUERY PLAN'],
      guard: guard[0]['QUERY PLAN'], notices: notices[0]['QUERY PLAN'],
      continued: continued[0]['QUERY PLAN'], dateTie: dateTie[0]['QUERY PLAN'], followingDates: followingDates[0]['QUERY PLAN'], summaryPlan: summaryPlan[0]['QUERY PLAN'] }));
    for (const [workload, work] of Object.entries(workloads)) {
      const start = performance.now();
      let first;
      let firstFailure = null;
      try { first = await work(); }
      catch (error) {
        firstFailure = /stack depth limit exceeded/.test(error.message) ? 'postgres_stack_depth' : error.code ?? error.name;
      }
      const firstMs = rounded(performance.now() - start);
      const samples = [];
      let failures = 0;
      const beforeQueries = await queryCount();
      const batch = performance.now();
      for (let i = 0; i < runs; i++) {
        const start = performance.now();
        try { await work(); samples.push(performance.now() - start); }
        catch { failures++; }
      }
      const duration = performance.now() - batch;
      const queries = await queryCount() - beforeQueries;
      samples.sort((a, b) => a - b);
      const percentile = p => samples.length ? rounded(samples[Math.ceil(samples.length * p) - 1]) : null;
      console.log(JSON.stringify({ size, workload, firstMs, samples: runs, p50: percentile(.5), p95: percentile(.95),
        failures, firstFailure, queries, responseBytes: first === undefined ? null : Buffer.byteLength(JSON.stringify(first)), throughput: rounded(samples.length * 1000 / duration),
        durationMs: rounded(duration), peakRssKiB: process.resourceUsage().maxRSS }));
    }
  }
  for (const owner of owners) await db.$executeRaw`
    INSERT INTO "Notification" ("userId", type, title, message, "createdAt", "updatedAt")
    SELECT ${owner.id}, 'budget_warning', 'Synthetic warning', 'Synthetic',
      statement_timestamp() - make_interval(secs => n), statement_timestamp()
    FROM generate_series(121, 10000) n
  `;
  await db.$executeRaw`ANALYZE "Notification"`;
  const notices = await db.$queryRaw`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
    SELECT id, title FROM "Notification" WHERE "userId" = ${id} ORDER BY "createdAt" DESC, id DESC LIMIT 100`;
  console.log(JSON.stringify({ notificationRowsPerOwner: 10000, plan: notices[0]['QUERY PLAN'] }));

  const local = quota.createIpRateLimiter?.({ limit: 1, message: 'benchmark' });
  async function throttle(address) {
    if (quota.consumeQuota) return (await quota.consumeQuota(db, 'benchmark-ip', 'ip:' + address, 1)).allowed;
    return local({ ip: address }, { status: () => ({ json: () => false }) }, () => true);
  }
  for (const expected of [true, false]) {
    const elapsed = [];
    let mismatches = 0;
    for (let index = 1; index <= runs; index++) {
      const address = '192.0.2.' + index;
      const start = performance.now();
      if (await throttle(address) !== expected) mismatches++;
      elapsed.push(performance.now() - start);
    }
    elapsed.sort((a, b) => a - b);
    console.log(JSON.stringify({ quotaStorage: quota.consumeQuota ? 'postgresql' : 'process',
      allowed: expected, measurements: runs, p50: rounded(elapsed[24]), p95: rounded(elapsed[47]), mismatches }));
  }
} finally {
  await db.$disconnect();
}
