# MoneyMind 2.0 implementation plan

Work under the latest approved phase scope. Work in dependency order P0 through P7. Independent work inside a phase can proceed once its listed prerequisites are met and its scope is approved. Validate migrations on disposable synthetic PostgreSQL. Preserve audited evidence and record phase outcomes in [PROGRESS.md](docs/engineering/PROGRESS.md).

Path keys used below refer to existing directories. B is `backend/src/`, M is `backend/src/modules/`, and F is `frontend/src/`. Each PR boundary is a proposed review unit. Where schema and application compatibility require staged changes, land the expansion and compatibility code before switching reads or enforcing constraints.

## P0 — Safe releases and security containment

### P0.1 — Database-independent build and safe release

P0.1A separates build, start, local migration, release migration and demo seed commands. P0.1B provides the migration baseline and verifies fresh deployment, representative adoption, drift detection, restore and privileges in disposable PostgreSQL. Live migration execution remains blocked pending actual-target evidence and separate approval. See the [migration guide](docs/engineering/DATABASE_MIGRATIONS.md).

- **Objective and files.** Separate artifact assembly, migration, startup, and demo fixtures. Review `backend/package.json`, `backend/prisma/schema.prisma`, `backend/prisma/seed.js`, B/bootstrap.js, B/loadEnv.js, `.gitignore`, CI and README.
- **Dependencies, scope and non-goals.** Start at the audited schema. Replace mutating build/start scripts, track a reviewed baseline migration, define a release-only migration command and role, and isolate demo seeding. Existing environment adoption requires a verified schema comparison and separate release authorization. Financial schema redesign and live execution are outside this subphase.
- **Security and financial correctness.** Runtime role lacks DDL privileges. Require explicit disposable seed configuration and protect balances, row counts, and ownership during adoption.
- **Tests and acceptance.** Backend builds with absent database URL. Startup performs zero schema mutations and seed writes. On disposable PostgreSQL, migrate from empty and rehearse adoption from a synthetic equivalent, preserving all fixture data. CI rejects reintroduction of mutating build/start scripts.
- **Migration, rollback and PRs.** First PR isolates build/start/seed and documents release entry points. Second tracks migration baseline and adoption procedure. Verify backup and schema compatibility before rollout. Roll back to a safe compatible artifact or restore into an isolated instance. Keep old mutating scripts out of rollback paths.

### P0.2 — Sessions, CSRF and OAuth

P0.2A introduces purpose-bound access credentials and durable session rotation and revocation. P0.2B provides same-origin cookies, session-bound CSRF and coordinated browser refresh. P0.2C adds persistent Google request binding, S256 and explicit password-confirmed linking. Hosted HTTPS and live Google verification remain pending. See [authentication architecture](docs/engineering/AUTHENTICATION.md).

- **Objective and files.** Make session lifecycle and authorization enforceable. Review M/auth, B/shared/middleware/auth.js, B/config/passport.js, B/index.js, the User model, F/features/auth and F/utils/auth.js.
- **Dependencies, scope and non-goals.** P0.1 for session storage changes. Choose same-origin HttpOnly sessions, preferably opaque browser credentials. If access/refresh tokens coexist during transition, validate separate purposes and use hashed per-session refresh state with atomic rotation and reuse detection. Add revocation, CSRF and OAuth request binding and explicit account linking. SSO expansion and household roles are deferred.
- **Security and financial correctness.** Authenticate every protected resource and derive ownership server-side. Preserve existing user identifiers and financial associations. Redact authentication telemetry.
- **Tests and acceptance.** Verify expiry, logout, revoked/replayed credentials, refresh concurrency, purpose mismatch, OAuth binding and cookie-CSRF rejection. Prove two-user isolation on representative financial routes. Browser session flows contain zero bearer persistence in localStorage.
- **Migration, rollback and PRs.** Add session storage and server support, then migrate browser flow and remove legacy trust in separate PRs. Plan forced reauthentication and keep a secure compatibility window short. Rollback uses a compatible secure flow or temporarily gates login.

### Required P0 browser and GET hardening

P0.4 replaced calculator evaluation with a bounded arithmetic parser. Verify CSP at the hosted SPA origin before rollout. P0.3 moved budget and notification GET side effects to an explicit authenticated refresh action. Scheduled evaluation depends on P2. See [CSP and calculator policy](docs/engineering/SECURITY_HARDENING.md).

### P0.3 — Restricted webhook delivery

P0.3 implements pinned HTTPS delivery, encrypted signing credentials, owner rotation and v2 minimized payloads. See [webhook security](docs/engineering/WEBHOOK_SECURITY.md).

