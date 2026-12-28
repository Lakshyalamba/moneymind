# Engineering progress

| Work | Status |
|---|---|
| Repository audit at 302e4f3 | Completed |
| Persistent instructions and engineering planning | Completed and verified |
| P0.1A Safe build, startup and database lifecycle separation | Completed and verified |
| P0.1B Migration baseline and schema adoption | Implemented and verified on disposable PostgreSQL |
| P0.2A Token purpose, session rotation and revocation | Implemented and verified on disposable PostgreSQL |
| P0.2B Browser cookies, CSRF and coordinated recovery | Implemented and verified locally |
| P0.2C Google OAuth binding and explicit linking | Implemented and verified with a controlled provider |
| P0.3 Webhook containment and secret protection | Implemented and verified with mocked network and disposable PostgreSQL |
| P0.4 Dependency hygiene and security hardening | Implemented locally. Hosted verification and independent review pending |
| Independent P0 review | Conditional local pass. Production blocked |
| P1.1 Financial transaction core | Implemented and verified locally. Production release remains blocked |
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
| P0.2C release follow-up | Verify actual Google Cloud client, production HTTPS callback behavior, historical association provenance and gateway log redaction. |
| P0.3 release follow-up | Production DNS and egress policy, proxy routing, separate encryption-key provisioning and owner rotation of legacy subscriptions. |
| P0.4 | Tracked dependency artifacts, calculator eval, and hosted HTTPS routing and SPA headers. |
| P1 | Exact money/currency and date constraints, ledger and net-worth semantics, import/CSV validation and atomicity, recurrence races, schedule edge cases and statement reconciliation. |
| P2 | Durable webhook and notification delivery, monthly alert deduplication, request-triggered jobs, unbounded reads, shared limits, frontend and database test gaps, reproducible CI, observability and recovery. |
| P3–P5 | AI minimization, grounding, trace and evaluation gaps, forecast/anomaly validity, subscription inference and deterministic simulations. |
| P2 alert scheduling and outbox | Durable delivery, retry scheduling, and scheduled alert evaluation. Budget and notification GETs are now read-only. |
| P6–P7 | Accessibility, localization, documentation links and unsupported usage claims. |

[AUDIT.md](AUDIT.md) records severity and file evidence. The audit is historical. P0.1A resolved automatic build/start schema changes and startup seeding in the local checkout.

## Decisions, assumptions and blockers

Keep React/Vite, modular Express and PostgreSQL/Prisma. Use a shared client per process, an outbox and a PostgreSQL worker. Implement the first copilot as read-only and evidence-backed. Require evidence and explicit scope before MCP or approval-bound financial writes.

Planning started on the same clean commit as the audit. Hosting commands, topology and production schema are unverified. An authorized owner must establish those facts before an existing-database migration is scheduled. Decide the legacy currency and timezone policy before the financial backfill. Measure workload and set SLOs before performance and infrastructure choices. See the P0.4 section for the subsequent implementation and verification scope.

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

## P0.2A verification

Implemented on top of locally committed P0.1A/P0.1B at `26c331e`. See [authentication](AUTHENTICATION.md) for the preflight findings, rotation/replay policy, legacy transition and rollback constraints. Production migration execution remains blocked. The baseline SHA-256 remains `e9b1b1cd70f13c8435a76e59777f3d639d5a7f1135c7e5d732dd8db2620eb317`.

Node 26.5.0, Prisma 5.22.0 and disposable PostgreSQL 18.6. From a scratch backend without dotenv files, `env -i PATH="$PATH" CI=true npm run <script>` exited 0 for build, prisma:validate, test, lint and validate:merchant-rules. Tests passed 43 with three DB-only skips. Lint had zero errors and 25 existing warnings. All 36 merchant mappings passed. The production deployment command exited 1 without database access. Production startup without the signing key exited 1.

`env -i PATH="$PATH" python3 scripts/migration-rehearsal.py --disposable` exited 0. The full backend run passed 51 tests with zero skips or failures. Fresh deployment, populated baseline upgrade, repeat deployment, drift checks, runtime rotation, restricted DDL and backup/restore passed. Existing identity fields and all 19 legacy fixture rows retained the same ordered record digest `182b50b738e18e0885b4c67347d532e2cc4853ac8c7f4ab78ca7fe58e54805e9`. User 1 retained 2500.15 income and 842.36 expense, and user 2 retained 1900.40 income and 89.21 expense. Goal, budget and recurrence totals matched. The restored copy preserved session and refresh history, sequences and migration metadata. The cluster was stopped and removed.

