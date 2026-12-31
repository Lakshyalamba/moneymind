# MoneyMind system architecture

## Application boundaries

```mermaid
flowchart LR
    SPA["React / Vite SPA"] -->|"Same-origin /api or /api/v1"| API["Express API"]
    API --> Guard["Trusted origin, shared quotas, session and context"]
    Guard --> Domains["Financial and intelligence domain services"]
    Guard --> DB[("PostgreSQL sessions and quotas")]
    Domains -->|"Prisma and parameterized SQL"| DB
    Domains --> PDF["Offline Python PDF subprocess"]
    Domains --> Copilot["Controlled Copilot provider"]
    DB --> Worker["Separate guarded worker"]
    Worker --> DB
    Worker --> Receiver["Policy-validated TLS receiver when approved"]
```

The browser uses React Router, route-level lazy bundles, feature-local state and the shared browser auth client. Delayed responses are checked against the active session generation before rendering. PostgreSQL is the system of record. Design for a same-origin TLS ingress and separate restricted API and worker credentials is documented, with hosted verification still pending. The current demo binds the SPA to loopback and the API and database to private Unix sockets. It starts without a worker or external providers. [Source layout](../ARCHITECTURE.md) · [Operational architecture](INFRASTRUCTURE_READINESS.md)

## Transaction and journal

```mermaid
flowchart LR
    Request["Verified owner request"] --> Contract["Exact amount, currency, type and financial date"]
    Contract --> Posting["Ledger operation and idempotency"]
    Posting --> Commit["One PostgreSQL commit"]
    Commit --> Transactions["Canonical income / expense rows"]
    Commit --> Events["Append-only ledger events"]
    Commit --> Outbox["Transactional outbox when applicable"]
    Events --> Movement["AccountMovement view"]
    Movement --> Balances["As-of balances by currency"]
    Transactions --> CashFlow["Cash-flow reports"]
```

Transfers project one debit and one credit from a ledger fact. Canonical reports exclude postings reversed through the audit trail and preserve unresolved legacy evidence. [Posting contracts](ACCOUNT_LEDGER.md) · [Transfer invariants](TRANSFER_INVARIANTS.md)

## Statement extraction and atomic import

```mermaid
flowchart LR
    Source["Supported CSV or selectable PDF"] --> Parse["Bounded parser / offline PDF worker"]
    Parse --> Normalize["Adapter, exact amounts, evidence and category suggestions"]
    Normalize --> Stage["Owner staging, duplicate candidates and versioned review"]
    Stage --> Approve["Explicit confirmation with revision, digest and key"]
    Approve --> Ledger["Locked revalidation and one commit"]
    Ledger --> Receipt["Canonical rows, account postings and immutable receipt"]
    Source --> Direct["Direct CSV or JSON staging"]
    Direct --> Stage
```

Format discovery lists representative Axis, HDFC, ICICI, SBI and generic adapters. Original source locations are kept alongside normalized evidence. Scanned, active, encrypted and unsupported layouts are rejected explicitly. Binary uploads are transient. [Extraction contract](STATEMENT_EXTRACTION.md) · [Import pipeline](IMPORT_PIPELINE.md)

## Copilot orchestration

```mermaid
flowchart LR
    Question["Owner question"] --> Plan["Bounded intent plan and typed candidate arguments"]
    Plan --> Decision["Controlled provider decision"]
    Decision --> Authorize["Authorize and budget every tool call"]
    Authorize --> Tools["Ten read-only financial tools"]
    Tools --> Verify["Validate facts, evidence IDs and bounds"]
    Verify --> Decision
    Verify --> Result["Application-rendered facts, clarification or abstention"]
```

The server holds identity and tool arguments. Provider context is minimized. Production opt-in policy for the optional Gemini adapter is distinct from the controlled provider evidence. [Copilot boundary](AI_COPILOT.md) · [Tool contracts](AI_TOOL_CONTRACTS.md)

## Predictive pipeline

```mermaid
flowchart LR
    Scope["One current owner and currency snapshot"] --> Features["Canonical daily history and confirmed obligations"]
    Features --> Evaluate["Earlier rolling origins compare four baselines"]
    Evaluate --> Forecast["Selected expense / residual cash-flow estimate"]
    Features --> Calendar["Dated confirmed recurrence calendar"]
    Calendar --> Forecast
    Features --> Review["Robust recent-spend anomaly cues"]
    Forecast --> Display["Empirical errors, history sufficiency and chart summary"]
    Review --> Display
```

The partial as-of date is excluded consistently. Model selection and residual ranges use past information. Known obligations are projected separately. [Predictive contract](PREDICTIVE_INTELLIGENCE.md) · [Temporal evaluation](ML_EVALUATION.md)

## Financial Digital Twin

```mermaid
flowchart LR
    A["Account snapshot and permitted forecast"] --> B["One immutable baseline"]
    M["Explicit manual assumptions"] --> B
    B --> Replay["Replay up to three bounded overlays"]
    O["Purchases, replacements, obligations and savings"] --> Replay
    Replay --> R["Cash, reserve shortfall, goal dates and comparison"]
```

Grounded calculations bound the snapshot and continuation. Replay has no financial write path. [Digital Twin](FINANCIAL_DIGITAL_TWIN.md) · [Invariants and evidence](SIMULATION_EVALUATION.md)

## Durable work and outbox

```mermaid
flowchart LR
    Domain["Financial or notification transaction"] --> Event["Outbox event and available job"]
    Timer["Recurrence / import cleanup scheduler"] --> Queue["DurableJob"]
    Event --> Queue
    Queue --> Lease["Bounded claim with lease and attempt"]
    Lease --> Work["Scoped recurrence, cleanup, fanout or delivery"]
    Work --> End["Succeeded, cancelled or dead"]
    Work --> Retry["Classified bounded retry"]
    Retry --> Queue
    Lease --> Expired["Expired lease recovery"]
    Expired --> Queue
```

The worker checks the active lease and ownership at execution and settlement. Fanout can create delivery jobs separately from transaction posting. Webhook delivery has bounded retries and destination authorization. Production worker startup is currently refused. Target network isolation, extractor limits, monitoring and secret custody are release checks. [Outbox lifecycle](TRANSACTIONAL_OUTBOX.md) · [Durable worker](DURABLE_PROCESSING.md) · [Release checklist](RELEASE_CHECKLIST.md)
