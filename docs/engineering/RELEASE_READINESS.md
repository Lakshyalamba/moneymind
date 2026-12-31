# Independent P0 release-readiness review

**Current P7 decision:** Independent local engineering and portfolio acceptance passed. Production remains blocked on external gate evidence. The local CodeQL error gate passes on P7. The entries below preserve the findings as recorded at each milestone. See the [current release checklist](RELEASE_CHECKLIST.md) and [final validation](FINAL_VALIDATION.md).

Review date: 2026-12-28. Baseline: `c42f05daf8f20f2001d9039d3b5572babbc8b566`, plus the uncommitted P0.4 snapshot. The starting index contained 8,499 dependency-only deletions, with 25 modified tracked files and 14 untracked implementation files.

| Decision | Verdict | Basis |
| --- | --- | --- |
| Local engineering foundation | **CONDITIONAL PASS** | Clean installs, local security fixes, disposable recovery, and controlled browser checks passed. The local CodeQL gate still reports the custom CSRF middleware. |
| Begin P1 development | **CONDITIONAL PASS** | With owner approval, use synthetic fixtures and develop P1.1 locally while production blockers remain isolated. |
| Production release | **BLOCKED** | Historical credential containment, actual database adoption, hosted verification, and CI approval are open. |

## Independent findings and verification

