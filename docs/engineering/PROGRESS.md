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
| P1.1-R3 Cross-tab owner isolation | Independent local acceptance passed. P1.2 requires separate approval |
| P1.2 Multi-account asset ledger | Independently accepted and published on the ledger feature branch |
| P1.3 Reliable recurring transactions | Independent local acceptance passed. Push and P1.4 await approval |
| P2 Production delivery and verification | P2.2 published. P2.3–P2.5 independently accepted locally. Publication and P3 await approval. Production release remains blocked. |
| P3 Read-only financial copilot | P3.1–P3.3 published to the feature branch. P3.4–P3.5 independently accepted locally. Publication requires approval. |
| P4 Predictive financial intelligence | Independently accepted locally. Publication requires approval. |
| P5 Financial digital twin | Independently accepted on disposable PostgreSQL. Publication approval pending. |
| P6 Premium frontend and product experience | Independently accepted locally. Publication approval pending. |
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

## P1.1-R1 canonical financial reporting

Started from clean `feat/moneymind-financial-core` at `52b091997c647bc36ae26580a4552e43e3e4c685`. The independently checked baseline passed 76 backend integration and 15 frontend cases. The permanent synthetic database regression returned exit 1 against the original implementation. The exact summary included the 40.00 expense whose original type was `" Expense "`, and the dashboard and advisor omitted it. With the corrected readers, all three report INR 100.00 income, 40.00 expenses and 60.00 net cash flow for the same period. The [consumer audit](FINANCIAL_CORE.md#p11-r1-canonical-reporting-and-audit) records each path and its treatment.

Dashboard, advisor, budget, and notification calculations share canonical owner/date/kind/currency predicates and exact Decimal helpers. Budget utilization and actuals use UTC month-to-date even when the dashboard filter changes. Historical financial health uses records through the selected end date, and its monthly budget discipline component is unavailable for a multi-month or mid-month-start period. The exact summary describes unresolved exclusions, and INR-only reads return a structured 409 for unresolved or other-denomination history. The advisor uses deterministic totals with scope and completeness metadata, exercised with a controlled provider. Confirmation, audit history, migration files and write guards retain their previous contracts.

The final PostgreSQL 18.6 and 16.15 runs each passed 79 cases with no failures or skips and reported 80.04% application lines, 79.37% branches and 77.00% functions. A prior PostgreSQL 16.15 attempt failed the unchanged controlled OAuth suite. Its next synthetic rehearsal passed without changing the test. The database-free backend suite passed 56 with 8 database-only skips and no failures, with 34.75% lines, 75.90% branches and 38.18% functions. Frontend tests passed 16 with no failures or skips and reported 87.58% lines, 78.82% branches and 70.91% functions for loaded JavaScript modules. Backend and frontend build and lint, Prisma validation, merchant rules and SPA artifact checks exited 0. Controlled Chrome showed the incomplete INR report followed by the exact corrected amounts. Neither provider credentials nor hosted data were needed.

P1.2 awaits independent approval of this patch. The production migration command still refuses execution. Both dependency audits and the current-source Gitleaks scan reported zero findings. CodeQL analysis completed with 45 warnings and the existing CSRF error. Its error gate exits 1. The historical credential incident remains open. Schema and migration files required no changes. See the [release review](RELEASE_READINESS.md#p11-r1-independent-review-gate) and [rollback considerations](FINANCIAL_CORE.md#invariants-and-rollback).


## Independent P1.1-R1 review

Reviewed the 23 modified files and two new test files at `52b091997c647bc36ae26580a4552e43e3e4c685` on `feat/moneymind-financial-core`. The index was empty. Prisma schema, migrations and CI matched HEAD. Separate synthetic fixtures verified equivalent-scope INR 100.00 income, 40.00 expenses and 60.00 net cash flow across transaction summary, dashboard and advisor. The historical type, date and amount survived repeat confirmation. A guarded database regression now confirms that a report in progress retains its original rows and exclusion counts while a separate writer commits new transactions or confirms an unresolved record.

The controlled Chrome reconciliation workflow passed. The filter-ordering check then reproduced a late Previous Month response replacing INR 100.00 with INR 700.00 under a still-selected Current Month filter. This blocks independent acceptance. The [release gate](RELEASE_READINESS.md#p11-r1-independent-review-gate) contains the evidence and the required retest. Application behavior is unchanged by the independent review. The test and documentation additions are uncommitted.

The earlier Prisma error was reported by an outdated generated client missing `Transaction.currency`. Fresh installs and explicit generation from the active schema worked on macOS and Linux. The earlier PostgreSQL 16.15 OAuth failure retained only the suite name, which is insufficient to identify its failing assertion. The initial independent full rehearsals and ten PostgreSQL 16.15 and five PostgreSQL 18.6 dedicated OAuth repetitions passed. A later full PostgreSQL 16.15 rehearsal reproduced the OAuth suite failure. Two follow-up full rehearsals with failure diagnostics each passed all 80 cases. The root cause remains unresolved. No assertions or test timing were changed.

The independent checkpoint recorded 79 passing cases on both PostgreSQL versions before adding the concurrent-write regression. Successful runs with that regression passed 80 on both PostgreSQL 16.15 and 18.6, with no skips and 80.04% application lines, 79.37% branches and 77.00% functions. The database-free run passed 56 with 9 PostgreSQL skips and no failures. Frontend tests passed 16 with no failures or skips. The 19 original fixture rows, exact owner totals, migration history, auth sessions, OAuth transactions and encrypted webhook records survived adoption and restore.

The production migration command still exits 1 before accessing a datasource. Both npm audits and current-source Gitleaks reported zero findings. CodeQL completed with 45 warnings and the existing CSRF error, leaving its error gate failing. P1.2 and production release remain blocked. The historical credential incident remains open.


## P1.1-R2 request consistency and financial boundaries

Started from the uncommitted independent R1 checkpoint on `feat/moneymind-financial-core` at `52b091997c647bc36ae26580a4552e43e3e4c685`, with 23 modified files, two untracked tests and no staged changes. The R1 snapshot regression remains in the suite. The [R2 contract](FINANCIAL_CORE.md#p11-r2-request-and-zero-value-boundaries) records the before-and-after race, report scopes and exact financial boundaries.

The React regression failed on the original dashboard with actual INR 700.00 and expected INR 100.00. The corrected suite exercises twelve cases across dashboard selection and loading, cancellation, unmount, Strict Mode, owner changes, delayed transaction summaries, and conversation reset. Controlled Chrome kept the Current Month INR 100.00 amount after late success, 409 and network failure, and retained loading until the active report resolved. Reconciliation and controlled OAuth passed under the production SPA headers. The jsdom dependency exists only for DOM regression tests.

Test evidence identified a fixture startup failure under full-suite execution on PostgreSQL 16.15. The existing short socket polling deadlines could expire before the child announced readiness. The fixtures now wait for the real listen callback using the existing per-test cancellation signals. The rehearsal preserves bounded, allowlisted failure metadata and excludes credentials and OAuth query strings. Isolated runs without that startup failure alone did not establish its cause.

Earlier verification failures were recorded. The first DOM harness attempts needed router-module resolution, a scroll stub, and awaited React date-input commits. The first browser harness used a background-tab animation-frame flush and timed out. It passed after switching to a browser message-task flush and a controlled transport-error fixture. An early lint run rejected a block-scoped test declaration. The first full runs retained the former equal-is-exceeded fixture expectation, and the first PostgreSQL 16.15 full run separately hit the short fixture startup deadlines. The initial jsdom version returned a parse5 advisory and was replaced with a compatible patched release. No test was disabled or automatically retried.

Final PostgreSQL 16.15 and 18.6 rehearsals each passed 87 cases with no failures or skips and 80.53% application line coverage. Branch coverage was 80.57% on 16.15 and 80.64% on 18.6, with 77.37% function coverage on both. The database-free backend run passed 61 with 11 PostgreSQL skips, and the frontend run passed 28 with no skips. Dedicated OAuth repetitions on the corrected fixture also passed. Migration adoption and restore preserved the 19 original fixture rows, exact owner totals, sessions, OAuth records and encrypted webhook configuration.

Both npm audits and the current-source secret scan reported zero findings after the test dependency update. CodeQL reported the same 45 warnings and one CSRF error as the independent R1 scan, so its error gate remains failing. The production migration command exits 1 before datasource access.

The reporting changes and tests remain uncommitted. P1.2 was not started. Roll back the request and financial handling as a coordinated application change if needed. Such a rollback restores the verified wrong-period and financial boundary defects. The [release gate](RELEASE_READINESS.md#p11-r2-local-verification-gate) records the pending approvals and production restrictions.


## Independent R1 and R2 acceptance review

The review started on `feat/moneymind-financial-core` at `52b091997c647bc36ae26580a4552e43e3e4c685`, with 34 modified files, seven new files and an empty index. Prisma schema, migrations, CI configuration and the production migration guard matched HEAD.

Independent synthetic fixtures verified INR 100.00 income, INR 40.00 expenses and INR 60.00 net cash flow in all three reports for the same owner, currency and UTC month. Historical values and counts survived repeat confirmation, owner totals stayed isolated, and a concurrent insert and reconciliation stayed outside the report's existing snapshot. Exact budget and advisor checks passed, including INR 0.30 at the limit without an exceeded event, one event at INR 0.31 under repeated evaluation, explicit unsupported advisor states and preserved historical notices.

Controlled Chrome confirmed Current Month income remained INR 100.00 after a delayed Previous Month success, 409 and network failure. The active request retained ownership of loading state. A separate two-tab check exposed a different issue. When controlled Google sign-in changed the shared browser session to a second account, the original tab accepted a delayed INR 700.00 report from the first account. A subsequent report displayed the second account's INR 250.00 under the first account's name. Repeated verification used synthetic accounts and no live identity provider. See the [focused acceptance gate](RELEASE_READINESS.md#independent-r1-and-r2-acceptance).

PostgreSQL 16.15 and 18.6 each passed 87 integration tests with no skips and 80.53% application line, 80.64% branch and 77.37% function coverage. The database-free backend run passed 61 and skipped 11 database tests. Frontend passed 28 with no skips. Both adoption and restore rehearsals preserved the original 19 fixture rows, exact owner totals, auth sessions, OAuth records and encrypted webhook configuration. The production migration refusal still exits 1 before datasource access.

The first Docker launch attempts could not reach the daemon. The subsequent local rehearsals and offline scan used the available runtime. The first added browser probe stopped during fixture setup after the standard checks passed. The isolated two-tab fixture then reproduced the owner mismatch twice. The unchanged startup readiness suite and all 15 dedicated controlled OAuth runs passed, ten on 16.15 and five on 18.6. Older OAuth failures with no failing assertion remain unattributed. Both dependency audits and the source secret scan found zero issues. CodeQL analysis finished with 45 warnings and the existing CSRF error, leaving its gate at exit 1.

The checkout retains the reviewed implementation. The combined local checkpoint and P1.2 are blocked by inconsistent browser owner context. Unbounded analytics queries remain P2 work, and granular dashboard retry and search interaction improvements remain P6 work.

## P1.1-R3 cross-tab owner isolation

Started from `feat/moneymind-financial-core` at `52b091997c647bc36ae26580a4552e43e3e4c685` with 34 modified files, seven untracked files and an empty index. The preceding independent review passed 87 backend integration tests on both PostgreSQL versions at 80.53% application line coverage and 28 frontend tests. R1 and R2 financial logic, schema, migrations and CI were preserved.

The [authentication contract](AUTHENTICATION.md#p11-r3-cross-tab-session-and-owner-isolation) records the root cause, source locations, response checks, privacy constraints and coordinated rollback. The permanent Chrome runner lives at `backend/scripts/browser-owner-rehearsal.py`. Build the frontend, generate the Prisma client with the backend build, and run `python3 scripts/browser-owner-rehearsal.py --disposable` from the backend with supported PostgreSQL binaries and Chrome on the test machine. Set `MONEYMIND_TEST_CHROME` when Chrome is installed outside the runner's defaults. Each scenario gets a fresh cluster, fresh browser profile and synthetic credentials. The OAuth provider is fixture-controlled and the advisor uses the local fallback.

| Verification | Result |
|---|---|
| Original production SPA with the permanent Google scenario | Exit 1. The first account's delayed INR 700.00 rendered after the second account established its cookies. Both the initial and strengthened reproduction failed on this assertion. |
| Corrected production SPA with all three Chrome scenarios | Passed. A genuine delayed report arrived at Chrome and was discarded. INR 250.00 appeared under the second user's verified profile. Signup without either signal, password change with storage fallback, a frozen and resumed tab, late advisor reply, cross-tab logout, same-owner report ordering, reconciliation, strict CSP and controlled OAuth linking and rejection passed. |
| PostgreSQL 16.15 and 18.6 disposable adoption, migration and restore rehearsals with coverage | 88 passed on each, zero failed or skipped. Both reported 80.74% application lines, 80.80% branches and 77.69% functions. Original historical rows, owner totals, and session, OAuth and webhook records passed the existing rehearsal checks. |
| Backend build, Prisma validation, merchant fixture, database-free tests and coverage | All commands exited 0. Both test runs passed 61 and skipped 11 PostgreSQL tests. Database-free coverage was 39.27% lines, 77.40% branches and 40.17% functions. |
| Frontend tests, coverage, calculator, production build and SPA artifact check | 35 passed, zero failures or skips. Frontend coverage was 80.21% lines, 77.21% branches and 66.67% functions in the measured files. Four calculator cases passed in the dedicated run. Build and SPA artifact checks exited 0. |
| Both lint commands, both npm audits and current-source Gitleaks | Lint exited 0 with 21 backend and seven frontend warnings. Both npm audits and the secret scan reported zero findings. |
| CodeQL analysis and unchanged local gate | Analysis completed. Its final results matched the independent baseline with 45 warnings and one CSRF error at `backend/src/index.js:31`. The gate exits 1. |
| Production migration command and Git diff checks | The production command exits 1 before datasource access. Both repository and phase-specific whitespace checks passed. The index remains empty. |

Financial regressions confirm INR 100.00 income, INR 40.00 expenses and INR 60.00 net cash flow across transactions, dashboard and advisor for the aligned report scope. Historical evidence, idempotent reconciliation, repeatable-read snapshots, equal-to-limit budgets, balanced cash flow, currency separation and guarded incomplete reports remain covered.

The initial frontend lint run rejected two constructs that were corrected. The first corrected combined browser run passed the original owner switch and later timed out waiting for the profile menu. Its failing setup did not establish a cause. The OAuth and cross-tab scenarios then passed in fresh clusters. An intermediate fixture edit failed the syntax check before correction. Two strengthened browser runs found that Chrome kept the forced-resume tab marked hidden while the app had already cleared its original transaction view. The corrected assertion checks that the new owner's view is ready and stays concealed while the browser reports it hidden. One sandboxed Docker socket probe was denied before the approved container runs passed. Intermediate CodeQL scans reported a fixture warning for dispatch from a debugger message. The fixture now selects handlers by matching registered method names and the final scan cleared that warning. Existing historical OAuth failures without useful assertion evidence remain unattributed.

This is a local R3 pass recommendation pending independent review. Production remains blocked and P1.2 requires separate approval.

## Independent combined R1–R3 acceptance

The independent review started on `feat/moneymind-financial-core` at `52b091997c647bc36ae26580a4552e43e3e4c685` with 43 modified files, 10 untracked files and an empty index. The Prisma schema, migration files, release guard and CI matched HEAD. All 53 changed paths were attributed to this checkpoint.

Controlled Chrome ran the permanent dashboard, transitions and OAuth scenarios on a fresh snapshot of the checkout. The original owner's INR 700.00 response reached Chrome after the actual Google callback and shared cookie replacement. It was discarded. The INR 250.00 report displayed only with the second owner's verified profile. Password and signup transitions, logout, frozen-tab recovery, discarded advisor replies, cleared transaction state, and explicit account linking passed. The HTTP tests verified equivalent context, tenant and CSRF enforcement under both prefixes. The marker is a noncredential hint. An independent browser check confirmed it did not grant profile access by itself.

A separate browser check enforced same-family refresh after removing only the access cookie. The marker and selected report were preserved, with one successful refresh. With both notification channels suppressed, an idle tab retained its previous view until a protected interaction. It then discarded that view and verified the replacement session. An add-transaction request paused at CSRF acquisition emitted no transaction POST after the owner switch and the form reset. A controlled profile verification outage removed protected content. The first outage attempt did not produce the expected focus check. Repeating it with the tab verified visible passed.

All three isolated OAuth reruns passed. Both shared-budget diagnostic runs completed the original two-owner scenario and later timed out waiting for a protected dashboard. The diagnostic run observed HTTP 429 from the existing limiter on one request each to transactions, budgets and profile. This accounts for the later dashboard timeout in that run. The earlier profile-menu failure retained too little evidence to attribute to the same cause. The permanent isolated runner and existing security controls stayed intact.

| Check | Independent result |
|---|---|
| PostgreSQL 16.15 disposable adoption, migration, integration and restore | 88 passed, zero failures or skips. Application coverage was 80.74% lines, 80.80% branches and 77.69% functions. |
| PostgreSQL 18.6 disposable adoption, migration, integration and restore | 88 passed, zero failures or skips. Application coverage was 80.74% lines, 80.73% branches and 77.69% functions. |
| Backend build, Prisma validation, merchant rules and database-free tests | Passed. Database-free tests passed 61 with 11 PostgreSQL skips. |
| Frontend tests, coverage, calculator, production build and SPA artifact check | 35 passed with no failures or skips. Coverage was 80.21% lines, 77.21% branches and 66.67% functions in the measured files. Four dedicated calculator cases passed. Build and artifact check passed. |
| Both lints, dependency audits, Gitleaks and Git diff checks | Passed. Lint reported 21 existing backend and seven existing frontend warnings. Dependency and current-source secret scans found zero issues. |
| CodeQL analysis and production migration command | The scan matched the prior 45 warnings and one CSRF error. The error gate still exits 1. The production migration command exits 1 before datasource access. |

The aligned transaction, dashboard and advisor reports returned INR 100.00 income, INR 40.00 expenses and INR 60.00 net cash flow. Historical evidence, idempotent reconciliation, repeatable-read calculations, request ordering, exact budget boundaries and incomplete-report guards remained covered.

The local checkpoint groups financial reports, dependent frontend ordering and integration readiness because the shared session fixture also asserts the corrected financial output. Separate commits capture owner isolation and documentation. Earlier test and session-generation revisions used for intermediate commits were verified against the preserved pre-R3 snapshot. The first intermediate frontend rehearsal omitted that session-generation dependency and failed 12 tests. The corrected intermediate retained the authentic R2 versions. It passed 87 PostgreSQL 18.6 tests and 28 frontend tests, plus the frontend build. The final R3 version passes the full suite.

Combined local acceptance passed. P1.2 is eligible for isolated development after explicit approval. The [release gate](RELEASE_READINESS.md#independent-combined-r1r3-acceptance) remains closed for production.

## P1.2 multi-account asset ledger verification

The accepted checkpoint at `60a473d5c5d84eba3f7ff6fff09933e56a81a41e` started with a clean tree and an empty index, three local commits ahead of the verified remote ancestor. A normal fast-forward published only those three accepted commits to `origin/feat/moneymind-financial-core`. The local `feat/moneymind-account-ledger` branch starts at that checkpoint. The [ledger contract](ACCOUNT_LEDGER.md) and [transfer invariants](TRANSFER_INVARIANTS.md) describe the accounting model, API and rollback.

| Verification | Result |
|---|---|
| PostgreSQL 16.15 and 18.6 integration coverage | 99 passed on each, zero failures or skips. Both measured 83.80% application lines, 83.04% branches and 82.01% functions. |
| Fresh deployment, upgrade and drift | Six migration records matched their digests. All five accepted migration files were preserved byte-for-byte. The 19 fixture records and exact owner totals were preserved. Modeled drift including a ledger index was detected, and the fresh, upgraded and restored journal catalogs matched. |
| Restricted-role backup and restore | Preserved historical evidence, auth and OAuth state, encrypted webhook configuration, account rows, journal events and idempotency outcomes. A restricted-role replay after restore retained INR 60,000.00 and INR 12,000.00 balances with one transfer. |
| Backend checks | Build, Prisma validation and merchant rules passed. Database-free tests passed 62 with 12 PostgreSQL skips. |
| Frontend checks | 35 tests passed with no failures or skips. Coverage measured 80.21% lines, 77.21% branches and 66.67% functions in the measured modules. Four dedicated calculator cases passed. The production build and SPA artifact checks passed. |
| Controlled Chrome | Four disposable scenarios passed, including account workflows, the original Google owner switch, password/signup/logout transitions, frozen tab recovery and explicit OAuth checks. Chrome verified exact transfers, reversals, archive/reactivate, a linked expense and explicit assignment. Switching owners while transfer submission awaited CSRF emitted no transfer POST and cleared the old account view. |
| Lint, dependencies and source scans | Lint passed with 21 backend and seven frontend warnings. Both npm audits and the current-source secret scan reported zero findings. CodeQL matched the accepted baseline with 45 warnings and one CSRF error. The gate still exits 1. |
| Production migration | The release command still exits 1 before datasource access. |

Integration coverage includes exact decimal and JPY validation, owner-scoped account resolution, CSRF and session-context checks through both API prefixes, historical evidence, correct cash-flow reversal, insufficient funds, concurrent transfers and expenses, archive races, idempotency conflicts, and replay after discarding a response body and restarting the API. An injected failure after writing the transfer and its idempotency outcome rolled back both projected movements and the reservation. The aligned INR 100.00 income, INR 40.00 expenses and INR 60.00 cash-flow invariant and R2/R3 browser regressions still passed.

Intermediate failures remain recorded. The first adoption run incorrectly included the added models in its P0 schema projection. A later integration run passed adoption and restore, then found an ordering mismatch and a fixture restart that reused a Unix socket path. Sorting denomination totals and using a fresh fixture socket per process corrected those failures. A focused test invocation used an incorrect scratch path before the 11-case rerun passed. The first account browser run matched a closed correction form. Scoping the fixture to the open form fixed it. The ad hoc OpenAPI checker first expected ten route paths rather than the actual nine and was updated to check the expected paths explicitly. Both PostgreSQL versions and all four browser scenarios passed again with lifecycle audit events and catalog comparisons enabled.

P1.2 awaits independent review and separate approval to commit or push. P1.3 and production release require separate approval.

## Independent P1.2 acceptance

The review started on `feat/moneymind-account-ledger` at `60a473d5c5d84eba3f7ff6fff09933e56a81a41e` with 23 modified files, 14 untracked files, 2,088 insertions, 56 deletions and an empty index. A read-only remote check confirmed that financial-core points to the accepted R1–R3 checkpoint. All six migration files, including the uncommitted ledger migration, retain their original bytes.

The independent transfer run reproduced INR 65,000.00 and INR 7,000.00 opening positions. The INR 5,000.00 transfer produced INR 60,000.00 and INR 12,000.00, preserving INR 72,000.00 of combined assets. Income, expenses and budgets were unchanged. PostgreSQL enforced ownership, denomination, event shape, both movement projections, reversal relationships and posted transaction evidence. The shared runtime role could neither rewrite journal history nor edit a movement in the view. Active-account checks, the financial-date policy, historical funding sufficiency and request-key coordination also require the posting service's transaction. A role with direct INSERT permission can append a structurally valid event outside that workflow.

Independent as-of tests covered the opening boundary, January month end, December year end, leap day and same-day transactions. A backdated transfer that would have made a later recorded date negative failed despite sufficient current funds. A subsequent opening correction exposed a historical shortfall of INR 2.00, consistent with the existing correction policy. Opposite-direction transfers, opening corrections competing with transfers and competing historical assignments preserved atomic results. A new test reproduced that a future-dated unassigned transaction could be assigned even though direct account posting rejected it. The posting service now applies the same UTC date guard to both paths. The existing unassigned transaction API and migration bytes were preserved.

The review verified replay after response loss, restart, archive and restore, along with owner and operation scoping. Reversal of a reversal returned the existing unsupported-resource response. Reversing a transfer with an archived side failed until reactivation. An explicit compensating reversal could record a shortfall when the credited account had already spent the funds. Backup and restore now verify exact positions, movement pairs, the opening correction and idempotent replay of both the transfer and its reversal.

| Verification | Independent result |
|---|---|
| Disposable PostgreSQL 16.15 | 104 passed with no failures or skips. Coverage was 83.98% lines, 83.43% branches and 82.31% functions. |
| Disposable PostgreSQL 18.6 | 104 passed with no failures or skips. Coverage was 83.98% lines, 83.39% branches and 82.31% functions. |
| Migration and restore | Fresh deploy, upgrade from financial-core, catalog and modeled drift checks, backup, restore and restricted grants passed on both versions. The original 19 fixture rows, exact totals, auth and OAuth records, and encrypted webhook state were preserved. |
| Backend and frontend | Backend build, Prisma validation and merchant rules passed. Database-free tests passed 62 with 12 database skips. Frontend tests passed 35 with no skips at 80.21% lines, 77.21% branches and 66.67% functions. Four calculator tests, the frontend build, SPA artifacts and both OpenAPI prefixes passed. |
| Browser | All four controlled Chrome scenarios passed. The Accounts scenario rejected duplicate submission and retried the exact request key after simulated response loss. Cross-tab replacement withheld a pending transfer and cleared the previous account view. |
| Security and Git | Both lints passed with 21 backend and seven frontend warnings. Both npm audits and Gitleaks found zero issues. CodeQL retained 45 warnings and the existing CSRF error. The gate exits 1. Git whitespace checks passed. Production migration refused before datasource access. |

R1 reporting still agreed on INR 100.00 income, INR 40.00 expenses and INR 60.00 net cash flow. Reconciliation, mixed-currency guards, downstream reports, alerts and webhooks, same-owner request ordering and R3 cross-tab isolation retained their existing coverage. Recurring posting and bulk import confirmation remain guarded.

The initial expanded ledger regression failed on the future-date assignment path. A later PostgreSQL 18.6 run used the wrong SQLSTATE expectation for its RESTRICT violation, which also interrupted the permission fixture before it could reverse its temporary movement. PostgreSQL versions report the RESTRICT violation with different integrity SQLSTATEs. The final test checks either valid violation and uses separate fixture accounts. The first combined browser run attempted to use the original dashboard period control before it rendered. The fixture now waits for the control, and the full run passed without relaxing assertions.

P1.2 passed independent local acceptance. P1.3 is ready for isolated development after separate approval. P2 retains bounded aggregate and shared rate-limit work. P6 retains improved pending and retry feedback. See the [release decision](RELEASE_READINESS.md#independent-p12-acceptance).

## P1.3 recurring engine verification

Started from the clean accepted P1.2 checkpoint at `f833732946004ef4dcdb395236981e8f7ca46898`, with 104 backend integration tests, 35 frontend tests, 83.98% backend application lines and 80.21% frontend lines. The verified GitHub repository received only the accepted P1.2 history on `feat/moneymind-account-ledger`. The local `feat/moneymind-recurring-engine` branch starts at that exact commit.

The [implementation contract](RECURRING_ENGINE.md) records the focused audit, architecture, effective dates, scheduling policy, subscription totals, legacy resolution and API. The [invariants](RECURRENCE_INVARIANTS.md) explain the occurrence key, lock order, rollback, processing bound and P2 handoff. PostgreSQL regressions exercise actual services at each fault boundary, including after occurrence reservation, transaction creation, journal creation and before cursor advancement. All financial state and the receipt rolled back together. Two distinct processors and repeated identical keys produced one occurrence per scheduled date, including after losing a response and restarting the API. Archive and edits competed against posting with consistent outcomes.

| Verification | Measured result |
| --- | --- |
| PostgreSQL 16.15 | 111 integration cases passed, zero failures or skips. Application coverage was 87.15% lines, 84.36% branches and 86.27% functions. |
| PostgreSQL 18.6 | 111 integration cases passed, zero failures or skips. Application coverage was 87.15% lines, 84.32% branches and 86.27% functions. |
| Migration and restore | Both versions passed fresh deploy, upgrade from the six-migration checkpoint, drift and catalog checks and restricted-role backup/restore. The original 19 fixtures and exact totals, prior ledger and reversal evidence, auth and OAuth data, encrypted webhook configuration and original recurring records were preserved. Replaying restored recurrence state left two dated postings and the same account balance. |
| Backend | Build, Prisma validation, merchant-rule validation and lint passed. Database-free tests passed 63 with 13 database skips. Lint reported 20 warnings and zero errors. |
| Frontend and browser | 35 frontend tests passed with no failures or skips. Coverage was 80.21% lines, 77.21% branches and 66.67% functions. Four calculator tests, the production build and SPA checks passed. Lint reported seven warnings. Five controlled Chrome scenarios passed, including recurring creation, pause/resume, history, separated subscription totals and a pending processing request blocked on owner switch. |
| API, dependencies and source gates | Both OpenAPI documents served all 13 recurrence methods. Both npm audits and Gitleaks found zero issues. CodeQL reported 40 warnings and the existing CSRF error. It added no rule/path findings against the accepted checkpoint. Five previous rate-limit findings dropped from the scan after the route refactor, which does not change the shared production throttling policy. |
| Production migration and Git | Release migration still exits 1 before datasource access. All six accepted migrations and CI/security gates retain their bytes. Diff checks passed and the index is empty. |

The first migration and candidate runs passed at their respective scope. The final runs added typed recurrence to analytics and independently verified that future schedules do not change actuals, posting contributes once, and both API prefixes remain guarded. R1 reporting still produced INR 100.00 income, INR 40.00 expenses and INR 60.00 net cash flow for the aligned fixture. P1.2 and R2/R3 regressions passed.

P1.3 stays local and uncommitted pending independent acceptance and explicit commit approval. P1.4 requires separate approval. Production release remains blocked.

## Independent P1.3 acceptance

The review started on `feat/moneymind-recurring-engine` at `f833732946004ef4dcdb395236981e8f7ca46898` with 22 modified files, 13 new files, 1,801 insertions, 1,242 deletions and an empty index. A read-only GitHub ref check confirmed that the accepted ledger checkpoint was published. The six checkpoint migration files and the reviewed seventh migration retained their exact bytes.

A subscription outlook backed by real PostgreSQL reproduced an understated EUR next-future-bills total of EUR 121.20 instead of EUR 131.32. The query had required the current cursor to be future-dated. That dropped active schedules with arrears even when a later bill remained due. The corrected forecast derives the first future occurrence from the UTC cutoff and calendar anchor without iterating the backlog, advancing the cursor, creating a posting, or including dates past the schedule end. Recorded spending and monthly estimates retain their existing formulas. The new tests cover all four frequency equivalents, paused and terminal coverage, per-currency totals, JPY half-even rounding, leap-day projections and year-range boundaries.

Independent disposable tests recorded ten EUR daily occurrences in batches of three, five and two. An interruption after the second journal write in the middle batch rolled back the entire batch while preserving the first three historical postings. Retrying the first receipt returned its original dates without any new journal entry. The four existing write-boundary injections, concurrent identical and distinct keys, pause and account-archive races, ordinary ledger activity, concurrent legacy activation, owner and operation scopes, and explicit forfeiture all passed. Posting a recurring expense can still expose an exact negative asset balance under the accepted ledger policy. Database constraints protect compound occurrence identity, matching transaction and journal references and immutable evidence. Cursor, effective-date, ownership and lifecycle decisions also require the production service and its locks.

The Chrome review exercised the recurring workflow and the accepted OAuth and financial-account journeys. The recurring scenario suppressed duplicate submission, recovered a deliberately lost response using the original key, edited the future amount while retaining the original dated posting, ended a schedule and then verified that a pending processing request sent no POST after changing owners. An initial browser assertion read the details element while a refreshed view was loading. The fixture now waits for the original conditions without reducing its assertions. The original uncorrected forecast regression remains recorded as a failing run.

| Check | Independent result |
| --- | --- |
| PostgreSQL 16.15 and 18.6 | 115 passed on each, zero failures or skips. Both measured 87.24% application lines, 84.79% branches and 86.31% functions. |
| Migration and recovery | Both versions passed fresh deploy, upgrade, drift and catalog checks, restricted grants and backup/restore. The 19 original fixture records, ledger transfers and reversals, session and OAuth state, encrypted webhook evidence, original schedules, typed schedules and posted occurrence receipts were preserved. A restored replay left two dated postings and the same balance. |
| Backend and frontend | Backend build, Prisma validation and merchant rules passed. Database-free tests passed 64 with 13 database skips. Frontend passed 35 with no skips at 80.21% lines, 77.21% branches and 66.67% functions. Four calculator cases passed. The build and SPA checks passed. |
| Browser and API | All five controlled Chrome scenarios passed. Both OpenAPI prefixes served all 13 recurrence methods, including authenticated, CSRF and request-key contracts where applicable. |
| Source and release checks | Both lints passed with 20 backend and seven frontend warnings. Both npm audits and Gitleaks found zero issues. CodeQL had the same 40 warnings and one CSRF error by rule and path as starting P1.3. Compared with P1.2 it added no findings and reported five fewer route rate-limit warnings. The configured CSRF gate still exits 1. Production migration still refuses before datasource access. |

R1 transaction summary, dashboard and advisor agreed on INR 100.00 income, INR 40.00 expenses and INR 60.00 net cash flow. Recurring actuals, neutral internal transfers, budget utilization, notification and webhook contracts, historical reconciliation, R2 request ordering, R3 cross-tab isolation and the bulk-import posting block remained covered. Webhook delivery continues after commit and remains best-effort.

The local checkpoint separates the backend engine, downstream accounting and integration coverage from the frontend/browser changes and documentation. P1.3 passed independent local acceptance. P1.4 is ready for isolated development after separate authorization. P2 retains the trusted worker, durable external delivery, shared throttling and aggregate scalability. P6 retains clearer pending, retry and backlog presentation.

## P1.4 atomic statement import verification

The checkout was clean at P1.3 HEAD `fe0b9fc2cefd9c8095772d71d71e46260926d6cc`. Its three accepted commits were present on the expected local branch. The GitHub account-ledger branch pointed to `f833732946004ef4dcdb395236981e8f7ca46898`, the import branch did not exist remotely, and the recurrence branch was published by a normal push and verified at the exact local SHA. The P1.4 branch is `feat/moneymind-atomic-import`, based directly on that checkpoint. The accepted test baseline was 115 PostgreSQL integration cases and 35 frontend cases.

The [focused import audit and design](IMPORT_PIPELINE.md) covers the transient preview, parsing constraints, exact mapping, immutable evidence, duplicate policy, review, reconciliation, API and P1.5 extractor boundary. The [database and posting invariants](IMPORT_INVARIANTS.md) cover ownership, lock order, receipt linkage and retention. Local tests used synthetic data in isolated socket-only PostgreSQL clusters and a controlled browser fixture.

| Verification | Result |
| --- | --- |
| Backend build, Prisma validation, parser, merchant rules and DB-free tests | Prisma generation and validation passed. The parsing and normalization suite passed 10 tests. The database-free suite passed 74 of 88 reported tests, with 14 database-dependent skips and zero failures. Merchant-rule validation passed. |
| PostgreSQL migration and recovery | Fresh deploy, P1.3 upgrade, prior migration checksums, schema drift detection, SQL catalog comparison, restricted grants, and backup/restore passed on PostgreSQL 16.15 and 18.6. The original 19 rows and exact totals, auth and OAuth data, webhook ciphertext, ledger history, recurrence and import evidence survived. The restore replay recovered the same receipt, one posting and EUR 3.29 in the dedicated source account. |
| Database regression scope | Both versions passed 136 tests with no skips. Coverage on each was 89.34% lines, 87.16% branches and 89.39% functions. The import tests checked stale and tampered approval, same and different request keys, overlapping statements, concurrent archive, review and cancellation, post-preview manual and historical account evidence, actual rollback after transaction and journal creation and before receipt, 100-row four-currency confirmation, replay after API restart, and restricted cleanup. |
| Downstream compatibility | Imported INR 0.35 income and INR 0.29 expenses produced INR 0.06 net cash flow in the dashboard and advisor. Budget usage, financial health, one deduplicated budget alert, the INR 1.06 account balance and transaction exports used only committed source rows. The import did not change subscription actuals, which are occurrence-linked. Mocked transaction-created notifications observed the committed receipt. |
| Frontend | 35 tests passed with no skips. Measured JS coverage was 80.21% lines, 77.21% branches and 66.67% functions. The four calculator checks, production build and SPA artifact checks passed. Backend and frontend lint exited 0 with 20 and seven warnings, respectively. |
| Controlled browser and API | All six controlled Chrome scenarios passed. The new import journey proved safe text rendering, rejection and exclusion before posting, suppression of duplicate clicks, original-key manual retry after response loss and no mutation under a replacement owner. The import scenario passed again after adding the scoped rate limits. Both prefixes served the import methods and enforced ownership, session context, CSRF and no-store behavior. |
| Dependency, source and production checks | Both npm audits reported zero advisories. Gitleaks reported zero current-source leaks. CodeQL reported 39 warnings and the existing CSRF error at `backend/src/index.js:31`. Compared with the accepted SARIF by rule and path, two former transaction route rate-limit warnings dropped and one import router rate-limit warning appeared. The explicit per-IP limits passed the API test. The unchanged CodeQL error gate exits 1. The production migration command exited 1 before datasource access. |

Earlier failures were retained in the local run logs. The first lint rejected the parser’s raw control-character expression, which was replaced with a code-point check. Two migration runs compared the original totals against deliberately inserted recurring postings. The assertions now compare the original totals before adding P1.3 postings, and use a separate P1.3 snapshot after that step. A restore run found equivalent parenthesization in PostgreSQL constraint definitions, corrected by expressing the same predicates directly. The targeted cleanup test initially assumed there was one removable batch even after a concurrent cancellation case. It now verifies the target expired batch was deleted. Browser failures covered an initial fixture syntax error, an empty-route read hook that dereferenced null, and response assertions that needed authenticated error headers and receipt-scoped checks. Corrected runs passed. An initial command wrapper tried to assign the zsh read-only variable `status`. A fresh command verified the same migration refusal exit. Intermediate CodeQL scans reported the import auth-middleware rate-limit warning, after which the import router was given an explicit pre-authentication limit and a permanent HTTP upload throttle test. An offline clean install could not find a cached yargs tarball; the registry-backed lockfile install was used for verification.

The import checkpoint stays local and uncommitted pending independent acceptance and separate commit approval. No P1.5 work has started. Production still requires target migration and grants, retention and data access approval, historical credential containment, hosted validation and resolution of the existing CodeQL gate.

## Independent P1.4 acceptance

The review began on `feat/moneymind-atomic-import` at `fe0b9fc2cefd9c8095772d71d71e46260926d6cc`. The index was empty. All 22 modified and 13 new files matched the implementation snapshot, with 2,321 additions and 115 deletions. All seven historical migrations matched HEAD byte for byte. A read-only remote check found P1.3 at the accepted SHA and no P1.4 branch. The independent starting run on PostgreSQL 18.6 reproduced 136 passing tests and coverage of 89.34% lines, 87.16% branches and 89.39% functions. The starting frontend run reproduced 35 tests and 80.21% line coverage.

| Review finding | Evidence and repair |
| --- | --- |
| Expiry during confirmation | With PostgreSQL set to UTC, the original service finalized a synthetic import after its deadline. The transaction-start clock did not advance during the wait. The final state update now checks the owned staging row against PostgreSQL’s UTC statement clock. An expired request rolls back the key, canonical posting, journal event, association and receipt. The separate cleanup check uses the same time basis. A non-UTC PostgreSQL session cannot delete live staging early. |
| Request parsing before upload throttling | The original HTTP stack returned 400 for malformed JSON after the upload budget was exhausted. The generic body parser ran before the import limiter. The dedicated import mount now enforces CSRF, authentication, browser context and scoped throttling before its JSON parsers. HTTP tests checked the shared budget across both prefixes, a 429 before parsing malformed input, the exact 48 KiB file boundary, an oversized HTTP envelope and refusal of compressed bodies. |
| Stale browser preview and mapping confirmation | The screen offers a recovery action to load the current revision and discard unsaved decisions after a conflict. Upload form state resets after staging, and choosing another file clears the mapping confirmation. The production SPA exercised these flows with synthetic CSV and JSON. |
| Spreadsheet formula markers | CSV export checks compatibility-normalized prefixes while preserving original cell text. Fullwidth formula markers are neutralized along with the existing ASCII cases. A committed import exercised both transaction export formats. |

The independent suite held an approved 100-row statement across INR, USD, EUR and JPY inside one transaction. It verified exact totals, associations and rollback after request reservation, first transaction, first journal entry, multiple selected postings, before receipt creation, and before final batch status. Concurrent confirmations used identical keys, separate keys and overlapping reliable identities. Account archival, cancellation, revision edits, ordinary posting and recurring processing shared the expected locks. Confirmations rejected newly visible duplicate evidence, and manual approval required a reason for plausible lookalikes. Source reference scope allowed the same reference in a different account or owner. Existing ledger rules refused an in-place edit to an imported posting.

Source reconciliation separately included an excluded previously imported credit and selected debit. An opening balance of INR 8.00 and source closing of INR 8.23 matched the whole statement, while selected cash flow was INR −0.07. Mismatch and incomplete cases produced explanations without balancing entries. Staging, canceled rows and exclusions had no financial effect. Persisted outcomes replayed without posting again after lost response, API restart or database restore. Upstream exact reporting, budget, financial health, advisor, R1–R3, account and recurring regressions passed.

| Final verification | Result |
| --- | --- |
| Disposable PostgreSQL 16.15 | 138 tests passed, zero failures or skips. Application coverage was 89.37% lines, 87.49% branches and 89.39% functions. |
| Disposable PostgreSQL 18.6 | 138 tests passed, zero failures or skips. Application coverage was 89.37% lines, 87.47% branches and 89.39% functions. |
| Fresh deploy, P1.3 upgrade, drift, grants and recovery | Both versions passed. The 19 original fixture records and exact owner totals were preserved with sessions, OAuth, encrypted webhook configuration, account ledger and transfers, recurring state, and import evidence. The restored receipt replay left the dedicated account at EUR 3.29 with one import posting. |
| Backend and frontend | Backend build, Prisma validation, 11 focused parser tests and 36 merchant mappings passed. The database-free backend suite reported 75 passes and 14 database skips. Frontend reported 35 passes with 80.21% lines, 77.21% branches and 66.67% functions in measured JSX-independent files. All four calculator cases, production build and SPA verification passed. Lint exited 0 with 20 backend warnings and seven frontend warnings. |
| Controlled Chrome and API | Six permanent scenarios passed, including both source formats, exact preview, reconciliation, review reason, stale revision recovery, delayed prior success and error, cancellation, original-key recovery and withholding a pending mutation on owner switch. OpenAPI and tested ownership, CSRF, cache and session boundaries worked under both API prefixes. |
| npm, secrets and static checks | Both npm audits and the current-source secret scan reported zero issues. CodeQL reported 40 warnings and the existing CSRF error. Compared by rule and file with the starting P1.4 SARIF, the import-router rate-limit warning remains and the new import mount adds one rate-limit warning in `backend/src/index.js`. No rule/file findings were removed. The global limiter precedes the mount and the route limiters precede the import parsers, as verified by the HTTP regression. The configured CodeQL CSRF gate and production migration guard both exited 1. |

Failed review runs were preserved in local logs. The initial targeted expiry case hit the original local-time lifecycle check during review. A fresh run on the original code with an explicit UTC session reproduced the missing expiry rejection. The original throttling assertion received 400 instead of 429 after budget exhaustion. The first controlled delayed-import run installed instrumentation after the application captured fetch, and never observed completion. The corrected harness installs its transport before the SPA loads and checks completion from Chrome. The failed assertions remained in the regression suite.

The versioned bounded row shape is ready as an input contract for a future P1.5 extractor review. Production remains blocked by target schema adoption and grants, backup and retention validation, hosted verification, historical credential containment, and the existing CodeQL CSRF gate. P2 retains shared throttling, automated cleanup and durable webhook delivery. P6 retains presentation refinements. No P1.5 work or remote mutation was part of this review.

## P1.5 statement intelligence verification

P1.5 started from clean P1.4 HEAD `09e5cb5e135b15ff14288ff5870448838489e2ad`. The accepted backend, frontend and documentation commits were present. A normal non-force push published only the accepted checkpoint to `origin/feat/moneymind-atomic-import`. The remote was verified at the exact SHA. Local P1.5 work uses `feat/moneymind-statement-intelligence` at the same base.

The [extraction boundary](STATEMENT_EXTRACTION.md) preserves the existing financial posting path and eight binary-identical migrations. It adds a bounded Python PDF process and deterministic bank CSV readers, with extract-and-stage behind both existing API prefixes. The existing JSON staging envelope retains allowlisted per-row evidence and revision-level extraction metadata. [Adapter and reconciliation semantics](STATEMENT_ADAPTERS.md) describe the supported layouts and source evidence rules.

| Check | Observed result |
| --- | --- |
| Disposable PostgreSQL 16.15 | 147 passing tests, no failures or skips. Coverage was 89.80% lines, 86.39–86.40% branches across repeated runs and 90.00% functions. |
| Disposable PostgreSQL 18.6 | 147 passing tests, no failures or skips. Coverage was 89.80% lines, 86.39–86.40% branches across repeated runs and 90.00% functions. |
| Migration integrity and recovery | Both versions deployed the accepted eight migrations, compared drift, checked runtime restrictions, and preserved the original 19 records and exact totals along with auth, OAuth, webhook, ledger and recurring state. Restore retained extracted rows, page or line evidence, source reconciliation, approved revisions, receipts and key replay. The restored import left one posting and EUR 3.29 in the fixture account. |
| Parser and integration | Eight focused tests exercised five variants in PDF and CSV, exact amounts and dates, truthful insufficiency and mismatch, resource bounds, timeout, crash, cancellation, image-only and encrypted PDFs, inert actions and owner-rule precedence. HTTP tests used both prefixes, confirmed that staged extraction leaves transactions and journals untouched, rejected an unresolved internal movement, and verified masked evidence, duplicate revalidation, explicit review overrides and receipt replay. |
| Frontend and Chrome | 35 frontend tests passed with 80.21% lines, 77.21% branches and 66.67% functions in the existing measurement. Six controlled Chrome scenarios passed on the production SPA. The import journey verified PDF page evidence, separate extracted and committed states, original P1.4 CSV and JSON behavior, a delayed extraction response after owner change, and withholding the pending financial mutation. |
| Builds and static checks | Backend build, Prisma validation, frontend production build, SPA artifacts and 36 merchant mappings passed. Database-free backend reported 83 passes and 14 database-dependent skips. Lint reported zero errors and 20 backend and seven frontend warnings. |
| Dependencies and security | Both npm audits, the pinned Python dependency audit, and current-source Gitleaks found zero issues. Python package compatibility check passed, and Bandit reported no findings in the worker. CodeQL reported the same 40 warnings and one CSRF error by rule and path as accepted P1.4. The unchanged configured error gate and production migration refusal each exited 1. |
| Synthetic benchmark | The [measured run](EXTRACTION_BENCHMARK.md) processed 30 supported fixtures and 480 synthetic transaction instances. All 160 held-out rows and six scored financial or classification fields matched, with merchant accuracy 120/120 on labelled merchant entries. All seven unsupported challenges and two reconciliation challenges returned expected outcomes. |

Initial development attempts found the synthetic writer used a pypdf method unavailable in the pinned version, macOS refused to set the address-space resource cap, and an AST lint rule rejected unnecessary regex escapes. These were corrected with the pinned fixture API, a macOS RSS watchdog and pypdf budgets, and a simpler date character class. An initial browser attempt held confirmation before the separate PDF request reached its controlled response boundary. The corrected fixture holds the extraction response first, then starts the confirmation request, then changes owners. The first benchmark also exposed a generic salary term being labelled as a merchant; the category rule now remains a narration rule. The held-out variant split was run after freezing those rules.

Production remains blocked by the previous migration adoption, runtime grants, backup and hosted validation requirements, historical credential containment, and the CSRF CodeQL error gate. PDF extraction additionally requires verified runtime packaging and isolated low-privilege deployment. P2 was not started. P1.5 remains uncommitted pending independent acceptance and separate authorization.

## Independent P1.5 acceptance

The local branch began at `09e5cb5e135b15ff14288ff5870448838489e2ad` with 19 modified and 13 new files, 1,582 additions, 26 deletions and an empty index. All 32 files matched the original checked snapshot. GitHub still exposed the exact accepted P1.4 SHA and no P1.5 branch. The original PostgreSQL 18.6 run reproduced 147 passing tests and no skips with 89.80% lines, 86.38% branches and 90.00% functions. Prior recorded integration coverage was 86.39–86.40% branches. The clean virtual environment installed the cached wheel from its pinned SHA-256 and verified pypdf 7.4.2 and BSD-3-Clause.

The frozen challenges reproduced unsigned-positive signed mapping bypassing explicit direction, a row-level currency conflicting with statement currency, missing PDF page coverage, an invalid transaction-like record before the header being skipped, formatted account-number retention, and a structurally valid reordered CSV rejection. All passed after bounded fixes. No challenge expectation changed. The risk policy now rejects incomplete PDF page evidence, pre-header multi-cell records and conflicting currency evidence. Signed financial contradictions require explicit review, and masking handles formatted identifiers while preserving unrelated references.

| Verification | Observed result |
| --- | --- |
| PostgreSQL 16.15 and 18.6 | 162 passing tests on each with zero skips. Final coverage was 89.89% lines, 87.21% branches on 16.15 and 87.22% on 18.6, and 90.00% functions. |
| Database-free and frontend | 98 backend passes and 14 database skips. All 35 frontend tests passed with 80.21% lines, 77.21% branches and 66.67% functions. The four calculator tests, both builds, Prisma validation, SPA artifacts, both lints and merchant-rule validation passed. |
| Parser, benchmark and resources | 23 focused tests, including exact byte and row limits, 12 compressed PDF pages, decoded content bounds, two-worker admission, timeout, cancellation, process termination and output limits. A separately synthesized invalid Flate stream was refused with the resource-limit code. Reproduced the original 30-fixture benchmark. All 12 independent challenge outcomes passed after fixes. |
| Production-browser routes | All six permanent Chrome scenarios passed. Covered reviewed PDF, bank CSV, JSON, unsupported scanned input, source evidence and stale import responses. A real delayed 201 and a delayed 422 reached the browser after owner replacement and neither entered the replacement UI. Pending confirmation was withheld. Both API prefixes and P1.4 parse throttles remained verified. |
| Accepted schema and recovery | All eight migrations retained their bytes. Fresh deployment, drift, restricted runtime permissions, the 19-record and exact amount snapshot, and backup/restore passed both versions. Extracted provenance and confirmation receipt survived restore. Replay left one posting and EUR 3.29. |
| Security gates | Both npm audits, pip-audit, Bandit and current-source secret scan returned no findings. The CodeQL rule and path comparison was unchanged from P1.5 implementation, with 40 warnings and the existing CSRF error. The configured CodeQL gate and the production migration refusal exited 1. |

The initial challenge run failed six cases on the original implementation. An initial browser run did not observe completion in the new third tab. Installing the same pre-navigation transport harness on all monitored tabs corrected the fixture without weakening the session or rendering assertions. The [benchmark review](EXTRACTION_BENCHMARK.md#independent-p15-benchmark-review) preserves the original measurements and distinguishes repeated layouts, unique transactions, value-only holdout and regression cases.

Local acceptance covers deterministic extraction, explicit review, the accepted journal and migration scope, and disposable recovery. No real statement, production database, credential, external categorization service or payment flow was used. Production OS-level worker isolation, packaging, egress and retention controls remain deployment work.

## P2.1 durable processing

The accepted P1.5 checkpoint is `57f51db8c261ce23362e48fc4b32755441b95439`. P2.1 uses a separate local branch and uncommitted changes for migration 8, PostgreSQL outbox and worker, billing recurrence, controlled webhook delivery, import cleanup and read-only owner visibility. See [durable processing](DURABLE_PROCESSING.md) and the verification record in [release readiness](RELEASE_READINESS.md).

## Independent P2.1 checkpoint

The review reproduced a failed status after two recurring postings had already committed on the final attempt. Recovery now reconciles that job with its committed receipt. Permanent regressions cover real competing worker processes, process termination at multiple acknowledgement boundaries, and the recurring status UI. Exact results and outstanding gates are in [release readiness](RELEASE_READINESS.md). P2.2 requires separate approval.

## P2.2 local implementation

The accepted P2.1 checkpoint at `a2fd3310b1b9db33b0ec13c01b9726f32c6fcb6f` was published normally to `origin/feat/moneymind-durable-processing`. No remote P2.2 ref was created. The new local branch `feat/moneymind-scalability` adds PostgreSQL quotas, one API database pool, bounded transaction cursor reads and exact SQL financial facts. Migration 9 is additive and the previous nine migration files are unchanged. See [performance evidence](PERFORMANCE_BENCHMARK.md) and [release readiness](RELEASE_READINESS.md).

## Independent P2.2 checkpoint

The independent review reproduced export stack exhaustion at 10,000 rows and excessive buffer traversal on a deep cursor. The reviewed implementation uses a capped joined export and split keyset ranges. It also bounds quota lock waits. Repeated performance measurements, cross-process admission and worker evidence, and remaining release gates are in [release readiness](RELEASE_READINESS.md) and the [benchmark](PERFORMANCE_BENCHMARK.md).

## Independent P2.3–P2.5 acceptance

The local infrastructure review passed against published P2.2. The review fixed repeated scans in exact INR reporting, readiness classification after a dropped connection and artifact selection by reviewed revision. The independent matrix and operational limits are in [Release readiness](RELEASE_READINESS.md#independent-p23p25-acceptance) and [Infrastructure readiness](INFRASTRUCTURE_READINESS.md). Production and P3 require separate approvals.


## P3.1–P3.3 Copilot

Published the accepted infrastructure checkpoint `aabc23901781c287b5dcf1aa715bedf048da89d7`. The local branch `feat/moneymind-agentic-copilot` adds a versioned API, ten read-only tools, bounded model decisions and evidence cards without new migrations or dependencies. See [Copilot](AI_COPILOT.md), [evaluation](AI_EVALUATION.md) and [release readiness](RELEASE_READINESS.md) for local scope and the next approval gate.


Independent P3.1–P3.3 review accepted the ten tools after correcting language scopes and strengthening evidence and provider validation. The controlled and fake transport checks are recorded in [release readiness](RELEASE_READINESS.md#independent-p31p33-acceptance). Live model performance and production release remain unverified.

## P3.4–P3.5 local implementation

The accepted P3.1–P3.3 checkpoint was published on `feat/moneymind-agentic-copilot` at `efcdc4c191a249b36693df5180a7c39f0bd3ba58`. The local safety and evaluation work is based on that checkpoint on `feat/moneymind-ai-safety-evaluation`.

P3.4 closes the default legacy provider egress paths, validates the Copilot outbound metadata at the transport, refuses conflicting evidence and strengthens direct refusal and recorded diagnostics. Financial evidence comes from the read-only tools and remains under server owner scope. P3.5 supplies checksum-pinned synthetic evaluation with 116 cases and actual transport-shape capture. The first run exposed a search scope issue that was fixed and moved out of the holdout into the regression split. The final 74 holdout cases completed 72 tasks, with zero observed policy violations. The two outstanding cases concern a typo and currency-token scope sensitivity. [Security](AI_SECURITY.md) [Evaluation](AI_EVALUATION.md)

Both disposable PostgreSQL versions passed 213 tests with zero skips and 92.20% backend line coverage. All seven Chrome scenarios passed. Ten migrations and both package lockfiles are byte-identical to the base. Live provider approval, independent phase acceptance and the existing CodeQL release blocker remain open. P4 is documented for later approval. [Release readiness](RELEASE_READINESS.md)

## Independent P3 acceptance

P3.4 passed independent local security and financial review. The review reproduced a multi-currency and reporting-period scope defect, fixed it, and verified exact owner-scoped evidence through the actual provider-shaped transport. The legacy route passed both API prefixes and session replacement checks. P3.5 passed independent local evaluation integrity review. The two submitted language/scope misses are regression cases, and the unchanged dataset achieved 116/116 overall with 72/72 retained holdout and 3/3 regressions. All 14 independent challenge scenarios passed. Live inference remains unverified. The accepted local changes await explicit publication approval. [Review evidence](AI_EVALUATION.md#independent-p34p35-acceptance) [Release gate](RELEASE_READINESS.md)

## P4 local predictive intelligence

The accepted P3 checkpoint `6fa23fbb25a3290b73547fac75f3f31679723760` was published on `feat/moneymind-ai-safety-evaluation`. P4 is based on that checkpoint on local `feat/moneymind-predictive-intelligence`, awaiting independent acceptance.

The predictive service uses the accepted reporting filter, the signed ledger and recurrence calendar to provide expense forecasts, posting-aware cash projections and robust anomaly signals. It returns exact history, current snapshot cutoffs, independently rounded estimates and explicit insufficient-data states. The dashboard uses authenticated session-bound requests. Past mutable snapshots abstain. The evaluation compares four deterministic methods across 27 synthetic owner histories with per-currency splits, documents weak interval coverage and identifies horizon groups where the mean wins. The 10,000-row probe revealed a Prisma relation-query stack limit. A parameterized association query fixed the issue while retaining owner and currency scope. [Feature contract](ML_FEATURES.md) [Evaluation](ML_EVALUATION.md)

Rollback can disable or remove the predictive route and panel without replaying finance data or changing schema. Copilot integration and P5 simulation remain design handoffs. No production release gate changed. [Release readiness](RELEASE_READINESS.md)

## Independent P4 acceptance

Independent acceptance reproduced the submitted model, interval, cash-flow and anomaly results and found a date-alignment defect. The training cutoff leaves out today's incomplete day. Forecasts, model selection and empirical residuals now preserve the skipped day. Overdue obligations show amounts and dates outside the projected balance. Dense category anomaly thresholds reuse calculations without changing detector decisions.

The corrected evaluation scored 408 forecasts, preserved 39 intentional abstentions, and measured range coverage of 175/297 when available. The independent challenge set kept the observed failures under a long inactivity period, abrupt income change and unusual purchases. PostgreSQL 16.15 and 18.6 passed 243 tests each with no skips and 92.80% lines covered. CodeQL results matched the submitted P4 baseline. P4 is locally accepted. Publication and the consolidated, deterministic P5 simulator still require separate approval. [Separate evaluation and measurements](ML_EVALUATION.md#independent-acceptance-and-corrected-forecast-alignment) [P5 design](PREDICTIVE_INTELLIGENCE.md#consolidated-p5-handoff)

## P5 local Financial Digital Twin

The accepted P4 commit `3c264b689b1c6ccbba20eead9765f071841636e8` was published on `feat/moneymind-predictive-intelligence`. P5 uses it as the base of local `feat/moneymind-financial-digital-twin`. The independent review began with an empty index and verified the submitted uncommitted patch.

The Digital Twin uses one authorized P4 snapshot and a deterministic replay, or a clearly labelled assumption-only baseline. Exact account balances remain separate from estimated flows, confirmed obligations, overdue items and virtual reserves. Twelve-month account comparisons require explicit continuation assumptions after day 30. The workspace offers explicit runs, bounded comparisons, and owner-scoped responses. Verification covers accounting, caps, authorization, browser ownership changes and the existing P4/P3 evidence. No migration, dependency, Copilot tool or production guard changed. [Architecture](FINANCIAL_DIGITAL_TWIN.md) [Verification](SIMULATION_EVALUATION.md)

## Independent P5 local acceptance

The independent challenge set corrected withdrawals against unfunded reserves, distinguishes historical savings-goal crossings from closing status, and requires explicit exclusion of confirmed flows from extended daily inputs. Query plans isolated repeated reversal scans, which the simulator and shared P4 feature acquisition now avoid using existing keyed relations. Both published finance contracts and hosted release gates remain governed by their existing approvals. P5 has a verified local checkpoint. Publication and P6 implementation await approval. [Evidence](SIMULATION_EVALUATION.md) [P6 redesign plan](FINANCIAL_DIGITAL_TWIN.md#consolidated-p6-handoff)

## P6 local premium frontend implementation

The accepted P5 tip `8e91b461cf933e82fe46f7699f129fff644ab66a` was published on `origin/feat/moneymind-financial-digital-twin` after checking that its remote branch was absent and verifying the resulting SHA. P6 is local on `feat/moneymind-premium-experience` at the same base and remains uncommitted. The redesign covers navigation, tracked balances, transaction and account workflows, statement review, planning, Copilot, predictions, simulation, auth and preferences. Backend financial calculations, API schema, dependency manifests and migrations remain at P5. Independent acceptance is next. [Visual verification](UI_VISUAL_VERIFICATION.md) [P7 handoff](FRONTEND_EXPERIENCE.md#p7-final-validation-handoff)

## Independent P6 local acceptance

The checked submission had 55 files and an empty index on the published P5 tip. The review corrected shared date and currency scope, separated summary and list request lifecycles, clarified forecast ranges, and corrected statement focus and narrow layout. Dashboard navigation retains clear anchors when data is unavailable. The accepted backend, all ten migrations and both lockfiles match P5. P6 is locally accepted. Publication and P7 await separate authorization. [Independent verification](UI_VISUAL_VERIFICATION.md) [P7 handoff](FRONTEND_EXPERIENCE.md#p7-final-validation-handoff)

## P7 final local validation and portfolio completion

The accepted P6 checkpoint `d142f1055c477e688a6c6234c344599ce182db32` was published to `feat/moneymind-premium-experience`. The P7 working tree is based on that commit on `feat/moneymind-final-release`. P7 consolidates the browser mutation boundary, records the local CodeQL clearance, adds the disposable synthetic demo and updates the portfolio evidence. Independent P7 review and separate publication authorization remain pending. Production gates remain closed. [Final validation](FINAL_VALIDATION.md) · [Release checklist](RELEASE_CHECKLIST.md)

## Independent P7 local acceptance

The read-only starting check matched the published P6 SHA and the submitted P7 working tree. The independent review reproduced disposable migration, security, financial, browser, evaluation and demo evidence. It added HTTP regressions for case, slash, encoded paths and stale or revoked sessions, fixed the Chromium fixture’s race with expired quota cleanup, and verified that a statement review leaves the balance unchanged and confirmation can recover one stable receipt. The unchanged CodeQL gate passed with 41 rate-limit warnings and zero errors. Independent local engineering and portfolio readiness passed. Production remains blocked and publication awaits explicit approval. [Verification matrix](FINAL_VALIDATION.md) · [Release gates](RELEASE_CHECKLIST.md)

## P7 hosted recovery rehearsal correction

Draft PR #2 checked the accepted P7 tree at `36720c00cc47b5b74fff16b5bb30520b502f244d` through GitHub’s synthetic merge commit `6e2598aa6ccedf14a7d3e32cf2950e19854df037`. The hosted recovery fixture assumed its four-job claim included the new delivery. On disposable PostgreSQL 16.15 and 18.6, that claim selected four older deliveries while the target stayed ready at attempt zero. [Failed CI job](https://github.com/Lakshyalamba/moneymind/actions/runs/52944403648/job/163918285689)

The fixture now uses the real claim and settlement functions with unrelated rows locked by a separate fixture transaction. It verifies that the exact retry survives restore, stays unclaimable until due, then settles on attempt two with the same event and delivery IDs. Recurrence recovery rejects stale settlement and leaves one posting. A focused challenge preserved four older eligible deliveries. Both full disposable rehearsals passed 275 tests with no skips and 93.26% line coverage, including the original 19 seed records and exact totals. All ten migrations and both lockfiles match the accepted tree.

This correction affects the rehearsal and its evidence. It can be reverted without database changes. A normal push and hosted rerun await approval. Production release remains blocked.

## D3 hosted portfolio runtime preparation

The portfolio branch starts at merged main `d09f4344fb2cae41da77efd02b59685d4e371253`. D3 prepares a digest-pinned Render image, an isolated Neon bootstrap and synthetic export, and a manual Netlify artifact. The profile keeps production session controls and tool quotas. It disables public signup, Google sign-in, PDF uploads, and webhook routes, and selects only the existing Controlled Copilot. Production migration and hosted worker entry points remain blocked.

The PostgreSQL 16.15 rehearsal passed 279 backend tests with no skips and 93.25% line coverage. Frontend tests passed 39. Offline Chromium verified the landing disclosure, invite-only sign-in and signup redirect. The Linux amd64 Docker smoke used a 512 MB limit and an isolated TLS PostgreSQL container. Fresh schema provisioning, restricted grants, synthetic restore, two-owner isolation, production cookies and CSRF, CSV confirmation replay, controlled Copilot, forecasting and simulation passed. Hosted cold starts, proxy behavior and usage quotas remain to be verified.

CodeQL reported zero errors and 41 findings. Redacted Gitleaks, the npm audits and extractor Bandit passed. The final Debian 13 runtime excludes Python packaging tools. Trivy found no critical or language-package issues and reported 54 high-severity Debian package findings across 17 vulnerability IDs, without an available fix reported for those entries. Triage is pending before registry publication.

Independent acceptance and explicit approvals for registry publication, the fresh hosted database, Render startup and Netlify cutover are next. Roll back by retaining the prior Netlify release and compatible Render image and preserving database state. Historical TiDB containment and production release remain separate. [Hosted portfolio runbook](HOSTED_PORTFOLIO.md)

## Independent D3 local acceptance

The 25 submitted paths matched the requested baseline on `feat/hosted-portfolio-demo`. The review switched the release image to pinned Alpine and recorded the disposition of all 17 Debian advisories. It tightened the TLS target allowlist and runtime grants, and routed bare `/api` through Netlify before the SPA fallback. Two builds matched the packaged application and extractor. Unfiltered Trivy and redacted Gitleaks passed. A disposable TLS PostgreSQL rehearsal verified fresh-only setup and seed, restricted grants, invite-only access, two-owner isolation, quotas, and the controlled Copilot and financial workflows.

Local engineering and scoped container security passed. Hosted acceptance still requires approved Neon initialization and a Render and Netlify rehearsal. Production release and historical credential containment remain separate. [Acceptance evidence](HOSTED_PORTFOLIO_ACCEPTANCE.md) · [Runbook](HOSTED_PORTFOLIO.md)

## D6.1 hosted client quotas

The D6 two-network login check exposed a shared ingress bucket. The accepted image used the default Render socket peer for IP quotas. D6.1 adds a Netlify Edge Function and a portfolio-only authenticated ingress boundary, preserving the existing PostgreSQL quotas and authentication policy. The original draft’s two-owner check verified account, transaction, import, Copilot and session-context isolation with the original INR 86,041.49 balance intact. Hosted D6.1 acceptance passed after the corrected draft demonstrated separate quota buckets during the Wi-Fi and cellular hotspot retest. [Ingress evidence and rollout](HOSTED_PORTFOLIO_INGRESS.md)

## D7 hosted portfolio cutover

The original portfolio URL went live on January 1, 2027, with Netlify deploy `6b36a1c9cf1c2bc7a7ecc4b7` and the reviewed Render image built from `acfd51969dcf0e26d93676db9764f58a5f3c0950`. The authenticated production pointer and stopped builds were verified. Both production readiness aliases returned HTTP 200, and the owner confirmed the upgraded dashboard and expected INR 86,041.49 synthetic balance. The owner also confirmed deletion of the exposed GHCR Publisher token. [Hosted acceptance and rollback](HOSTED_PORTFOLIO.md#current-deployment)

GitHub reports PRs #12 and #11 merged at `b485ccbcd745f25ed66c6b385fe6be6f3b3794e2`. The merge tree matches the deployed source revision. All six post-merge checks passed, including backend CI, frontend CI, both dependency audits, secret scanning and CodeQL. The restricted synthetic portfolio is live. Commercial production release remains blocked, and the historical TiDB incident remains unresolved. [PR #12](https://github.com/Lakshyalamba/moneymind/pull/12) · [PR #11](https://github.com/Lakshyalamba/moneymind/pull/11) · [Post-merge CI](https://github.com/Lakshyalamba/moneymind/actions/runs/53089926940)
