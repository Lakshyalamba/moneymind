import { Prisma } from '@prisma/client';
import { retryDelay } from './contracts.js';

export const leaseSeconds = 45;
const maxClaim = 4;

export async function claimJobs(db, workerId, { limit = maxClaim, delivery = false } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > maxClaim) throw new RangeError('Invalid claim limit');
  return db.$transaction(async tx => {
    // A committed recurrence receipt can outlive the final lease even if the worker never settled the job.
    const reaped = await tx.$executeRaw`
      WITH exhausted AS (
        SELECT id FROM "DurableJob" WHERE state = 'RUNNING' AND "leaseUntil" <= statement_timestamp()
          AND attempts = "maxAttempts"
        ORDER BY "leaseUntil", id LIMIT 20 FOR UPDATE SKIP LOCKED
      ), outcomes AS (
        SELECT expired.id, receipt.response FROM exhausted expired
        JOIN "DurableJob" job ON job.id = expired.id
        LEFT JOIN "LedgerRequest" receipt ON job.kind = 'RECURRENCE'
          AND receipt."userId" = job."userId" AND receipt.operation = 'recurrence.worker'
          AND receipt.key = 'worker:' || job.id
          AND receipt.response->>'scheduleId' = job.payload->>'scheduleId'
          AND jsonb_typeof(receipt.response->'posted') = 'array'
      )
      UPDATE "DurableJob" job SET
        state = CASE WHEN outcomes.response IS NULL THEN 'DEAD'::"DurableJobState"
          WHEN outcomes.response->'stale' = 'true'::jsonb THEN 'CANCELLED'::"DurableJobState"
          ELSE 'SUCCEEDED'::"DurableJobState" END,
        "leaseOwner" = NULL, "leaseUntil" = NULL,
        "finishedAt" = statement_timestamp(), "updatedAt" = statement_timestamp(),
        "failureCode" = CASE WHEN outcomes.response IS NULL THEN 'lease_exhausted'
          WHEN outcomes.response->'stale' = 'true'::jsonb THEN 'schedule_changed' END,
        "resultCount" = CASE WHEN COALESCE(outcomes.response->'stale', 'false'::jsonb) <> 'true'::jsonb
          THEN jsonb_array_length(outcomes.response->'posted') END
      FROM outcomes WHERE job.id = outcomes.id
    `;
    const scope = delivery ? Prisma.empty : Prisma.sql`AND kind <> 'WEBHOOK_DELIVERY'`;
    const jobs = await tx.$queryRaw`
      WITH eligible AS (
        SELECT id, state AS "previousState" FROM "DurableJob"
        WHERE attempts < "maxAttempts" ${scope}
          AND ((state IN ('PENDING','RETRY') AND "availableAt" <= statement_timestamp()
            AND "scheduledAt" <= statement_timestamp())
            OR (state = 'RUNNING' AND "leaseUntil" <= statement_timestamp()))
        ORDER BY CASE WHEN state = 'RUNNING' THEN "leaseUntil" ELSE GREATEST("availableAt","scheduledAt") END, id
        LIMIT ${limit} FOR UPDATE SKIP LOCKED
      )
      UPDATE "DurableJob" job SET state = 'RUNNING', "leaseOwner" = ${workerId}::uuid,
        "leaseUntil" = statement_timestamp() + ${leaseSeconds}::int * interval '1 second',
        attempts = job.attempts + 1, generation = job.generation + 1, "updatedAt" = statement_timestamp()
      FROM eligible WHERE job.id = eligible.id
      RETURNING job.*, eligible."previousState"
    `;
    return { jobs, reaped, recovered: jobs.filter(job => job.previousState === 'RUNNING').length };
  }, { timeout: 5000 });
}

export async function isCurrentLease(db, job, { lock = false } = {}) {
  const [row] = await db.$queryRaw`
    SELECT 1 AS live FROM "DurableJob" WHERE id = ${job.id}::uuid AND state = 'RUNNING'
      AND "leaseOwner" = ${job.leaseOwner}::uuid AND generation = ${job.generation}
      AND "leaseUntil" > statement_timestamp() ${lock ? Prisma.sql`FOR UPDATE` : Prisma.empty}
  `;
  return Boolean(row);
}

export async function settleJob(db, job, { state = 'SUCCEEDED', code = null, count = null, retryAfterMs = 0, random } = {}) {
  if (!['SUCCEEDED','CANCELLED','DEAD','RETRY'].includes(state)) throw new RangeError('Invalid outcome');
  const result = state === 'RETRY' && job.attempts >= job.maxAttempts ? 'DEAD' : state;
  const delay = result === 'RETRY' ? retryDelay(job.attempts, retryAfterMs, random) : 0;
  return db.$executeRaw`
    UPDATE "DurableJob" SET state = ${result}::"DurableJobState",
      "availableAt" = CASE WHEN ${result} = 'RETRY'
        THEN statement_timestamp() + ${delay}::int * interval '1 millisecond' ELSE "availableAt" END,
      "leaseOwner" = NULL, "leaseUntil" = NULL, "resultCount" = ${count},
      "finishedAt" = CASE WHEN ${result} = 'RETRY' THEN NULL ELSE statement_timestamp() END,
      "updatedAt" = statement_timestamp(), "failureCode" = ${code}
    WHERE id = ${job.id}::uuid AND state = 'RUNNING' AND "leaseOwner" = ${job.leaseOwner}::uuid
      AND generation = ${job.generation} AND "leaseUntil" > statement_timestamp()
  `;
}

export async function metrics(db) {
  const [sample] = await db.$queryRaw`
    SELECT count(*) FILTER (WHERE state IN ('PENDING','RETRY'))::int AS pending,
      count(*) FILTER (WHERE state IN ('PENDING','RETRY') AND available."ready" <= statement_timestamp())::int AS eligible,
      count(*) FILTER (WHERE state = 'RUNNING')::int AS running,
      count(*) FILTER (WHERE state = 'SUCCEEDED')::int AS completed,
      count(*) FILTER (WHERE state = 'RETRY')::int AS retrying,
      count(*) FILTER (WHERE state = 'DEAD')::int AS terminal,
      COALESCE(EXTRACT(EPOCH FROM (statement_timestamp() -
        min(available."ready") FILTER (WHERE state IN ('PENDING','RETRY') AND available."ready" <= statement_timestamp()))),0)::int AS "oldestEligibleSeconds"
    FROM "DurableJob" CROSS JOIN LATERAL (SELECT GREATEST("availableAt","scheduledAt") AS "ready") available
  `;
  return sample;
}
