# Financial simulation verification

## Independent local acceptance

The starting point was branch `feat/moneymind-financial-digital-twin` at the published P4 commit `3c264b689b1c6ccbba20eead9765f071841636e8`. The submitted patch contained 14 modified and 13 new files, 1,634 added and 16 deleted lines, with an empty index. All ten migrations and both lockfiles matched P4.

The submitted code passed all 16 versioned cases and 24 focused tests. The fixture SHA-256 is `cc9bfb481bd12fbec1c57c926eee53d9af32fa35ce848f03393a5de8d9c23f2a`. Following independent challenges, the focused suite passes 32 tests with disposable PostgreSQL. Run the deterministic suite and 25-run evaluator with Node 22.

```sh
node --test backend/src/tests/simulation.test.js backend/src/tests/simulationAcceptance.test.js
node backend/scripts/simulation-evaluation.mjs
```

| Check | Independent evidence |
| --- | --- |
| Exact reconciliation | Seven days of USD 10.00 income and USD 5.00 spending produce USD 135.00 from USD 100.00. A USD 30.00 purchase closes at USD 105.00, and a USD 15.00 reserve designation preserves USD 135.00. The savings goal first crosses on February 29. 128 generated paths across INR, USD, EUR and JPY verify every daily open, close, net and difference against independent arithmetic. Negative balances and daily JPY ties-to-even remain exact. |
| Purchase and replacements | Same-day salary and rent, estimated income reduction, two sorted purchases, later allocation and the final-day charge reconcile. Fixed and percentage replacements, temporary interruptions, additive costs and overlapping adjustments retain documented scopes. The real journal example combining reduced rent and salary, overdue settlement, a purchase and a contribution closes USD 27.00 below baseline. |
| Snapshot and recurrence | Real PostgreSQL matches independent starting balances in four currencies with transfer cancellation, archived accounts, a reversal and confirmed unassigned legacy activity. P4 daily cash paths agree at seven days, 30 days and next calendar month. A posting commits after snapshot acquisition and appears only on the next request. Complete financial state for two owners is unchanged by comparison. Weekly and month-end anchors, annual and leap days, inclusive ends, paused, ended, archived and already-posted schedules, and one-time overdue settlement are covered. |
| Reserve and runway | A USD 40.00 purchase reduced available modeled spendable cash to negative USD 20.00 on a USD 40.00 earmark, leaving USD 20.00 backed. The submitted engine incorrectly allowed a later USD 30.00 withdrawal. The corrected model keeps the earmark, reports the gap, and skips the withdrawal. A first goal crossing remains visible after a later funded withdrawal. Closing status uses the backed reserve. Missing liquidity keeps the spendable estimate unavailable. |
| Continuation | Grounded 90-day and 12-month requests require confirmation that the explicit daily amounts exclude confirmed scheduled flows. Missing values or confirmation return distinct unavailable reasons before reading financial history. Day 30 is the last P4 day. Day 31 starts assumptions with no gap. A confirmed yearly bill beyond that cutoff is charged once on its own date, alongside the stated non-confirmed daily amount. |
| HTTP and browser | The two HTTP aliases enforce structural limits, trusted owner/session binding, origin and CSRF controls, shared IP and owner quotas across replicas and sanitized errors. Foreign schedule IDs return the same unavailable error as an inaccessible schedule. Oversized and unauthorized requests do not reach feature extraction. Controlled Chromium checks cover grounded and assumption-only paths, keyboard editing and navigation, loading, multiple scenarios, reset, throttling, retry, unavailable, threshold and goal summaries, stale input invalidation, owner replacement and logout. |

## Local performance

Apple Silicon with disposable PostgreSQL 18.6 and a Unix socket. Each HTTP request produced a baseline and three scenarios over 366 rows including the opening day. Two owners had 10,012 and 112 historical rows. HTTP includes admission, authentication, SQL, JSON encoding and transport. Feature time covers snapshot acquisition and extraction. The final phase measures replay and response object construction. Each cell uses ten HTTP samples, five per owner.

| Phase | Submitted reproduction p50 / p95 ms | Corrected focused p50 / p95 ms |
| --- | ---: | ---: |
| HTTP | 46.00 / 394.37 | 53.69 / 94.36 |
| Feature extraction | 13.50 / 384.10 | 9.40 / 77.00 |
| P4 baseline fitting | 0.00 / 0.20 | 0.10 / 0.30 |
| Replay and response object | 3.80 / 8.40 | 4.60 / 9.50 |

The original submission measured HTTP p50/p95 of 98.06/790.17 ms and extraction of 27.10/777.20 ms. An isolated SQL probe reproduced the heavy-owner extraction even with serial samples. The original Prisma history query used nested left joins with 130,156 inner reversal loops and about 290,000 shared buffer hits under fresh table statistics. `EXPLAIN (ANALYZE, BUFFERS)` measured 192.96 ms. The separate unassigned count also spent about 166 ms in the original sampled query timeline. Journal aggregation and the array-based posting and occurrence association query took 0.04 and 0.86 ms in their original plans.

The corrected path retains the canonical reversal filter using a correlated index lookup on the unique posting and reversal keys. History measured 6.72 ms with the same fixture. The unassigned count now checks posting absence directly. The corrected association and journal plans measured 0.89 and 0.04 ms. Five serial and five paired runs per owner measured heavy-owner feature times of 54–80 ms and 53–71 ms after the correction, compared with 364–389 ms and 360–383 ms before it. The small-owner results and isolated plans give no evidence that pool saturation caused this tail. Other local workloads and cold initialization still affect end-to-end samples. These timings do not estimate hosted latency.

There is one repeatable-read snapshot per grounded comparison with a 900 ms connection acquisition budget, 2.2 s SQL statement timeout and 4.5 s transaction budget. Prisma serializes queries on the one transaction connection even when the application starts their promises together. The probe captured 14 statements, including transaction control, when there were no active schedules. Extraction considers up to 196 historical days, 12,000 transactions and 60 schedules, with a 6,000 occurrence cap. Source overflow abstains. The fit runs once after extraction and the per-day loop performs no database queries. No schema or infrastructure change was required.

The pure evaluator repeated the three-scenario 367-row workload 25 times at 4.66 / 9.36 ms p50/p95. It sampled process RSS at 69,763,072 bytes before execution and 113,901,568 bytes at its highest recorded sample, and serialized a 617,558-byte representative response. The focused HTTP fixture client measured 161,120,256 bytes before and 193,478,656 bytes at its largest post-round sample. These are sampled Node process RSS figures, including allocations outside the simulation. They do not measure peak API server or fleet memory.

## Regression and release evidence

The 10-tool Copilot completed 116/116 cases in each controlled and fake mode, with zero authorization violations, successful adversarial cases, prohibited disclosures, fabricated evidence or financial mutations. No live inference was used. P4 matched the accepted dataset, forecast selection, errors, uncertainty bands, cash-flow results and anomaly metrics. It scored 408 forecasts, preserved 39 intentional abstentions and measured 175/297 empirical coverage when an interval was available. [P4 evaluation](ML_EVALUATION.md)

The consolidated verification and production blockers are recorded in the release readiness ledgers. [Release readiness](RELEASE_READINESS.md#independent-p5-local-acceptance)
