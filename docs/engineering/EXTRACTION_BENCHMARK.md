# Synthetic extraction benchmark

Run `npm run benchmark:statements` from the backend directory after setting `MONEYMIND_STATEMENT_PYTHON` to a Python environment with the pinned wheel. The executable inputs are version-controlled in `backend/src/tests/fixtures/statements/dataset.mjs` and `pdf_fixture.py`. The command generates both formats locally from structured synthetic ground truth and runs the production statement extractor. It reports usable JSON with each fixture’s observed result. There is no live bank data.

The dataset has 30 statements across five adapters, two formats and three splits. Each contains 16 financial rows, totaling 480 row instances. The CSV and PDF renderings intentionally share ground truth within each adapter and split, representing 240 underlying source rows. The training and validation splits were exercised during implementation. The held-out split was first run after the normalization and adapter rules were frozen. It uses separate dates, merchant descriptions, amounts, an explicitly declared MM/DD/YYYY format, multipage PDFs, and both row orders. All splits share the tested column profiles, so results measure supported synthetic layouts rather than real-world bank coverage. Additional challenges cover malformed, scanned, password-protected, active and oversized PDFs, unsupported layouts, and missing or mismatched balances.

## Measurement

Each extracted row is matched once by its unique fixture reference. Precision is matched rows divided by returned rows. Recall uses ground-truth rows as the denominator. Each exact financial field uses all labelled expected rows, including misses. Merchant accuracy uses labelled merchant cases, alongside a separate count of non-merchant rows incorrectly assigned a merchant. An unresolved value never earns credit. Category accuracy uses the labelled category and measures a suggestion, not a confirmed category. Statement reconciliation checks the expected status and exact closing and consecutive running-balance result. Unresolved rate uses returned rows. The incorrectly ready count covers unmatched, duplicate or wrong financial fields with no unresolved warning. Independent contract tests cover ambiguous dates, decimal formats, extraction bounds, and review requirements.

Latency measures from input validation through calculation of the extraction result, including child startup for PDF, with a memory-only stub for owner-category rules. Fixture generation, HTTP transfer and staging database writes are excluded. The run was on the Apple Silicon development host with Python 3.14.7. PDF peak memory is the maximum worker RSS reported by the kernel. CSV runs within the API process and has no comparable isolated RSS metric.

## Original held-out-value results

| Adapter | Format | Matched / returned / expected | Amount | Date | Direction | Currency | Reference | Merchant | Category | Latency |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| SBI | CSV | 16/16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 12/12 | 16/16 | 2 ms |
| SBI | PDF | 16/16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 12/12 | 16/16 | 92 ms |
| HDFC | CSV | 16/16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 12/12 | 16/16 | 2 ms |
| HDFC | PDF | 16/16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 12/12 | 16/16 | 90 ms |
| ICICI | CSV | 16/16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 12/12 | 16/16 | 1 ms |
| ICICI | PDF | 16/16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 12/12 | 16/16 | 88 ms |
| AXIS | CSV | 16/16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 12/12 | 16/16 | 1 ms |
| AXIS | PDF | 16/16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 12/12 | 16/16 | 89 ms |
| Generic | CSV | 16/16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 12/12 | 16/16 | 1 ms |
| Generic | PDF | 16/16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 12/12 | 16/16 | 90 ms |

The held-out set returned and matched all 160 rows. Each exact financial field and category was correct on 160 of 160 rows, and merchant identity was correct on all 120 labelled merchant rows. No non-merchant case was labelled as a merchant. All ten held-out statements matched their closing and running balances. There were zero unresolved fields in the supported held-out rows and zero incorrectly ready financial rows. The training and validation splits each matched all 160 expected rows and ten reconciliations. All seven unsupported-document challenges returned their expected rejection codes. The two valid-but-incomplete reconciliation challenges returned the expected mismatch and insufficient results.

Across all 15 CSV fixtures, observed latency was 1–14 ms with a median of 2 ms.
Across all 15 PDF fixtures, observed latency was 87–96 ms with a median of 90 ms. Peak PDF worker RSS was 38.1 MiB.

