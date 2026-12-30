# Disposable scalability benchmark

Run from `backend/` after generating the Prisma clients for both checkouts.

```sh
python3 scripts/scalability-benchmark.py --disposable --backend /path/to/accepted/backend
python3 scripts/scalability-benchmark.py --disposable
```

Both arms used Apple Silicon arm64, macOS 27.0.1, Node v22.23.1, and socket-only PostgreSQL 18.6 with 128 MB shared buffers and 100 maximum connections. One Node benchmark process invoked the actual services serially. No HTTP servers, background workers or live providers ran in this latency harness. Separate HTTP tests used two API replicas. The PostgreSQL fixture client used six connections. The accepted service clients inherited that per-client setting. The optimized API uses a shared eight-connection pool.

Four synthetic owners used INR, USD, EUR and JPY, one real journal account and recurring schedule each, and deterministic historical and current samples at 100, 1,000 and 10,000 unassigned rows per owner. The workload also exercised budgets, confirmed synthetic import evidence, notifications and durable rows. The bulk data used canonical date, money and transaction kind with no linked journal, matching the existing unassigned-transaction contract. Service timing excluded dataset creation. The first sample measures first use after provisioning, not a machine-level cold cache. Each warm range measured 50 calls. The harness records failures, first-use timing, p50 and p95, response bytes, statement counts, throughput, peak process RSS and buffer plans. Fifty warm samples do not support a useful p99 estimate.

## Matched 10,000-row workloads

Latency columns show p50 / p95 in milliseconds. SQL counts exclude transaction control and the benchmark's own statistics query. The recorded counts for failed baseline workloads include only statements reached before the error.

| Workload | Accepted p50 / p95 | Optimized p50 / p95 | SQL calls before → after | Response bytes before → after |
|---|---:|---:|---:|---:|
| Offset transaction list | 3.58 / 6.17 | 4.62 / 9.66 | 150 → 150 | 9537 → 9537 |
| Exact summary | 5.61 / 9.58 | 5.32 / 12.20 | 100 → 100 | 178 → 178 |
| Dashboard | 50/50 errors | 19.49 / 29.80 | 251 → 550 | — → 2947 |
| Financial health | 50/50 errors | 9.82 / 11.56 | 350 → 500 | — → 1416 |
| Budgets | 19.64 / 30.08 | 4.12 / 7.15 | 150 → 150 | 527 → 527 |
| Advisor context | 35.25 / 50.28 | 6.15 / 9.03 | 350 → 400 | 723 → 723 |
| Account balance | 4.54 / 8.38 | 3.13 / 3.60 | 200 → 200 | 295 → 295 |
| Subscriptions | 0.85 / 3.54 | 0.75 / 0.99 | 200 → 200 | 141 → 141 |
| Notifications | 3.85 / 7.56 | 2.95 / 5.71 | 100 → 100 | 24133 → 20093 |
| Job status read projection | 0.15 / 2.74 | 0.15 / 0.28 | 50 → 50 | 403 → 403 |
| Due discovery | 0.07 / 0.10 | 0.08 / 0.44 | 50 → 50 | 1 → 1 |
| Import duplicate evidence | 0.13 / 1.05 | 0.17 / 0.36 | 50 → 50 | 82 → 82 |

The accepted dashboard and health failed on PostgreSQL stack depth at 10,000 rows per owner. The optimized workloads returned zero errors. The exact summary and other inexpensive reads showed timing variation. The SQL reporting paths make additional small queries for grouped facts, which reduce row materialization. These timings do not forecast hosted throughput.

## Smaller dashboard workloads

| Owner rows | Accepted p50 / p95 | Optimized p50 / p95 |
|---:|---:|---:|
| 100 | 15.55 / 35.52 | 2.07 / 4.58 |
| 1000 | 39.66 / 81.57 | 5.20 / 10.77 |

Measured process peak RSS across all service workloads was 150.1 MiB before and 109.2 MiB after. This does not include PostgreSQL RSS.

## Query plans and quota overhead

At 10,000 owner transactions, the canonical-date seek probe replaced a bitmap scan of roughly 10,000 rows plus a top-N sort with an index-only scan returning 25 rows. Shared buffer hits fell from 189 to four. At 120 notices per owner, PostgreSQL used a sequential scan and sort. At 10,000 notices per owner, the new owner/time/ID index returned 100 records with five shared buffer hits. The accepted plan examined 10,000 records and recorded 144 hits. The INR compatibility probe still scanned the synthetic table naturally. A candidate partial index was removed after the planner declined it. [PostgreSQL plan interpretation](https://www.postgresql.org/docs/18/using-explain.html)

The quota microbenchmark measures admission directly and excludes the HTTP stack. The process-local baseline was below 0.01 ms at p95 for acceptance and rejection.
The shared PostgreSQL quota measured 0.15 / 0.94 ms for admission and 0.11 / 0.17 ms for rejection, with zero mismatches.

This scope does not establish production capacity, a 100,000-row owner ceiling, full HTTP tail latency, or contended high-volume worker fairness. The job status benchmark measures the database projection. The process tests separately verify cross-instance HTTP enforcement and concurrent quota claims.

Budget p95 fell about 76% and advisor p95 fell about 82% in this pair. Offset-list p95 rose from 6.17 to 9.66 ms, exact-summary p95 rose from 9.58 to 12.20 ms, and due discovery rose from 0.10 to 0.44 ms. Other reruns gave different small-query timings, so those results do not establish a stable latency change. The canonical cursor plan improvement is a separate result from the compatible offset workload.

## Independent acceptance reruns

On the same four-owner workload, the independent paired run at 10,000 unassigned transactions per owner measured the following successful p95 values. The accepted dashboard and health hit PostgreSQL error 54001 in all 50 samples each.

| Workload | Accepted p95 | Reviewed p95 |
|---|---:|---:|
| Offset list | 3.73 ms | 3.03 ms |
| Exact summary | 5.18 ms | 4.90 ms |
| Dashboard | 50/50 errors | 19.96 ms |
| Financial health | 50/50 errors | 13.10 ms |
| Budget report | 49.68 ms | 4.78 ms |
| Advisor context | 53.54 ms | 6.96 ms |

The preceding independent pair measured offset p95 at 3.25 → 3.07 ms and exact-summary p95 at 4.46 → 19.76 ms. The last review rerun measured 4.12 ms offset and 6.62 ms summary. Both checked summary plans used the same bitmap and hash plan and 192 shared buffer hits. The Prisma workloads retained three offset-list statements and two summary statements per successful request. The offset regression did not reproduce in either paired run. The summary showed intermittent tail spikes and evidence of no consistent regression or changed SQL plan. These timings are service-call measurements on a workstation.

The first canonical page independently reproduced **189 → 4** shared buffer hits. At the 75th-percentile continuation, the submitted disjunctive seek removed 7,501 rows and touched 2,746 buffers. Separate tied-date and following-date probes touched five and 27 buffers, respectively. These are individual PostgreSQL plan probes and exclude relation hydration and any final unresolved rows. The route now uses those indexable ranges.

The quota-storage check measured submitted admission and rejection at 0.22 and 0.11 ms p95 in the first independent pass. After bounding lock waits, the reruns measured 0.64–3.11 ms p95 for admission and 0.44–1.01 ms for rejection, with zero mismatches. Database transaction setup adds overhead. The separate two-API HTTP test verifies status and Retry-After under contention and does not measure hosted HTTP latency.