Frontend sources were unchanged. Browser cookie policy, CSRF, centralized refresh and OAuth binding are still open. To roll back, keep a verifier that rejects legacy tokens and consults the durable session registry, or close the authentication entry points pending a forward fix.

## P0.2B verification

P0.2A was independently reviewed and committed locally as `d969310197ff96dd7c6ea629a71d1e2473a3f75d` after the disposable rehearsal passed all 51 tests. P0.2B preserves strict session-family replay revocation.

Final scratch checks used `env -i PATH="$PATH" CI=true npm run <script>`. Backend build, Prisma validation, test, lint and merchant mapping validation returned 0. Backend no-database test run passed 44 with three database-only skips, lint had 25 existing warnings and zero errors, and 36 mappings passed. Frontend test, lint and build returned 0. Frontend passed nine tests without skips, lint had nine existing warnings and zero errors, and build retained the calculator eval and chunk size warnings.

`env -i PATH="$PATH" python3 scripts/migration-rehearsal.py --disposable` returned 0 with 53 backend tests passed, including browser cookie/CSRF checks, refresh replay, cross-user isolation and webhook CRUD. A separate local headless Chrome run used the production-built SPA on an ephemeral HTTP loopback proxy with a disposable PostgreSQL cluster. Signup, login, protected routing, local cookie attributes, legacy storage cleanup, reload, one refresh across two tabs, missing-CSRF rejection and cross-tab logout passed. It simulated expiration by deleting the access cookie. HTTPS production cookie headers were asserted by the backend HTTP suite. No real Google credentials or hosted environment were used.

