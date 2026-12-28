# Database migration baseline and adoption

The Prisma 5.22.0 baseline is [0_init](../../backend/prisma/migrations/0_init/migration.sql). It represents the checked-in source schema. Production compatibility, drift, existing migration history and privileges are unverified.

## Schema reviewed

The baseline creates eight application tables, eight integer identity sequences implemented as PostgreSQL SERIAL, eight primary keys, five additional unique indexes, six non-unique indexes, and seven user foreign keys. All seven foreign keys cascade on delete and update. Table and camel-case column names retain Prisma's quoted naming. No DROP, TRUNCATE, DELETE, data backfill or extension installation appears in the baseline. Prisma manages a separate migration history table during deploy or resolve.

| Model | Key fields, requiredness and defaults | Additional indexes |
|---|---|---|
| User | Name and email required. Password, phone, bio, photo, refresh token and Google ID nullable. | Unique email and Google ID. |
| Transaction | Required amount, type, category, date and user. Note and anomaly reason nullable. Anomaly flag defaults false. | User and date. |
| Goal | Required title, target, contribution, deadline and user. Contribution defaults to zero. | User. |
| Budget | Required category, limit and user. | Unique user and category. |
| RecurringTransaction | Required name, amount, type, category, frequency, start, next occurrence and user. End, last processed date, notes, provider and cancellation date nullable. Active defaults true and subscription defaults false. | User and composite next occurrence/active. |
| CategoryRule | Required pattern, category and user. | Unique user and pattern. |
| Notification | Required user, type, title and message. Read defaults false. Reference nullable. | User/read and unique user/reference. |
| WebhookSubscription | Required user, URL, secret and active flag, default true. Prisma exposes an events array, with PostgreSQL DDL generated as nullable TEXT[]. | User. |

All monetary fields retain DECIMAL(10,2). Calendar dates, transaction types and recurrence frequencies retain string semantics. Every application model has a required creation timestamp with a database default and a required update timestamp managed by Prisma, with no database default. Historical schema changes include Google OAuth and profile fields, then category rules and notifications with indexes at `90692ed`, and webhook subscriptions at `f4d12c2`. Previous releases could synchronize using runtime scripts, so Git history alone cannot determine the live shape.

## Command gate and environment

`npm run db:migrate:deploy` exits 1 before loading any database configuration or launching Prisma. It is intentionally blocked for all targets. No environment variable unlocks it. Raw Prisma CLI access remains possible for anyone with shell access and migration credentials. Control those credentials through the release process, keep them out of the application's environment, and use a runtime role without DDL privileges.

The independently authorized rehearsal uses `python3 scripts/migration-rehearsal.py --disposable`. Run from an isolated backend copy with installed dependencies and the active schema, without private dotenv files. The script accepts no external target, initializes a randomly named 0700 directory under /tmp, uses SCRAM credentials generated in memory, and starts PostgreSQL with an exclusive Unix socket and TCP disabled. Native PostgreSQL tools must be available on PATH. The script stops its own cluster and removes the directory and synthetic archive on exit. If interrupted, identify only that run's data directory and stop it with `pg_ctl -D <rehearsal-data-path> -m fast -w stop` before removing its scratch directory.

## Approved disposable workflow

The rehearsal uses the local Prisma binary at `node_modules/prisma/build/index.js` and gives each subprocess only its disposable datasource through the environment. Do not substitute a non-disposable target.

- **Fresh database.** Provision an empty database owned by its migration role. Run `node node_modules/prisma/build/index.js migrate deploy --schema prisma/schema.prisma`. Check status, run schema comparison and verify the baseline row and checksum. Generate Prisma Client via `npm run build` and connect with a separate runtime role. The rehearsal repeats deploy after inserting a synthetic record and compares records and migration history.
- **Existing schema.** For the rehearsal, establish the reviewed schema with SQL and insert synthetic records, leaving migration history absent. Compare schema before any history write. In Prisma 5 use `node node_modules/prisma/build/index.js migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code`. Exit 0 signals no Prisma-visible difference, 2 signals a difference, and 1 signals an error. An error, drift, unreviewed schema objects or unexpected history all stop adoption. When the representative schema matches, the script uses `node node_modules/prisma/build/index.js migrate resolve --applied 0_init --schema prisma/schema.prisma`, which records the baseline without executing its initial SQL. Repeat status, schema comparison, and data/ownership checks.
- **Subsequent deployments.** Rehearse `migrate deploy` after baseline registration. For future releases, require a reviewed migration set, consistent prior migration names/checksums, review of SQL, tested backup, and compatibility with the running application version. `migrate status` checks migration history, while schema diff checks the physical schema. Keep production invocation disabled until an approved operating procedure and actual target evidence exist.

## Production approval and drift

Before enabling the release command, an authorized operator must verify the target identity, PostgreSQL version and effective privileges, take and restore-test a backup, collect migration history and a schema-only catalog snapshot, and compare a representative restored copy with the baseline. Prisma's diff has blind spots for database objects outside its model. Review native defaults and constraints, sequences, indexes, views, triggers, extensions, policies, grants and ownership separately. Quiesce or control writers during the approved change window and record exact pre/post integrity measures and the migration checksum.

