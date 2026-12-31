# Worker invariants

| Work type | Version 1 payload | Scope and deduplication |
|---|---|---|
| `WEBHOOK_FANOUT` | Integer subscription cursor | Event owner and event ID plus page cursor |
| `WEBHOOK_DELIVERY` | Integer subscription ID and enablement revision | Event owner and one stable delivery per event and subscription |
| `RECURRENCE` | Schedule UUID, positive version and UTC date | Persisted schedule owner, version, cursor and account change timestamp |
| `IMPORT_CLEANUP` | Empty object | System scope, one scheduling key per database-clock minute |

PostgreSQL enforces enum states and kinds, foreign keys, owner and event scope, deduplication, attempt limits and generation equality, lease and terminal timestamps, and bounded JSON size. The application validates exact payload keys, value formats and execution scope. A job is pending, running, retrying, succeeded, cancelled or dead. Default attempts are five, with a database limit from one to eight. Each claim advances attempt and generation together and uses a 45-second database-clock lease. Claims exclude future work. Recovery reclaims expired leases or marks exhausted ones dead. Settlement compares job ID, owner of the lease, generation and deadline. Database handlers lock and recheck the lease inside their write transaction. The HTTP path checks the fence just before calling transport, with the acknowledgement ambiguity documented separately.

Polling sleeps at least 500 ms between batches. Each process handles at most four jobs at a time and uses a four-connection pool. Discovery takes up to 20 schedules per pass. Fan-out takes up to 20 subscriptions per page and persists a continuation if required. Import cleanup removes at most 20 eligible staging batches per invocation using skip-locked rows. It retains confirmed batches, receipts and associations. Temporary failures retry with exponential jitter and a 15-minute ceiling. A dead or cancelled row remains visible and cannot automatically enter the claim path again.

SIGINT and SIGTERM stop new claims. Started work drains within the shutdown deadline, with a 25-second exit fallback and lease recovery if needed. Normal exit disconnects the database. Logs contain fixed event types, state/count metrics and durations. They omit worker and owner identifiers, URLs, secrets, source evidence and raw exceptions. Queue samples report pending, eligible, running, succeeded, retrying and dead counts plus oldest eligible age. Recovery reports recovered leases, exhausted claims and settlement failures.

## Independent review of final-attempt recovery

The final expired recurrence lease is checked against its owner-scoped, job-specific committed ledger receipt. The reaper records the same count and completed or cancelled outcome without a new attempt. Without a matching receipt, an exhausted lease remains terminal. Other kinds have no financial receipt, so a final lost acknowledgement can still appear as exhausted. This is especially important for external HTTP, where the receiver may already have accepted the request.

The database enforces row shape and relational invariants. The trusted worker code enforces the transition graph, lease fencing, and payload validation beyond SQL shape checks. Keep the worker role isolated and do not use it for manual queue edits. On shutdown, a claim already in progress can return one final batch. The worker drains that accepted batch within its deadline and makes no subsequent claims.
