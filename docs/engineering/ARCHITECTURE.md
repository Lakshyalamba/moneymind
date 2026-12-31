# MoneyMind 2.0 architecture

The [contributor guide](../ARCHITECTURE.md) documents the existing source layout. The [audit](AUDIT.md) describes source-level findings. The target below is approved direction for planning.

## Current

The React/Vite SPA uses React Router, feature-local state and a shared fetch helper. Express mounts domain routers under both API prefixes. Middleware verifies the session, request context and shared quota. Domain services use Prisma and PostgreSQL for exact financial facts, owner scope and transactional outbox entries. The separate local worker leases durable jobs for recurring postings, cleanup and webhook delivery. The advisor builds scoped deterministic context and supports a local fallback. PDF extraction runs synchronously in a bounded offline Python subprocess.

```mermaid
flowchart LR
    UI["React/Vite SPA"] --> API["Express API and shared quota"]
    API --> SVC["Owner-scoped domain services"]
    SVC --> DB["PostgreSQL and Prisma"]
    SVC --> PDF["Bounded Python extraction"]
    DB --> WORKER["Separate leased-job worker"]
    WORKER --> WH["Validated webhook delivery"]
    SVC --> AI["Advisor context and local fallback"]
```

See [local infrastructure readiness](INFRASTRUCTURE_READINESS.md) for deployment, lifecycle, telemetry, promotion and recovery contracts.

Authenticated requests now validate purpose-bound access JWTs against PostgreSQL session state. Sign-in creates independent session families, and refresh uses opaque rotating credentials whose digests are persisted. See [authentication](AUTHENTICATION.md) for expiry, parallel refresh and revocation behavior.

Webhook requests now use a direct, validated and pinned TLS path with bounded durable retry. Legacy credentials are quarantined until rotation. Notification reads are read-only and evaluation is explicit pending scheduled P2 processing. See [webhook security](WEBHOOK_SECURITY.md).

P0.4 uses a bounded parser for the dashboard calculator and loads protected feature routes on demand. The SPA requires same-origin API routing and host-level CSP. Express uses a restrictive default with a nonce policy for Swagger HTML. See the [security policy](SECURITY_HARDENING.md) and [CI quality gates](CI_QUALITY_GATES.md).

The [financial transaction core](FINANCIAL_CORE.md) adds exact, per-denomination cash-flow aggregation, typed calendar dates, and explicit quarantine of ambiguous history.

The validated transaction report contract uses confirmed currency, kind, financial date and exact Decimal amounts. The transaction summary groups in PostgreSQL, while the guarded INR dashboard and advisor share canonical rows and exact aggregation helpers. Legacy audit text remains available through reconciliation and export.

Authenticated frontend reports bind results to the applied date/filter selection, its refresh revision and the browser session generation. Replacing a request aborts its transport and invalidates its controller identity. The response is checked after parsing, and results from a superseded request cannot update report data, loading, or errors. A session-generation change remounts protected screens and the floating advisor. Clearing a conversation cancels its outstanding reply. The request scope uses the existing browser auth client and React effect cleanup.


