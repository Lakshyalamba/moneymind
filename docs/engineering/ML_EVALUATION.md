# Predictive evaluation

Run from the repository root with the pinned Node version.

```sh
node backend/scripts/predictive-evaluation.mjs development
node backend/scripts/predictive-evaluation.mjs evaluation
```

The runner emits JSON with per-currency, per-horizon and per-scenario MAE, RMSE, seasonal MASE, WAPE, interval coverage and width, model selection counts, anomaly confusion counts, and per-scenario missed comparisons. Errors are reported in major units of the stated currency. WAPE is null when the total absolute actual is zero. Scaled error omits cases with a zero seasonal-naive scale and reports its eligible count. No raw error pools multiple currencies.

## Frozen synthetic inputs and scoring

Dataset `predictive-synthetic-v1` has 27 seeded 224-day trajectories across 27 synthetic owners and INR, USD, EUR and JPY. Eight are development and 19 are evaluation trajectories. Configuration SHA-256 `b0021a3116f75aac89ab7d4fd9eb66aac280610417eb27039706dc8957fc8882`. Generator SHA-256 `7e424d04f7680a0b25e99b609ed8f94a47fe4cf389619e2acfce1a76e803478c`. They cover stable spending, both trends, weekday seasonality, monthly bills, irregular income, a level shift, sparse and missing days, benign unusually large purchases, late reconciliation, version corrections, transfers and explicitly injected anomaly groups. The split is self-authored and reproducible, with explicitly visible seeds and labels.

Training stops before the origin. Forecast targets use the following seven or 30 days or the next calendar month. The runner chooses at most nine common UTC origin positions, with 153 evaluated owner-origin pairs. Candidate selection sees only earlier available feature versions. Missing target periods are excluded from error calculations because there is no ground truth. In the final evaluation, 447 eligible owner/horizon forecasts yielded 408 scored predictions, 24 cold-start abstentions and 15 missing-history abstentions. Development scored 144 predictions. Effective backtests use version availability rather than applying today's corrections retrospectively.

## Submitted expense forecasting (protocol 1)

| Currency | Horizon | Sample count | Historical mean MAE | Rolling median MAE | Seasonal naive MAE | Damped trend MAE | Selected MAE | Within error band / available |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| EUR | 30d | 32 | 263.01 | 166.55 | 155.79 | 167.75 | 102.27 | 13/20 |
| EUR | 7d | 36 | 79.85 | 39.96 | 40.47 | 43.70 | 33.20 | 24/32 |
| EUR | next-month | 28 | 294.13 | 203.05 | 192.68 | 272.42 | 136.54 | 11/16 |
| INR | 30d | 32 | 3891.66 | 3167.08 | 4638.24 | 5542.70 | 2141.94 | 12/22 |
| INR | 7d | 36 | 1247.38 | 744.25 | 1141.86 | 1113.88 | 696.95 | 22/34 |
| INR | next-month | 28 | 4365.63 | 3711.69 | 5773.66 | 8490.13 | 2610.68 | 10/18 |
| JPY | 30d | 32 | 21066.94 | 24196.31 | 21118.59 | 22732.53 | 17979.19 | 10/19 |
| JPY | 7d | 36 | 5061.56 | 4894.89 | 4098.53 | 3681.08 | 2289.78 | 20/32 |
| JPY | next-month | 28 | 24545.68 | 27869.07 | 28190.89 | 36268.82 | 24891.39 | 5/15 |
| USD | 30d | 40 | 209.77 | 223.10 | 252.72 | 280.36 | 229.99 | 11/28 |
| USD | 7d | 45 | 44.61 | 40.42 | 47.13 | 39.07 | 25.59 | 29/43 |
| USD | next-month | 35 | 240.55 | 270.40 | 340.14 | 467.04 | 305.70 | 8/23 |

The local selection policy used historical mean 230 times, rolling median 64 times, weekly seasonal naive 63 times and damped trend 51 times. It improved over the historical mean in nine currency/horizon aggregates. The historical mean had lower aggregate error for USD at 30 days and next month, and JPY next month. These are retained failure cases. The selector keeps the simple mean whenever its own earlier validation is underpowered, tied or shows less than 5% improvement. Results do not establish better real-world accuracy than a simple baseline.

The estimated error band was available in 302/408 scored forecasts and contained the observed total in 175/302. The band coverage falls below 60%, with especially weak coverage on some long horizons and in changing regimes. Display it as an empirical error range rather than a calibrated confidence or prediction interval. Report missing bands separately. Daily chart bands use historical errors at matching forecast leads.

## Submitted recurrence-aware cash flow

The cash evaluation uses two monthly-bill trajectories. The comparator estimates income minus a spending forecast that includes recurring activity only through history. The schedule-aware method forecasts the discretionary stream and adds already-known obligations exactly once. MAE is per-currency net-flow error for the selected horizon.

