import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { purgeImports } from '../imports/importService.js';
import { processScheduledJob } from '../recurrence/processor.js';
import { assertJob, JobFailure } from './contracts.js';
import { claimJobs, isCurrentLease, metrics, settleJob } from './queue.js';
import { scheduleCleanup, scheduleRecurrence } from './scheduler.js';
import { deliver, fanout } from './webhooks.js';

const databaseRetry = new Set(['P1001', 'P1002', 'P1008', 'P1017', 'P2024', 'P2028', 'P2034', 'LEDGER_BUSY']);
const recurrenceFailures = {
  ACCOUNT_ARCHIVED: 'account_archived',
  OCCURRENCE_INCOMPLETE: 'occurrence_incomplete',
  BEFORE_ACCOUNT_OPENING: 'before_account_opening'
};

export async function executeJob(db, job, options = {}) {
  try {
    assertJob(job);
    if (job.kind === 'WEBHOOK_FANOUT') return await fanout(db, job);
    if (job.kind === 'WEBHOOK_DELIVERY') return await deliver(db, job, options);
    if (job.kind === 'IMPORT_CLEANUP') return await db.$transaction(async tx => {
      if (!await isCurrentLease(tx, job, { lock: true })) return { state: 'CANCELLED', code: 'lease_lost' };
      const { removed } = await purgeImports(undefined, undefined, tx);
      return { count: removed };
    });
    const result = await processScheduledJob(db, job);
    return result.stale ? { state: 'CANCELLED', code: 'schedule_changed' } : { count: result.posted.length };
  } catch (error) {
    if (error instanceof JobFailure) {
      return { state: error.retry ? 'RETRY' : 'DEAD', code: error.code, retryAfterMs: error.retryAfterMs };
    }
    if (databaseRetry.has(error?.code)) return { state: 'RETRY', code: 'database_transient' };
    if (job.kind === 'RECURRENCE' && error?.status === 404) return { state: 'CANCELLED', code: 'schedule_missing' };
    return { state: 'DEAD', code: recurrenceFailures[error?.code] ?? 'internal_failure' };
  }
}

export async function workerTick(db, { workerId, concurrency = 4, signal, onAttempt = () => {}, ...options }) {
  if (signal?.aborted) return { count: 0, recovered: 0, reaped: 0 };
  const { jobs, recovered, reaped } = await claimJobs(db, workerId, { limit: concurrency, delivery: options.delivery });
  const results = await Promise.allSettled(jobs.map(async job => {
    const started = performance.now();
    const outcome = await executeJob(db, job, options);
    const settled = await settleJob(db, job, outcome);
    let state = outcome.state ?? 'SUCCEEDED';
    if (state === 'RETRY' && job.attempts >= job.maxAttempts) state = 'DEAD';
    onAttempt({ kind: job.kind, state: settled ? state : 'STALE', durationMs: Math.round(performance.now() - started) });
  }));
  return { count: jobs.length, recovered, reaped, settlementErrors: results.filter(result => result.status === 'rejected').length };
}

export async function runWorker(db, { signal, log = entry => console.log(JSON.stringify(entry)), ...options }) {
  const workerId = randomUUID();
  let nextSchedule = 0;
  let nextMetrics = 0;
  while (!signal.aborted) {
    try {
      if (performance.now() >= nextSchedule) {
        await scheduleRecurrence(db);
        await scheduleCleanup(db);
        nextSchedule = performance.now() + 2000;
      }
      const tick = await workerTick(db, {
        ...options, workerId, signal, onAttempt: report => log({ event: 'worker_attempt', ...report })
      });
      if (tick.recovered || tick.reaped || tick.settlementErrors) log({ event: 'worker_recovery', ...tick });
      if (performance.now() >= nextMetrics) {
        log({ event: 'worker_queue', ...await metrics(db) });
        nextMetrics = performance.now() + 30_000;
      }
    } catch {
      log({ event: 'worker_database_error' });
    }
    await delay(500, undefined, { signal }).catch(error => {
      if (error.name !== 'AbortError') throw error;
    });
  }
}
