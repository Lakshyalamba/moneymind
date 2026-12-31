# P2.2 scalability audit

| Verified path | Starting implementation | P2.2 treatment |
|---|---|---|
| HTTP protection | `index.js`, import, status and advisor routers held independent in-process counters. | Database-backed operation policies and fail-closed admission. |
| Connections | API domain services constructed separate Prisma clients with independent defaults. | Shared eight-connection pool, bounded acquisition and connect timeouts, explicit shutdown. The worker retains its four-connection pool. |
| Transactions | The list used bounded page sizes and an ID tie-breaker, but retained count and large offsets and used the legacy date string. Export fetched all records. | Optional no-count canonical cursor, date/account/currency validation, capped export. |
| INR dashboard and health | `readAnalyticsData` loaded current and historical transaction rows and their occurrence relations, then summed in Node. | SQL numeric facts and bucket aggregation inside the existing repeatable-read boundary. |
| Advisor and budgets | Both loaded period transaction rows. Advisor returned full budget and goal arrays. | SQL numeric facts, bounded advisor context, existing provider privacy boundary. |
| Account, recurrence and subscription | Exact ledger sums and several indexed bounded reads already existed. Subscription forecasts include one calendar computation per eligible schedule. Due discovery batches 20 but a large overdue set can require more scanning. | Existing authoritative balance and calendar contracts retained. Profile high schedule cardinality before revising discovery. |
| Import evidence and cleanup | Indexed reliable identity and bounded lookalikes. Cleanup uses skip-locked staging batches and preserves confirmed evidence. | Retained, with shared quota before parsing. |
| Notifications and outbox | History lacked a response cap. Alert checks loaded monthly expenses and all historical anomalies. Outbox claims already had limits and lease indexes. | Indexed bounded history and anomaly reads, SQL budget totals, durable claims retained. |

Two API processes and two separately enabled four-connection workers can reserve up to 24 connections, plus administration, migration and maintenance. Use database headroom and ingress configuration before approving a hosted rollout. A pooler and financial caching were not justified by this synthetic service test.