| Currency and horizon | Samples | Without schedule MAE | Recurrence-aware MAE |
| --- | ---: | ---: | ---: |
| EUR/30d | 8 | 32.98 | 18.16 |
| EUR/7d | 9 | 48.39 | 4.29 |
| EUR/next-month | 7 | 116.33 | 113.97 |
| INR/30d | 8 | 663.83 | 434.36 |
| INR/7d | 9 | 1022.00 | 37.78 |
| INR/next-month | 7 | 2672.87 | 2625.27 |

Error remained substantial for some longer horizons. A synthetic benefit from known bill dates does not validate future account balances or correlated cash uncertainty. Disposable PostgreSQL tests also verify that a posted recurrence is absent from the discretionary feature, scheduled flows enter once, and exact tracked balances preserve internal transfers.

## Anomaly evaluation

The evaluation unit is one type (large purchase, category spike, frequency, or weekday spending) per owner-week. Nine of 95 evaluation windows abstained for missing or sparse data, leaving 344 type/window labels. The final matrix has **16 true positives, 7 false positives, 321 true negatives and 0 false negatives**. Precision 69.57%, recall 100%, F1 82.05%, and false-positive rate 2.13%. Only four synthetic windows contain injections. The labels deliberately count normal seasonal payments, one-off legitimate purchases and ordinary level shifts as negative. Recall on these strong injected examples does not generalize to actual account behavior.

The first evaluation pass had 16 TP, 17 FP, 311 TN and 0 FN. The independent development trajectories also exposed repeated purchase flags on normal high-spend weekdays (7 development false positives). We added same-weekday purchase peers when enough category history exists and kept the earlier results. Development false positives fell to two. The evaluation was already visible when this adjustment was made, so the second pass is a recorded rerun with the same labels and is not an untouched estimate.

## Local resource measurements

A focused PostgreSQL 18.6 rehearsal on Apple Silicon used 12 Unix-socket HTTP samples across synthetic owners with 10,000 and 100 visible canonical rows, two concurrent requests at a time. It used 7-day forecasts via HTTP and repeated a 30-day workload for in-process RSS sampling. Auth and PostgreSQL quota checks are included in HTTP times and excluded from the inner phase timers. Each phase is measured independently and percentile totals need not add up.

| Phase | Samples | p50 ms | p95 ms |
| --- | ---: | ---: | ---: |
| HTTP request | 12 | 79.0 | 151.7 |
| Feature extraction | 12 | 51.3 | 125.9 |
| Fit and select | 12 | 0.3 | 6.6 |
| Projection and response assembly | 12 | 1.7 | 12.6 |
| Cold currency request | 3 | 4.6 | 5.8 |

The test process RSS was about 176 MiB before and 246 MiB at the highest sample measured after one of three 10,000-row predictions. RSS includes Node, Prisma and concurrent harness activity. It is neither an allocation delta nor an operating-system high-water mark for a deployment. The development and evaluation runners used about 71 MiB and 79 MiB sampled process RSS. Their observed run times were 75 ms and 167 ms. Timing in the complete concurrent matrix was slower. The read count, concurrency, horizon and database timeouts are explicit; these figures do not provide hosted latency or capacity estimates.

At 10,000 rows, eager-loading two Prisma relations initially exceeded PostgreSQL's stack-depth limit. Extraction now uses the canonical filter for the financial rows and one fixed parameterized query with an ID array to join posting and recurrence associations. The post-fix probe above verifies both owners get only their own exact totals.

## Independent acceptance and corrected forecast alignment

The submitted runner reproduced 153 scored owner-origin pairs, 447 eligible forecasts, 408 scored forecasts, 24 sparse and 15 missing-history abstentions. The original model mix was 230 historical means, 64 rolling medians, 63 seasonal-naive predictions and 51 damped trends. The same 27 trajectories, 224 calendar days, per-currency seeds, evaluation origins and data digests were retained.

The review found a one-day offset: training excluded the incomplete as-of date, while forecast lead zero was displayed as tomorrow. This moved seasonal weekdays, shifted longer forecasts and scored the wrong leads in rolling validation. Protocol 2 now skips the as-of lead consistently in predictions, candidate validation and residual calculation. Each candidate uses the same historic origins, information and effective horizon. For next calendar month, internal weekly origin comparisons replicate that forecast's lead and duration. They do not form a separate calendar-month-seasonality estimator. The correction was motivated by matching known dates on an independent weekday fixture. No currency-specific heuristic or retrospective model promotion was added.

