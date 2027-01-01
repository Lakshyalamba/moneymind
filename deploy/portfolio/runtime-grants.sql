\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
  IF current_database() <> 'moneymind_portfolio' OR current_user <> 'release_owner'
     OR session_user <> current_user
     OR NOT EXISTS (SELECT FROM pg_database
                    WHERE datname = current_database() AND pg_get_userbyid(datdba) = current_user)
     OR NOT EXISTS (SELECT FROM pg_roles runtime
                    WHERE runtime.rolname = 'app_runtime' AND runtime.rolcanlogin
                      AND NOT (runtime.rolsuper OR runtime.rolcreatedb OR runtime.rolcreaterole
                               OR runtime.rolreplication OR runtime.rolbypassrls)
                      AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member = runtime.oid))
     OR (SELECT count(*) FROM public."_prisma_migrations"
         WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) <> 10 THEN
    RAISE EXCEPTION 'Portfolio grant target refused';
  END IF;
END $$;
REVOKE CONNECT, TEMPORARY ON DATABASE moneymind_portfolio FROM PUBLIC;
GRANT CONNECT ON DATABASE moneymind_portfolio TO app_runtime;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO app_runtime;
SET LOCAL search_path = public, pg_catalog;

GRANT SELECT ON "User", "Transaction", "Goal", "Budget", "RecurringTransaction", "CategoryRule",
  "Notification", "AccountMovement" TO app_runtime;
GRANT UPDATE ("name", "phone", "bio", "profilePhoto", "updatedAt") ON "User" TO app_runtime;
GRANT INSERT, UPDATE ON "Transaction", "Goal", "Budget", "CategoryRule", "Notification",
  "AuthSession", "AuthRefreshCredential", "FinancialAccount", "LedgerRequest",
  "RecurringSchedule", "RecurringOccurrence" TO app_runtime;
GRANT SELECT ON "AuthSession", "AuthRefreshCredential", "FinancialAccount", "LedgerRequest",
  "RecurringSchedule", "RecurringOccurrence" TO app_runtime;
GRANT DELETE ON "Transaction", "Goal", "Budget", "Notification" TO app_runtime;
GRANT USAGE ON SEQUENCE "Transaction_id_seq", "Goal_id_seq", "Budget_id_seq",
  "CategoryRule_id_seq", "Notification_id_seq" TO app_runtime;
GRANT SELECT, INSERT ON "LedgerEvent", "OutboxEvent", "DurableJob",
  "ImportRow", "ImportRevision", "ImportReceipt", "ImportedRecord" TO app_runtime;
GRANT SELECT, INSERT, DELETE ON "ImportBatch" TO app_runtime;
GRANT UPDATE ("currentRevision", "state") ON "ImportBatch" TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON "RateLimitCounter" TO app_runtime;
REVOKE ALL ON public."_prisma_migrations" FROM app_runtime, PUBLIC;
COMMIT;
