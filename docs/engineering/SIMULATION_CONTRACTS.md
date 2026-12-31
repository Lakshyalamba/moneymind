# Simulation contracts

## Request and authorization

`POST /api/simulations` and `POST /api/v1/simulations` accept the same bounded JSON body. Both use the existing origin, credential transport, session-context and CSRF controls. Authenticated owner identity comes from the session, never from the request body. The two aliases share 30 requests per IP and eight per owner per minute in PostgreSQL. At most four simulations are active per process. The JSON parser rejects bodies beyond 24 KiB, compressed bodies and unexpected encodings. Auth, stale-context, validation, scope, throttling and server failures use bounded errors and exclude raw assumptions and financial rows from logs.

| Field | Contract |
| --- | --- |
| `version` | Optional fixed `simulation-v1`. |
| `currency` | Required. INR, USD, EUR or JPY. Every input and output uses this one denomination. |
| `mode` | Required. `account` or `assumptions`. |
| `asOf` and `horizon` | Valid UTC date at or before today and one of `7d`, `30d`, `next-month`, `90d`, `12m`. Defaults are current UTC date and `30d`. Account mode requires today. Next month includes bridge flows through the end of that month. Long mode spans at most 367 rows including opening day. |
| `manual` | Assumption-only mode requires signed `startingBalance`, nonnegative `dailyIncome` and nonnegative `dailyExpense`. |
| `continuation` | Account mode requires explicit `dailyIncome` and `dailyExpense` beyond the 30-day forecast for 90-day and 12-month requests, and `excludesConfirmed: true`. These daily amounts exclude confirmed income and expenses. The engine adds confirmed flows once at their due dates. |
| `reserves` | Optional `initial` virtual reserve, signed `initialSpendable`, `threshold`, and `goal`. An allocation or goal requires an explicit initial reserve. An explicitly designated reserve and spendable balance cannot exceed the starting tracked balance. |
| `scenarios` | One to three named scenarios with up to eight assumptions per scenario. Names and IDs are bounded. An empty assumption list repeats the baseline. |

Amounts are plain decimal strings with at most 12 integer digits and the selected currency’s fractional precision. JPY has no fractional digits. Excess precision, executable input, unknown keys, invalid dates, duplicate IDs and unsupported horizons are rejected. The endpoint returns the version, currency and dates with either a structured unavailable reason or the shared source and results.

## Assumption semantics

| Type | Effect |
| --- | --- |
| `purchase`, `expense` | A positive amount on a single dated event. A purchase records tracked and, when supplied, spendable values immediately before and after the event. |
| `recurringExpense`, `recurringIncome` | Positive overlays with DAILY, WEEKLY, MONTHLY or YEARLY cadence. Dates use the existing recurrence anchor with inclusive end. A new salary or bill uses an overlay. |
| `incomeChange`, `expenseChange` | A bounded effective interval and explicit `scope: estimated` or `scope: schedule`. The latter requires an owner-authorized schedule ID and compatible future occurrences. Fixed increase, reduction, replacement, signed basis-point change and pause are supported. Aggregate adjustments apply only to positive estimated flow days and leave confirmed schedules alone. A schedule replacement subtracts the original as part of its delta and applies the new amount once. Reductions floor the affected flow at zero. |
| `settleOverdue` | Settles one confirmed, earliest pending item by schedule ID and its actual due date. Applies only on the chosen hypothetical date. Further overdue occurrences and their settlement dates remain unknown. |
| `allocation` | A one-time or monthly transfer into or out of a virtual reserve. A contribution change uses two non-overlapping allocations. One allocation can apply per day. Transfers skip when source funds are insufficient. |

Date-overlapping replacements of the same scheduled or aggregate flow, repeat settlement of the same overdue reference, and same-date reserve transfers are rejected. Additive expenses and purchases can coexist. An assumption that matches no positive estimated flows has zero applications, visible in the effects output. Where the assumed spendable balance is known, its starting difference from tracked balance less designated reserve is held fixed in the comparison. This is an explicit liquidity assumption. There is no assertion about real account liquidity, including archived accounts.

## Accounting and response

For each UTC date, start from the previous tracked close. Apply estimated and confirmed income, scheduled replacements and all nonpurchase expenses, then purchases in stable assumption-ID order, then the reserve allocation. The opening cutoff row has no projected P4 flow because the account journal already includes actual activity through that date. An explicit same-day decision can still be applied to that row. The reserve is part of the tracked balance. A purchase can leave the earmark partly or wholly unfunded without reducing the earmark. Backing is capped at the positive tracked amount after any fixed non-spendable funds implied by starting spendable cash. Without a liquidity input, backing describes tracked coverage only. Withdrawals can use only the backed amount, and both funding gaps and skipped transfers are reported. The simulator records tracked or spendable shortfalls at defined event boundaries. The reserve-threshold report uses assumed spendable cash, or the visibly labelled tracked-balance threshold if liquidity is unknown. A goal date is the first day the backed reserve reaches the goal, including the opening snapshot. It is preserved if a later day falls below the goal. `goalMetAtClose` reports the closing goal position separately. Shortfall and purchase checkpoints describe the daily model’s chosen ordering. They cannot establish the sequence of actual cash availability within a day.

All exact additions use integer minor units with no stepped rounding of the balance. P4 estimates are already rounded to minor units. Basis-point changes to an individual affected flow are rounded once with ties to even. The accounting identity is exact: closing balance equals the opening snapshot plus cumulative income less cumulative expenses. Reserve transfers do not enter those totals. A negative balance is preserved. Every complete scenario includes a daily path, signed effects by assumption, dated purchase evidence, a difference path, counts, minima, reserve and goal outcomes, and a reconciliation flag.

The shared source contains a versioned forecast cutoff, date window, snapshot timestamp when grounded, source quality, model names, and exact starting balance. Schedule summaries list owner-approved future occurrences and separate overdue items. Extended daily estimates and assumption-only flows carry explicit assumption provenance. Unavailable responses distinguish missing history, unreconciled data, missing balances, historical snapshots and capacity. A missing continuation returns `continuation_required`, and a missing or false scope acknowledgment returns `continuation_scope_required` before financial extraction. The system does not infer a forecast or interval from absent evidence.
