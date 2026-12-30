# Shared request quotas

The accepted API had one in-memory map for each global, advisor, import and status limiter. Each replica offered its own budget. A PostgreSQL atomic fixed window shares budgets across API replicas and both prefixes. One UPSERT claims one unit. The update predicate rejects exhausted windows under the same row lock that increments the count. The PostgreSQL clock defines one-minute windows and the integer retry delay. A fixed window allows bursts across a minute boundary. [PostgreSQL INSERT and ON CONFLICT](https://www.postgresql.org/docs/18/sql-insert.html)

| Boundary | Scope | Requests per minute |
|---|---|---:|
| API requests | Client IP slot | 200 |
| Login, signup, OAuth initiation and link initiation | Separate IP slots per operation | 30 each |
| Refresh and OAuth callback | Separate IP slots per operation | 45 each |
| Password-confirmed OAuth linking | Authenticated owner | 30 |
| Ledger, transaction, goal, budget and recurring writes | Authenticated owner | 90 shared |
| Import routes | Preliminary IP slot | 90 |
| Statement upload, extraction and confirmation | Separate authenticated owner quotas | 12 / 6 / 30 |
| Statement upload, extraction and confirmation | Additional IP slot per operation | 12 / 6 / 30 |
| Advisor | IP slot and authenticated owner | 40 / 10 |
| Webhook configuration | Authenticated owner | 30 |
| Job status | IP slot and authenticated owner | 60 each |

Every charge is applied to one fixed operation. Owner quotas come from the verified session. Counters store fixed-length digests and an optional database user reference. No bearer, cookie, email or provider credential is written into the counter. Each anonymous policy has 2^20 slots. Hash collisions share a budget conservatively. Owner rows are limited by registered owners and policy count, and cascade on owner deletion. No history per window is retained. An API process runs one expiry sweep at a time every five seconds. Each sweep deletes at most 250 expired counters using a locked, indexed batch. Cleanup does not require production worker activation.

Default identity uses the peer selected by Express without forwarded-header trust. Explicit comma-separated peer CIDRs in `MONEYMIND_TRUSTED_PROXY_CIDRS` allow reviewed ingress infrastructure only. A deployment must restrict ingress to those peers and have them replace inbound forwarded addresses. Exact IPv6 representations and IPv4-mapped IPv6 normalize to one identity. Unix socket peers share the local budget.

The preliminary guard precedes JSON parsing. Import and AI parsing occurs after authentication and all applicable scoped quotas. The application returns 429 with bounded Retry-After. A storage error returns a sanitized 503 with a short Retry-After for authenticated reads, auth operations, financial writes, imports and AI. Health checks remain independent of quota storage. The SPA surfaces throttling while preserving owner-generation checks and explicit mutation retry.

PostgreSQL uses one row lock per active scope and key. An allocation-heavy ingress may outrun cleanup briefly but cannot create an unbounded number of rows across anonymous policies. A token bucket could smooth boundary bursts and would require fractional refill decisions and additional state. PostgreSQL-backed libraries can simplify middleware integration but add migration and error-policy dependencies. Redis can reduce counter latency if measured PostgreSQL contention warrants it. A replica-local fallback would multiply the quota during an outage. This implementation uses none.

### Independent contention check

Each quota operation now uses a transaction with a 1.5-second acquisition limit, a 2.5-second transaction deadline and a 750 ms PostgreSQL row-lock timeout. It still uses one atomic UPSERT for admission. A held counter lock on a disposable database caused a prompt sanitized 503 while a second API process continued serving the health check. Two API processes and a worker shared the same disposable database during quota cleanup, keyed financial replay and a recurring posting. The test verified two financial transactions and two corresponding outbox events.