Unexplained drift requires a separately approved reconciliation plan. Preserve the live schema and records, identify why each difference exists, validate any forward migration against a disposable clone, and re-run comparison. Never mark a baseline applied merely to silence a diff, and never run initial create SQL against the existing tables. The rehearsal's deliberate drift reversal only restores changes it just introduced on its own disposable drift database.

## Roles verified in rehearsal

The release role owns the dedicated database and schema objects by design. It has no cluster administrator role, CREATEROLE, or CREATEDB. The runtime role owns no database, schema, tables or sequences. It gets CONNECT, public schema USAGE, USAGE on the eight application ID sequences, and SELECT/INSERT/UPDATE on application tables. It gets DELETE only where inspected application paths use deletion. The integration database separately grants User DELETE for existing fixture cleanup. Avoid blanket default grants. Grant access for future objects in the approved release change.

Revoke public CONNECT and TEMPORARY in the isolated databases and public CREATE on the application schema. Exclude migration history from runtime grants. The rehearsal verified a generated Prisma Client read plus application-data create/update/delete operations. Runtime SQL returned insufficient privilege (42501) for create/alter/drop table, truncate, deleting migration history, creating schema or role, and deleting User rows. This is a role privilege separation, with tenant isolation still enforced by application code.

## Rehearsal evidence

Node 26.5.0, Prisma 5.22.0, PostgreSQL 18.6 on local Darwin. The final rehearsal exited 0, regenerated equivalent baseline SQL, passed fresh apply, status and schema comparison, and verified a no-op second deploy. Representative adoption and later deployment preserved every fixture row and exact per-user totals. The 19 application records consist of five transactions and two rows in each other table. The before/after/restored record checksum was `f6867023797b7adb582ace4f8cd033a446e63230f4be5629d5a3cbc287619be5` for this run.

| User | Transactions | Income | Expense | Goal target | Goal progress | Budget limit | Recurrences |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1 | 3 | 2500.15 | 842.36 | 2000.50 | 500.25 | 299.90 | 1 |
| 2 | 2 | 1900.40 | 89.21 | 749.99 | 199.95 | 120.75 | 1 |

A missing index, extra column, changed decimal precision and missing foreign key each returned diff exit 2 without creating migration history. The integration run passed all 44 tests, including cross-user isolation and webhook CRUD. Fixtures used synthetic endpoints and tests invoked no outbound webhook delivery. See [backup and restoration](DATABASE_BACKUP_RESTORE.md) for the restore evidence.

## P0.2A additive session upgrade

[1_auth_sessions](../../backend/prisma/migrations/1_auth_sessions/migration.sql) adds UUID-keyed AuthSession and digest-keyed AuthRefreshCredential. It indexes session ownership and expiry and the refresh credential's session foreign key. Both foreign keys cascade on user or session deletion. The approved baseline SQL and all existing columns are unchanged. The legacy User refresh column is retained but unused by new authentication.

The extended rehearsal compares the representative pre-upgrade database against the current schema and requires the difference to equal exactly the reviewed session migration. It records the old baseline, verifies pending migration status, applies only the pending revision, and compares history, schema and existing records. Fresh deploy applies both revisions. The release role owns the new tables. Grant runtime SELECT/INSERT/UPDATE on those two tables, without DELETE, TRUNCATE or DDL. Keep expiry-based cleanup in a separate approved maintenance workflow. The restored disposable copy includes the new migration history, one active session and both refresh digest records after rotation.

## P0.2C additive Google authorization transactions

[2_google_oauth](../../backend/prisma/migrations/2_google_oauth/migration.sql) adds a Google-specific transaction table, a sign-in/link purpose enum, the unique state digest primary key, an expiry index and an optional session foreign key with cascade on deletion. There is no provider identity rewrite. The previously applied migrations and User.googleId unique index are unchanged. The runtime role gets SELECT, INSERT and UPDATE on the transaction table, with DELETE and DDL denied. Expired rows can be removed by a separate approved maintenance role.

The rehearsal provisions the previous two revisions and synthetic financial records, a legacy Google association and session/refresh history. It requires the expected schema diff to exactly match the OAuth revision before exercising the upgrade and compares all prior records afterward. Fresh deployment, repeated deployment, controlled concurrent OAuth flows, drift detection and archive restoration also run against the isolated cluster. Hosted production migration remains blocked.

## P0.3 additive webhook secret storage

[3_webhook_secret_encryption](../../backend/prisma/migrations/3_webhook_secret_encryption/migration.sql) makes the legacy secret nullable and adds encryptedSecret. It does not rewrite subscriptions, prior schemas, financial records, accounts, sessions or Google associations. The extended rehearsal matches the expected upgrade diff, verifies record preservation, and owner-rotates one synthetic plaintext subscription. It restores the archive and decrypts the restored ciphertext with the separate rehearsal key. Missing and incorrect keys fail. Actual production rotation and key recovery remain separately gated. See [webhook security](WEBHOOK_SECURITY.md).


## P1.1 additive transaction financial core

Migration `4_transaction_financial_core` adds the denomination and kind enums, normalized PostgreSQL date, a legacy marker, an owner/date index and the contract constraint. The first four migrations are SHA-256-verified in the disposable rehearsal. See [legacy reconciliation](LEGACY_RECONCILIATION.md) for preservation, quiescing incompatible writers and recovery. Production migration remains blocked.
