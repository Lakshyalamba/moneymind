export async function scheduleRecurrence(db) {
  return db.$executeRaw`
    WITH candidates AS (
      SELECT schedule.id, schedule."userId", schedule."nextDue", schedule.version,
        'recurrence:' || schedule.id || ':' || schedule.version || ':' || schedule."nextDue" || ':' ||
          account."updatedAt" AS key
      FROM "RecurringSchedule" schedule
      JOIN "FinancialAccount" account ON account.id = schedule."accountId" AND account."userId" = schedule."userId"
      WHERE schedule.status = 'ACTIVE' AND schedule."nextDue" <= (statement_timestamp() AT TIME ZONE 'UTC')::date
    )
    INSERT INTO "DurableJob" (kind, "userId", payload, "dedupeKey")
    SELECT 'RECURRENCE', candidates."userId",
      jsonb_build_object('scheduleId', candidates.id, 'version', candidates.version,
        'due', to_char(candidates."nextDue", 'YYYY-MM-DD')), candidates.key
    FROM candidates WHERE NOT EXISTS (SELECT 1 FROM "DurableJob" job WHERE job."dedupeKey" = candidates.key)
    ORDER BY candidates."nextDue", candidates.id LIMIT 20 ON CONFLICT ("dedupeKey") DO NOTHING
  `;
}

export async function scheduleCleanup(db) {
  return db.$executeRaw`
    INSERT INTO "DurableJob" (kind, payload, "dedupeKey")
    VALUES ('IMPORT_CLEANUP', '{}'::jsonb, 'import-cleanup:' || floor(extract(epoch FROM statement_timestamp()) / 60))
    ON CONFLICT ("dedupeKey") DO NOTHING
  `;
}