Release migration still exits 1 before database access. Hosted SPA routing, SPA CSP and production deployment checks remain pending. OAuth state and account linking remain P0.2C. See [browser authentication](AUTHENTICATION.md#browser-authentication-p02b).

## P0.2C verification

Independently reviewed the full P0.2B snapshot. All 26 paths matched the approved snapshots, and the independent backend rehearsal passed 53 tests with no skips. Frontend passed nine tests, and temporary headless Chrome reproduced cookie-only login/signup, reload, one cross-tab refresh, CSRF rejection and cross-tab logout. The approved local checkpoint is `e0f8236a3e8a0517dc82ebe485b2af81af05b615`. The duplicate-refresh revocation behavior and browser Web Lock fallback are unchanged.

P0.2C replaces the implicit Passport connection with one Google-specific database transaction, S256 and verified UserInfo. It adds password-confirmed linking without email-only account assignment. See [authentication](AUTHENTICATION.md#google-oauth-p02c) for exact deployment and rollback requirements.

Backend build, Prisma validation, unit-only tests, lint and merchant-rule validation exited 0 in a credential-free scratch checkout. Unit-only passed 46 with four integration skips and no failures. Lint had 25 existing warnings and no errors. All 36 merchant mappings passed. Frontend test, lint and build exited 0. Frontend passed ten tests with no skips, had nine existing lint warnings, and retained the existing calculator eval and bundle-size build warnings.

`env -i PATH="$PATH" python3 scripts/migration-rehearsal.py --disposable` passed all 62 backend tests with no failures or skips. The fresh deployment, upgrade, drift and restore checks preserved all 19 financial and user fixture records and the existing session and refresh metadata. The before, after and restored financial/user digest for this run was `9203cf362c61a40cb6e77144528ee829e9e63c72ae5b3dbb77a1d9b8dc3df229`. The disposable synthetic dump and restore took 0.048 s and 0.040 s respectively. A separate headless Chrome run intercepted the authorization redirect and supplied a controlled token and UserInfo fixture. It passed invalid-state rejection, existing-email collision, explicit linking, provider-subject sign-in, new-account creation, reload, cookie-only session and logout. No live Google credentials, production database, or hosted environment were used.

Both prior migrations are byte-for-byte intact. The production release command still refuses before opening a datasource. Hosted verification remains pending. P0.2C is uncommitted.

## P0.3 verification

Independently reviewed the full P0.2C snapshot and reran the controlled-provider suite with 62 passing tests, all 10 frontend tests, and the controlled Chrome scenario. The local approved checkpoint is `f4670445dd6f2752e507db538d2479f27f20501d`. No live Google provider was used. The previous migration files remain byte-for-byte unchanged.

P0.3 implements pinned HTTPS, bounded best-effort delivery, AES-GCM secret wrapping and owner rotation, minimized v2 payloads, and explicit alert refresh. See [webhook security and deployment](WEBHOOK_SECURITY.md). Budget and notification GETs are read-only.

In a scratch checkout without dotenv files, backend build, Prisma validation, unit tests, lint and merchant-rule validation exited 0. Backend passed 50 with four database-only skips, lint reported 25 existing warnings, and all 36 mappings passed. Frontend passed ten tests without skips, lint had nine existing warnings and zero errors, and build passed with the existing calculator eval and chunk warnings. Production bootstrap with a synthetic access key and missing webhook key exited 1 before serving. Production migration execution still exits 1 before opening a datasource.

The final disposable PostgreSQL rehearsal passed 66 tests, zero failures and zero skips, with mocked DNS and TLS. An earlier run caught a service return-contract mismatch for cross-user deletion. Restoring null-on-missing fixed it without modifying the existing authorization test. All 19 existing application rows retained their pre-upgrade digest `7748d7c06f1ce8827de15eb793a6e4c3419dc29f900fcf1b3e158ac9cc1e8a2b`. Prior session and OAuth records matched. Both subscription rows survived, and the owner-rotation rehearsal replaced one synthetic plaintext secret in place. Backup and restore preserved the post-rotation snapshot and ciphertext. Recovery succeeded with the separately held key and failed without it or with a different key. Tenant routes remained isolated under both prefixes. Repeated reads produced neither alerts nor outbound attempts, while the explicit POST reached only the synthetic TLS adapter.

No external receiver or hosted egress path was exercised. P0.4 still owns calculator eval and dependency hygiene. Durable delivery and scheduled alerts remain P2 work. P0.3 verification is limited to controlled fixtures and disposable PostgreSQL.

## P0.4 verification

The independent P0.3 review checked the destination policy, DNS answer classification, IPv4-mapped address handling, pinned connections, TLS peer identity, redirect and proxy behavior, delivery limits, AES-GCM metadata binding, legacy quarantine and rotation, signing, tenant ownership and read-only GETs. The checkpoint at `c42f05daf8f20f2001d9039d3b5572babbc8b566` already includes P0.3 in five commits. The same source passed 66 cases in disposable PostgreSQL with injected network behavior and synthetic data. The review found no reason to block P0.4. Hosted egress remains a separate test.

| Measurement | Baseline at checkpoint | P0.4 |
| --- | --- | --- |
| Backend without PostgreSQL | 54 total, 50 passed, 4 skipped | 53 total, 48 passed, 5 skipped |
| Backend with disposable PostgreSQL | 66 passed, 0 skipped | 66 passed, 0 skipped on PostgreSQL 18.6 and 16.15 |
| Frontend module tests | 10 passed | 14 passed, including 4 calculator cases |
| Lint | Backend 25 warnings and frontend 9, both zero errors | Backend 25 warnings and frontend 9, both zero errors |
| Vite JS entry (uncompressed / gzip) | 815.92 / 218.11 kB | 262.33 / 85.62 kB |
| Largest lazy chunk | None | Dashboard 393.83 / 113.48 kB |
| Build warnings | Eval and chunk size | Neither warning emitted |
| Tracked dependency files | 8,499 | 0 |

The gzip figures are the reports from the two Vite versions in the same Node 22 local build environment. They describe artifact bytes and route loading, without a browser performance claim. Local Chrome rendered the strict-CSP Vite output, calculator keyboard controls, and controlled Google sign-in, linking and logout through the real API with socket-only disposable PostgreSQL. Chrome reported no CSP violations in the exercised flows. The API smoke tests checked JSON and Swagger CSP headers, nonce matching and independent responses. Host proxy routing, HTTPS, live Google integration and full hosted browser journeys are pending.

The old backend coverage wrapper measured 50.73% lines, 83.21% branches and 67.51% functions in a database-free run. Its denominator included executed test and dependency files and omitted unloaded modules. Treat those figures as dated evidence. The backend now counts all application files, including unexecuted modules.

| Coverage run | Statements | Lines | Branches | Functions |
| --- | ---: | ---: | ---: | ---: |
| Backend without PostgreSQL | 25.92% | 25.92% | 71.97% | 30.63% |
| Backend with disposable PostgreSQL | 56.02% | 56.02% | 78.67% | 61.50% |
| Frontend loaded JavaScript modules | — | 88.53% | 83.06% | 70.59% |
| Calculator | — | 98.23% | 92.96% | 100% |

The [dependency guide](DEPENDENCIES.md) records the advisory inventory and runtime pins. See the [CI gates](CI_QUALITY_GATES.md) for coverage commands and exclusions, and the [security policy](SECURITY_HARDENING.md) for deployment requirements. Build, schema validation, merchant rules (36 mappings), both suites and production artifact validation exited 0. The production migration entry point exited 1 with its refusal before database access. An additional Linux ARM64 rehearsal on PostgreSQL 16.15 matched the local PostgreSQL 18.6 test counts and coverage. No release actions or migration edits were part of P0.4.

Gitleaks returned no matches on the current source, PR commit range, archived dependency trees, generated Prisma Client or built SPA. Default rules alone found no history matches. A targeted dotenv review identified historical credential-bearing external PostgreSQL URLs in removed `backend/.env` revisions. The values were left untested and are excluded from this report. See the [redacted remediation plan](SECURITY_HARDENING.md#historical-credential-exposure).

Local CodeQL scanned 96 JS/TS files in a network-disabled Linux container and reported 44 warnings and one error. It flagged the custom CSRF middleware at the Express cookie-parser boundary. Source inspection confirms the session-bound middleware is mounted on both prefixes before the routes. Integration tests exercised missing, invalid and cross-session tokens and origin rejection. The error remains visible in the gate for independent triage. Other static findings include per-route rate-limit warnings from the global in-memory limiter model, and existing regex notices. Hosted job results remain pending.

The independent P0 review should verify the complete patch and staged dependency removals, the CI result on the proposed commit when publication is authorized, and the target deployment controls for HTTPS, same-origin proxy, egress, backups and migrations before production approval.


## Independent P0 review

The reviewed branch began at `c42f05daf8f20f2001d9039d3b5572babbc8b566`. The independent rerun reproduced the P0.4 baseline of 66 backend integration cases and 14 frontend cases passing, with 48 database-free backend cases passing and 5 skipped. The review contained throttling state, removed raw request and provider exception disclosure from the affected paths, bounded advisor input, and added HTTP checks on both API prefixes. Production migrations remain blocked.

The [release readiness review](RELEASE_READINESS.md) records exact regression results, scanner findings, ownership and recommended P1.1 scope. Historical credential exposure remains open under the [credential incident runbook](CREDENTIAL_INCIDENT.md). Local P0 and P1 development received a conditional pass. Production release is blocked. P1 implementation awaits approval.


## P1.1 financial transaction core

Started from the verified foundation checkpoint `a96c04023ff02998a8a79a9e904cc500eda4f8e9` on the local `feat/moneymind-financial-core` branch. Native transactions now validate decimal strings and explicit supported currencies, use an exact PostgreSQL date and enum kind, and report per-currency cash flow with legacy exclusions. Legacy currency confirmation is owner-scoped and preserves the original record. Import preview remains available. Bulk and recurring posting are blocked until their write contracts can be safely completed. Legacy reports fail closed for unresolved or non-INR transactions.

The [financial core](FINANCIAL_CORE.md) and [legacy reconciliation](LEGACY_RECONCILIATION.md) document the contracts, original financial findings, and affected consumers. Disposable PostgreSQL rehearsals preserved prior fixture totals, session and OAuth data, webhook secrets and migration history, and restored the additional synthetic financial fixture. Both original security and new financial regressions ran through the same suite.

The database-free backend suite passed 55 tests and skipped 6 database-only cases. PostgreSQL 18.6 and 16.15 each passed 76 with zero skips. The PostgreSQL 18 coverage run reported 63.40% application lines, 78.41% branches and 70.93% functions. Frontend tests passed 15 with zero skips. Clean installation, offline Prisma build and validation, frontend build and artifact checks, merchant rules, and lint all exited 0. Local Chrome passed exact USD form, list and cash-flow checks under CSP, plus the controlled OAuth and calculator checks. Both npm audits reported zero findings on 2026-12-28. The existing CodeQL CSRF finding remains a failing gate. Production migration refusal still exits 1. No release or P1.2 action was taken.
