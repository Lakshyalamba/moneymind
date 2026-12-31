"""Exercise the baseline against a newly initialized, socket-only PostgreSQL cluster."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import secrets
import subprocess
import tempfile
import time
from urllib.parse import quote


BACKEND = Path(__file__).resolve().parents[1]
BASELINE = BACKEND / "prisma/migrations/0_init/migration.sql"
SESSION_MIGRATION = BACKEND / "prisma/migrations/1_auth_sessions/migration.sql"
GOOGLE_MIGRATION = BACKEND / "prisma/migrations/2_google_oauth/migration.sql"
WEBHOOK_MIGRATION = BACKEND / "prisma/migrations/3_webhook_secret_encryption/migration.sql"
FINANCIAL_MIGRATION = BACKEND / "prisma/migrations/4_transaction_financial_core/migration.sql"
LEDGER_MIGRATION = BACKEND / "prisma/migrations/5_account_ledger/migration.sql"
RECURRING_MIGRATION = BACKEND / "prisma/migrations/6_recurring_engine/migration.sql"
IMPORT_MIGRATION = BACKEND / "prisma/migrations/7_atomic_import/migration.sql"
PROCESSING_MIGRATION = BACKEND / "prisma/migrations/8_durable_processing/migration.sql"
SCALABILITY_MIGRATION = BACKEND / "prisma/migrations/9_scalability/migration.sql"
IMPORT_TABLES = ("ImportBatch", "ImportRow", "ImportRevision", "ImportReceipt", "ImportedRecord")
PRIOR_DIGESTS = {
    BASELINE: "e9b1b1cd70f13c8435a76e59777f3d639d5a7f1135c7e5d732dd8db2620eb317",
    SESSION_MIGRATION: "8b30784327ae8ba6f0f127c4435b37c4ac30ad6ab309a55ba736b6083a5c6c5e",
    GOOGLE_MIGRATION: "95e117f074509f00289d53dd17054af720334549dc09ece2c613da6cc1695807",
    WEBHOOK_MIGRATION: "d94cce5a6558b1b7f4972e61cce9aa5502711c7e78c81d08a9cce5d52d9369d8",
    FINANCIAL_MIGRATION: "075f97b86644d4164663efad893d9358205e17ba6f16ee23adb6c0f2938aa57c",
    LEDGER_MIGRATION: "bfef3dfbfa732f4a78aec04c0df1a2dea42b45e6afe1a9424853f293937a09e5",
    RECURRING_MIGRATION: "006dfa709adb3f9dd579522ab4c014f52b28a97c055e678b10de7184260b59be",
    PROCESSING_MIGRATION: "302462e7a5ea02e13a53e00d85185c5c2ad051959e81d9a5d09af286616b9e70",
    IMPORT_MIGRATION: "b0faf86d81893a61e15e22e4000832c238b0e34232d04b8b25691401366753fe",
}
FIXTURE = BACKEND / "scripts/migration-rehearsal-fixture.sql"
PRISMA = ["node", "node_modules/prisma/build/index.js"]
SCHEMA = "prisma/schema.prisma"
MODELS = (
    "User", "Transaction", "Goal", "Budget", "RecurringTransaction",
    "CategoryRule", "Notification", "WebhookSubscription",
)
ENV = {"PATH": os.environ["PATH"], "LC_ALL": "C", "CI": "true", "MONEYMIND_SKIP_ENV_FILE": "1"}


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def test_failure_summary(output):
    failures, diagnostics, suite = [], [], []
    inside_failure = False
    safe_value = r"(?:-?[0-9]+|true|false|null|undefined|\[redacted\])"
    oauth_error = (
        r"error: 'OAuth (?:fixture API failed to start|test request timed out|"
        r"fixture response was not valid JSON|assertion (?:equal|ok|match|deepEqual): "
        rf"expected {safe_value}, actual {safe_value})'"
    )
    oauth_diagnostic = (
        r"# oauth (?:fixture [a-zA-Z0-9_= .-]{1,140}|http (?:GET|POST) "
        r"/api/[a-zA-Z0-9/_-]+ status=(?:[0-9]{3}|error) duration_ms=[0-9]+)"
    )
    for line in map(str.strip, output.splitlines()):
        if re.fullmatch(r"not ok [0-9]+ - [a-zA-Z0-9 .(),/_-]{1,140}", line):
            failures.append(line)
            inside_failure = True
        elif line == "...":
            inside_failure = False
        elif re.fullmatch(r"Running [0-9]+ test files:|# (?:tests|pass|fail|cancelled|skipped|duration_ms) [0-9.]+", line):
            suite.append(line)
        elif re.fullmatch(oauth_diagnostic, line):
            diagnostics.append(line)
        elif inside_failure:
            if (re.fullmatch(r"(?:duration_ms: [0-9.]+|failureType: '[a-zA-Z]+')", line)
                    or re.fullmatch(oauth_error, line)
                    or line in {
                        "error: 'Fixture API exited before listening'",
                        "error: 'Fixture API readiness cancelled by test deadline'",
                    }):
                failures.append(line)
            elif line.startswith(("at ", "location:")):
                location = re.search(r"\b[a-zA-Z0-9]+\.test\.js:[0-9]+(?::[0-9]+)?", line)
                if location:
                    failures.append(location.group())
    return "\n".join(suite + failures[-60:] + diagnostics[-40:])


class Rehearsal:
    def __init__(self, root, accepted_backend=None):
        self.root = root
        self.accepted_backend = accepted_backend
        self.cluster = root / "data"
        self.socket = root / "socket"
        self.passwords = {
            role: secrets.token_hex(24) for role in ("cluster_admin", "release_owner", "app_runtime", "job_runtime")
        }

    def run(self, command, *, label, extra_env=None, sql=None, expected=0, cwd=BACKEND):
        result = subprocess.run(
            command, cwd=cwd, env={**ENV, **(extra_env or {})},
            input=sql, capture_output=True, text=True, timeout=120,
        )
        print(f"{label}: exit {result.returncode}", flush=True)
        # Commands are logged through fixed labels. Never print argv or environment credentials.
        if result.returncode != expected:
            message = result.stdout + result.stderr
            if command[0] == "pg_ctl" and (self.root / "server.log").exists():
                message += (self.root / "server.log").read_text()
            if command[0] == "npm":
                message = test_failure_summary(result.stdout) or "No allowlisted TAP failure details were emitted."
            else:
                message = message[-4000:]
            for password in self.passwords.values():
                message = message.replace(password, "[redacted]")
            raise RuntimeError(f"{label}: expected exit {expected}\n{message}")
        return result

    def boot(self, *, statement_stats=False):
        self.socket.mkdir(mode=0o700)
        password_file = self.root / "bootstrap-password"
        with password_file.open("x") as file:
            os.fchmod(file.fileno(), 0o600)
            file.write(self.passwords["cluster_admin"] + "\n")
        try:
            self.run([
                "initdb", "-D", str(self.cluster), "-U", "cluster_admin",
                "--auth=scram-sha-256", "--pwfile", str(password_file), "--locale=C",
            ], label="initdb (isolated SCRAM cluster)")
        finally:
            password_file.unlink()
        settings = f"-c listen_addresses='' -k {self.socket}"
        if statement_stats:
            settings += " -c shared_preload_libraries=pg_stat_statements"
        self.run([
            "pg_ctl", "-D", str(self.cluster), "-l", str(self.root / "server.log"),
            "-o", settings, "-w", "start",
        ], label="pg_ctl start (private Unix socket, no TCP)")

    def connection(self, database, role):
        return ["-h", str(self.socket), "-p", "5432", "-U", role, "-d", database]

    def sql(self, database, sql, *, role="release_owner", expected=0, label="psql"):
        return self.run([
            "psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose",
            *self.connection(database, role),
        ], label=label, extra_env={"PGPASSWORD": self.passwords[role]},
            sql=sql, expected=expected)

    def url(self, database, role):
        host = quote(str(self.socket), safe="")
        return f"postgresql://{role}:{self.passwords[role]}@localhost/{database}?host={host}"

    def prisma(self, database, args, *, expected=0):
        return self.run(PRISMA + args, label="prisma " + " ".join(args),
                        extra_env={"DATABASE_URL": self.url(database, "release_owner")},
                        expected=expected)

    def compare(self, database, expected=0):
        return self.prisma(database, [
            "migrate", "diff", "--from-schema-datasource", SCHEMA, "--to-schema-datamodel",
            SCHEMA, "--exit-code",
        ], expected=expected)

    def history(self, database, *, pre_webhooks=False, pre_financial=False, pre_ledger=False, pre_recurring=False, pre_import=False, pre_processing=False, pre_scalability=False):
        result = self.sql(database, """
            SELECT migration_name || ':' || checksum
            FROM "_prisma_migrations"
            WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
            ORDER BY migration_name;
        """, label="inspect successful migration history")
        migrations = (BASELINE, SESSION_MIGRATION, GOOGLE_MIGRATION)
        if not pre_webhooks:
            migrations += (WEBHOOK_MIGRATION,)
            if not pre_financial:
                migrations += (FINANCIAL_MIGRATION,)
                if not pre_ledger:
                    migrations += (LEDGER_MIGRATION,)
                    if not pre_recurring:
                        migrations += (RECURRING_MIGRATION,)
                        if not pre_import:
                            migrations += (IMPORT_MIGRATION,)
                            if not pre_processing:
                                migrations += (PROCESSING_MIGRATION,)
                                if not pre_scalability:
                                    migrations += (SCALABILITY_MIGRATION,)
        expected = [f"{path.parent.name}:{hashlib.sha256(path.read_bytes()).hexdigest()}" for path in migrations]
        require(result.stdout.splitlines() == expected, "Unexpected migration history")

    def ledger_catalog(self, database):
        result = self.sql(database, '''
            SELECT json_build_object(
              'movement', pg_get_viewdef('"AccountMovement"'::regclass, true),
              'openingIndex', pg_get_indexdef('"LedgerEvent_one_opening_per_account"'::regclass),
              'checks', (SELECT json_agg(pg_get_constraintdef(oid) ORDER BY conname)
                FROM pg_constraint WHERE conrelid IN ('"FinancialAccount"'::regclass, '"LedgerEvent"'::regclass)
                  AND contype = 'c'),
              'triggers', (SELECT json_agg(pg_get_triggerdef(oid) ORDER BY tgname)
                FROM pg_trigger WHERE tgrelid IN ('"FinancialAccount"'::regclass, '"LedgerEvent"'::regclass, '"Transaction"'::regclass)
                  AND NOT tgisinternal));
        ''', label="inspect ledger view, opening index, checks and immutability triggers")
        catalog = json.loads(result.stdout)
        require("UNION ALL" in catalog["movement"] and "UNIQUE" in catalog["openingIndex"] and
                len(catalog["checks"] or []) == 2 and len(catalog["triggers"] or []) == 4,
                "Ledger SQL invariants are missing")
        return catalog

    def recurrence_catalog(self, database):
        result = self.sql(database, '''
            SELECT json_build_object(
              'checks', (SELECT json_agg(pg_get_constraintdef(oid) ORDER BY conname)
                FROM pg_constraint WHERE conrelid IN ('"RecurringSchedule"'::regclass, '"RecurringOccurrence"'::regclass)
                  AND contype = 'c'),
              'triggers', (SELECT json_agg(pg_get_triggerdef(oid) ORDER BY tgname)
                FROM pg_trigger WHERE tgrelid IN ('"RecurringSchedule"'::regclass, '"RecurringOccurrence"'::regclass)
                  AND NOT tgisinternal));
        ''', label="verify recurrence checks and deferred outcome trigger")
        catalog = json.loads(result.stdout)
        require(len(catalog["checks"] or []) == 2 and len(catalog["triggers"] or []) == 3 and
                any("INITIALLY DEFERRED" in trigger for trigger in catalog["triggers"]),
                "Recurrence SQL invariants are missing")
        return catalog

    def snapshot(self, database, *, original_transactions=False):
        records = {}
        for table in MODELS:
            result = self.sql(database, f'SELECT COALESCE(jsonb_agg(to_jsonb(t) - \'encryptedSecret\' ORDER BY id), \'[]\') FROM "{table}" t;',
                              label=f"snapshot {table}")
            records[table] = json.loads(result.stdout, parse_float=str)
            if table == "WebhookSubscription":
                for row in records[table]:
                    row.pop("deliveryChangedAt", None)
                    row.pop("deliveryRevision", None)
            if table == "Transaction" and original_transactions:
                for row in records[table]:
                    for field in ("currency", "kind", "financialDate", "legacy"):
                        row.pop(field, None)
            if table == "User":
                continue
            orphans = self.sql(database, f'''
                SELECT count(*) FROM "{table}" t LEFT JOIN "User" u ON u.id = t."userId"
                WHERE u.id IS NULL;
            ''', label=f"verify {table} ownership").stdout.strip()
            require(orphans == "0", f"Orphans in {table}")
        totals = self.sql(database, '''
            SELECT u.id AS user_id,
                   (SELECT count(*) FROM "Transaction" t WHERE t."userId" = u.id),
                   (SELECT sum(amount) FROM "Transaction" t WHERE t."userId" = u.id AND type = 'income'),
                   (SELECT sum(amount) FROM "Transaction" t WHERE t."userId" = u.id AND type = 'expense'),
                   (SELECT sum("targetAmount") FROM "Goal" g WHERE g."userId" = u.id),
                   (SELECT sum("currentAmount") FROM "Goal" g WHERE g."userId" = u.id),
                   (SELECT sum("limit") FROM "Budget" b WHERE b."userId" = u.id),
                   (SELECT count(*) FROM "RecurringTransaction" r WHERE r."userId" = u.id)
            FROM "User" u ORDER BY u.id;
        ''', label="per-user counts and exact NUMERIC totals").stdout.strip()
        return {
            "counts": {table: len(rows) for table, rows in records.items()},
            "records_sha256": hashlib.sha256(json.dumps(records, sort_keys=True).encode()).hexdigest(),
            "per_user": totals,
        }

    def import_catalog(self, database):
        rows = self.sql(database, '''
            SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname IN
                ('import_batch_bounds', 'import_row_shape', 'import_revision_shape', 'import_source_identity_shape')
            UNION ALL
            SELECT pg_get_triggerdef(oid) FROM pg_trigger WHERE NOT tgisinternal AND tgname IN
                ('import_batch_lifecycle', 'import_batch_outcome', 'import_receipt_outcome', 'import_record_posting')
            ORDER BY 1;
        ''', label="inspect import lifecycle, immutable evidence relationships and deferred outcome")
        require(len(rows.stdout.splitlines()) == 8, "Import constraints or triggers are missing")
        return rows.stdout

    def grant_runtime(self, database, *, pre_recurring=False, pre_import=False, pre_processing=False, pre_scalability=False):
        tables = ", ".join(f'"{table}"' for table in MODELS)
        writable = ", ".join(f'"{table}"' for table in MODELS if table != "RecurringTransaction")
        deletable = ", ".join(f'"{table}"' for table in MODELS if table not in ("User", "CategoryRule", "RecurringTransaction"))
        sequences = ", ".join(f'"{table}_id_seq"' for table in MODELS)
        self.sql(database, f'''
            REVOKE CREATE ON SCHEMA public FROM PUBLIC;
            GRANT USAGE ON SCHEMA public TO app_runtime;
            GRANT SELECT ON {tables} TO app_runtime;
            GRANT INSERT, UPDATE ON {writable} TO app_runtime;
            REVOKE INSERT, UPDATE, DELETE ON "RecurringTransaction" FROM app_runtime;
            GRANT DELETE ON {deletable} TO app_runtime;
            GRANT SELECT, INSERT, UPDATE ON "AuthSession", "AuthRefreshCredential", "GoogleOAuthTransaction" TO app_runtime;
            GRANT SELECT, INSERT, UPDATE ON "FinancialAccount", "LedgerRequest" TO app_runtime;
            GRANT SELECT, INSERT ON "LedgerEvent" TO app_runtime;
            GRANT SELECT ON "AccountMovement" TO app_runtime;
            GRANT USAGE ON {sequences} TO app_runtime;
            REVOKE ALL ON TABLE "_prisma_migrations" FROM app_runtime, PUBLIC;
        ''', label="grant runtime access to application objects only")
        if not pre_recurring:
            self.sql(database, '''
                GRANT SELECT, INSERT, UPDATE ON "RecurringSchedule", "RecurringOccurrence" TO app_runtime;
            ''', label="grant restricted recurrence reads and writes")

        if not pre_recurring and not pre_import:
            self.sql(database, '''
                GRANT SELECT, INSERT, DELETE ON "ImportBatch" TO app_runtime;
                GRANT UPDATE ("currentRevision", "state") ON "ImportBatch" TO app_runtime;
                GRANT SELECT, INSERT ON "ImportRow", "ImportRevision", "ImportReceipt", "ImportedRecord" TO app_runtime;
            ''', label="grant staged import lifecycle without mutable audit records")

        if not pre_recurring and not pre_import and not pre_processing:
            self.sql(database, '''
                GRANT SELECT, INSERT ON "OutboxEvent", "DurableJob" TO app_runtime;
            ''', label="grant API event publication and status reads")

        if not (pre_recurring or pre_import or pre_processing or pre_scalability):
            self.sql(database, '''
                GRANT SELECT, INSERT, UPDATE, DELETE ON "RateLimitCounter" TO app_runtime;
            ''', label="grant application quota lifecycle")

    def grant_worker(self, database):
        self.sql(database, '''
            GRANT USAGE ON SCHEMA public TO job_runtime;
            GRANT SELECT, INSERT ON "OutboxEvent", "DurableJob" TO job_runtime;
            GRANT UPDATE (state, "leaseOwner", "leaseUntil", attempts, generation, "updatedAt",
                "finishedAt", "failureCode", "availableAt", "resultCount") ON "DurableJob" TO job_runtime;
            GRANT SELECT (id, "userId", url, events, "isActive", "encryptedSecret",
                "deliveryRevision", "deliveryChangedAt") ON "WebhookSubscription" TO job_runtime;
            GRANT SELECT ON "FinancialAccount" TO job_runtime;
            GRANT UPDATE ("updatedAt") ON "FinancialAccount" TO job_runtime;
            GRANT SELECT, UPDATE ON "RecurringSchedule" TO job_runtime;
            GRANT SELECT, INSERT, UPDATE ON "RecurringOccurrence", "LedgerRequest" TO job_runtime;
            GRANT SELECT, INSERT ON "Transaction", "LedgerEvent" TO job_runtime;
            GRANT UPDATE ("updatedAt") ON "Transaction" TO job_runtime;
            GRANT USAGE ON "Transaction_id_seq" TO job_runtime;
            GRANT SELECT, DELETE ON "ImportBatch" TO job_runtime;
            GRANT UPDATE ("state") ON "ImportBatch" TO job_runtime;
        ''', label="grant restricted worker claims, recurrence and staging cleanup")

    def processing_catalog(self, database):
        result = self.sql(database, '''
            SELECT json_build_object(
              'constraints', (SELECT json_agg(pg_get_constraintdef(oid) ORDER BY conname)
                FROM pg_constraint WHERE conrelid IN ('"DurableJob"'::regclass, '"OutboxEvent"'::regclass)),
              'indexes', (SELECT json_agg(indexdef ORDER BY indexname) FROM pg_indexes
                WHERE tablename IN ('DurableJob', 'OutboxEvent') OR indexname = 'durable_schedule_discovery'),
              'trigger', (SELECT pg_get_triggerdef(oid) FROM pg_trigger WHERE tgname = 'webhook_delivery_revision'),
              'function', pg_get_functiondef('advance_webhook_delivery_revision()'::regprocedure));
        ''', label="inspect durable processing constraints, indexes and revision trigger")
        catalog = json.loads(result.stdout)
        require(len(catalog["constraints"]) >= 8 and len(catalog["indexes"]) >= 10 and
                "BEFORE UPDATE" in catalog["trigger"], "Durable processing SQL invariants are missing")
        return catalog

    def rehearse(self, *, coverage, release_backends=None):
        for migration, digest in PRIOR_DIGESTS.items():
            require(hashlib.sha256(migration.read_bytes()).hexdigest() == digest,
                    f"Previously approved migration changed: {migration.parent.name}")

        self.sql("postgres", f'''
            CREATE ROLE release_owner LOGIN PASSWORD '{self.passwords["release_owner"]}';
            CREATE ROLE app_runtime LOGIN PASSWORD '{self.passwords["app_runtime"]}';
            CREATE ROLE job_runtime LOGIN PASSWORD '{self.passwords["job_runtime"]}';
        ''', role="cluster_admin", label="create scoped release and runtime roles")
        for database in ("fresh", "existing", "restored", "integration", "processing", "drift"):
            self.sql("postgres", f'''
                CREATE DATABASE {database} OWNER release_owner;
                REVOKE CONNECT, TEMPORARY ON DATABASE {database} FROM PUBLIC;
                GRANT CONNECT ON DATABASE {database} TO app_runtime, job_runtime;
            ''', role="cluster_admin", label=f"provision disposable database {database}")

        deploy = ["migrate", "deploy", "--schema", SCHEMA]
        status = ["migrate", "status", "--schema", SCHEMA]
        self.prisma("fresh", deploy)
        self.compare("fresh")
        self.prisma("fresh", status)
        fresh_history = self.sql("fresh", 'SELECT row_to_json(t) FROM "_prisma_migrations" t;').stdout
        self.sql("fresh", 'INSERT INTO "User" ("name","email","updatedAt") VALUES (\'Fresh\',\'fresh@fixture.invalid\',now());')
        fresh = self.snapshot("fresh")
        self.prisma("fresh", deploy)
        require(self.snapshot("fresh") == fresh, "Repeated deploy modified fresh database records")
        require(self.sql("fresh", 'SELECT row_to_json(t) FROM "_prisma_migrations" t;').stdout == fresh_history,
                "Repeated deploy modified migration history")
        self.history("fresh")
        ledger_catalog = self.ledger_catalog("fresh")
        recurrence_catalog = self.recurrence_catalog("fresh")
        import_catalog = self.import_catalog("fresh")
        processing_catalog = self.processing_catalog("fresh")
        self.grant_runtime("fresh")
        self.run(["node", "--input-type=module", "-e", """
            import assert from 'node:assert/strict';
            import { PrismaClient } from '@prisma/client';
            const prisma = new PrismaClient();
            try {
                assert.equal(await prisma.user.count(), 1);
                await prisma.$transaction(async tx => {
                    const user = await tx.user.create({data:{name:'Runtime',email:'runtime@fixture.invalid'}});
                    const entry = await tx.transaction.create({data:{
                        userId:user.id, amount:'12.34', date:'2026-12-28', category:'Test',type:'expense',
                        currency:'INR', kind:'expense', financialDate:new Date('2026-12-28')
                    }});
                    assert.equal(entry.amount.toFixed(2), '12.34');
                    await tx.transaction.update({where:{id:entry.id},data:{note:'synthetic'}});
                    await tx.transaction.delete({where:{id:entry.id}});
                });
            } finally { await prisma.$disconnect(); }
        """], label="generated Prisma client runtime read/write", extra_env={"DATABASE_URL": self.url("fresh", "app_runtime")})
        for statement in (
            'CREATE TABLE blocked (id int)', 'ALTER TABLE "User" ADD COLUMN blocked int',
            'DROP TABLE "User"', 'TRUNCATE "Transaction"', 'DELETE FROM "_prisma_migrations"',
            'CREATE SCHEMA blocked', 'CREATE ROLE blocked', 'DELETE FROM "User" WHERE false',
            'DELETE FROM "AuthSession" WHERE false', 'ALTER TABLE "AuthRefreshCredential" ADD COLUMN blocked int',
            'DELETE FROM "GoogleOAuthTransaction" WHERE false',
            'DELETE FROM "FinancialAccount" WHERE false', 'DELETE FROM "LedgerEvent" WHERE false',
            'UPDATE "LedgerEvent" SET "amount" = 0 WHERE false', 'DELETE FROM "LedgerRequest" WHERE false',
            'DELETE FROM "RecurringSchedule" WHERE false', 'DELETE FROM "RecurringOccurrence" WHERE false',
            'UPDATE "ImportRow" SET evidence = evidence WHERE false', 'DELETE FROM "ImportRevision" WHERE false',
            'UPDATE "ImportReceipt" SET result = result WHERE false', 'DELETE FROM "ImportedRecord" WHERE false',
            'UPDATE "ImportBatch" SET "expiresAt" = now() WHERE false',
            'DELETE FROM "RecurringTransaction" WHERE false', 'UPDATE "RecurringTransaction" SET "name" = "name" WHERE false',
        ):
            denied = self.sql("fresh", f"BEGIN; {statement}; ROLLBACK;", role="app_runtime",
                             label=f"runtime rejects {statement}", expected=3)
            require("42501" in denied.stderr, "Expected PostgreSQL insufficient_privilege")

        self.sql("existing", BASELINE.read_text(), label="create representative baseline via reviewed SQL")
        self.prisma("drift", deploy)
        self.sql("existing", FIXTURE.read_text(), label="insert synthetic records across all models")
        self.sql("existing", """
            UPDATE "User" SET "password" = 'synthetic-placeholder-hash',
                "googleId" = 'synthetic-google-id', "refreshToken" = 'synthetic-legacy-value'
            WHERE id = 1;
        """, label="seed representative legacy identity fields")
        self.sql("existing", SESSION_MIGRATION.read_text(), label="provision previous session schema")
        self.sql("existing", """
            INSERT INTO "AuthSession" ("id", "userId", "expiresAt")
              VALUES ('10000000-0000-4000-8000-000000000001', 1, now() + interval '1 day');
            INSERT INTO "AuthRefreshCredential" ("digest", "sessionId")
              VALUES (repeat('a', 64), '10000000-0000-4000-8000-000000000001');
        """, label="seed previous session and synthetic refresh digest")
        auth_snapshot = {}
        for table, order in (("AuthSession", "id"), ("AuthRefreshCredential", "digest")):
            query = f'SELECT jsonb_agg(t ORDER BY "{order}") FROM "{table}" t;'
            auth_snapshot[query] = self.sql("existing", query, label=f"snapshot previous {table}").stdout
        self.sql("existing", """
            UPDATE "User" SET "googleId" = 'synthetic-legacy-subject' WHERE id = 1;
        """, label="seed representative legacy Google association")
        self.sql("existing", GOOGLE_MIGRATION.read_text(), label="provision previous OAuth schema")
        self.sql("existing", """
            INSERT INTO "GoogleOAuthTransaction" ("stateDigest", "browserDigest", "purpose", "expiresAt", "consumedAt")
            VALUES (repeat('d', 64), repeat('e', 64), 'SIGN_IN', now() + interval '5 minutes', now());
        """, label="seed previous OAuth transaction")
        oauth_query = 'SELECT jsonb_agg(t ORDER BY "stateDigest") FROM "GoogleOAuthTransaction" t;'
        auth_snapshot[oauth_query] = self.sql("existing", oauth_query, label="snapshot previous OAuth history").stdout
        # Retain the prior webhook diff assertion against the P0 shape.
        p0_schema = (BACKEND / SCHEMA).read_text().split("enum FinancialAccountType", 1)[0]
        for enum in ("TransactionCurrency", "TransactionKind"):
            p0_schema = re.sub(rf"enum {enum} \{{[^}}]*\}}\s*", "", p0_schema)
        p0_schema = "\n".join(line for line in p0_schema.splitlines() if not (
            re.match(r"^  (currency|kind|financialDate|legacy|financialAccounts|ledgerRequests|accountPosting|recurringSchedules|recurringOccurrence|adoptedSchedule|importBatches|importedRecord|outboxEvents|durableJobs|quotaCounters|deliveryChangedAt|deliveryRevision)\s", line) or
            line.strip() in ("@@index([userId, financialDate])", "@@index([userId, financialDate(sort: Desc), id(sort: Desc)])",
                             "@@index([userId, createdAt(sort: Desc), id(sort: Desc)])", "@@unique([id, userId])")
        ))
        p0_path = self.root / "p0.prisma"
        p0_path.write_text(p0_schema)
        pending_sql = self.prisma("existing", [
            "migrate", "diff", "--from-schema-datasource", SCHEMA,
            "--to-schema-datamodel", str(p0_path), "--script",
        ]).stdout
        require(pending_sql.rstrip() == WEBHOOK_MIGRATION.read_text().rstrip(),
                "Existing database differs by more than the reviewed webhook migration")
        require(self.sql("existing", "SELECT to_regclass('public._prisma_migrations') IS NULL;").stdout.strip() == "t",
                "Existing fixture unexpectedly has migration history")
        before = self.snapshot("existing")
        self.prisma("existing", ["migrate", "resolve", "--applied", "0_init", "--schema", SCHEMA])
        self.prisma("existing", ["migrate", "resolve", "--applied", "1_auth_sessions", "--schema", SCHEMA])
        self.prisma("existing", ["migrate", "resolve", "--applied", "2_google_oauth", "--schema", SCHEMA])
        self.history("existing", pre_webhooks=True)
        self.prisma("existing", status, expected=1)
        self.sql("existing", WEBHOOK_MIGRATION.read_text(), label="apply reviewed P0 webhook schema")
        self.prisma("existing", ["migrate", "resolve", "--applied", "3_webhook_secret_encryption", "--schema", SCHEMA])
        self.history("existing", pre_financial=True)
        self.sql("existing", FINANCIAL_MIGRATION.read_text(), label="apply accepted financial-core schema")
        self.prisma("existing", ["migrate", "resolve", "--applied", "4_transaction_financial_core", "--schema", SCHEMA])
        self.history("existing", pre_ledger=True)
        checkpoint = self.snapshot("existing")
        require(self.sql("existing", "SELECT to_regclass('public.\"FinancialAccount\"') IS NULL;").stdout.strip() == "t",
                "Ledger was present at the accepted checkpoint")
        self.sql("existing", LEDGER_MIGRATION.read_text(), label="apply accepted P1.2 journal schema")
        self.prisma("existing", ["migrate", "resolve", "--applied", "5_account_ledger", "--schema", SCHEMA])
        self.history("existing", pre_recurring=True)
        self.grant_runtime("existing", pre_recurring=True)
        ledger_probe = ["node", "src/tests/fixtures/ledgerRecovery.mjs"]
        self.run([*ledger_probe, "backup"], label="record accepted journal evidence before recurrence upgrade",
                 extra_env={"DATABASE_URL": self.url("existing", "app_runtime")})
        account_snapshot = self.sql("existing", '''
            SELECT (SELECT jsonb_agg(t ORDER BY id) FROM "FinancialAccount" t),
                   (SELECT jsonb_agg(t ORDER BY id) FROM "LedgerEvent" t),
                   (SELECT jsonb_agg(t ORDER BY "userId",operation,key) FROM "LedgerRequest" t);
        ''', label="snapshot P1.2 accounts, ledger and idempotency")
        self.sql("existing", RECURRING_MIGRATION.read_text(), label="apply accepted P1.3 recurring schema")
        self.prisma("existing", ["migrate", "resolve", "--applied", "6_recurring_engine", "--schema", SCHEMA])
        self.history("existing", pre_import=True)
        require(self.snapshot("existing") == checkpoint, "Recurrence upgrade changed checkpoint records or totals")
        require(self.sql("existing", '''
            SELECT (SELECT jsonb_agg(t ORDER BY id) FROM "FinancialAccount" t),
                   (SELECT jsonb_agg(t ORDER BY id) FROM "LedgerEvent" t),
                   (SELECT jsonb_agg(t ORDER BY "userId",operation,key) FROM "LedgerRequest" t);
        ''', label="verify accepted journal evidence after recurrence upgrade").stdout == account_snapshot.stdout,
                "Recurrence upgrade changed P1.2 evidence")
        require(self.sql("existing", 'SELECT count(*) FROM "RecurringSchedule";').stdout.strip() == "0",
                "Migration unexpectedly activated legacy schedules")
        after = self.snapshot("existing", original_transactions=True)
        require(after == before, "Adoption changed user records or financial totals")
        print("Adoption snapshots before and after match:", json.dumps(after, sort_keys=True), flush=True)
        self.grant_runtime("existing", pre_import=True)
        recurring_probe = ["node", "src/tests/fixtures/recurrenceRecovery.mjs"]
        if self.accepted_backend:
            self.run(recurring_probe, label="post accepted P1.3 recurrence before import upgrade",
                     cwd=self.accepted_backend, extra_env={"DATABASE_URL": self.url("existing", "app_runtime")})
        p13_query = '''
            SELECT (SELECT jsonb_agg(t ORDER BY id) FROM "FinancialAccount" t),
                   (SELECT jsonb_agg(t ORDER BY id) FROM "LedgerEvent" t),
                   (SELECT jsonb_agg(t ORDER BY "userId",operation,key) FROM "LedgerRequest" t),
                   (SELECT jsonb_agg(t ORDER BY id) FROM "RecurringSchedule" t),
                   (SELECT jsonb_agg(t ORDER BY "scheduleId","dueDate") FROM "RecurringOccurrence" t);
        '''
        p13_evidence = self.sql("existing", p13_query).stdout
        p13_snapshot = self.snapshot("existing")
        self.prisma("existing", status, expected=1)
        self.sql("existing", IMPORT_MIGRATION.read_text(), label="apply original import migration")
        self.prisma("existing", ["migrate", "resolve", "--applied", IMPORT_MIGRATION.parent.name, "--schema", SCHEMA])
        require(self.snapshot("existing") == p13_snapshot and self.sql("existing", p13_query).stdout == p13_evidence,
                "P1.4 migration changed P1.3 history")
        require(self.sql("existing", 'SELECT count(*) FROM "ImportBatch";').stdout.strip() == "0",
                "Import migration created unexpected financial staging")
        self.grant_runtime("existing", pre_processing=True)
        import_probe = ["node", "src/tests/fixtures/importRecovery.mjs"]
        if self.accepted_backend:
            self.run([*import_probe, "backup"], label="confirm P1.5 extracted evidence before P2.1",
                     cwd=self.accepted_backend, extra_env={"DATABASE_URL": self.url("existing", "app_runtime")})
        checkpoint_15 = self.snapshot("existing")
        def inventory(table):
            return f'SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)) FROM "{table}" t;'
        before_processing = {table: self.sql("existing", inventory(table)).stdout for table in IMPORT_TABLES}
        self.history("existing", pre_processing=True)
        self.sql("existing", PROCESSING_MIGRATION.read_text(), label="apply accepted P2.1 schema")
        self.prisma("existing", ["migrate", "resolve", "--applied", PROCESSING_MIGRATION.parent.name, "--schema", SCHEMA])
        require(self.snapshot("existing") == checkpoint_15, "P2.1 migration changed accepted P1.5 records")
        for table, original in before_processing.items():
            require(self.sql("existing", inventory(table)).stdout == original, f"P2.1 migration changed {table}")
        require(self.sql("existing", 'SELECT (SELECT count(*) FROM "OutboxEvent"), (SELECT count(*) FROM "DurableJob");').stdout.strip()
                == "0|0", "P2.1 migration unexpectedly enqueued historical activity")
        require(self.import_catalog("existing") == import_catalog, "Fresh and upgraded import catalogs differ")
        require(self.processing_catalog("existing") == processing_catalog, "Fresh and upgraded processing catalogs differ")
        self.history("existing", pre_scalability=True)
        self.grant_runtime("existing", pre_scalability=True)
        self.run(["node", "--input-type=module", "-e", """
            import { prisma } from './src/shared/database/client.js';
            import { publishEvent } from './src/modules/processing/outbox.js';
            try {
                await prisma.$transaction(tx => publishEvent(tx, {
                    userId: 1, eventType: 'goal.completed', reference: 'synthetic-pre-scalability'
                }));
            } finally { await prisma.$disconnect(); }
        """], label="populate accepted P2.1 outbox and pending job",
                 extra_env={"DATABASE_URL": self.url("existing", "app_runtime")})
        processing_inventory = {table: self.sql("existing", inventory(table)).stdout
                                for table in ("OutboxEvent", "DurableJob")}
        self.prisma("existing", deploy)
        for table, original in processing_inventory.items():
            require(self.sql("existing", inventory(table)).stdout == original, f"P2.2 migration changed {table}")
        require(self.snapshot("existing") == checkpoint_15, "Scalability migration changed prior financial records")
        self.history("existing")
        self.prisma("existing", status)
        self.compare("existing")
        require(self.ledger_catalog("existing") == ledger_catalog, "Ledger catalog differs after adoption")
        require(self.recurrence_catalog("existing") == recurrence_catalog, "Recurrence catalog differs after upgrade")
        for query, original in auth_snapshot.items():
            require(self.sql("existing", query, label="verify previous auth records after upgrade").stdout == original,
                    "Webhook upgrade changed prior session or OAuth state")

        # Compare while each isolated drift is present, then undo only that injected change.
        drifts = (
            ('DROP INDEX "Transaction_userId_date_idx"', 'CREATE INDEX "Transaction_userId_date_idx" ON "Transaction" ("userId","date")'),
            ('DROP INDEX "LedgerEvent_userId_accountId_financialDate_id_idx"',
             'CREATE INDEX "LedgerEvent_userId_accountId_financialDate_id_idx" ON "LedgerEvent" ("userId","accountId","financialDate","id")'),
            ('ALTER TABLE "Goal" ADD COLUMN drift_fixture int', 'ALTER TABLE "Goal" DROP COLUMN drift_fixture'),
            ('ALTER TABLE "Budget" ALTER COLUMN "limit" TYPE decimal(12,2)', 'ALTER TABLE "Budget" ALTER COLUMN "limit" TYPE decimal(10,2)'),
            ('ALTER TABLE "Notification" DROP CONSTRAINT "Notification_userId_fkey"',
             'ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE'),
        )
        for change, undo in drifts:
            self.sql("drift", change, label=f"inject drift: {change}")
            self.compare("drift", expected=2)
            self.history("drift")
            self.sql("drift", undo, label="undo synthetic drift")
        self.compare("drift")

        self.grant_runtime("existing")
        self.run(["node", "--input-type=module", "-e", """
            import { createSession, rotateSession } from './src/modules/auth/sessionService.js';
            const session = await createSession(1);
            if (!await rotateSession(session.refreshToken)) throw new Error('Expected rotation before backup');
        """], label="create and rotate a real session before backup",
                 extra_env={"DATABASE_URL": self.url("existing", "app_runtime"),
                            "AUTH_ACCESS_TOKEN_KEY": secrets.token_hex(32)})
        self.sql("existing", """
            INSERT INTO "GoogleOAuthTransaction" ("stateDigest", "browserDigest", "purpose", "expiresAt", "consumedAt")
            VALUES (repeat('b', 64), repeat('c', 64), 'SIGN_IN', now() + interval '5 minutes', now());
        """, label="create a synthetic consumed OAuth record before backup")
        webhook_key = secrets.token_hex(32)
        self.passwords["webhook_recovery_key"] = webhook_key
        self.run(["node", "--input-type=module", "-e", """
            import assert from 'node:assert/strict';
            import { PrismaClient } from '@prisma/client';
            import { createWebhookService } from './src/modules/webhooks/webhookService.js';
            import { decryptSigningSecret } from './src/modules/webhooks/webhookSecrets.js';
            const prisma = new PrismaClient();
            try {
                const original = await prisma.webhookSubscription.findFirstOrThrow({where:{userId:1}});
                assert.ok(original.secret && original.encryptedSecret === null);
                const hooks = createWebhookService({database:prisma,resolve:async()=>['8.8.8.8'],
                    transport:async()=>{throw new Error('Rehearsal forbids external delivery');}});
                const rotated = await hooks.rotateSubscription(original.id, original.userId);
                const current = await prisma.webhookSubscription.findUniqueOrThrow({where:{id:original.id}});
                assert.equal(current.secret, null);
                assert.ok(Boolean(rotated?.secret) && decryptSigningSecret(current.encryptedSecret, current) === rotated.secret);
                assert.equal(await prisma.webhookSubscription.count(), 2);
            } finally { await prisma.$disconnect(); }
        """], label="rotate legacy webhook in place using runtime role and mocked DNS",
                 extra_env={"DATABASE_URL": self.url("existing", "app_runtime"),
                            "WEBHOOK_ENCRYPTION_KEY": webhook_key})
        original_after_rotation = self.snapshot("existing")
        require(original_after_rotation["per_user"] == checkpoint_15["per_user"] and
                original_after_rotation["counts"] == checkpoint_15["counts"], "Webhook rotation changed business totals or row counts")
        self.sql("existing", """
            INSERT INTO "User" (name, email, "updatedAt") VALUES ('Financial fixture', 'financial@fixture.invalid', now());
            INSERT INTO "Transaction" (amount, type, category, date, "updatedAt", "userId", currency, kind, "financialDate")
            SELECT t.amount, 'expense', 'Fixture', '2024-02-29', now(), u.id,
                   t.currency::"TransactionCurrency", 'expense', DATE '2024-02-29'
            FROM "User" u CROSS JOIN (VALUES (0.10::numeric,'USD'), (200::numeric,'JPY')) t(amount,currency)
            WHERE u.email = 'financial@fixture.invalid';
            INSERT INTO "Transaction" (amount, type, category, date, "updatedAt", "userId", legacy)
            SELECT 5.00, 'expense', 'Fixture', '2024-02-29T23:30:00-05:00', now(), id, true
            FROM "User" WHERE email = 'financial@fixture.invalid';
        """, label="extend backup fixture with separate synthetic currency and unresolved date rows")
        recurring_probe = ["node", "src/tests/fixtures/recurrenceRecovery.mjs"]
        self.run(recurring_probe, label="post an idempotent recurrence before backup",
                 extra_env={"DATABASE_URL": self.url("existing", "app_runtime")})
        import_probe = ["node", "src/tests/fixtures/importRecovery.mjs"]
        self.run([*import_probe, "restore" if self.accepted_backend else "backup"],
                 label="verify P1.5 extraction and confirmation before backup",
                 extra_env={"DATABASE_URL": self.url("existing", "app_runtime")})
        durable_probe = ["node", "src/tests/fixtures/durableRecovery.mjs"]
        self.grant_worker("existing")
        self.run([*durable_probe, "backup"], label="create completed, leased and retrying jobs before backup",
                 extra_env={"DATABASE_URL": self.url("existing", "app_runtime"),
                            "MONEYMIND_TEST_WORKER_URL": self.url("existing", "job_runtime"),
                            "WEBHOOK_ENCRYPTION_KEY": webhook_key})
        self.sql("existing", """INSERT INTO "RateLimitCounter" (policy, identity, "expiresAt", used)
            VALUES ('restore-fixture', repeat('a', 64), statement_timestamp() + interval '5 minutes', 3);""",
                 role="app_runtime", label="exercise approved quota persistence before backup")
        backup_snapshot = self.snapshot("existing")
        archive = self.root / "synthetic.dump"
        started = time.monotonic()
        self.run(["pg_dump", *self.connection("existing", "release_owner"), "-Fc", "-f", str(archive)],
                 label="pg_dump -Fc", extra_env={"PGPASSWORD": self.passwords["release_owner"]})
        print(f"Backup duration: {time.monotonic() - started:.3f}s", flush=True)
        archive.chmod(0o600)
        digest = hashlib.sha256(archive.read_bytes()).hexdigest()
        (self.root / "synthetic.dump.sha256").write_text(digest + "\n")
        started = time.monotonic()
        expected_digest = (self.root / "synthetic.dump.sha256").read_text().strip()
        require(hashlib.sha256(archive.read_bytes()).hexdigest() == expected_digest, "Backup checksum mismatch")
        listing = self.run(["pg_restore", "--list", str(archive)], label="verify backup archive inventory")
        require("TABLE DATA" in listing.stdout and "_prisma_migrations" in listing.stdout, "Backup inventory is incomplete")
        self.run(["pg_restore", *self.connection("restored", "release_owner"), "--exit-on-error",
                  "--single-transaction", str(archive)], label="pg_restore --exit-on-error --single-transaction",
                 extra_env={"PGPASSWORD": self.passwords["release_owner"]})
        print(f"Restore duration: {time.monotonic() - started:.3f}s", flush=True)
        metadata_query = 'SELECT row_to_json(t) FROM "_prisma_migrations" t ORDER BY migration_name;'
        require(self.sql("restored", metadata_query).stdout == self.sql("existing", metadata_query).stdout,
                "Restore changed migration metadata")
        sequence_query = "SELECT sequencename, last_value FROM pg_sequences WHERE schemaname = 'public' ORDER BY sequencename;"
        require(self.sql("restored", sequence_query).stdout == self.sql("existing", sequence_query).stdout,
                "Restore changed application sequence positions")
        for table, order in (("AuthSession", "id"), ("AuthRefreshCredential", "digest"),
                             ("GoogleOAuthTransaction", "stateDigest"), ("FinancialAccount", "id"),
                             ("LedgerEvent", "id"), ("LedgerRequest", "key"), ("RecurringSchedule", "id"), ("RecurringOccurrence", "dueDate")):
            query = f'SELECT jsonb_agg(t ORDER BY "{order}") FROM "{table}" t;'
            restored = self.sql("restored", query, label=f"read restored {table}").stdout
            original = self.sql("existing", query, label=f"read backed up {table}").stdout
            require(restored == original and restored.strip(), f"Restore changed {table}")
        for table in (*IMPORT_TABLES, "OutboxEvent", "DurableJob", "RateLimitCounter"):
            query = f'SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)) FROM "{table}" t;'
            original = self.sql("existing", query, label=f"read backed up {table}").stdout
            require(original.strip() and self.sql("restored", query, label=f"read restored {table}").stdout == original,
                    f"Restore changed {table}")
        self.compare("restored")
        require(self.processing_catalog("restored") == processing_catalog, "Restore changed queue SQL invariants")
        require(self.import_catalog("restored") == import_catalog, "Restore changed import SQL invariants")
        require(self.ledger_catalog("restored") == ledger_catalog, "Restore changed ledger SQL invariants")
        require(self.recurrence_catalog("restored") == recurrence_catalog, "Restore changed recurrence SQL invariants")
        self.history("restored")
        self.prisma("restored", status)
        require(self.snapshot("restored") == backup_snapshot, "Restore changed records or totals")
        self.grant_runtime("restored")
        self.run([*ledger_probe, "restore"], label="replay persisted transfer and verify restored ledger balances",
                 extra_env={"DATABASE_URL": self.url("restored", "app_runtime")})
        self.run(recurring_probe, label="verify restored recurrence replay without additional postings",
                 extra_env={"DATABASE_URL": self.url("restored", "app_runtime")})
        self.run([*import_probe, "restore"], label="replay import after restore without additional financial postings",
                 extra_env={"DATABASE_URL": self.url("restored", "app_runtime")})
        self.grant_worker("restored")
        self.run([*durable_probe, "restore"], label="replay unfinished recurrence and webhook retry after restore with egress disabled",
                 extra_env={"DATABASE_URL": self.url("restored", "app_runtime"),
                            "MONEYMIND_TEST_WORKER_URL": self.url("restored", "job_runtime"),
                            "WEBHOOK_ENCRYPTION_KEY": webhook_key})
        print(f"Verified local recovery through job replay: {time.monotonic() - started:.3f}s", flush=True)
        encrypted_query = """SELECT "encryptedSecret" FROM "WebhookSubscription" WHERE "userId"=1 ORDER BY id;"""
        encrypted = self.sql("existing", encrypted_query, label="read backed-up ciphertext").stdout
        require(encrypted.strip() and self.sql("restored", encrypted_query, label="read restored ciphertext").stdout == encrypted,
                "Restore changed webhook ciphertext")
        self.run(["node", "--input-type=module", "-e", """
            import assert from 'node:assert/strict';
            import { randomBytes } from 'node:crypto';
            import { PrismaClient } from '@prisma/client';
            import { decryptSigningSecret } from './src/modules/webhooks/webhookSecrets.js';
            const prisma = new PrismaClient();
            try {
                const row = await prisma.webhookSubscription.findFirstOrThrow({where:{userId:1}});
                assert.match(decryptSigningSecret(row.encryptedSecret, row), /^[a-f0-9]{64}$/);
                assert.throws(()=>decryptSigningSecret(row.encryptedSecret,row,randomBytes(32)), {code:'webhook-secret-unavailable'});
                delete process.env.WEBHOOK_ENCRYPTION_KEY;
                assert.throws(()=>decryptSigningSecret(row.encryptedSecret,row), {code:'webhook-encryption-unavailable'});
            } finally { await prisma.$disconnect(); }
        """], label="recover restored webhook with separate key and reject missing/incorrect key",
                 extra_env={"DATABASE_URL": self.url("restored", "release_owner"),
                            "WEBHOOK_ENCRYPTION_KEY": webhook_key})

        self.prisma("integration", deploy)
        self.grant_runtime("integration")
        self.prisma("processing", deploy)
        self.grant_runtime("processing")
        self.grant_worker("processing")
        self.sql("integration", 'GRANT DELETE ON "User" TO app_runtime; GRANT INSERT, DELETE ON "RecurringTransaction" TO app_runtime;',
                 label="grant user cleanup only in disposable integration database")
        # HTTP suites use isolated fixtures so a legitimate shared quota never counts another suite's bootstrap.
        http_suites = ("accountLedger", "copilotIntegration", "googleOAuth", "importIntegration", "recurrenceIntegration",
                       "scalability", "session", "simulationIntegration", "webhooks")
        isolated = {}
        self.sql("postgres", "ALTER DATABASE integration ALLOW_CONNECTIONS false;",
                 role="cluster_admin", label="protect synthetic integration template while cloning")
        for suite in http_suites:
            database = "http_" + suite.lower()
            self.sql("postgres", f"""
                CREATE DATABASE {database} WITH TEMPLATE integration OWNER release_owner;
                REVOKE CONNECT, TEMPORARY ON DATABASE {database} FROM PUBLIC;
                GRANT CONNECT ON DATABASE {database} TO app_runtime, job_runtime;
            """, role="cluster_admin", label=f"provision isolated HTTP fixture {suite}")
            isolated[suite + ".test.js"] = self.url(database, "app_runtime")
        self.sql("postgres", "ALTER DATABASE integration ALLOW_CONNECTIONS true;",
                 role="cluster_admin", label="restore synthetic integration database access")
        self.grant_worker("http_scalability")
        if release_backends:
            artifact = runpy.run_path(str(BACKEND / "scripts/release-rollback.py"))
            artifact["rehearse"](self, release_backends, ENV)
        task = "test:coverage" if coverage else "test"
        results = self.run(["npm", "run", task], label=f"npm run {task} (disposable integration database)",
                           extra_env={"MONEYMIND_TEST_DATABASE_URL": self.url("integration", "app_runtime"),
                                      "MONEYMIND_TEST_WORKER_URL": self.url("processing", "job_runtime"),
                                      "MONEYMIND_TEST_DATABASES": json.dumps(isolated),
                                      "MONEYMIND_TEST_LIMITER_DENIED_URL": self.url("http_scalability", "job_runtime"),
                                      "MONEYMIND_TEST_PROCESSING_DATABASE_URL": self.url("processing", "app_runtime"),
                                      "MONEYMIND_STATEMENT_PYTHON": os.environ.get("MONEYMIND_STATEMENT_PYTHON", "")})
        output = results.stdout
        for password in self.passwords.values():
            output = output.replace(password, "[redacted]")
        print(output, end="", flush=True)
        require(re.search(r"^# pass [1-9][0-9]*$", output, re.MULTILINE), "No passing tests reported")
        require(re.search(r"^# skipped 0$", output, re.MULTILINE), "Integration tests were skipped")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--disposable", action="store_true", required=True,
                        help="authorize a new synthetic cluster with no existing target")
    parser.add_argument("--coverage", action="store_true", help="instrument application source during the test suite")
    parser.add_argument("--accepted-backend", type=Path,
                        help="optional built P1.5 backend checkout for populated pre-upgrade evidence")
    parser.add_argument("--release-backends", nargs=2, type=Path, metavar=("CANDIDATE", "PREVIOUS"),
                        help="optional promoted, built artifact backends for rollback on the restored schema")
    args = parser.parse_args()
    # A short path keeps the Unix socket inside PostgreSQL's platform-specific length limit.
    with tempfile.TemporaryDirectory(prefix="mm-p01b-", dir="/tmp") as directory:
        rehearsal = Rehearsal(Path(directory), args.accepted_backend)
        try:
            rehearsal.boot()
            rehearsal.rehearse(coverage=args.coverage, release_backends=args.release_backends)
        finally:
            if (rehearsal.cluster / "postmaster.pid").exists():
                rehearsal.run(["pg_ctl", "-D", str(rehearsal.cluster), "-m", "fast", "-w", "stop"],
                              label="pg_ctl stop (disposable cleanup)")


if __name__ == "__main__":
    main()
