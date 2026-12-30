# P2.1 durable processing

## Processing audit

The accepted API posted transactions in PostgreSQL, then invoked an asynchronous in-process webhook dispatcher for manual, recurring and imported transactions. Losing the API process between commit and dispatch lost the event. Local dispatch capacity could discard events and recipient limits could leave subscriptions unserved. The existing destination checks and bounded TLS transport applied when HTTP started, but the dispatcher had no persistent delivery identity, acknowledgement or retry. In-app alerts had a separate check, write and dispatch sequence. Recurrence already protected schedule locking, account ownership, exact postings, occurrence identity and retries through the ledger request table. Processing due schedules still depended on an explicit API call. Staging cleanup already used a bounded skip-locked delete. Extraction runs synchronously with a bounded subprocess and no durable raw source contract. API startup remains independent of these paths.

## Decision

Keep immutable domain events and mutable work in two tables in the existing PostgreSQL database. The transaction that owns a domain change inserts its event and first fan-out job. A single job table handles fan-out, delivery, recurrence and cleanup. The worker uses indexed eligibility, `FOR UPDATE SKIP LOCKED`, database-clock leases and unique deduplication keys. These primitives keep committed intent, the financial operation and its recovery data in one backup boundary. [PostgreSQL SELECT locking clauses](https://www.postgresql.org/docs/18/sql-select.html) · [PostgreSQL clock functions](https://www.postgresql.org/docs/18/functions-datetime.html)

A unified table would combine mutable delivery attempts with immutable financial intent and complicate privileges. A job library such as Graphile Worker or pg-boss may reduce maintenance if the job portfolio grows. The current handlers still need MoneyMind's transaction boundaries, receiver-specific identity and recurrence fencing, so P2.1 uses a small PostgreSQL-native worker. Dedicated brokers would add deployment and reconciliation work to these four handlers.

## Local operation

1. Use the pinned Node and npm versions. Build the Prisma client with `npm run build` from `backend/`. Apply the migration only through the explicitly disposable rehearsal path.
2. Start the API independently with `npm start` and its normal local configuration. Build or start the frontend using its normal commands.
3. Start the worker separately against the same **disposable** PostgreSQL database, using a worker-role URL supplied locally. `MONEYMIND_WORKER_ENABLED=1 npm run worker` reads `MONEYMIND_WORKER_DATABASE_URL` from its environment. The CLI accepts an explicit local Unix socket or numeric loopback connection. It refuses `NODE_ENV=production` or absent opt-in. Startup neither seeds nor applies migrations.
4. Keep `MONEYMIND_WORKER_WEBHOOKS` unset for ordinary local runs, recovery and restored databases. For a separately controlled receiver rehearsal, delivery uses `MONEYMIND_WORKER_WEBHOOKS=1` plus its dedicated webhook encryption key. Integration tests use an injected transport and reserved synthetic names. Never point a restored worker at live credentials or receivers.

The API role inserts and reads events/jobs. The worker role needs job insertion and limited queue updates, selected subscription columns, narrowly scoped ledger and schedule operations and bounded-stage deletion. Neither role owns schema or migration objects. The worker cannot read legacy plaintext webhook secrets, user profiles or session tables. Review the grants in the executable rehearsal. These roles scope databases and tables. The API continues to enforce owner-scoped reads and the worker processes trusted persisted owner IDs across tenants.

## Recovery

Stop worker instances before maintenance. Inspect queue depth, age, retry count and terminal reasons using a read-only operator connection. Let leases expire after unclean shutdown. Restart with delivery disabled on restored data and compare event/delivery state before considering any authorized outbound cutover. The restore probe verifies a claimed recurrence that committed financially before job settlement can recover without creating another occurrence. An older backup cannot include activity committed after its snapshot. Reconciliation against receiver-side event or delivery IDs is required before any approved external replay.

Automatic redrive and terminal history retention are deferred. Terminal jobs remain visible. Retention, alerts, runbooks, queue capacity and production access are separate release approvals. PostgreSQL scans for queue metrics and per-schedule due discovery have bounded output, but work grows with queue history and backlog. That needs production data sizing.

See [transaction boundaries](TRANSACTIONAL_OUTBOX.md), [worker invariants](WORKER_INVARIANTS.md), [webhook delivery](WEBHOOK_DELIVERY.md) and [release readiness](RELEASE_READINESS.md).

## Independent acceptance scope

Disposable database recovery verifies two worker processes competing over one shared queue, an actual process kill before handler work, recurrence commit before acknowledgement, synthetic receiver acceptance before acknowledgement, and process termination after durable retry or completion. Read-only status is limited to 25 recent operations with an owner-scoped optional schedule filter. Schedule discovery and queue metrics still need workload-sized query plans. Process-local quotas, shared throttling, and bounded historical query work belong to P2.2. Metrics remain logs until the operating controls in P2.4.

## P2.2 API resource sharing

Job status uses shared preliminary and authenticated owner quotas. PostgreSQL quota cleanup runs in the API process on bounded expired batches. The existing worker remains independent and retains its four-connection limit, queue fences and local startup approval. Lease recovery, backup and restore retain their P2.1 semantics. See [scalability](SCALABILITY.md).