The browser auth lifecycle binds the React generation to an opaque tag verified by the API. Authenticated middleware compares the request tag after verifying the durable session and returns the matching tag on authorized responses. The SPA also checks the current cookie marker and rechecks after parsing. Session-changing flows notify other documents through invalidation-only events. Those documents hide and remount their protected state after verifying the new session with the server. Same-family credential rotation keeps the tag. The [authentication contract](AUTHENTICATION.md#p11-r3-cross-tab-session-and-owner-isolation) describes lifecycle verification, fallback and rollout.

The P1.2 account journal stores append-only asset activity and projects two movements from each transfer fact. Canonical income and expense still use the transaction table, with audited reversals excluded from reports. PostgreSQL owns transfer integrity, request keys and exact account balances. See the [account ledger](ACCOUNT_LEDGER.md) and [transfer invariants](TRANSFER_INVARIANTS.md).


Typed recurring schedules commit bounded occurrence batches through the shared ledger writer and a persistent request receipt. The owner-triggered API and the local P2 worker use the same processing service. See the [recurring engine](RECURRING_ENGINE.md) and [invariants](RECURRENCE_INVARIANTS.md).

## Target

```mermaid
flowchart LR
    UI["React/Vite SPA"] --> API["Same-origin Express API and secure browser sessions"]
    API --> DOMAIN["Financial domain services"]
    API --> AGENT["Bounded read-only orchestration"]
    AGENT --> TOOLS["Typed authorized financial tools"]
    TOOLS --> DOMAIN
    AGENT --> MODEL["Gemini abstraction and deterministic fallback"]
    AGENT --> EVAL["Redacted run evidence and reproducible evaluation"]
    DOMAIN --> DB["PostgreSQL ledger and outbox"]
    DB --> WORKER["PostgreSQL-backed worker"]
    WORKER --> DOMAIN
    WORKER --> EGRESS["Restricted notification and webhook delivery"]
```

- Retain the route/controller/service boundaries, React feature modules, categorization strategies, import/export adapters and notification provider interfaces. Give each API or worker process a shared Prisma client and a defined connection budget.
- Put browser sessions behind a same-origin boundary with secure HttpOnly cookies, CSRF protection, explicit OAuth request binding and revocation. P0.2A establishes the session registry. P0.2B uses same-origin browser cookies, session-bound CSRF, and cross-tab refresh locking. P0.2C binds Google authorization to a persistent five-minute transaction with S256 and uses verified UserInfo subjects. Linking is an explicit password-confirmed operation tied to the active browser session. Enforce tenant access on HTTP requests, jobs, and tool calls.
- Own exact money, typed dates, posting, transfers and reconciliation in financial domain services. Apply deterministic, versioned rules and save outbox events in the same commit as financial changes.
- Run bounded PostgreSQL-backed jobs with durable claims, retry state and idempotency. Enforce destination policies in a restricted delivery path. Retain existing event contracts where compatible.
- Give the AI typed read-only tools. The application resolves user identity, authorizes each call and validates evidence references and amounts. Track redacted tool decisions, method and model versions, latency, cost, and failures. Evaluate offline on versioned synthetic fixtures.

```mermaid
sequenceDiagram
    participant U as Browser
    participant A as Session and agent API
    participant T as Authorized budget tool
    participant D as Financial service
    participant P as PostgreSQL
    participant G as Provider gateway
    U->>A: Ask why this month's budget may be exceeded
    A->>T: Request permitted budget facts with server identity
    T->>D: Compute exact spending and versioned forecast
    D->>P: Read scoped budget and dated entries
    P-->>D: Authorized evidence
    D-->>A: Totals, drivers, forecast and evidence references
    A->>G: Request explanation from minimized facts
    G-->>A: Structured answer or fallback
    A-->>U: Validated explanation with dates and uncertainty
```

## Rationale

The existing module boundaries already support independent testing and incremental delivery. Preserving them reduces cutover risk and keeps the demo usable as financial semantics evolve. PostgreSQL can commit postings and outbox records together, and a separate worker provides isolation for slow jobs with a single durable store. Revisit service decomposition or an external broker only when measured throughput, queue isolation, or ownership warrants it. Record significant implementation decisions during the relevant phase.

## Atomic statement ingestion

The [statement import pipeline](IMPORT_PIPELINE.md) adds a bounded CSV and JSON extraction adapter, owner-scoped evidence and immutable review, and a shared-ledger atomic confirmation operation. The five tables remain inside PostgreSQL. A dedicated API mount validates origin, CSRF, session and the route budgets before parsing import request bodies. The final ledger transaction checks expiry against a UTC PostgreSQL statement clock. External delivery still uses the existing best-effort path pending P2.

## Statement extraction

[Statement extraction](STATEMENT_EXTRACTION.md) adds deterministic bank CSV mapping and an isolated selectable-text PDF worker ahead of the existing financial ingestion boundary. The worker produces page-local text and cannot post. A strict bounded JSON handoff stages source candidates, evidence, reconciliation and merchant suggestions for the owner's existing review and confirmation workflow. No additional persistent model is required.

Independent P1.5 acceptance verified the statement worker resource envelope, narrowed PDF completeness and reconfirmed ledger replay from restored extraction evidence.

## P2.1 processing boundary

The API commits domain changes, outbox events and initial fan-out work in PostgreSQL. An independently enabled local worker claims durable work, fans out eligible subscriptions, performs controlled HTTPS delivery, advances recurring schedules through the accepted ledger service and cleans abandoned import staging. Event and job history shares the database backup boundary. See [durable processing](DURABLE_PROCESSING.md) and [worker invariants](WORKER_INVARIANTS.md).

The worker's expired-lease reaper can resolve a final recurrence attempt from the existing job-keyed ledger receipt. PostgreSQL keeps the receipt with the financial transaction and outbox. A receiver acknowledgement has no equivalent local transaction, so operators must reconcile any external replay with receiver-side deduplication.

## P2.2 shared admission and bounded reporting

API replicas share PostgreSQL request counters and each maintains one explicitly bounded Prisma pool. Financial reporting continues to use exact numeric aggregation, tenant predicates and repeatable-read completeness guards. The route exposes an optional canonical cursor while existing screens retain compatibility. See [scalability audit](SCALABILITY.md), [quota policies](RATE_LIMITING.md) and [query bounds](QUERY_OPTIMIZATION.md).


## P3.1–P3.3 Copilot

The Copilot binds the verified owner, interprets the question locally and offers a bounded read-only tool menu to a provider. Financial services produce strict evidence packets. The provider selects tools and fact references, and the server assembles the answer from verified facts. Browser conversation state belongs to the session generation and stays in memory. See [Copilot architecture](AI_COPILOT.md), [tool contracts](AI_TOOL_CONTRACTS.md) and [evidence grounding](AI_EVIDENCE_GROUNDING.md).

## Copilot provider boundary and evaluation

The authorized financial read path retains exact PostgreSQL evidence and binds owner and filters locally. The provider adapter accepts a fixed metadata projection, and the browser presents server-rendered facts. The legacy advisor stays local. External categorization requires explicit non-production opt-in. This keeps separate data flows and permissions for legacy categorization, statement extraction and read-only Copilot orchestration. A disposable PostgreSQL runner benchmarks the production tools and a fake Gemini transport, with separately gated synthetic live modes. [AI security](AI_SECURITY.md) [Evaluation](AI_EVALUATION.md)

P4 uses existing canonical transaction queries and a signed account-journal projection. The authenticated predictive route serves the current UTC snapshot and returns its cutoff, coverage, forecasts, obligation evidence and explanation. Strict historical comparisons use versioned synthetic histories because not all production financial revisions are available as of earlier dates. Bounded statistical forecasting runs synchronously within the API and has no model artifact store. The dashboard binds responses to the browser session generation. [Predictive architecture](PREDICTIVE_INTELLIGENCE.md) [Feature definitions](ML_FEATURES.md)

## Deterministic financial simulation

P5 reuses the repeatable-read P4 financial snapshot and shared cash models. The source service reads owner-scoped opening balances and canonical history once and expands confirmed recurring dates using the existing calendar. A pure integer minor-unit replay compares an immutable baseline with bounded, typed hypothetical changes. Extended periods add confirmed schedules separately from acknowledged non-confirmed daily amounts beyond the accepted forecast cutoff. The canonical history lookup uses the existing posting and reversal keys to keep extraction bounded under fresh database statistics. A hypothetical mode bypasses financial reads. No scenario is stored, and the browser invalidates work and inputs when its session generation changes. Reverting P5 removes the route and workspace without undoing any financial state. [Digital Twin](FINANCIAL_DIGITAL_TWIN.md) [Simulation contracts](SIMULATION_CONTRACTS.md)

## P6 frontend experience

The protected application shell retains session-generation remounting and groups the existing routes. Dashboard anchor navigation exposes planning and predictive sections. Shared semantic CSS tokens and small native-control components supply common design behavior. Appearance is a presentation-only browser preference. Financial requests still use the existing session-aware client and route-level cancellation. The floating Copilot joins the deferred feature chunks. Backend, schema and dependency contracts are unchanged. [Design system](DESIGN_SYSTEM.md) [Experience and rollback](FRONTEND_EXPERIENCE.md)