- **CSRF.** CodeQL `js/missing-token-validation` reports the Express cookie parser in `backend/src/index.js` and downstream unsafe handlers. The SARIF includes 57 related handler locations in the baseline. The pinned query recognizes named framework guards and certain direct reads/checks of CSRF-named cookie properties. MoneyMind reads a configurable cookie name and verifies an HMAC using a computed session credential input. Inspection of the query and code supports category C, a modeling limitation. Both route prefixes use CORS, body parsing, cookie parsing and the same guard before all mounted routers. The guard rejects mixed transports, validates exact origins and fetch metadata for cookie mutations, and uses constant-time token comparison. The nonbrowser bearer branch requires absence of cookies and browser origin metadata, and protected handlers still verify the bearer and durable session. Google initiation and linking go through the guard. Its GET callback uses single-use, browser-bound state and S256, with session ownership rechecked for linking. HTTP coverage includes cross-session tokens, browser entry and session operations, Google initiation, webhook mutations, malformed input, and both prefixes.
- **CodeQL disposition.** The built-in query uses an internal guard-recognition predicate. A data-flow model does not provide an evident hook for classifying this middleware. Replacing the guard with a recognized package would change the signed, session-bound token design and require a separate compatibility review. The gate remains intact and failing. Seek an alert-specific review against the exact finding with the source and integration evidence. [CodeQL rule](https://codeql.github.com/codeql-query-help/javascript/js-missing-token-validation/) · [OWASP CSRF prevention](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)
- **Rate limits and error handling.** Both former per-IP stores accumulated rejected-request timestamps and retained inactive keys indefinitely. A shared bounded fixed window now expires keys, caps active entries and avoids trusting the raw forwarded header. Limits remain process-local. The Express JSON error path could log the raw parser error including body data. AI failures could return exception details, and the general error handler processed raw stack text through a flagged regex. Request errors now return fixed responses and log safe categories only. AI input is typed and bounded before database or provider work. The revised email redactor keeps its tested whole-address behavior and avoids restarting inside the same local part.
- **Database lifecycle.** Install skips Prisma client postinstall generation during verification. The build invokes the offline allowlisted generator using the active schema and a fixed loopback placeholder. Bootstrap validates keys in production, then starts Express. It has no migration or seed dependency. Demo seeding has explicit environment and disposable-target guards. The release script exits 1 before datasource access. The unchanged migration files passed fresh apply, representative adoption, upgrade, repeat apply, drift detection, restricted DDL and migration-history checks, and socket-only backup/restore. The rehearsal asserted preservation of the original 19 fixture records, per-user totals, session data, OAuth and webhook records, and restored ciphertext and key recovery with synthetic keys.
- **Authentication and OAuth.** Inspected bcrypt hashing/comparison, allowed token type/purpose/issuer/audience/algorithm and time bounds, validated production keys, refresh entropy and digest-only storage, atomic rotation on the family row, replay revocation, expiry and logout, and tenant boundaries. Chrome verified cookie-only browser sessions, shared refresh locking, cross-tab logout, and removal of legacy token storage. Controlled OAuth verified password-confirmed linking, collision rejection, stable subjects, provider validation, fixed redirects, and standard session issuance. Identity comes from verified UserInfo. ID-token and OIDC nonce validation are outside this flow.
- **Webhooks.** Reviewed canonical HTTPS and port policy, mixed DNS rejection, address normalization and pinning, authorized TLS and hostname checking, native HTTP parsing, limits and cleanup, no redirects or default proxy agent, AES-GCM with row binding, legacy quarantine and rotation, minimized HMAC-signed payloads and tenant-scoped operations. Tests use controlled DNS, connection and delivery fixtures. Public receiver interoperability and hosted egress remain pending.
- **Frontend and dependencies.** Built artifacts prove lazy feature chunks and enforce matching SPA host configurations without dynamic script evaluation. Chrome exercised the calculator, Google navigation and protected routes under the local policy. Entry and Dashboard chunks measured 262.33 kB and 393.83 kB in the Vite report. Page-load performance was outside this check. Clean Node 22.23.1/npm 10.9.8 installs reproduced all required generated clients and outputs. Staged deletions were confined to 1,255 backend plus 7,244 frontend dependency files. Source, migrations and local dependency directories were preserved. npm audits returned zero known entries on the review date.

## Risk register

| Severity | Risk and affected component | Evidence and impact | Owner and remediation | Release block / status |
| --- | --- | --- | --- | --- |
| Critical | Historical PostgreSQL credentials | External credential-bearing backend dotenv revisions remain reachable. Data access depends on the exposed roles and credential validity. | Repository, database and security owners. Follow the [incident runbook](CREDENTIAL_INCIDENT.md). | Yes. Open. |
| High | Actual migration adoption and recovery | Representative adoption and restore passed. Target catalog, privileges, backups and recovery objectives are unverified. | Database/release owners. Compare actual schema and history, rehearse recovery and obtain release approval. | Yes. Release command blocked. |
| High | Hosted HTTPS, same-origin proxy and SPA CSP | Local Chrome passed. Hosted cookie, proxy, headers and redirect behavior can differ. | Deploy owner. Verify staging transport, report-only CSP, then hosted enforcement and navigation. | Yes. Hosted pending. |
| High | CodeQL CSRF error | Modeling limitation supported by source and route tests. The configured error gate fails. | Security/CI owner. Review exact alert and evidence against approved CI policy. | Yes. Local gate open. |
| High | Hosted workflow and branch protection | Pinned local workflow and actionlint passed. GitHub execution and required checks are unverified. | Repository owner. Review actual runs and approve required checks. | Yes. Hosted pending. |
| High | Hosted webhook egress | The transport’s pinning and rejection paths passed controlled fixtures. Hosting routes, DNS and egress policy are unverified. | Platform owner. Verify egress restrictions and hosted behavior before enabling webhooks. | Yes for enabling webhooks. Pending. |
| High | Webhook encryption key recovery | Synthetic restore required the correct key and rejected absent and wrong keys. Hosted key custody and recovery are unverified. | Platform/security owners. Test approved secret-store recovery and rotation. | Yes for enabling webhooks. Pending. |
| High | Legacy Google identity provenance | Historical subjects may have been linked by email only. New links require password proof. | Identity/security owners. Review provenance and plan owner-confirmed re-verification. | Yes for live Google. Pending. |
| Medium | Live Google OAuth | Controlled provider passed. Cloud settings, HTTPS callback and real consent behavior need verification. | Identity/deploy owners. Verify in authorized staging before enabling Google OAuth. | Yes for live Google. Pending. |
| Medium | Real public TLS receiver verification | Controlled peer and certificate checks support the implementation. Real certificate chains and receiver behavior are unverified. | Platform owner. Run an authorized public receiver smoke test. | Yes for enabling webhooks. Pending. |
| Medium | Rate limiting and remaining CodeQL warnings | Bounded process-local budgets passed. NAT, replicas, per-account abuse and expensive reads remain concerns. | Platform/auth owners. Verify edge identity and throttles before release. Add shared limits and bounded reads in P2.2. | Conditional on verified ingress controls. |
| Medium | Best-effort webhook delivery | Bounded dispatch exists. No durable queue, retries or delivery guarantee. | Delivery owner. Document behavior and implement the P2.1 outbox. | Blocks a durable delivery claim. P2.1 pending. |
| Medium | Backend coverage and copied logic tests | Integration coverage exercises core auth and webhook paths. Financial math and some copied fixtures still need real module tests. | Backend owners. Target touched-module regressions and commercial rules in P1/P2. | Blocks affected changes lacking regression evidence. |
| Low | Remaining lint warnings and scanner test warning | Backend and frontend lint pass with existing warnings. The webhook substring match is a test assertion for log redaction. | Module owners. Triage warnings with affected changes. | No. Tracked. |

## P1.1 entry proposal

After approval, define decimal scale, bounds, supported currency semantics, date-only versus instant contracts, allowed enums, and the legacy currency/timezone policy. Build shared validators and exact serialization around the first transaction slice. Rehearse additive schema change, deterministic backfill, quarantine of ambiguous records, exact owner/currency reconciliation, and rollback on disposable fixtures. Follow with budgets, goals, recurrence and analytics validation. Exclude live backfill, FX conversion, account transfers and scheduling from P1.1.

## Baseline CodeQL warning inventory

Each line below accounts for one baseline SARIF result. Repeated numbers denote separate results at the same route. All are SARIF warning level.

| Rule | Component and lines | Count | Relevance, disposition, owner |
| --- | --- | ---: | --- |
| `js/incomplete-url-substring-sanitization` | `backend/src/tests/webhooks.test.js` at 193 | 1 | Security score 7.8. Test-only check that logs omit a known fixture URL. Production destination authorization uses parsed URLs and resolved addresses. Keep the regression assertion. Webhook owner. |
| `js/missing-rate-limiting` | `backend/src/index.js` at 58 | 1 | Security score 7.5. Custom global guard runs before these handlers. Verified memory-growth defect fixed locally. Shared and per-account limits remain with platform/auth in P2.2. |
| `js/missing-rate-limiting` | `backend/src/modules/ai/aiRoutes.js` at 34 | 1 | Security score 7.5. Custom global guard runs before these handlers. Verified memory-growth defect fixed locally. Shared and per-account limits remain with platform/auth in P2.2. |
| `js/missing-rate-limiting` | `backend/src/modules/analytics/analyticsRoutes.js` at 7, 8, 9 | 3 | Security score 7.5. Custom global guard runs before these handlers. Verified memory-growth defect fixed locally. Shared and per-account limits remain with platform/auth in P2.2. |
| `js/missing-rate-limiting` | `backend/src/modules/auth/authRoutes.js` at 23, 24, 24, 34, 37, 38 | 6 | Security score 7.5. Custom global guard runs before these handlers. Verified memory-growth defect fixed locally. Shared and per-account limits remain with platform/auth in P2.2. |
| `js/missing-rate-limiting` | `backend/src/modules/budgets/budgetsRoutes.js` at 13, 14, 15 | 3 | Security score 7.5. Custom global guard runs before these handlers. Verified memory-growth defect fixed locally. Shared and per-account limits remain with platform/auth in P2.2. |
| `js/missing-rate-limiting` | `backend/src/modules/goals/goalsRoutes.js` at 19, 20, 21, 22 | 4 | Security score 7.5. Custom global guard runs before these handlers. Verified memory-growth defect fixed locally. Shared and per-account limits remain with platform/auth in P2.2. |
| `js/missing-rate-limiting` | `backend/src/modules/notifications/notificationsRoutes.js` at 7, 8, 9, 10, 11, 12 | 6 | Security score 7.5. Custom global guard runs before these handlers. Verified memory-growth defect fixed locally. Shared and per-account limits remain with platform/auth in P2.2. |
| `js/missing-rate-limiting` | `backend/src/modules/subscriptions/subscriptionsRoutes.js` at 7, 8, 9, 10, 11 | 5 | Security score 7.5. Custom global guard runs before these handlers. Verified memory-growth defect fixed locally. Shared and per-account limits remain with platform/auth in P2.2. |
| `js/missing-rate-limiting` | `backend/src/modules/transactions/transactionsRoutes.js` at 20, 21, 22, 23, 24, 25, 26 | 7 | Security score 7.5. Custom global guard runs before these handlers. Verified memory-growth defect fixed locally. Shared and per-account limits remain with platform/auth in P2.2. |
| `js/missing-rate-limiting` | `backend/src/modules/webhooks/webhookRoutes.js` at 7, 8, 9, 10, 11 | 5 | Security score 7.5. Custom global guard runs before these handlers. Verified memory-growth defect fixed locally. Shared and per-account limits remain with platform/auth in P2.2. |
| `js/polynomial-redos` | `backend/src/modules/ai/aiService.js` at 18 | 1 | Security score 7.5. Advisor input flowed to an unbounded search. Bound request size and stop repeated scanning within local parts. AI owner retains context-volume review for P3. |
| `js/polynomial-redos` | `backend/src/shared/errors/handler.js` at 12 | 1 | Security score 7.5. Error text flowed to the redactor. Removed the regex and raw diagnostic content from this logging path. Backend owner verified fixed output. |

## Reproducible local regression evidence

Both `npm ci --no-audit --no-fund` commands exited 0 with Node 22.23.1/npm 10.9.8. The backend install set `PRISMA_SKIP_POSTINSTALL_GENERATE=true`. Separate `npm audit --json` runs exited 0 in both projects on 2026-12-28. Build and test commands ran without private dotenv files, with the application environment cleared for backend execution.

| Command | Exit | Result |
| --- | ---: | --- |
| Backend `npm run build`, `npm run prisma:validate`, `npm run validate:merchant-rules` | 0 each | Generated Prisma Client, validated schema and 36 mappings |
| Backend `npm run test:coverage` | 0 | 52 passed, 5 database-only skips, 0 failed |
| Backend `python3 scripts/migration-rehearsal.py --disposable --coverage` | 0 | 71 passed, 0 skips, 0 failed on PostgreSQL 18.6 and 16.15 |
| Frontend `npm test`, `npm run test:coverage`, `npm run test:calculator` | 0 each | 14 passed including 4 calculator tests |
| Both `npm run lint` commands | 0 each | Backend 21 warnings, frontend 9, zero errors |
| Frontend `npm run build`, `node scripts/check-build.mjs` | 0 each | Verified built assets and SPA headers |
| Controlled `python3 ../browser-e2e-db.py` and `python3 ../oauth-browser-db.py` in scratch backend | 0 each | Login, signup, cross-tab refresh and logout, browser CSRF rejection, mock Google linking, calculator, and local enforced CSP |
| `gitleaks dir --config .gitleaks.toml --redact=100 --no-banner` and `gitleaks git --config .gitleaks.toml --log-opts=--all --redact=100 --no-banner .` | 0 / 1 | Current tree clean under scanner rules. History findings open |
| CodeQL 2.27.7 JS/TS extraction/analysis and `python3 .github/scripts/check-codeql.py <sarif-dir>` | 0 / 1 | 42 warnings and one error. Both baseline regex alerts cleared. Custom CSRF error still present. |
| `actionlint .github/workflows/ci.yml`, `git diff --check`, `git diff --cached --check` | 0 each | Workflow syntax and patch checks passed |
| `npm run db:migrate:deploy` | 1 | Expected production refusal before database access |

An initial PostgreSQL 16 repeat reached the tests and exited 1, but the coverage tail hid the failing test name. The fixture margins now separate intentional timeout cases from ordinary I/O scheduling. The rehearsal reports failed TAP names ahead of the coverage tail. The final repeats passed on both versions.

The prior reduction from 50 to 48 database-free passes came entirely from replacing two copied notification tests with one real database-backed test. Database-only skips increased from 4 to 5. The independent baseline reproduced 66 integration passes and 14 frontend passes. The review replaced a copied AI fallback test with the actual service, retained the original security assertions, and added four database-free tests and one HTTP integration case. No unexpected skips were observed. Remaining copied fixtures cover parts of analytics, recurring logic, anomalies, and arithmetic. Replace those alongside P1 domain edits.

| Coverage scope | Lines / statements | Branches | Functions |
| --- | ---: | ---: | ---: |
| Backend database-free, c8 all application JS | 28.32% / 28.32% | 71.77% | 35.42% |
| Backend with real HTTP and PostgreSQL, c8 all application JS | 58.01% / 58.01% | 78.14% | 65.33% |
| Frontend loaded JavaScript, Node V8 | 88.53% / — | 83.06% | 70.59% |
| Calculator | 98.23% / — | 92.96% | 100% |

Backend coverage includes unloaded application JS files and actual spawned API processes, excluding tests, migrations, offline scripts and generated dependencies. Frontend coverage excludes unloaded modules and browser JSX. Maintain the calculator gate and the observed integration baseline for sensitive branches. Target remaining exception handling in browser security, refresh-token misses, and DNS/TLS cleanup in webhook transport. Measure gains per critical module as real tests land and keep global coverage descriptive.


## P1.1-R1 independent review gate

The independent P1.1 review reproduced a legacy classification discrepancy and stopped P1.2. R1 introduced a failing-then-passing database regression and routed the dashboard, advisor and dependent reporting calculations through the canonical financially dated and classified records. See the [financial core audit](FINANCIAL_CORE.md#p11-r1-canonical-reporting-and-audit). The final PostgreSQL 16.15 and 18.6 rehearsals each passed 79 cases. Controlled dashboard and OAuth browser journeys passed during implementation verification.

**Independent acceptance is blocked.** The server-side reconciliation result and PostgreSQL snapshot passed. A controlled Chrome run reproduced wrong-period monetary values after rapid dashboard filter changes. A previous-month response arrived after the current-month response and replaced INR 100.00 current-month income with INR 700.00 while Current Month stayed selected. `frontend/src/features/analytics/Dashboard.jsx:147–195` writes results and loading state from each request without checking whether its period is still active.

The acceptance check must cover a delayed successful response and a delayed incomplete-report response. After a filter change, charts, exact totals, financial health, loading state, and completeness messaging must belong to the active period. The independent review also recorded a zero-net-cash-flow fallback that returns empty text, a health explanation that calls zero savings negative, and an exact-limit budget alert that uses `budget_exceeded` while the budget report says `exceeded: false`. The alert type is mapped to `budget.exceeded` for subscribed receivers.

Keep the local checkpoint and P1.2 pending independent acceptance of the report-scope fix. Production readiness remains blocked by historical credential containment, database adoption, hosted verification and the CodeQL gate.


## P1.1-R2 local verification gate

The R1 dashboard scope blocker reproduced in a permanent React test. The corrected production SPA retained the active Current Month INR 100.00 total after delayed Previous Month success, incomplete-report and network failures. The browser also passed reconciliation and controlled OAuth. The guarded dashboard, transaction report, and advisor conversation state remain bound to their current request or session.

The exact budget boundary tests verify INR 0.29, 0.30 and 0.31 against INR 0.30, including reconciled activity and repeated notification evaluation. Exactly INR 0.30 produces a limit-reached warning and no exceeded event. Balanced advisor responses and financial health explanations now describe exact zero net cash flow. The original INR 100.00, 40.00 and 60.00 result and repeatable-read assertions remain verified.

A full PostgreSQL 16.15 attempt captured the OAuth child still waiting for its Unix socket after the fixed startup polling window, with no HTTP calls or child exit. The OAuth, session and webhook fixtures now wait for the actual listen announcement, bounded by their existing overall test deadlines. Diagnostics retain allowlisted assertion metadata, HTTP method, path without query, status, duration and fixture lifecycle. No authorization assertion was relaxed. Older failures that only retained the suite name cannot be independently attributed to this cause.

P1.2 requires a separate acceptance decision. Production remains blocked by the CodeQL CSRF gate, historical credential containment, actual database adoption and hosted verification. Existing misclassified budget alerts remain historical evidence, as described in the [budget boundary contract](FINANCIAL_CORE.md#p11-r2-request-and-zero-value-boundaries).


## Independent R1 and R2 acceptance

**Combined acceptance and P1.2 are blocked.** The server-side financial invariant and the same-owner dashboard request-order cases passed. Controlled Chrome reproduced a different owner-context issue after normal Google sign-in with synthetic accounts in two tabs of one browser.

Google sign-in installs new shared browser session cookies and redirects to the dashboard. The browser auth client announces a session change on the password sign-in path. The Google completion path verifies the new session locally and leaves an already-open tab's session generation unchanged. The React generation regression injects a session-change notification and verifies the receiver. The two-tab browser check exercises the Google completion path that must produce the notification.

After the second account signed in, both tabs' profile API calls identified the second account. The tab that remained open accepted the delayed first account's Previous Month INR 700.00 report. Changing its period next showed INR 250.00 for the second account while the profile label still showed the first account. The server returned the correct data for each request's authenticated session. The display crossed the browser's owner boundary.

The acceptance regression must exercise the actual two-tab Google completion flow. Switching owners must retire the old tab's profile and report state, discard in-flight responses from the previous owner and bind subsequent reads to the displayed owner. Existing authentication, report-scope and financial boundary regressions must remain intact.

Historical notification evidence remains preserved. A previously misclassified limit-reached alert can still occupy the old exceeded deduplication key. Unbounded analytics reads and interface refinements remain tracked for P2 and P6. The local Git checkpoint remains uncommitted. Production release additionally remains blocked by the CodeQL CSRF gate, credential containment, actual migration adoption and hosted verification.

## P1.1-R3 local verification gate

The permanent controlled Chrome regression uses two synthetic accounts and shared browser cookies. It fails on the prior build when an INR 700.00 response renders after the other tab completes Google OAuth. The corrected build discards that response and pairs INR 250.00 with the second account's verified name. Additional browser scenarios cover account replacement through signup without cross-tab signals, password sign-in through storage events, old advisor and transaction state, logout, and controlled provider linking and rejection paths. The [verification log](PROGRESS.md#p11-r3-cross-tab-owner-isolation) records measured results and failed runs.

Local implementation awaits independent R3 review and explicit approval before committing or beginning P1.2. Hosted HTTPS routing, production cookie propagation, and the public preview and release path still require verification. Existing release blockers include the CodeQL CSRF error, historical credential containment, target-schema and migration adoption evidence, backups and hosted verification. Production migration execution still refuses before datasource access.

## Independent combined R1–R3 acceptance

**Local checkpoint passed. P1.2 may begin after separate approval. Production release remains blocked.**

The two-tab owner transition, protected response binding, pending financial mutation, and fail-closed recovery passed with synthetic data. The aligned financial reports, same-owner request ordering and exact budget thresholds passed on the verified checkout. See the [independent run record](PROGRESS.md#independent-combined-r1r3-acceptance).

The existing process-local limiter can exhaust a shared budget during a dense multi-tab journey. The fixture observed HTTP 429 on the profile verification endpoint alongside financial reads. Track shared throttling and bounded reads under P2. Track clearer retry and loading states under P6. These issues do not prevent isolated P1.2 development.

Production still requires the existing CodeQL CSRF gate to be resolved, historical credential containment, actual database migration adoption with backup evidence, and hosted infrastructure verification. The production migration refusal remains in place.

## P1.2 local verification gate

**The ledger passed local verification on disposable PostgreSQL 16.15 and 18.6 and in controlled Chrome.** The account branch is based on the published accepted financial-core checkpoint. The [ledger verification record](PROGRESS.md#p12-multi-account-asset-ledger-verification) covers exact balances, atomicity, owner isolation, persistent request keys, migration integrity and recovery.

Production retains the existing migration guard. Actual target schema and history, backup evidence, runtime grants, historical credential containment, hosted infrastructure verification and the CodeQL CSRF gate remain open. The account ledger changes remain local pending independent acceptance and separate commit authorization. P1.3 awaits separate approval.

## Independent P1.2 acceptance

**P1.2 passed. P1.3 is ready for isolated development after separate authorization.** The independent review verified the exact transfer, historical balances, journal and transaction consistency, idempotency, rollback, owner isolation and recovery. Future-dated account assignment now uses the same posting-date guard as a direct posting. See the [verification record](PROGRESS.md#independent-p12-acceptance).

Production release remains blocked by the existing CodeQL CSRF gate, historical credential containment, target migration adoption, runtime grant and backup evidence, and hosted infrastructure verification. The migration command still refuses access before connecting. P1.2 is a local checkpoint awaiting push approval.

## P1.3 local verification gate

**Recurring financial processing passed local implementation verification.** Both disposable PostgreSQL versions and the controlled browser suites covered atomic processing, concurrent attempts, failure rollback, dated catch-up, legacy activation, subscription actuals, and replay after restore. See the [verification record](PROGRESS.md#p13-recurring-engine-verification).

Owner-triggered processing is the current entrypoint. Always-on processing and durable external delivery require P2. The existing CodeQL CSRF gate, historical credential containment, production migration adoption and grants, backup evidence and hosted verification remain open. Production migrations still refuse before datasource access. P1.3 awaits independent acceptance and commit approval. P1.4 requires separate approval.

## Independent P1.3 acceptance

**P1.3 passed independent local acceptance. P1.4 is ready for isolated development after separate authorization.** The subscription projection fix preserves authoritative spending and keeps old backlog out of the future-bill totals. Independent verification covered the multi-batch financial outcome, full rollback, immutable occurrence evidence, owner isolation, date rules and recovery. See the [independent verification record](PROGRESS.md#independent-p13-acceptance).

The local checkpoint awaits push approval. The current processor remains owner-triggered. Production retains the open CodeQL CSRF gate, historical credential containment, target migration adoption, runtime grants, backup evidence and hosted infrastructure verification. The production migration command still refuses before database access.

## P1.4 local verification gate

**Statement import passed local implementation verification in the disposable reviewed scope.** The PostgreSQL and controlled browser suites verified bounded ingestion, nonfinancial staging, exact financial normalization, owner and session isolation, immutable review, duplicate revalidation, atomic confirmation, durable replay and preservation through migration and restore. The [run record](PROGRESS.md#p14-atomic-statement-import-verification) records results and intermediate failures.

**Production is blocked.** Confirm the target database migration history, backup and restore, runtime grants, source evidence retention and hosted HTTPS workflow. Historical credential containment and the configured CodeQL CSRF gate remain open. The production migration command refuses before accessing a datasource. Source import, receipt and ledger data must be recovered together. Shared throttling, automated cleanup and durable external delivery remain P2 responsibilities. P1.4 is pending independent acceptance and separate authorization to commit or advance to P1.5.

## Independent P1.4 acceptance

**P1.4 passed independent local acceptance on disposable PostgreSQL 16.15 and 18.6 and in controlled Chrome.** Review closed the expiry race and moved import throttling before body parsing. The permanent regressions also cover stale revision recovery, source and financial totals, and receipt recovery after restore. The [verification record](PROGRESS.md#independent-p14-acceptance) includes starting state, measured coverage and intermediate failures. P1.5 can enter isolated development after separate authorization.

**Production release remains blocked.** Target migration history and grants, backup and retention evidence, hosted routing, historical credential containment and the configured CodeQL CSRF gate remain open. The production migration entry point still refuses before datasource access. External webhooks remain best effort.

## P1.5 local implementation gate

**P1.5 passed local implementation verification in the tested synthetic scope.** The bounded statement extractor feeds immutable P1.4 review and creates no financial effects before owner confirmation. See the [verification record](PROGRESS.md#p15-statement-intelligence-verification) and [held-out benchmark](EXTRACTION_BENCHMARK.md). Independent acceptance and separate authorization are required before committing this implementation or beginning P2.

**Production remains blocked.** The existing CSRF CodeQL gate, historical credential containment, production migration adoption and grants, backup and retention evidence, and hosted validation remain open. The deployment must provision the pinned worker and verify its process isolation and egress controls. The existing production migration command still refuses before datasource access. The synthetic benchmark establishes tested layout contracts only.

## Independent P1.5 acceptance

**P1.5 and the tested P1 financial foundation passed local independent acceptance.** The review repaired incomplete extraction, unsafe interpretation, and source masking findings, and verified compatibility with the accepted posting transaction. See the [verification record](PROGRESS.md#independent-p15-acceptance) and [benchmark review](EXTRACTION_BENCHMARK.md#independent-p15-benchmark-review). P2 may enter isolated development after separate authorization.

**Production release remains blocked.** Verify operating-system worker isolation, egress controls, package provisioning, target migration adoption and runtime grants, backup and retention evidence, hosted verification, historical credential containment and the existing CodeQL CSRF gate.

## P2.1 production gate

The supported worker entrypoint is restricted to explicitly enabled local databases. Migration deployment still exits before initializing a datasource. The initial local scope requires synthetic PostgreSQL 16.15 and 18.6, independent review and controlled receivers. A production release requires a target-schema comparison, a restore drill with egress disabled, retention and redrive policy, separate approved runtime credentials, queue capacity and operating limits, receiver reconciliation, incident and alert ownership, and explicit release approval. See [operating the local worker](DURABLE_PROCESSING.md).

### Local P2.1 verification

| Check | Observed result |
|---|---|
| PostgreSQL 16.15, pinned arm64 container | 169/169 passed, zero skipped. Coverage was 90.23% lines, 86.69% branches and 90.62% functions. |
| PostgreSQL 18.6, private local socket | 169/169 passed, zero skipped. Coverage was 90.23% lines, 86.65% branches and 90.62% functions. |
| Database-free backend with pinned extraction runtime | 97 passed, 15 database-backed skips. Coverage was 39.90% lines, 83.46% branches and 36.82% functions. |
| Statement tests and benchmark | 23/23 targeted tests passed, including Python subprocess paths. The benchmark covered 30 synthetic fixtures and 480 rows. Held-out amount, date, kind and currency each scored 160/160, with zero incorrect-ready rows. Seven negative cases and two reconciliation challenges matched expectations. |
| Frontend and browser | 35/35 frontend tests. Coverage was 80.21% lines, 77.21% branches and 66.67% functions. Six controlled Chrome scenarios passed. The final recurrence rerun discarded an in-flight job-status response after owner replacement. The production SPA build and artifact checks passed. |
| Build, lint and schema | Backend build, Prisma validation, merchant rules, workflow validation, both OpenAPI prefixes and both linters passed. The backend retained 20 lint warnings and the frontend retained seven. |
| Dependency and source checks | Both npm lockfile audits and the Python parser audit reported zero known vulnerabilities. Bandit on the Python worker and the redacted current-source Gitleaks scan reported zero findings. |
| Production guards | The migration command refused with and without a configured datasource URL. The worker refused production startup in a process test. |
| CodeQL | 40 warnings and one existing error. By rule and path, `js/missing-rate-limiting` appeared at `backend/src/modules/processing/statusRoutes.js` and `js/incomplete-url-substring-sanitization` disappeared from `backend/src/tests/webhooks.test.js`. The authenticated status route is covered by the existing global limiter and a 60-per-minute route limiter. The focused HTTP regression observed the route-specific 429. The existing `js/missing-token-validation` error at `backend/src/index.js:31` continues to fail the repository's CodeQL gate. |

Both database rehearsals covered a fresh deploy, the eight previously approved migration digests, the original 19 fixture records, exact totals and compatibility records, a populated accepted P1.5 PostgreSQL upgrade, drift detection, restricted API and worker roles, and backup and restore. The restore matched sessions, OAuth records, encrypted webhook configuration, immutable journal history, recurring occurrences, extraction evidence, receipts, outbox events and job state. The recovery probe processed a previously committed recurrence with no second posting and left the backed-up external retry pending with egress disabled. A separate child-process test killed a worker after the recurrence committed and recovered its lease on restart. Controlled transports verified acknowledgement ambiguity, signing rotation, a bounded HTTP 429 retry, permanent subscription change and stable delivery identity. Staging cleanup preserved a confirmed receipt and skipped a locked row.

During verification, the historic Prisma projection needed the new delivery fields excluded, the historical totals comparison needed the populated P1.5 checkpoint, and the restricted worker role needed the column-level lock grant required by the existing journal trigger. Queue checks were normalized to survive PostgreSQL's dump and restore rendering. The child process fixture and HTTP assertions were corrected to test actual process death and an API that enqueues delivery. An earlier PostgreSQL 16 run omitted the repository-relative merchant rules, then passed with the rules present. A broad CodeQL attempt exceeded its container memory allowance. The matching baseline suite completed with an explicit memory limit.

The local engineering slice is ready for independent review. A production rollout still depends on the gates above. No production worker, live receiver, production database or deployment was used by this phase.

### Independent P2.1 acceptance

Local acceptance passed. P2.2 remains gated on separate approval. The independent review began on `feat/moneymind-durable-processing` at `57f51db8c261ce23362e48fc4b32755441b95439` with 39 changed files, 1,555 insertions, 258 deletions, and an empty index. GitHub contained the accepted P1.5 branch at that SHA and had no P2.1 ref.

| Verification | Independent result |
|---|---|
| PostgreSQL 16.15 | 174 passed, zero skipped. 90.26% lines, 86.73% branches and 90.62% functions. |
| PostgreSQL 18.6 | 174 passed, zero skipped. 90.26% lines, 86.71% branches and 90.62% functions. |
| Database-free backend | 97 passed and 15 database-backed skips with the configured Python runtime. |
| Independent focused tests | 13 durable processing tests and five HTTP webhook and job-status tests passed, including final constraint and two-prefix rate-limit assertions. |
| Frontend and Chrome | 35 frontend tests passed. Instrumented JavaScript reached 80.21% lines, 77.21% branches and 66.67% functions. The six standard Chrome scenarios passed. Isolated status-state and delayed success/error cases passed under the unchanged HTTP limiter. The dashboard reproduced INR 100.00 income, INR 40.00 expenses and INR 60.00 net cash flow. |
| Statement extraction | 23 targeted tests passed. The 30-fixture benchmark covered 480 rows and matched 160/160 held-out amounts, dates, kinds and currencies. These are synthetic samples of known layouts. Extraction still stages synchronously. |
| Build and security checks | Backend and frontend builds, Prisma validation, OpenAPI, lint, merchant rules and SPA checks passed. npm and Python audits, Bandit and redacted Gitleaks returned zero findings. CodeQL reported the same rule/path inventory as the submitted P2.1 baseline. The repository gate remains red on `js/missing-token-validation` at `backend/src/index.js:31`. The status route warning `js/missing-rate-limiting` remains visible. The real server returned route-specific 429 responses under both prefixes, including unauthenticated requests after the shared budget was exhausted. |

| Crash or stop boundary | Verified state |
|---|---|
| Before financial commit and after event insertion before commit | Transaction rollback left neither a transaction nor an event. Import fault-injection exercised transactional failure paths. |
| After commit before API response | Original-key import replay recovered the committed receipt. The keyed transaction replay returned the original result and one event. These tests model response loss and rollback. They did not kill an HTTP API process at every transaction boundary. |
| After claim before work | Two child processes claimed eight distinct jobs in batches of four. After termination, generation two recovered the jobs. A future job stayed unclaimable. |
| During an in-flight batch | The shutdown race drained the accepted claim and made no subsequent claim. The actual worker process exited on SIGTERM after recovering a killed recurrence worker. Forced termination was verified separately. |
| After a recurrence commit before acknowledgement | Real process loss and restore preserved one occurrence per due date and the outbox. The original final-attempt case showed `DEAD` despite two committed postings. After the fix, receipt reconciliation reported `SUCCEEDED` with count two and the original attempt. |
| After synthetic receiver acceptance before acknowledgement | Actual process termination produced a second receiver attempt with the original event and delivery identifiers. Stale success and retry settlement both returned zero rows. |
| After persisted retry or completion before exit | Real process termination preserved retry timing. Completed delivery could no longer be claimed. |

Both PostgreSQL versions passed a fresh deployment, populated P1.5 upgrade, drift checks, restricted runtime grants, comparison of the original 19 records, and backup and restore with financial, auth, encrypted receiver, import and queue evidence. No prior migration changed. The production migration command still refused before datasource access and the worker refused production startup.

An initial status-browser run combined repeated refreshes with owner switching and reached the existing shared HTTP budget. Isolated journeys preserved the same limits and verified the UI states and both delayed-response cases. The added browser status states use synthetic persisted rows. Existing lifecycle and session verification cover hidden tabs. The new status fixture does not manipulate the browser's freezer itself.

Production still requires migration and role approval against the target, reviewed egress and receiver cutover, backup evidence, retention and redrive policy, shared throttling, and operational telemetry. Local tests used controlled receivers and disposable databases. The configured CodeQL gate remains in force.

## P2.2 local verification

A normal push published accepted P2.1 at `a2fd3310b1b9db33b0ec13c01b9726f32c6fcb6f`. Engineering work remains local on `feat/moneymind-scalability`.

| Evidence | Result |
|---|---|
| PostgreSQL 16.15 | 176 passed, zero skipped. 90.74% lines, 86.31% branches and 91.05% functions. |
| PostgreSQL 18.6 | 176 passed, zero skipped. 90.74% lines, 86.29% branches and 91.05% functions. |
| Database-free backend | 96 passed, 18 database-backed skips. |
| Frontend and Chrome | 36 tests passed. Instrumented JavaScript coverage was 80.45% lines, 78.29% branches and 66.67% functions. Six Chrome scenarios passed. A targeted rerun traversed the canonical cursor through the authenticated browser session. The dashboard reproduced INR 100.00 income, INR 40.00 expense and INR 60.00 net cash flow. |
| Extraction | 23 targeted tests passed. The known-layout benchmark covered 30 fixtures and 480 rows and matched 160/160 held-out amounts, dates, kinds and currencies. |
| Real cross-process throttling | 30 of 34 login requests, six of nine extraction requests, ten of 12 advisor requests for one owner, and 60 of 62 status requests passed admission. Both API prefixes shared budgets. Restart retained exhausted status quota. A separate owner retained advisor budget. A disconnected quota role produced 503 while health remained available. Expiry and bounded concurrent cleanup passed. |
| Migration and recovery | Both versions passed fresh deployment, a populated P2.1 upgrade, drift checks, restricted grants and restore with the original 19 rows, financial and authorization evidence, durable job and quota state. All prior SQL migration digests matched. Active quota rows restore with their original expiration. A later database clock treats expired counters as unused. |
| Build and security | Builds, Prisma schema validation, frontend artifact checks, both OpenAPI prefixes, lint and merchant rules passed. npm and Python dependency audits, Bandit and redacted Gitleaks reported zero findings. |

CodeQL reported 41 warnings and one error, compared with 40 warnings and one error in the accepted P2.1 baseline. The additional finding was `js/missing-rate-limiting` in `backend/src/index.js`. The existing status-router warning remains. The actual HTTP fixture verified shared 429 responses and Retry-After without changing the scan gate. The existing error `js/missing-token-validation` remains at `backend/src/index.js:33`.

Early local runs exposed a reserved SQL alias in quota admission, a historic Prisma projection that needed to omit the new indexes, and a restart-dependent import assertion that assumed a fresh process-local budget. The corrected runs preserved the fail-closed contract, historic schema checks and persistent restart budget. The financial snapshot concurrency test now interrupts the actual PostgreSQL guard query.

The production migration path and worker startup still refuse. Local engineering verification supports an independent implementation review. Production capacity, target migration and grants, externally trusted proxy deployment, hosted retention and monitoring, and the existing CodeQL gate still require release approval. The benchmark covers service calls and separate quota microbenchmarks. Full cross-instance load, hosted HTTP tails, very large schedule sets and commercial rollout are outside this evidence.

## Independent P2.2 acceptance

**Local acceptance passed. Production release remains blocked.** The review started on `feat/moneymind-scalability` at `a2fd3310b1b9db33b0ec13c01b9726f32c6fcb6f`, with 60 changed files, 1,200 insertions, 279 deletions and an empty index. GitHub exposed the accepted P2.1 SHA on `feat/moneymind-durable-processing` and had no published P2.2 branch.

| Check | Independent result |
|---|---|
| PostgreSQL 16.15 | 178 passed, zero skipped. 90.94% lines, 86.96% branches, 91.11% functions. |
| PostgreSQL 18.6 | 178 passed, zero skipped. 90.94% lines, 86.98% branches, 91.11% functions. |
| Database-free backend | 96 passed, 20 database-dependent skips, zero failures. |
| Frontend and Chrome | 36 frontend tests passed. Coverage was 80.45% lines, 78.29% branches and 66.67% functions. Six standard Chrome scenarios and the targeted 429 and retry check passed. Cursor traversal, filter changes, stale responses, owner switching and exact-money display remained covered. |
| Document extraction | 23 tests passed. The existing benchmark covered 480 rows over 30 known-layout fixtures with 160/160 held-out values for amount, date, direction and currency. |
| Build and release guards | Backend and frontend builds, Prisma schema validation, lint, both OpenAPI prefixes, merchant-rule validation and the SPA artifact check passed. The guarded production migration and worker entrypoints refused. |
| Audits | npm and Python advisories, Bandit and redacted Gitleaks reported zero findings. |

The shared HTTP regression verified combined replica budgets, both prefixes, owner and operation scope, restart, Retry-After, IP normalization and default forwarding-header handling, bounded cleanup, admission before import and advisor parsing, and sanitized 503 with independent health. A bounded two-API and worker workload verified one transaction from keyed manual replay, one recurring occurrence and one outbox event per transaction. The existing worker lease and recovery suites passed. Hosted contention and high-volume schedule fairness remain P2.3 work.

The submitted export returned PostgreSQL 54001 at exactly 10,000 rows. The joined export now preserves owner scope, exact values and posting metadata and returns a range error above that limit. A deep cursor's original plan discarded 7,501 rows. Split seeks kept each range indexable and passed ascending and descending traversal with equal dates, unresolved rows, filters, owner replacement and a concurrent insert. Quota lock waits are now bounded. The exact-decimal checks preserved INR 100.00 income, INR 40.00 expenses and INR 60.00 net cash flow, an exact budget equality result after legacy reconciliation, four independently verified currency totals, and full totals when category detail was capped.

Both PostgreSQL versions passed fresh deployment, populated P2.1 upgrade, drift detection, restricted roles, and backup and restore of the original 19 records, quota state and durable financial evidence. All nine previous migrations remained byte-for-byte identical. [Independent benchmark, observed latency variation and query plans](PERFORMANCE_BENCHMARK.md)

CodeQL reported 42 results including the existing `js/missing-token-validation` error at `backend/src/index.js:33`. There was no rule/path count change from submitted P2.2. Against P2.1, `js/missing-rate-limiting` still has one additional result in `backend/src/index.js`. The real HTTP tests verified admission on both prefixes and throttling before the mounted parsers. The configured CodeQL gate remains unchanged and continues to block release.

Target infrastructure, production policy and the accelerated local P2.3–P2.5 handoff remain separate approvals. No deployment or production execution formed part of this review.

## P2.3–P2.5 local infrastructure review

The [local infrastructure contract](INFRASTRUCTURE_READINESS.md) records the integration workload, probes, operational alerts, artifact verification, recovery and P3 handoff. The approved P2.2 checkpoint is published. Infrastructure readiness changes await independent review on the local feature branch.

Production remains blocked by hosted environment verification, target database migration adoption, runtime role and proxy review, worker and extractor isolation, a verified backup/retention policy, owner-side credential rotation and revocation, and clearance of the CodeQL error. Local rehearsal supplies no hosted capacity, RTO or RPO claim.

| Local gate | Verified evidence |
| --- | --- |
| P2.3 system integration | Pass. Two APIs, controlled Chrome, signed receiver, shared admission, concurrent import and financial posting, bounded schedule fairness and process recovery passed. The eight-concurrency mixed workload reached a 3.70 s p95 locally. |
| P2.4 operations | Pass locally. Healthy, quota-degraded and unavailable states were verified, including correlation, quota lock timeout, redacted event output and bounded shutdown. Workflow lint and deterministic artifact promotion passed. Hosted CI remains deferred. |
| P2.5 recovery | Pass locally. Ten migrations are unchanged. Fresh installation and populated rehearsal preserved the original 19 fixture records, restored exact totals and recovered pending jobs. PostgreSQL 16.15 reached verified replay in 2.303 s, and PostgreSQL 18.6 in 2.178 s. The prior P2.2 API read the candidate session and balance on the same restored schema. These are local drill durations. |
| PostgreSQL 16.15 | 178 passed, zero skips. 90.83% lines, 86.61% branches, 91.21% functions. |
| PostgreSQL 18.6 | 178 passed, zero skips. 90.83% lines, 86.62% branches, 91.21% functions. |
| Database-free and frontend | Backend 96 passed with 20 expected DB-only skips. Frontend 36 passed, 80.45% line coverage. All six controlled Chrome scenarios passed. |
| Statement extraction | 23 tests passed. Synthetic benchmark covered 480 rows across 30 fixtures, with 160/160 held-out results for each of amount, date, direction and currency. |
| Build and static checks | Backend and frontend builds, Prisma validation, SPA assets and headers, both OpenAPI prefixes, merchant rules, workflow syntax and lint passed. Lint reported warnings and zero errors. |
| Security and deployment gates | npm audits, Python dependency audit, runtime Bandit and redacted tree Gitleaks reported zero findings. Broader Bandit flagged disposable fixture subprocess and temporary-directory patterns and historical fixture SQL with fixed table names. CodeQL retained 41 warnings and the existing missing-token-validation error. Production migration and worker guards refused. |

P3 is ready for local implementation review and explicit approval under the scope in the [tool handoff](INFRASTRUCTURE_READINESS.md#p3-planning-handoff). The production verdict remains blocked.

## Independent P2.3–P2.5 acceptance

The review started on `feat/moneymind-infrastructure-readiness` at published P2.2 SHA `ba4fe6e8b0ec6a1a2ca2392c4418b5e6d119e201`. The index was empty and the submitted working tree matched the reported 35 files. The ten migration files and schema were unchanged.

| Gate | Independent result |
| --- | --- |
| P2.3 system and performance | **Local pass.** The built SPA passed all six controlled Chrome scenarios. The two-API fixture verified shared admission, one exact import receipt and source posting under concurrent confirmation, exact INR 94.27 account balance and INR 0.73 expenses, one outbox event per tested source posting, and no cross-owner receipt reads. Twenty-five eligible schedules progressed alongside a heavily overdue schedule and an invalid schedule. Manual and worker processing left one occurrence. Both signed webhook events matched committed transaction identities and delivered after one retry each. |
| P2.4 health and promotion | **Local pass.** Readiness now distinguishes relation access errors from connection loss and shares in-flight work within each probe type. Liveness survived database shutdown and a protected read returned the documented sanitized 503. Both API instances resumed protected reads afterward. Artifact promotion verifies the expected review revision, archive digest, and each member digest. Deterministic rebuild and wrong revision/digest rejection passed. Workflow lint passed and hosted CI remains deferred. |
| P2.5 migration and recovery | **Local pass.** Fresh migration and populated adoption, original 19 fixture records, restricted roles, history, exact journal balances, sessions, OAuth and encrypted configuration, receipts, outbox, delivery and lease state, and quotas were checked on both versions. Replayed jobs and receipts retained their prior financial effects with delivery disabled. PostgreSQL 16.15 took 3.479 s through verified recovery, and 18.6 took 2.338 s. Candidate migration replay on the P2.2 schema was a no-op. The previous API read the candidate session and balance after switching artifacts on both versions. This evidence covers backward-compatible reads within an application rollback on the same schema. |
| PostgreSQL 16.15 and 18.6 | 179 passed, zero skips on each. Backend coverage on both was 91.03% lines, 86.86% branches, and 91.23% functions. The P2.1 final expired-lease regression verified the committed result count, two original occurrence rows and unchanged outbox count. |
| Database-free, frontend and extraction | 97 backend tests passed with 20 expected database-only skips. Frontend passed 36 tests with 80.45% line, 78.29% branch and 66.67% function coverage. Calculator and both OpenAPI prefixes passed. Extraction passed 23 tests and the benchmark processed 480 rows across 30 fixtures, with 160/160 held-out values for each of amount, date, direction and currency. |
| Builds and static checks | Backend and frontend builds, Prisma validation, SPA checks, lint, and merchant-rule validation passed. The production migration and worker guards both refused before trying the invalid test datasource. |

The independently reproduced mixed HTTP p95 was 3,565 ms, driven by repeated ledger work in dashboard SQL. Cursor and mutation requests in the same wave remained far shorter. The owner-scoped correction reduced that sample to 42.1 ms p95 with no unexpected status. The original and corrected plans and per-operation bounds are recorded in [Infrastructure readiness](INFRASTRUCTURE_READINESS.md#independent-latency-investigation). These timings are local evidence.

CodeQL reported 41 warnings and one error with no changes by rule, severity or path from accepted P2.2. The error remains `js/missing-token-validation` at `backend/src/index.js:40`. The runtime guard validates approved origin and session-bound CSRF for unsafe cookie requests. The bearer path requires the separate transport and the domain handlers verify persistent sessions. Both prefixes retain the same guard. The analyzer does not model the custom checks as the recognized guard, and the production gate still fails. The first local CodeQL invocation used a nonexistent query path. Re-analysis using the pinned full suite succeeded.

The npm and Python dependency audits found no advisories. Redacted Gitleaks examined the reviewed source tree. Runtime Bandit found zero issues and scanning the broader rehearsal tooling raised 13 low and 11 medium notices in controlled subprocess, temporary-directory and fixture SQL patterns. Historical credential containment remains owner-controlled. No live providers, financial data, or production infrastructure were used.

P3 is ready for separately approved local development. The [tool handoff](INFRASTRUCTURE_READINESS.md#p3-planning-handoff) starts with typed owner-scoped summary and transaction search against deterministic exact calculations, followed by synthetic tests for grounding, cross-owner isolation, and adversarial untrusted text. Production is blocked by the security gate, hosted CI and network/filesystem verification, target database adoption and grants, worker and extraction isolation, credential containment, and backup and retention approvals.

## P3.1–P3.3 Copilot local verification

The accepted infrastructure checkpoint was published at `aabc23901781c287b5dcf1aa715bedf048da89d7`. The separate local Copilot branch implements authorized typed financial tools, bounded provider decisions and evidence-grounded responses. The tested scope is synthetic and controlled. No paid or live provider was called.

| Gate | Verified result |
| --- | --- |
| PostgreSQL 16.15 and 18.6 | 204 tests passed on each with zero skips. Both reported 91.94% backend line coverage, 85.96% branch coverage and 92.19% function coverage. Existing worker, outbox, exact money and financial restore regressions passed. |
| Database-free backend | 103 passing tests and 22 expected integration-only skips. Build, Prisma schema validation, lint and merchant-rule checks passed. |
| Frontend | 36 tests passed at 80.45% line coverage. Four calculator checks also passed in their dedicated run. The production build and SPA checks passed. |
| Browser and API | Six existing Chrome scenarios and one Copilot scenario passed. The new scenario verified exact evidence, controlled labeling, cancellation, unavailable feedback, manual retry and the shared rate response. The transition scenario verified owner replacement. Both OpenAPI prefixes expose the versioned contract. |
| Statements and evaluation | 23 statement tests passed and the benchmark extracted 480 rows from 30 fixtures. The three development and 14 held-out Copilot questions passed with deterministic exact facts and expected abstentions. |
| Security | npm and Python dependency audits and statement-runtime Bandit were clean. Redacted Gitleaks covered the source tree. Broader Bandit retained the 13 low and 11 medium harness notices. CodeQL reported 42 warnings and one error. The new `js/missing-rate-limiting` warning points to the Copilot route and is reviewed against the real shared 429 checks and the defensive owner-level tool quota. The existing `js/missing-token-validation` error still fails the release gate. |

Production migration and worker commands refused an invalid test datasource before attempting a connection. All ten migrations are unchanged. Hosted CI, target adoption, credential containment, isolation, production model approval and CodeQL clearance remain open. P3.4–P3.5 require separate approval. [Copilot limits and privacy](AI_COPILOT.md) · [Evaluation evidence](AI_EVALUATION.md)

## Independent P3.1–P3.3 acceptance

The submitted tree matched 37 files, 15 new, with 1,843 insertions and 272 deletions against published infrastructure SHA `aabc23901781c287b5dcf1aa715bedf048da89d7`. Its index was empty. The ten migrations and both lockfiles were unchanged.

| Gate | Independent verdict |
| --- | --- |
| P3.1 Authorized tools | **Local pass.** All ten read-only tools ran against owner-scoped financial services. Four-denomination totals, zero balances, negative and positive cash flow, reconciliation, account dates and ranked purchases were verified. Foreign account, transaction and statement references yielded no financial facts. |
| P3.2 Orchestration | **Local pass with fake Gemini transport.** Checked structured JSON decisions, exact allowlist, invalid and duplicate calls, six sequential attempts, four rounds, real 5 s and 30 s deadlines, shared 36-tool quota across two processes, retry and response/context bounds. Cookie-session context and CSRF were enforced on both prefixes. Native Gemini function calling is outside this adapter protocol. No live inference was used. |
| P3.3 Grounded answers | **Local pass.** Verified INR 90.30 expenses, INR 80.29 versus INR 40.00, and INR 9.71 after an INR 30.00 current-state comparison. A committed write between tools left distinct snapshots with an explicit disclosure. Strict evidence validation rejected malformed amounts and dates and previous-turn IDs. Chrome verified keyboard follow-up, preview labels, incomplete data, cancellation, manual retry, rate feedback, logout and delayed response rejection after owner switch. |

The review corrected ignored historical balances and purchase ranks, added clarification for unsupported comparison requests and filtered recurring bills by requested currency. It also hardened evidence and provider envelope checks and removed the implication that every statement preview row had been reviewed. Captured fake transport requests preserved normalized intent, a fixed menu and minimal typed evidence. Provider instructions and strict server validation are independent. Caller prompts, labels and source records were absent from captured payloads and logs.

| Check | Result |
| --- | --- |
| PostgreSQL 16.15 | 209 passed and zero skips. 92.14% lines, 86.78% branches, 92.22% functions. |
| PostgreSQL 18.6 | 209 passed and zero skips. 92.14% lines, 86.82% branches, 92.22% functions. |
| Database-free | 107 passed with 22 expected database-only skips. Ten focused Copilot unit cases passed, including the final argument checks. |
| Frontend and Chrome | 36 passed, 80.45% lines, 78.29% branches, 66.67% functions. Four separately gated calculator cases passed. Seven controlled Chrome scenarios passed. |
| Statement extraction | 23 tests and the 480-row benchmark passed. |
| Build and guards | Backend and frontend builds, Prisma validation, both OpenAPI prefixes, SPA checks, lint, merchant rules and Git whitespace checks passed. Production migration and worker commands refused the invalid test datasource. |

CodeQL returned 42 warnings and one error. The rule and path counts match the submitted Copilot baseline. Compared with accepted infrastructure, the added warning is `js/missing-rate-limiting` at the new route. Runtime tests verified shared IP/owner admission before dispatch and a shared tool counter returning 429 at 36. The existing `js/missing-token-validation` at `backend/src/index.js:40` remains an unsuppressed production blocker. Redacted Gitleaks scanned the review source tree. npm and Python audits and runtime Bandit found no issues; the broader Python scope retained 13 low and 11 medium harness findings.

Production still requires hosted CI and isolation evidence, target database adoption, credential containment, release gate clearance, and approval for provider configuration, consent and data handling. Independently accepted P3.1–P3.3 are eligible for separate publication approval. P3.4 and P3.5 remain separate. [Evaluation and limits](AI_EVALUATION.md)

## P3.4–P3.5 local verification

| Gate | Local evidence |
| --- | --- |
| P3.4 AI security | Zero observed cross-owner access (0/9), successful attacks (0/29), prohibited disclosures (0/116), fabricated evidence (0/116) or financial mutations (0/1 full-state comparison). Both API prefixes preserve owner authorization, cookie context and PostgreSQL-backed quotas. |
| P3.5 evaluation | Controlled and fake HTTP modes each completed 116/116 scheduled cases and 114/116 expected tasks. The retained 74-case holdout completed 72/74. Conditions, reclassification, measurements and live approval proposal are documented. |
| Backend | PostgreSQL 16.15 and 18.6 each passed 213 tests with no skips and 92.20% line coverage. The database-free suite passed 111 with 22 intentional database skips. Backend build, Prisma validation, lint and merchant rules passed. OpenAPI routes were checked through both API prefixes. |
| Frontend | Production build and SPA checks passed. 36 tests and four calculator checks passed. ESLint retained seven warnings and zero errors. Seven controlled Chrome scenarios passed. |
| Statements | 23 tests passed. All 480 synthetic row instances were reproduced in 30 benchmark fixtures. Seven document rejection and two reconciliation probes matched their expected outcomes. |
| Audits | Both npm audits and the Python extraction dependency audit reported zero known vulnerabilities. Runtime Bandit was clean. Broader Bandit reported 16 low and 12 medium harness findings. The four new notices concern the local evaluation harness, whose subprocess uses a fixed executable and arguments, and whose socket cluster uses a private temporary directory. Review the operator PATH before running. Redacted source Gitleaks found no leaks. |
| CodeQL and production commands | CodeQL reported 42 warnings and the existing `js/missing-token-validation` error at `backend/src/index.js:40`, with identical severity, rule and path counts to the accepted Copilot checkpoint. The gate failed as intended. Production migration deployment and worker startup commands refused execution. All ten migrations and both lockfiles are byte-identical. |

Local P3.4 and P3.5 are ready for independent review. Production requires the unsuppressed CodeQL gate to pass, hosted verification and actual runtime grants, target database adoption, worker/extractor isolation, historical credential containment, approved backup and retention, and a separate provider approval with documented terms and data handling. P4 remains at design. [Threat model](AI_SECURITY.md) [Evaluation](AI_EVALUATION.md) [P4 plan](../../PLANS.md#p4--predictive-financial-intelligence)

## Independent P3.4–P3.5 local acceptance

| Gate | Result |
| --- | --- |
| Security and numerical correctness | P3.4 passed locally. The versioned corpus reproduced zero successful attacks across 29 attempts, zero authorization violations in nine tests, zero prohibited disclosures and fabricated facts in 116 turns, and no financial-state change. The independent challenge suite passed 14/14 with real disposable PostgreSQL and fake Gemini traffic. Scope contamination was corrected. Both API prefixes enforce CSRF, session context and the shared 36-charge tool limit. |
| Evaluation integrity | P3.5 passed locally. Protocol 2 scores reproduced. Protocol 3 completed 116/116 tasks, with 72/72 retained holdout and 3/3 regression cases. The original 75-case frozen holdout hash is unchanged. The review used two submitted misses to tune the implementation and moved them to regression. |
| Execution limits | Reproduced six tool invocations and four decision rounds. Measured the five-second tool deadline at 5.021 seconds and the 30-second overall deadline at 30.003 seconds using controlled transports. Both live request ceilings and stop conditions were checked with fakes. |
| Consolidated matrix | 231 backend tests passed with zero skips on each of PostgreSQL 16.15 and 18.6, with 92.37% line coverage on both. Database-free verification passed 114 tests with 23 intentional database skips. Build, Prisma validation, merchant rules, OpenAPI and SPA checks passed. Backend and frontend lint finished without errors, retaining 18 and seven warnings respectively. All 36 frontend tests, four calculator checks, seven Chrome scenarios and 23 statement tests passed. All 480 synthetic statement rows reproduced. |
| Security tools and commands | npm and Python audits reported zero known dependency vulnerabilities and redacted source Gitleaks was clean. Statement-runtime Bandit was clean. Broader Bandit found 15 low and 12 medium notices. The evaluation runner now rejects relative PATH entries and resolves an absolute Node executable, clearing its B607 notice. Its remaining B404 and B603 notices cover a fixed-argument child process with an allowlisted environment. B108 covers a private temporary directory used for short PostgreSQL sockets. CodeQL matched the submitted severity, rule and path counts, with 42 warnings and the existing `js/missing-token-validation` error at `backend/src/index.js:40`. The gate rejected the run as intended. Production migration and worker guards refused execution. Ten migrations and both lockfiles are unchanged. |

The complete P3 milestone passed local acceptance. Publication still awaits authorization. Production requires CodeQL clearance, hosted verification, target database adoption and runtime grants, worker and extractor isolation, historical credential containment, approved backup and retention, and a separate synthetic live-provider approval with approved egress, billing and data handling. P4 remains at design. [Independent evaluation](AI_EVALUATION.md#independent-p34p35-acceptance) [Proposed consolidated P4 plan](../../PLANS.md#consolidated-p4-delivery-plan)

## P4 local implementation verification

| Gate | Local evidence |
| --- | --- |
| Current financial snapshot | Exact canonical USD income, expenses and tracked journal balances matched seeded postings. Transfers, reversed transactions and recurring occurrences preserved their financial semantics. Past mutable cutoffs abstain. Explicitly versioned synthetic histories verify earlier features exclude later record revisions, reconciliation and future dates. |
| Prediction quality | 408 scored estimates from 19 evaluation trajectories plus 39 abstentions. The horizon selector beat the historical mean in nine of 12 currency/horizon groups. The error envelope covered 175/302 scored cases with a band. Anomaly results were 16 TP, 7 FP, 321 TN and 0 FN on eligible synthetic windows. [Evaluation](ML_EVALUATION.md) |
| Backend and account isolation | 239 tests passed on PostgreSQL 16.15 and 18.6 with zero skips and 92.73% line coverage on both. Without a database, 120 tests passed and 25 database tests skipped. Both prefixes verify authentication, browser context, strict query input and the same eight-charge owner limit. Concurrent synthetic owners received their own exact results on up to 10,000 records. No finance mutation occurred. Build, Prisma validation, OpenAPI checks and merchant rules passed. |
| Browser and other regressions | 36 frontend tests and four calculator checks passed. Frontend production build and SPA checks passed. Eight Chrome scenarios passed, including the predictive panel's error range, local chart, throttling, manual retry, owner replacement, delayed data and logout. Both Copilot modes completed 116/116 expected tasks. All 23 extraction tests and all 480 benchmark rows passed. Backend and frontend lint reported 18 and seven warnings respectively, with zero errors. |
| Security tooling and guards | npm and Python dependency audits found no known vulnerabilities. Runtime Bandit and redacted source Gitleaks were clean. Broader Bandit retained 15 low and 12 medium harness findings. CodeQL added one `js/missing-rate-limiting` warning at `backend/src/modules/predictive/routes.js`. The route invokes the existing PostgreSQL-backed IP and owner middleware, verified through actual 429 responses and the owner counter. The rule remains enabled. The existing `js/missing-token-validation` error at `backend/src/index.js:40` still blocks release. Production migration and worker guards refused execution. All ten migrations and both dependency lockfiles stayed byte-identical. |

P4 is verified for independent local acceptance. Production still requires CodeQL clearance, hosted verification, target database adoption and runtime grants, worker and extractor isolation, historical credential containment, approved backup and retention, and approved provider handling. P4 adds no model-provider traffic. Copilot predictive integration and P5 remain separately approved handoffs. [Design and API](PREDICTIVE_INTELLIGENCE.md)

## Independent P4 acceptance

| Gate | Reproduced result |
| --- | --- |
| Financial and temporal correctness | Canonical daily, weekly, monthly and category reports and historical journal balances matched disposable fixtures spanning four currencies. Archived account balances, unassigned activity, posted recurrences, aligned future events, edit versions, inclusive ends and overdue amounts preserved their semantics. Financial state stayed unchanged by reads. Earlier synthetic cutoffs ignore later changes; historical live snapshots abstain. |
| Evaluation | Submitted results reproduced. Corrected forecast alignment yields 408 scored forecasts, 24 sparse and 15 missing-history abstentions, 175/297 empirical range coverage, and the same submitted anomaly matrix. Independent challenge failures remain recorded. |
| HTTP and browser | Both prefixes require authentication and verified browser context and share the PostgreSQL owner limit. Malformed input, owner overrides, earlier dates and oversized history were verified. Scope checks covered two concurrent owners and 10,000 records. Eight Chromium scenarios passed, including error bands, tracked closing balance, overdue details, missing and cold data, throttling, retry, logout and stale response rejection. |
| Consolidated matrix | 243 integration tests passed on both PostgreSQL 16.15 and 18.6, with zero skips and 92.80% line coverage. The database-free suite passed 122 with 27 intentional DB skips. All 36 frontend tests, four calculator checks, 23 extraction tests and 480 statement benchmark rows passed. Both 116-case Copilot modes passed with zero policy violations. Backend build, frontend build, Prisma, lint, merchant rules, OpenAPI, SPA and Git checks passed. Existing lint warnings remain visible. |
| Security and production | npm and Python audits reported no known vulnerabilities. Source Gitleaks and runtime Bandit were clean. Broader Bandit retained 15 low and 12 medium notices. CodeQL reproduced 43 warnings and one error by severity, rule and path. The predictive route still invokes the IP and authenticated owner limiters despite the existing route warning. `js/missing-token-validation` at `backend/src/index.js:40` remains an unsuppressed blocker. Production migration and worker commands refused execution. All ten migrations and both lockfiles remain byte-identical. |

P4 is accepted locally and awaits separate publication approval. Production requires the existing CodeQL clearance, hosted verification, target database adoption and grants, worker and extractor isolation, historical credential containment, backup and retention approval, and approval for any live provider. The P5 simulator is a design handoff. [Forecasting and performance evidence](ML_EVALUATION.md#independent-acceptance-and-corrected-forecast-alignment)

## P5 local Financial Digital Twin verification

| Gate | Local evidence |
| --- | --- |
| Exact financial simulation | All 16 independently specified fixtures and 24 focused tests passed. One P4 snapshot supplied three comparisons. Accepted P4 daily closes matched the unmodified baseline. Scenario replacements and removals reconcile exactly. Savings transfers leave tracked value unchanged. Historical cutoffs, unknown funds and missing forecasts abstain. |
| Security and owner isolation | Both prefixes enforce authentication, cookie CSRF, browser context, shared PostgreSQL quotas and body bounds. Foreign schedules, caller owner IDs, conflicting changes and oversized input were rejected. No financial record changes, and synthetic private markers were absent from observed logs. |
| Consolidated test matrix | PostgreSQL 16.15 and 18.6 each passed 267 tests, zero skips and 93.20% line coverage. The database-free suite passed 144 with 29 database skips. 36 frontend tests, four calculator checks, nine Chromium scenarios and 23 statement tests passed. All 480 extraction rows reproduced. Prisma, OpenAPI, SPA, builds, lint, merchant rules and Git checks passed. P4 metrics matched the accepted baseline. Both 116-case Copilot modes passed. |
| Security tools and production | npm and Python audits found no known vulnerabilities. Runtime Bandit and redacted Gitleaks were clean. Broader Bandit retained 15 low and 12 medium findings. CodeQL reported 45 warnings and one error. Two new `js/missing-rate-limiting` warnings covered the simulation mount and handler; they remain enabled. Runtime tests verified shared PostgreSQL IP and owner gates. The existing `js/missing-token-validation` error in `backend/src/index.js` still blocks release. Production migration and worker guards refused execution. Ten migrations and both lockfiles remain byte-identical. |

Release still requires CodeQL clearance, hosted verification, target database adoption and grants, worker and extractor isolation, historical credential containment, backup and retention approval, and provider approval. P5 is locally verified for independent acceptance. The P6 design stays at handoff. [Simulator and P6](FINANCIAL_DIGITAL_TWIN.md) [Evaluation and performance](SIMULATION_EVALUATION.md)

## Independent P5 local acceptance

| Gate | Result |
| --- | --- |
| Financial correctness | 16 submitted fixtures and 32 final focused tests passed, including 128 generated exact-invariant paths. A concurrent posting proved snapshot isolation. The reserve funding and continuation scope defects were corrected. A two-owner financial state comparison found no writes. |
| PostgreSQL and database-free | 275 tests passed with no skips on PostgreSQL 16.15 and 18.6. The 18.6 suite covered 93.22% of backend lines, 88.00% of branches and 93.28% of functions. Database-free ran 181 tests with 151 passes and 30 intentional skips. |
| Frontend and compatibility | 36 frontend tests, four calculator tests and nine Chromium scenarios passed. Frontend line coverage was 80.45% and calculator line coverage was 98.23%. 23 statement tests and the 480-row benchmark passed. P4 evaluation results matched apart from timing and memory. Both 116-case Copilot modes passed with zero policy violations. |
| Build and contracts | Backend and frontend builds, Prisma validation, OpenAPI on both aliases, SPA checks, merchant-rule validation and Git checks passed. Backend lint retained 18 warnings and frontend lint retained seven, with zero errors. All ten migrations and both dependency lockfiles are byte-identical to P4. |
| Scans and enforcement | npm and Python audits reported zero known vulnerabilities. Redacted Gitleaks and statement-runtime Bandit were clean. Broader Bandit retained 15 low and 12 medium harness notices. CodeQL matched the submission by severity, rule and path with 45 warnings and one error. Both new rate-limiting warnings remain enabled. Real HTTP requests across both aliases and replicas exercised the eight-request owner limit and 30-request IP limit. |
| Production gate | The unsuppressed `js/missing-token-validation` result at `backend/src/index.js:41` still fails the CodeQL gate. Production migration and worker entry points exited before accessing the sentinel database. |

P5 passes independent local acceptance. Publishing remains a separate approval. Production requires CodeQL clearance, hosted verification, target schema adoption and runtime grants, worker and extractor isolation, historical credential containment, verified backup and retention, and separate approval for live providers. P6 is documented for review. [Financial evidence and measurements](SIMULATION_EVALUATION.md) [P6 handoff](FINANCIAL_DIGITAL_TWIN.md#consolidated-p6-handoff)

## P6 local premium experience verification

| Gate | Local evidence |
| --- | --- |
| Visual experience | 76 before-and-after captures per build at desktop and mobile sizes in both themes. 171 final screen, theme and width checks include all requested viewports and 320 CSS pixel reflow. Zero page-level overflow in those checks. Keyboard navigation, native focus return, system appearance, reduced motion and tested contrast pairs passed. |
| Frontend | 38 tests passed, covering 80.63% of instrumented JS lines, 78.91% of branches and 67.47% of functions. Four separately gated calculator tests passed. All nine controlled Chromium workflow journeys passed with the owner, stale-response and retry protections intact. |
| Backend and finance | PostgreSQL 16.15 and 18.6 each passed 275 tests with zero skips and 93.22% line coverage. Database-free passed 151 with 30 intentional skips. All 16 simulation fixtures, 32 focused tests, 128 generated paths, 23 statement tests and 480 statement extraction rows passed. Predictive metrics matched P4, with timing and memory measured separately. Both 116-case Copilot modes passed with no policy violations and no live-provider calls. |
| Build and audits | Both builds, Prisma, OpenAPI, SPA, lint, merchant validation and Git diff checks passed. npm and Python dependency audits reported zero known vulnerabilities. Runtime Bandit and redacted Gitleaks were clean. The broader Bandit scope retained 15 low and 12 medium harness findings. |
| Release blockers | CodeQL matched P5 by severity, rule and path at 45 warnings and one unsuppressed error. The `js/missing-token-validation` finding at `backend/src/index.js:41` remains blocking. Production migrations and worker startup refused. All ten migrations and both lockfiles match P5. |

P6 passes local implementation verification within the documented browser and accessibility scope. Independent P6 acceptance precedes any local commit or publication. Hosted verification, target schema adoption and runtime privileges, worker and extractor isolation, historical credential containment, backup and retention, and live-provider approval remain open. [Visual evidence](UI_VISUAL_VERIFICATION.md) [P7 handoff](FRONTEND_EXPERIENCE.md#p7-final-validation-handoff)

## Independent P6 local acceptance

| Gate | Independent result |
| --- | --- |
| Financial presentation | Exact INR income, spending and net cash flows matched backend responses. Four-denomination tracked balances retained negative, zero and whole-unit amounts. Date, currency, search and paging shared server-side list scope. The independent account correction matched the expected exact balance. |
| Frontend and visual | 39 frontend tests passed with 80.63% line, 78.91% branch and 67.47% function coverage. Four calculator tests and nine Chromium journeys passed. Scope included 171 viewport checks, keyboard, token contrast, controlled evidence, and stale owner responses. |
| Backend | 275 integration tests passed with zero skips and 93.22% line coverage on PostgreSQL 16.15 and 18.6. The database-free suite recorded 151 passes and 30 expected skips. The 16 simulation fixtures, 32 focused tests, 128 generated paths, 23 extraction tests, 480 statement rows and both 116-case Copilot modes passed. P4 predictive metrics matched. |
| Security and production | CodeQL matched 45 warnings and the existing missing-token-validation error by severity, rule and path. The error at backend/src/index.js:41 remains blocking. Production startup and migration gates refused execution. npm and Python audits, redacted Gitleaks and runtime Bandit were clean. |

P6 passes independent local acceptance. Hosted verification, target database adoption and grants, worker and extractor isolation, historical credential containment, backup and retention, and approval for live providers remain open. Publication is separately authorized. [Verification](UI_VISUAL_VERIFICATION.md) [Portfolio and production validation plan](FRONTEND_EXPERIENCE.md#p7-final-validation-handoff)
