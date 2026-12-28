# Engineering progress

| Work | Status |
|---|---|
| Repository audit at 302e4f3 | Completed |
| Persistent instructions and engineering planning | Completed and verified |
| P0.1A Safe build, startup and database lifecycle separation | Completed and verified |
| P0.1B Migration baseline and schema adoption | Implemented and verified on disposable PostgreSQL |
| P0.2–P0.4 Remaining security and release work | Pending |
| P1 Financial correctness and reliable ingestion | Pending |
| P2 Production delivery and verification | Pending |
| P3 Read-only financial copilot | Pending |
| P4 Predictive financial intelligence | Pending |
| P5 Financial digital twin | Pending |
| P6 Premium frontend and product experience | Pending |
| P7 Production validation and portfolio release | Pending |

## Open findings and ownership

| Owner phase | Open work |
|---|---|
| P0.1B release follow-up | Actual target schema and history, backup evidence, privilege review, and separate deployment approval. The npm release command is blocked. |
| P0.2–P0.4 | Token purpose and revocation, CSRF, OAuth binding and account-linking rules, webhook destinations and secrets, stale generated Prisma client, and tracked dependencies. The disposable PostgreSQL integration run is now verified. |
| P1 | Exact money/currency and date constraints, ledger and net-worth semantics, import/CSV validation and atomicity, recurrence races, schedule edge cases and statement reconciliation. |
| P2 | Durable webhook and notification delivery, monthly alert deduplication, request-triggered jobs, unbounded reads, shared limits, frontend and database test gaps, reproducible CI, observability and recovery. |
| P3–P5 | AI minimization, grounding, trace and evaluation gaps, forecast/anomaly validity, subscription inference and deterministic simulations. |
| P6–P7 | Calculator eval and SPA CSP must be resolved before release, along with accessibility, localization, documentation links and unsupported usage claims. Expedite policy/code remediation in an approved P0 security review if deployment requires it. |

[AUDIT.md](AUDIT.md) records severity and file evidence. The audit is historical. P0.1A resolved automatic build/start schema changes and startup seeding in the local checkout.

## Decisions, assumptions and blockers

Keep React/Vite, modular Express and PostgreSQL/Prisma. Use a shared client per process, an outbox and a PostgreSQL worker. Implement the first copilot as read-only and evidence-backed. Require evidence and explicit scope before MCP or approval-bound financial writes.

Planning started on the same clean commit as the audit. Hosting commands, topology and production schema are unverified. An authorized owner must establish those facts before an existing-database migration is scheduled. Decide the legacy currency and timezone policy before the financial backfill. Measure workload and set SLOs before performance and infrastructure choices. P0.2 implementation awaits user approval.

## Update process

After each phase, record date, commit or PR, completed scope, acceptance checks and exact results, skips, unresolved risks, architecture decisions, migration and rollback evidence, and the next gate. Keep historical measurements in [BASELINE.md](BASELINE.md). Mark a phase complete only after checking its acceptance criteria and recording any exceptions. Keep pending work and external release approval separate.

Verification passed at HEAD `302e4f3`. Git status showed exactly the seven requested untracked Markdown paths, with zero staged or tracked changes. `git diff --check` passed. Separate checks covered whitespace in the new files, relative document links, and all 24 roadmap subphases. No application checks were rerun.


## P0.1A verification

Implemented against HEAD `302e4f3`. The backend [lifecycle guide](../../backend/README.md) records command boundaries and the migration blocker. The runtime entry point remains the existing bootstrap. Demo seeding is a transactional creation of synthetic data on the explicitly authorized dedicated loopback target, and repeats leave existing rows intact.

Verified in a scratch copy without dotenv files or real database credentials using Node 26.5.0 and Prisma 5.22.0. Each npm command ran with `env -i PATH="$PATH" CI=true MONEYMIND_SKIP_ENV_FILE=1`.

| Command | Exit | Result |
|---|---:|---|
| `npm run build` | 0 | Generated Prisma Client in scratch. |
| `npm run prisma:validate` | 0 | Source schema valid. |
| `npm run test` | 0 | 41 passed, two PostgreSQL suites skipped, zero failed. |
| `npm run lint` | 0 | Zero errors, 25 existing warnings. |
| `npm run validate:merchant-rules` | 0 | 36 mappings passed. |

A separate credential-free localhost smoke test ran `npm start` with production-mode app settings. OpenAPI returned 200 and unauthenticated profile returned 401 under both API prefixes. Database-backed requests, successful seeding, hosted startup and migration adoption were not exercised. No frontend files were affected. Roll back to a compatible safe-start artifact and preserve the new lifecycle separation.

## P0.1B verification

The independent P0.1A review confirmed the build/start separation, automatic seed registration removal, guarded seed and test dotenv isolation. The release command previously pointed directly at Prisma and its block was documentation-only. The command now exits 1 before loading any datasource. Target identification for demo seeds still depends on the operator verifying the dedicated local service.

The baseline is ready for version control after approval. In a fresh private PostgreSQL 18.6 cluster, the baseline deployed twice with unchanged data/history on repeat. Representative adoption and restore preserved ordered checksums, per-user counts and exact totals across all eight models. Four synthetic drift cases returned exit 2. The runtime role performed generated-client CRUD and was denied schema and migration-history mutation. The isolated backend suite passed 44, including both integration suites, with zero failures or skips. Build, schema validation, lint and merchant rules passed. The unit-only run passed 42 with two skips. See [migration evidence](DATABASE_MIGRATIONS.md) and [restore evidence](DATABASE_BACKUP_RESTORE.md).

Actual production comparison, history, backup, roles and release approval remain open. No commit, production migration, or deployment was performed.