- **Objective and files.** Contain SSRF and protect signing credentials. Review M/webhooks, transaction and notification event emitters, `backend/prisma/schema.prisma` and `docs/WEBHOOKS.md`.
- **Dependencies, scope and non-goals.** Can begin containment independently. P0.1 precedes secret storage migration. Define an HTTPS destination and egress policy, redirect handling, time and concurrency bounds, secret rotation and minimized versioned fields. Durable dispatch belongs to P2.1.
- **Security and financial correctness.** Validate resolved destinations and restrict network egress. Return secrets only during issuance and redact URLs. Preserve event meaning while excluding unnecessary financial details and keep delivery failures independent of posting.
- **Tests and acceptance.** Use stubbed DNS and network policy tests for allowed and disallowed destinations, verify timeout and event signing, verify list/update omit secrets, and confirm dispatch failure leaves the canonical posting intact.
- **Migration, rollback and PRs.** First gate delivery and enforce destination policy. Then migrate encrypted secrets and payload contracts. Quarantine legacy destinations pending revalidation. Rollback pauses affected delivery and preserves subscriptions and event data.

### P0.4 — Dependency and test environment hygiene

P0.4 defines reproducible installs and [CI quality gates](docs/engineering/CI_QUALITY_GATES.md), including disposable integration coverage, dependency audits and source scanning. Complete an independent P0 review before P1 implementation. Hosted verification and release approval remain separate gates.

- **Objective and files.** Produce repeatable clean checkouts. Review package manifests and lockfiles, both tracked dependency trees, `.gitignore`, B/loadEnv.js, `backend/run-tests.js`, tests and CI.
- **Dependencies, scope and non-goals.** Coordinate with P0.1 build changes. Untrack generated and dependency artifacts, pin supported runtime, use lockfile installation, generate Prisma from the source schema, and require explicit disposable test configuration. Major framework migrations are deferred.
- **Security and financial correctness.** Prevent local or production credentials from entering test processes. Ensure schema fixtures represent the same financial constraints as the generated client.
- **Tests and acceptance.** Clean checkout installs from locks and produces all source-schema Prisma delegates. Zero tracked dependency-tree files. Database tests refuse unsafe configuration before writes. CI reports actual skips and coverage runs.
- **Migration, rollback and PRs.** Separate index cleanup from test-environment guards and advisory-driven version updates. No schema changes. Roll back dependency versions through lockfiles and rebuild artifacts.

### Independent P0 acceptance

Local engineering and P1 development received a conditional pass for synthetic work after owner approval. Production release remains blocked on historical credential containment, actual database adoption, hosted endpoints and branch checks, and triage of the CodeQL CSRF finding. Keep the production migration guard in place. See the [release readiness review](docs/engineering/RELEASE_READINESS.md) and [credential incident runbook](docs/engineering/CREDENTIAL_INCIDENT.md).

## P1 — Financial correctness and reliable ingestion

### P1.1 — Money, dates, enums and validation

The approved implementation covers the transaction slice. See the [financial core](docs/engineering/FINANCIAL_CORE.md) and [legacy reconciliation](docs/engineering/LEGACY_RECONCILIATION.md) contracts. Accounts, posting and transfers remain in P1.2.

- **Objective and files.** Enforce exact money and calendar semantics across `backend/prisma/schema.prisma`, B/shared validation/date utilities, M/transactions, budgets, goals, subscriptions and analytics, and F/utils/formatters.js.
- **Dependencies, scope and non-goals.** P0.1. Add typed dates, currency, finite decimal-safe amounts and domain enums. Centralize boundary validation and exact serialization. FX trading and automatic conversion are outside scope.
- **Security and financial correctness.** Reject ambiguous amounts and calendar dates on each entry path and enforce database constraints. Preserve exact values by currency. Quarantine invalid legacy values for review.
- **Tests and acceptance.** Verify rounding boundaries, invalid dates, precision limits, timezone boundaries and all write paths. Reconcile row counts and totals exactly per owner and currency. Document legacy currency policy before backfill.
- **Migration, rollback and PRs.** Add nullable typed columns and backfill with exception reports, then switch consumers and enforce constraints. Review schema/backfill separately from API/UI conversion. Keep original columns through rollback window.

### P1.1-R1 — Canonical reporting