| Currency | Horizon | Scored | Submitted selected MAE | Corrected selected MAE | Historical mean | Rolling median | Seasonal naive | Damped trend | Within corrected range / available |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| EUR | 30d | 32 | 102.27 | 101.20 | 263.01 | 166.55 | 155.26 | 170.11 | 15/20 |
| EUR | 7d | 36 | 33.20 | 33.20 | 79.85 | 39.96 | 40.47 | 44.09 | 25/32 |
| EUR | next-month | 28 | 136.54 | 135.55 | 294.13 | 203.05 | 192.83 | 275.15 | 13/16 |
| INR | 30d | 32 | 2141.94 | 2130.77 | 3891.66 | 3167.08 | 4625.75 | 5654.11 | 12/22 |
| INR | 7d | 36 | 696.95 | 693.82 | 1247.38 | 744.25 | 1141.86 | 1137.33 | 21/33 |
| INR | next-month | 28 | 2610.68 | 2599.44 | 4365.63 | 3711.69 | 5408.45 | 8608.70 | 11/18 |
| JPY | 30d | 32 | 17979.19 | 18034.12 | 21066.94 | 24196.31 | 21070.28 | 23111.75 | 10/19 |
| JPY | 7d | 36 | 2289.78 | 2249.42 | 5061.56 | 4894.89 | 4098.53 | 3761.64 | 20/31 |
| JPY | next-month | 28 | 24891.39 | 21775.07 | 24545.68 | 27869.07 | 25204.11 | 36714.04 | 7/16 |
| USD | 30d | 40 | 229.99 | 230.65 | 209.77 | 223.10 | 253.45 | 285.96 | 8/27 |
| USD | 7d | 45 | 25.59 | 25.50 | 44.61 | 40.42 | 47.13 | 40.29 | 24/40 |
| USD | next-month | 35 | 305.70 | 285.08 | 240.55 | 270.40 | 304.89 | 473.17 | 9/23 |

Protocol 2 used 227 historical means, 61 rolling medians, 70 seasonal-naive predictions and 50 damped trends. The mean remains preferable for the submitted benchmark's USD 30-day and next-month groups. JPY next-month reversed its earlier aggregate comparison. The runtime still picks the mean when earlier evidence fails the 5% selection threshold or does not supply enough comparable origins. Raw errors stay within each currency. Protocol 2 JSON preserves RMSE, WAPE, MASE, per-scenario misses and currency-specific widths.

The corrected error range exists in **297/408** cases and contains **175/297** actuals (58.92%). The submitted range contained 175/302 (57.95%). Eight historical residuals are the minimum, with up to 12 weekly origins. Long horizon residuals overlap and underestimate uncertainty in shifting regimes. Both single-day and horizon bands are lead-corrected and nonnegative for expenses. Amounts use currency minor units. The detector still reports the same 16 TP, 7 FP, 321 TN and 0 FN on the submitted labels. Comparison-range caching in dense categories preserves threshold results while avoiding repeated sorting for each recent purchase.

### Corrected recurrence-aware net-flow comparison

| Currency and horizon | Samples | Without schedule MAE | Recurrence-aware MAE |
| --- | ---: | ---: | ---: |
| EUR/30d | 8 | 32.98 | 18.16 |
| EUR/7d | 9 | 48.39 | 5.40 |
| EUR/next-month | 7 | 44.03 | 33.58 |
| INR/30d | 8 | 663.83 | 434.36 |
| INR/7d | 9 | 955.50 | 46.87 |
| INR/next-month | 7 | 1036.02 | 915.27 |

### Separate challenge set

Run `node backend/scripts/predictive-challenge.mjs`. The checksum-pinned configuration contains 12 independent 184-day histories spanning all four currencies. The initial configuration was extended from 180 to 184 days when a pre-output assertion identified that June's target window ended two days after the available observations. No score had been emitted. The final SHA-256 is `988b0f3af09200581b610dba404ba0ed0268374c9a44a938e8ed21e00e8eec4a`. Missing targets must fail the explicit length check instead of quietly entering the denominator.

Thirty forecasts were scored, with six abstentions for sparse or missing histories. Twenty-eight forecasts matched or beat the historical mean on expense MAE. Twenty of 28 available error ranges covered the target. The interrupted INR history materially underperformed the mean at 30 days and next month, and the unexpected USD income cut led to a seven-day estimate of 11.00 for an actual 2.40. Two weekly fixtures achieved exact weekday alignment. The labeled legitimate purchase was flagged as unusual weekday spending. The injected many-purchase burst triggered frequency and weekday checks and missed the large-purchase and category-spike labels. These failures were retained without parameter tuning. The reported measurements use synthetic labels and known forecast origins.

### Independent resource reproduction

With the corrected code on PostgreSQL 18.6 on Apple Silicon, 12 focused HTTP observations at two concurrent synthetic owners gave p50/p95 of **45.8/128.2 ms**. Feature extraction was **24.6/104.0 ms**, model fitting **0.4/6.0 ms**, and projection **2.3/15.8 ms**. Three cold queries measured **5.6/5.7 ms**. Sampled in-process RSS was approximately **170 to 197 MiB**. A separate 15-sample in-process anomaly probe with a single dense category of 10,000 synthetic purchases measured **6.7/11.4 ms**. The anomaly probe includes neither SQL nor rendering.

In the full concurrent regression suites, 12 HTTP samples on each engine gave p50/p95 of **254.8/423.4 ms** on PostgreSQL 16.15 and **112.5/518.2 ms** on 18.6. The two owners held 10,000 and 100 records. The oversized-history probe returned a structured `source_limit` response when the 12,000-source cap was exceeded. The association query binds a fixed owner, currency and one ID array. The transaction owner/date index and posting/occurrence transaction-ID indexes support these paths. No uncontrolled relation expansion or per-row DB lookups occurred. Older journal rows can still be aggregated server-side under the statement timeout. Measurements are local and include normal runtime noise.