These fixtures do not establish compatibility with real statements from a bank, scanned statements, malformed password files, alternate encodings, or layout drift. The same supported-template validation and mandatory financial review remain in use regardless of the benchmark results.

## Independent P1.5 benchmark review

The review reproduced the original 30 fixtures and 480 rendered row instances across three sets of values and five known layouts. PDF and CSV share the same logical rows within each split. The fixture generator therefore represents 240 underlying transactions, including 80 in the held-out-value split. The adapter layouts recur in all splits. The accepted record says the original held-out-value split was first run after freezing the adapter rules. The review verified the generator, but could not independently establish the earlier execution chronology from the uncommitted source. It found no separate unseen-layout split and makes no layout-generalization claim.

Generation labels and expected rows are confined to the harness. The production reader receives only document bytes, source declarations and review mapping. Dates, amounts and the declared closing balance appear in the source as ordinary statement evidence. Source reconciliation checks the calculated result against those declarations and against expected running balances from the fixture, so this is a synthetic consistency check. Each distinct source reference matches at most once. Extra instances are false positives and unreturned expected instances are false negatives. A rejected supported fixture remains in the denominators with zero recall and field scores. The evaluator now reports both end-to-end field accuracy over all labelled rows and conditional accuracy over matched rows, along with erroneous fields on rows marked ready. Conditional and end-to-end scores coincide in this run because all expected rows matched.

| Adapter | Format | Matched / expected | Amount | Date | Direction | Currency | Reference | Merchant | Category | Latency |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| SBI | CSV | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 12/12 | 16/16 | 2 ms |
| SBI | PDF | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 12/12 | 16/16 | 93 ms |
| HDFC | CSV | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 12/12 | 16/16 | 2 ms |
| HDFC | PDF | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 12/12 | 16/16 | 128 ms |
| ICICI | CSV | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 12/12 | 16/16 | 1 ms |
| ICICI | PDF | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 12/12 | 16/16 | 110 ms |
| AXIS | CSV | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 12/12 | 16/16 | 1 ms |
| AXIS | PDF | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 12/12 | 16/16 | 104 ms |
| GENERIC | CSV | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 12/12 | 16/16 | 1 ms |
| GENERIC | PDF | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 16/16 | 12/12 | 16/16 | 98 ms |

In the original-source reproduction and reviewed rerun, each split matched all 160 rows with 100% row precision and recall. Held-out-value results were 160/160 for each exact financial field and category, and 120/120 labelled merchant identities. No unsupported, missing, extra, unresolved or incorrectly ready rows occurred in the supported set. The seven rejection fixtures and both reconciliation fixtures returned their expected outcomes.

A separate 12-case acceptance set was frozen before extraction, with SHA-256 `e0f47a8d8d17b977228f0c25f52b433fbd1feca653f1f0cc821242b08d274204`. Six cases exposed problems in the starting implementation. They covered a reordered heading, conflicting sign and currency evidence, partial PDF evidence, formatted account identifiers, and pre-header transaction-like data. After repairs, the unchanged outcomes passed. All 12 cases are now acceptance regressions. They are separate from the original 480 instances and carry no untouched-evaluation claim after remediation.

Timing was measured on an Apple Silicon arm64 Mac running macOS 27.0.1, Node 22.23.1 and Python 3.14.7. Each run measured 15 CSV and 15 PDF fixtures with 16 rows each. The Node process stayed warm. Every PDF used a fresh interpreter, so startup is included. Original-source timings were CSV 1–12 ms with 2 ms median, PDF 84–491 ms with 90 ms median, and 38.53 MiB peak PDF worker RSS. The reviewed run measured CSV 1–9 ms with 2 ms median, PDF 86–130 ms with 97 ms median, and 38.58 MiB peak worker RSS. The maximum is shown rather than a population-percentile estimate from 15 samples. Kernel high-water RSS is worker-only. HTTP transfer, fixture generation and database operations are excluded.