The independent review found that reconciled values could disappear from analytics and advisor totals when the historical type included spaces or different case. R1 uses validated kind, confirmed currency, normalized date, and exact Decimal values across reporting. See the [regression and audit](docs/engineering/FINANCIAL_CORE.md#p11-r1-canonical-reporting-and-audit). P1.2 remains gated on independent approval of R1.

### P1.1-R2 — Request consistency and financial boundaries

R2 covers dashboard and transaction report request ordering, owner and advisor conversation changes, exact budget thresholds, balanced cash flow explanations, and test fixture readiness. The independent review reproduced a late Previous Month response replacing Current Month totals. The corrected report remains tied to the active request for the same owner. Final acceptance found an owner-context issue when Google sign-in changes the shared session in another tab. P1.2 remains blocked on that issue and awaits separate approval. See the [focused acceptance gate](docs/engineering/RELEASE_READINESS.md#independent-r1-and-r2-acceptance).

### P1.1-R3 — Cross-tab session and financial owner isolation

R3 addresses the independent two-owner Chrome reproduction. The browser verifies an API-issued session tag, rejects mismatched responses and retires old owner state on account or session replacement. Password login, signup, Google OAuth, logout and same-family refresh share the lifecycle. Acceptance requires controlled browser red and green evidence, both API prefixes, unchanged financial invariants and a blocked production migration command. See the [authentication contract](docs/engineering/AUTHENTICATION.md#p11-r3-cross-tab-session-and-owner-isolation) and [release gate](docs/engineering/RELEASE_READINESS.md#p11-r3-local-verification-gate). Independent R3 acceptance passed. P1.2 is ready for isolated development after separate user approval. Production restrictions remain in force.

### P1.2 — Posting, accounts, transfers and terminology

- **Objective and files.** Centralize postings in M/transactions and integrate M/subscriptions, analytics, budgets, source schema and F/features/analytics.
- **Dependencies, scope and non-goals.** P1.1 and independent R3 acceptance. Introduce accounts, opening balances, atomic paired transfers and posting identities. Define cash flow and the evidence required for net worth. Live bank connectivity is outside scope.
- **Security and financial correctness.** Authorize both transfer sides and enforce currency policy. Transfers conserve value and are excluded from income and spend. Maintain traceable manual corrections.
- **Tests and acceptance.** Reconcile synthetic balances exactly by account and currency. Prove both sides commit together and repeat submission preserves a single transfer. Verify cross-owner transfer rejection and accurate dashboard labels.
- **Migration, rollback and PRs.** Land accounts and a compatible historical projection, then posting/transfer APIs, then terminology. Preserve legacy source rows and compare balances before switching reads. Rollback uses compatible reads and pauses writes that old code cannot interpret.

Implementation and verification use the [account ledger contract](docs/engineering/ACCOUNT_LEDGER.md) and [transfer invariants](docs/engineering/TRANSFER_INVARIANTS.md). Independent P1.2 acceptance passed. P1.3 requires separate approval.

### P1.3 — Recurrence semantics and concurrency

- **Objective and files.** Make schedule processing repeatable. Review M/subscriptions, M/transactions, the schema and F/features/subscriptions.
- **Dependencies, scope and non-goals.** P1.1 and P1.2. Define timezone, month-end anchoring, leap years, cancellation and bounded catch-up. Enforce unique occurrence keys and atomic claims. Independent scheduler comes in P2.1.
- **Security and financial correctness.** Scope claims to owners, validate backfill horizons, and preserve original schedule intent and posted amounts.
- **Tests and acceptance.** Verify month-end, leap-year, ending/cancellation boundaries and backlog processing. Concurrent attempts for one occurrence produce exactly one posting and a consistent next date.
- **Migration, rollback and PRs.** Add occurrence lineage and quarantine ambiguous historic matches. One PR for recurrence policy and schema, one for processor switching. Pause processing to roll back while retaining occurrence identities.

The [recurring engine](docs/engineering/RECURRING_ENGINE.md) and [invariants](docs/engineering/RECURRENCE_INVARIANTS.md) define owner-triggered processing and the future worker handoff. Independent P1.3 acceptance passed. P1.4 requires separate approval.

### P1.4 — Staged import and reconciliation

- **Objective and files.** Make preview and confirmation reliable in M/transactions/adapters, transaction routes/services, schema and F/features/transactions.
- **Dependencies, scope and non-goals.** P1.1 and P1.2. Stage normalized rows under an immutable owner-scoped preview, show errors and duplicate candidates, and commit accepted rows atomically with idempotency and reconciliation. PDF extraction belongs to P1.5.
- **Security and financial correctness.** Bound bytes and rows, authorize previews, harden spreadsheet exports and reject client modifications to approved rows. Distinguish source identities from similar legitimate purchases.
- **Tests and acceptance.** Cover quoted fields, malformed rows, duplicate candidates, cross-tenant confirmation, retry and partial failure. Reconcile statement and accepted totals exactly and prove that confirmation failure leaves zero partial postings.
- **Migration, rollback and PRs.** Add staging schema and compatible adapters, then switch confirmation and UI. Expire staging records by policy. Rollback gates new confirmations while preserving existing receipts and postings.

The local P1.4 branch implements the [statement pipeline](docs/engineering/IMPORT_PIPELINE.md) and [posting invariants](docs/engineering/IMPORT_INVARIANTS.md). Independent acceptance and local checkpoint evidence are recorded in [engineering progress](docs/engineering/PROGRESS.md#independent-p14-acceptance) and [release readiness](docs/engineering/RELEASE_READINESS.md#independent-p14-acceptance). P1.5 requires separate authorization.

### P1.5 — Intelligent statement ingestion

- **Objective and files.** Add secure PDF and richer CSV parsing around M/transactions/adapters, import routes and F/features/transactions.
- **Dependencies, scope and non-goals.** P1.4. Detect format, extract dates/amounts and source locations, suggest mappings with confidence, and present review and reconciliation. Bank login collection and unattended posting are outside scope.
- **Security and financial correctness.** Isolate parsers, bound size/time and retention, and treat embedded text as untrusted. If a model is used, require approved data handling and validate extracted figures against source totals.
- **Tests and acceptance.** Use synthetic statements with repeated headers, split pages, ambiguous dates and malformed inputs. Each accepted row has evidence and an exact accounting effect, and ambiguous records remain in review.
- **Migration, rollback and PRs.** Deliver extraction contracts and fixtures, then PDF processing, then review UI. Keep additive source metadata and disable individual adapters on rollback.

P1.5 defines the [bounded extraction contract](docs/engineering/STATEMENT_EXTRACTION.md), the [tested statement variants](docs/engineering/STATEMENT_ADAPTERS.md) and the [synthetic benchmark](docs/engineering/EXTRACTION_BENCHMARK.md). It reuses P1.4 staging and keeps PDF work in a local bounded process. Independent P1.5 acceptance is recorded in the [release gate](docs/engineering/RELEASE_READINESS.md#independent-p15-acceptance). P2 requires separate authorization.

## P2 — Production delivery and verification

### P2.1 — Transactional outbox and worker

- **Objective and files.** Make dispatch durable across M/transactions, subscriptions, notifications and webhooks, B/bootstrap.js and the schema.
- **Dependencies, scope and non-goals.** P0.3 and shared posting with occurrence keys. Commit events alongside domain mutations. Add PostgreSQL-backed claims, backoff, dead-letter handling and run inspection. External broker migration is deferred.
- **Security and financial correctness.** Restrict worker credentials and egress, recheck job tenant scope, and minimize queued data. Separate repeated delivery attempts from financial posting.
- **Tests and acceptance.** Crash/restart and concurrent-worker tests demonstrate durable delivery attempts and one posting per recurrence. Failed jobs become visible and replay preserves domain effects.
- **Migration, rollback and PRs.** Add schema and dual-path compatibility first, then worker, then switch each producer. Avoid duplicate emissions during cutover. Pause workers and retain queued events for rollback.

### P2.2 — Bounded reads and shared throttling

- **Objective and files.** Bound cost in M/analytics, ai, transactions and budgets, B/index.js and the schema indexes.
- **Dependencies, scope and non-goals.** P1.1 for exact SQL aggregation and P0.2 for user quotas. Cap queries and payloads, implement stable pagination, move totals to SQL, and share expiring throttles across replicas. A warehouse is deferred.
- **Security and financial correctness.** Enforce tenant predicates, proxy policy, public auth limits and per-user AI limits. Compare aggregates against deterministic reference calculations.
- **Tests and acceptance.** Prove pagination bounds, correct ordering and aggregate equivalence. Multiple replicas observe one quota. Record workload size and meet a predeclared latency budget under a synthetic load.
- **Migration, rollback and PRs.** Add indexes safely, ship read-path improvements separately from throttling, and keep a bounded compatible query path for rollback.

### P2.3 — Integration, frontend and browser tests

- **Objective and files.** Exercise real entry points through B/tests, `backend/run-tests.js`, frontend package scripts, F/features and CI.
- **Dependencies, scope and non-goals.** P0.4 and relevant P1 contracts. Provision isolated PostgreSQL, add service and HTTP integration, component testing and browser journeys. Coverage quotas without behavioral evidence are outside scope.
- **Security and financial correctness.** Use synthetic fixtures and separate roles and databases. Test cross-user access, reconciliation, retries and exact amounts.
- **Tests and acceptance.** Required CI jobs execute database isolation and webhook CRUD without skips. Browser tests cover sign-in, posting, import review and failure states. Report coverage with denominator and environment.
- **Migration, rollback and PRs.** Use disposable schema migrations only. Separate harness, backend regressions and browser flows. Fix failures at their source and keep required security checks enforced.

### P2.4 — CI/CD and runtime observability

- **Objective and files.** Make releases and incidents observable through CI, B/bootstrap.js, B/index.js, B/routes.js, error handlers and worker entry points.
- **Dependencies, scope and non-goals.** P0 release gates and P2.1 worker architecture. Add immutable artifacts, staged promotion, distinct health probes, graceful shutdown, structured redacted logs, metrics and traces. Automatic public deployment is outside planning scope.
- **Security and financial correctness.** Minimize CI privileges and scrub sensitive payloads. Drain writes and jobs safely, recording partial failures and retry counts.
- **Tests and acceptance.** A synthetic staging deployment verifies readiness gating, rollback, log correlation and bounded shutdown. Health and telemetry expose failures without exposing credentials or financial details.
- **Migration, rollback and PRs.** Deliver lifecycle and telemetry separately from pipeline promotion. Account for migration compatibility in artifact rollback. Support disabling telemetry export without dropping required audit records.

### P2.5 — Deployment, backup, restore and rollback

- **Objective and files.** Produce executable operating instructions around README, CI, Prisma migrations and engineering architecture docs.
- **Dependencies, scope and non-goals.** P0.1 and P2.4. Specify roles, deployment order, backup cadence, restore drills, rollback choices and escalation ownership. Production operation requires separate approval.
- **Security and financial correctness.** Protect backup access and encryption. Verify restored counts, totals, tenancy and outbox consistency before considering recovery.
- **Tests and acceptance.** A reviewer rehearses deployment and restore on a disposable environment and records observed recovery time, data loss window and checks against declared objectives.
- **Migration, rollback and PRs.** One runbook PR with timed rehearsal evidence. Keep instructions versioned with the artifact and document forward fixes and restoration for incompatible migrations.

## P3 — Read-only agentic financial copilot

### P3.1 — Typed financial tools

- **Objective and files.** Expose budgets, cash flow, bills and anomaly evidence through M/ai and relevant domain services.
- **Dependencies, scope and non-goals.** P1.1 and P1.2, plus P0.2. Specify schemas, error semantics and evidence IDs. Mutation tools and arbitrary SQL are outside scope.
- **Security and financial correctness.** Bind tenant identity server-side and authorize each call. Use exact versioned domain outputs and explicit date ranges.
- **Tests and acceptance.** Contract fixtures verify exact amounts and reject invalid ranges or unauthorized references. Cross-tenant reads return zero records.
- **Migration, rollback and PRs.** Version tool contracts. Deliver contracts and per-tool implementations in reviewable PRs. Disable a tool without altering persisted finance data.

### P3.2 — Bounded orchestration

- **Objective and files.** Route tool calls via M/ai/aiService.js, aiController.js, providers and F/features/ai.
- **Dependencies, scope and non-goals.** P3.1 and P2.2. Add allowlisted tool execution, time/call/token budgets and fallback. General-purpose agents and autonomous actions are deferred.
- **Security and financial correctness.** Validate each invocation and reject undeclared tools. Keep model-generated numbers outside authoritative domain computation.
- **Tests and acceptance.** Hanging and invalid providers terminate within configured budgets. Tool loops are bounded and deterministic fallback returns supported facts.
- **Migration, rollback and PRs.** Introduce orchestrator behind a configurable rollout, preserve existing advisor contract during migration, and switch back to the deterministic advisor if needed.

### P3.3 — Evidence-backed response

- **Objective and files.** Structure answers across M/ai, M/budgets and F/features/ai/FinanceChatPanel.jsx.
- **Dependencies, scope and non-goals.** P3.1 and P3.2. Validate amount claims, period, references, assumptions and uncertainty. Investment recommendations are outside scope.
- **Security and financial correctness.** Render evidence through tenant-scoped access. Match every reported amount and driver to verified tool output.
- **Tests and acceptance.** Meet the flagship criteria below. Unknown references or mismatched amounts are rejected or replaced with a deterministic response.
- **Migration, rollback and PRs.** Land versioned API response and fallback first, then UI. Preserve a compatible text response during transition. Gate evidence UI independently.

### P3.4 — Privacy and prompt injection defense

- **Objective and files.** Minimize provider data and trace exposure across M/ai, M/transactions/categorization, logs and `docs/engineering/AI_SECURITY.md`.
- **Dependencies, scope and non-goals.** P3.1 contracts and P2.4 redacted telemetry. Define data policy and consent, limit context, validate outputs, and treat all imported text and model calls as untrusted. Raw prompt archives are outside scope.
- **Security and financial correctness.** Avoid sending identifiers and notes by default. Keep prompt text unable to change authorization, tool policy or calculations.
- **Tests and acceptance.** Synthetic PII and instruction-like transaction text do not appear in disallowed output, traces or tool executions. Disabled consent prevents provider calls, with local advice still available.
- **Migration, rollback and PRs.** Ship policy and outbound minimization separately from trace infrastructure. Version retention rules, remove expired traces, and fall back to local-only processing.

### P3.5 — Reproducible AI evaluation

- **Objective and files.** Establish repeatable tests around M/ai, backend tests, CI and engineering evidence docs.
- **Dependencies, scope and non-goals.** P3.1–P3.4. Version synthetic scenarios, repeatable scoring and provider budgets. Measure numerical correctness, selection, isolation, abstention, latency and cost. Vendor leaderboards are outside scope.
- **Security and financial correctness.** Use synthetic data only and score quantities against deterministic fixtures. Tests exercise authorization without targeting live infrastructure.
- **Tests and acceptance.** Required fixtures show exact money, zero cross-tenant disclosures, expected tools and abstention. Report sample size, model and tool versions, p50/p95 latency, cost and all failures against predeclared gates.
- **Migration, rollback and PRs.** Separate fixtures and scoring from CI and report integration. No finance migration. Version datasets and keep previous reports comparable.

## P4 — Predictive financial intelligence


P4 implements exact dated aggregates over canonical approved transactions and remains subject to independent acceptance. Exclude transfers, reversals, superseded imports and duplicate postings from spend features. Use the account journal for cash balances and transfer timing, with distinct transfers and opening events. Treat reconciliation, imported rows, merchant mappings and recurrence edits according to when they became known. Never use future-confirmed labels, revisions or occurrence outcomes in past feature windows. Group all features, model fits and metrics by owner and currency. Suppress financial predictions for unresolved histories.

1. **Feature and provenance contract.** Create a read path keyed by owner, currency, horizon and training cutoff. Capture coverage, transaction direction, per-category amounts and counts, robust quantiles, merchant provenance, recurrence dates and offsets, and opening and closing account balances. In fixture tests, require later edits and future postings to leave earlier feature vectors unchanged. The same records cannot appear as both transaction cash flow and internal journal transfers.
2. **Baselines and cold start.** Start with trailing medians and seasonal naive weekly and monthly forecasts for cash outflows and income. Project confirmed recurring commitments separately, with weekday and due-date effects. Detect anomalies with median/MAD and empirical quantiles by owner, currency and category, and abstain for sparse groups or constant data. Discover recurring spending and descriptive patterns using normalized merchant, interval regularity and amount variation. Try eight complete weeks for weekly forecasts and three complete months for monthly forecasts as initial minimums. Raise thresholds or report insufficiency when backtests lack coverage. Never borrow financial rows across owners to fill a cold start.
3. **Temporal evaluation and release decision.** Use rolling-origin splits with training strictly before each cutoff, fit normalizers and thresholds within the training fold, and group fixtures by owner and denomination. Compare each candidate to naive and calendar baselines using absolute error and scale-aware error. Check prediction interval coverage and width at each horizon, anomaly precision and recall on injected events, and pattern stability. Use residual quantiles from earlier temporal folds for intervals, with explicit uncertainty and an insufficient-history outcome. Include synthetic income shocks, gaps, late reconciliations, recurrence drift, refunds, seasonality and commodity price or rent steps. Report accuracy, calibration, coverage and runtime separately. Use SQL and lightweight CPU statistical methods on the 8 GB development machine. Require documented out-of-sample improvement and calibration before exposing results.

### Consolidated P4 delivery plan

1. **Owner-scoped features.** Reuse canonical reporting queries for settled income and expenses and account journals for dated balances. Key daily and monthly series by authenticated owner, currency, calendar bucket and explicit as-of cutoff. Use availability timestamps for imported and reconciled entries, recurring schedule changes and labels. Keep uncovered periods distinct from true zero activity. Abstain where history cannot be reconstructed as of the training cutoff.
2. **Forecasts and anomalies.** Forecast daily expenses for a short horizon and monthly expenses for the next few complete calendar months. Compare seasonal-naive (weekday or previous comparable month) and trailing rolling-median baselines. Estimate non-recurring flows on a separate series and add confirmed recurring cash flows once, using due dates and known schedule status. Use median and MAD or empirical quantiles for personalized spending anomalies. Include historical coverage, uncertainty ranges, and explicit insufficient-history results. Use SQL and a small CPU-only statistics module on the 8 GB Apple Silicon development machine.
3. **Rolling-origin backtest.** Use only history known at each cutoff, fit thresholds within each training fold, and test later horizons by owner and currency. Compare MAE and scale-normalized error against baselines, empirical interval coverage and width, anomaly precision/recall, and cold-start abstentions. Synthetic cases cover offsets, seasonality, future revisions, missing histories, and shocks. Future rows and labels must leave past cutoffs unchanged. Keep a declared baseline when a candidate fails the promotion criteria.
4. **Minimal API and dashboard.** Add one authorized read-only predictive endpoint under the existing API prefixes, with validated currency and horizon. Return observed history, projected series and bands, method, cutoff, data coverage and evidence-linked anomalies. Add one dashboard panel with a forecast range, recurring commitments and anomaly explanations. Display partial and insufficient-history states. Reuse existing authorization, ledger, limits, and chart components. Defer persistence beyond the normal read path until measurements justify it.

See the [implemented P4 contract](docs/engineering/PREDICTIVE_INTELLIGENCE.md) and [evaluation record](docs/engineering/ML_EVALUATION.md). P5 will consume a separate typed scenario input and will require its own approval.

### P4.1 — Explainable categorization and subscription discovery

- **Objective and files.** Improve reviewable predictions in M/transactions/categorization, M/subscriptions, rules and F/features/transactions and subscriptions.
- **Dependencies, scope and non-goals.** P1.2 and P3.5 evaluation practices. Record rule/model provenance, confidence, feedback and recurring merchant candidates. Automatic reclassification of historical records is deferred.
- **Security and financial correctness.** Isolate personalization and minimize model inputs. Suggestions preserve original amounts and can be corrected by the user.
- **Tests and acceptance.** Report macro F1, abstention and subscription precision on labeled synthetic fixtures against rule baselines. Use explanations tied to source observations and require review for ambiguous recommendations.
- **Migration, rollback and PRs.** Add suggestion/provenance metadata, then implement and compare strategies, then expose UI. Roll back to existing rules with confirmations preserved.

### P4.2 — Personalized anomalies and cash-flow forecasts

- **Objective and files.** Improve M/analytics, budgets, transactions and subscriptions and dashboard widgets.
- **Dependencies, scope and non-goals.** P1 exact postings and P3.5 evaluation. Compare personalized robust anomaly and time-based forecasting methods to existing z-score and spend-rate baselines. Real-time trading predictions are outside scope.
- **Security and financial correctness.** Enforce tenant isolation, avoid future data leakage, and include recurrence and sparse-data policy. Publish uncertainty and backtest windows.
- **Tests and acceptance.** Reproducible time-ordered split reports forecast MAE and interval coverage and anomaly precision/recall with declared thresholds. Retain the baseline when the candidate misses promotion gates.
- **Migration, rollback and PRs.** Ship reference backtests, then versioned metrics and algorithm, then UI. Store method version and roll back to a prior version without changing the ledger.

## P5 — Financial digital twin

P5 passed independent local acceptance with one deterministic simulator service and one comparison workspace. It reuses exact owner-scoped opening balances, versioned predictive flows and confirmed obligations. Typed assumptions are separate from observations. [Implemented P5 design and gates](docs/engineering/FINANCIAL_DIGITAL_TWIN.md)

### P5.1 — Deterministic simulation and copilot integration

- **Objective and files.** Add a simulation domain alongside M/analytics, budgets, goals and subscriptions, with read-only integration in M/ai and F/features.
- **Dependencies, scope and non-goals.** P1 accounts and P3 tool contracts, plus P4 forecast evidence where used. Model purchase affordability, emergency funds, income and expense scenarios and constrained savings optimization. Real-money execution is excluded.
- **Security and financial correctness.** Require authorized snapshots and explicit hypothetical assumptions. Simulations use exact arithmetic, preserve currency and leave the ledger intact.
- **Tests and acceptance.** Versioned identical inputs produce identical outputs, zero-rate and income-shock fixtures match independent expectations, and the copilot labels hypothetical conclusions and cites inputs. Database tests verify zero changes to financial postings.
- **Migration, rollback and PRs.** Land the pure engine and fixtures, then API/tool and simulator integration. Saved scenario metadata is additive. Disable tools and UI without removing historical scenarios.

## P6 — Premium frontend and product experience

P6 implements reusable visual tokens, accessible financial components and a responsive shell across the existing workflows. Independent local acceptance is complete. Publication remains a separate approval. [P6 experience and P7 handoff](docs/engineering/FRONTEND_EXPERIENCE.md) [Consolidated P6 handoff](docs/engineering/FINANCIAL_DIGITAL_TWIN.md#consolidated-p6-handoff)

### P6.1 — Design system, dashboard and core flows

The R2 financial screens cancel superseded work. P6 can evaluate debounced list search and granular widget retry displays for perceived performance while preserving the active report and owner guards.

- **Objective and files.** Deliver consistent responsive fintech screens through F/components, styles, locales and features for analytics, AI, transactions, auth and simulation.
- **Dependencies, scope and non-goals.** Reuse P2.3 harness and deliver against stable P1, P3 and P5 contracts. Cover dashboard, copilot, simulations, import review and synthetic demo. Branding changes never alter financial semantics.
- **Security and financial correctness.** Keep sensitive data out of browser logs and ensure demo data lives in an isolated environment. Display units, periods, assumptions and errors consistently.
- **Tests and acceptance.** Browser tests cover core flows at mobile and desktop sizes. Manual keyboard and screen-reader review plus automated WCAG 2.2 AA checks are documented. Verify empty, loading, error and permission states and synthetic demo reproducibility.
- **Migration, rollback and PRs.** Ship accessible foundations first, then pages by feature, then demo fixtures. Roll back individual screens through compatible route contracts. Keep synthetic setup separate from normal startup.

## P7 — Production validation and portfolio release

### P7.1 — Release evidence and demonstration

- **Objective and files.** Prepare reviewer-ready evidence in README, CI, test suites and engineering documentation.
- **Dependencies, scope and non-goals.** P0–P6 gates. Commission independent defensive security review, run invariants and benchmarks, publish AI evaluation report, threat model, architecture, deploy guide, real screenshots and verified resume bullets. Public release requires separate approval.
- **Security and financial correctness.** Use synthetic screenshots and benchmark inputs. Resolve release-blocking findings and validate backup recovery and ledger invariants before external exposure.
- **Tests and acceptance.** Clean checkout reproduces the demo. Report commands, environment, scales, measured results and limits. Independent findings are tracked with disposition. Every portfolio claim links to reproducible or directly observed evidence.
- **Migration, rollback and PRs.** Separate verification fixes, release documentation and evidence packages. Record compatibility matrix and verified rollback rehearsal. Version reports with the exact candidate commit.

## Flagship demonstration

**“Why am I projected to exceed my budget this month?”**

1. Authenticate the caller and select the authorized budget and period, asking for clarification when multiple budgets fit. A second synthetic user with overlapping data contributes zero facts.
2. Show budget limit, currency, as-of date, and exact actual spend from eligible posted expenses. Reconcile all amounts with deterministic fixtures and exclude transfers according to policy.
3. Show the versioned reproducible forecast, input window, projected deficit, relevant recurring expenses, assumptions and uncertainty. The same snapshot and method produce the same result.
4. Explain primary spending drivers with dated transaction or aggregate references. Every numeric statement matches the source trace. Suggest understandable, non-executing steps supported by the evidence.
5. Exercise exceeded, on-track, sparse-history, missing-budget, and unavailable-provider cases. A sparse or missing case explains the uncertainty. Verify the user can open source references, and publish evaluation results from synthetic data.

MCP and approval-bound financial record changes are optional later milestones. Require demonstrated value, a fresh threat review, evaluated tenant and tool boundaries, and explicit scope approval.

### P2.1 implementation

The local PostgreSQL processing slice uses an atomic outbox, bounded lease claims, durable recurrence and webhook attempts, and existing import staging cleanup. Synchronous extraction stays in the request path until an encrypted source-retention contract is approved. Independent review, production retention and delivery approval remain release gates. See [P2.1 engineering decision](docs/engineering/DURABLE_PROCESSING.md).

The independent local checkpoint adds final-lease reconciliation from the existing recurrence receipt and process-level crash and browser verification. P2.2 starts only with separate approval. The production worker and migration release gates stay closed.

### P2.2 implementation and next gate

Use a PostgreSQL fixed window shared by API replicas and keep the worker separate. Preserve the transaction offset contract while exposing a canonical cursor. Use numeric aggregation before considering caches. The synthetic comparison establishes the measured scope and remaining query limits. Independent review is required before a P2.2 commit or a P2.3 start. Pause traffic during release rollback, retain the additive schema and treat a rollback to replica-local counters as a reduction in admission protection. See [scalability](docs/engineering/SCALABILITY.md).

### Accelerated local P2.3–P2.5 handoff

1. **P2.3** Consolidate the accepted database, browser, and worker fixtures into one local verification entry point. Add only missing failure-path, concurrency and high-schedule-cardinality coverage. Use affected-suite runs during development and one full matrix at acceptance.
2. **P2.4** Add local artifact promotion checks, readiness checks, request correlation and process metrics for quota timeouts, queue age and worker recovery. Verify configuration and alerts with a controlled local failure.
3. **P2.5** Rehearse the documented migration, backup, restore and rollback sequence in one disposable environment with delivery disabled. Collect reusable evidence and preserve the production release gates. Begin P3 only after separate approval of the local foundation.

The [local infrastructure contract](docs/engineering/INFRASTRUCTURE_READINESS.md) records the implementation and tests for this handoff. Independent local acceptance passed from the published P2.2 SHA. P3 can use the documented read-only financial tool inventory after explicit approval. Keep production release gates active.


### P3.1–P3.3 implementation checkpoint

The accepted infrastructure branch is the base for the local Copilot. The [Copilot architecture](docs/engineering/AI_COPILOT.md) covers ten authorized tools, bounded provider decisions, structured evidence and the controlled browser workflow. P3.1–P3.3 passed independent local review. Publication and P3.4–P3.5 require separate approval. Production Copilot enablement is deferred.
