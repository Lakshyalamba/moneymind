# P1.1 financial transaction core

## Representation and denomination

PostgreSQL `NUMERIC(10,2)` and Prisma Decimal retain existing exact values and avoid rewriting historical storage. Integer minor units would also be exact, but would require denomination-aware conversion and migration of every read and write path. The transaction-wide maximum is 99,999,999.99, or 99,999,999 for zero-decimal JPY. INR, USD and EUR have two decimal places. API writes require an explicit uppercase ISO 4217 currency. The new-transaction form initially selects INR and allows the user to change it before saving. Display preferences are local presentation settings. Account currency, reporting-currency conversion, and FX source and effective-time semantics belong to later work.

The API accepts plain positive decimal **strings** with up to eight whole digits and at most the currency’s scale. It rejects JSON numbers, zero, signed inputs, exponents, non-finite values, unsupported denominations, and excess fractional digits, including trailing fractional zeros in JPY inputs. PostgreSQL otherwise coerces values to the column scale before checking constraints, so all supported writers validate before persistence. Native SQL writers with direct database credentials need the same input contract. PostgreSQL stores exact decimals and SQL `SUM(numeric)` feeds exact denomination buckets. [PostgreSQL numeric types](https://www.postgresql.org/docs/15/datatype-numeric.html)

The shared module uses the bundled Decimal implementation with an isolated 80-digit working precision. Add, subtract, compare and sum preserve the accepted decimal inputs exactly. Signed values and zero are permitted for arithmetic results, including net cash flow. Multiplication by integer factors is exact within the working precision and is used for threshold comparison. Percentage divides after multiplying by 100, returns null on zero denominator, and rounds to four fractional digits with round-half-to-even. Explicit presentation rounding uses the same tie policy. No rounding is applied on ordinary transaction writes. Currency serialization is fixed scale. Charts and the legacy anomaly heuristic are approximate and separate from exact totals. [Prisma PostgreSQL type mapping](https://www.prisma.io/docs/orm/v6/overview/databases/postgresql)

## Dates, categories and transaction type

A financial date is a real Gregorian calendar date `YYYY-MM-DD`, from year 0001 through 9999, stored as PostgreSQL `DATE`. The UTC-midnight JavaScript value is an ORM carrier only. There is no inferred event timestamp. Creation and update timestamps keep their existing audit meaning. Summary ranges are inclusive. A missing pair means all-time. Callers choose explicit date ranges for their reporting calendar, independent of browser timezone. R1 uses UTC calendar boundaries for the shared analytics, advisor, budget and alert periods. The current month runs through the current UTC day. The advisor compares it with the full previous UTC month.

Native writes use `income` or `expense` and a positive magnitude. Existing custom categories stay text. Category length is 1–100 after trimming and notes are optional up to 1,000 characters. Existing merchant rules and automatic categorization are retained. Transaction currency is fixed after posting. Transfers, accounts and posting adjustments are P1.2 work.

## HTTP contract

Both `/api` and `/api/v1` use the same authorized routes. Owner identity comes from the authenticated session.

| Operation | Contract |
| --- | --- |
| `POST /transactions` | Decimal-string amount, explicit currency, type and valid date. Optional category and note. |
| `PUT /transactions/:id` | Partial native update, validated against the existing denomination. Owner-scoped writes reject conflicting modifications. |
| `GET /transactions` | Paginated raw transaction history with exact amounts, actual denomination and reconciliation metadata. Use `review=true` for legacy rows requiring review. |
| `GET /transactions/summary?from=2024-01-01&to=2024-12-31` | Owner-scoped `totals` of `currency`, `income`, `expenses`, `netCashFlow`, and `count`. Top-level `count`, `excludedCount` and `complete` explain coverage. SQL groups by denomination and validated kind, with an owner/date index. The totals and exclusions share one repeatable-read snapshot. |
| `POST /transactions/:id/reconcile` | Owner confirms a currency for a legacy row. See [reconciliation](LEGACY_RECONCILIATION.md). |
| Export | JSON preserves exact amount text, currency and original legacy text. CSV quotes fields and prefixes formula-like text for spreadsheet safety. |
| Import | Preview validates the original amount strings and denomination with row errors. Bulk confirm returns a documented 409 until P1.4 can handle staged review and idempotency. No automatic duplicate decision is made. |

Validation returns a fixed message, a code and, when available, the affected field. Legacy rows remain visible and protected from ordinary update and delete. Exact cash flow is not labeled net worth.

## Downstream compatibility

Budget forecasting, financial health, analytics and AI advice are INR-only views with exact posted amounts and separately labeled estimates. When an owner has unresolved rows or other denominations, read operations that need transaction-based legacy estimates return a structured 409. The guard and reads share a repeatable-read snapshot. Transaction-derived notification generation and notifications listing use the same restriction, preserving old alert rows while avoiding display as current totals. Budget notification thresholds use exact comparisons. Goal management remains a separate legacy projection. Subscription totals and costs in the advisor are withheld until schedule denominations are verified. Recurring posting is paused when an occurrence is due because existing schedules lack verified denomination. Listing and maintenance remain available. Signed, tenant-scoped webhook events stay minimized and carry no money amounts. The dashboard labels its fixed exchange rate as illustrative, independent of reports.

## P1.1-R1 canonical reporting and audit

The application stored the original type `" Expense "` alongside the validated kind `expense` after a synthetic owner confirmed INR on a 40.00 historical row. The exact summary used the validated kind. The dashboard and advisor independently matched the original type against lowercase `expense`, omitting the reconciled amount. The original readers also interpreted historical date text and summed monetary values as binary floats.

| Consumer | Before income / expenses / net cash flow | After income / expenses / net cash flow |
| --- | --- | --- |
| Exact transaction summary | INR 100.00 / 40.00 / 60.00 | INR 100.00 / 40.00 / 60.00 |
| Dashboard analytics | INR 100.00 / 0.00 / 100.00 | INR 100.00 / 40.00 / 60.00 |
| Advisor context | INR 100.00 / 0.00 / 100.00 | INR 100.00 / 40.00 / 60.00 |

The only eligible rows in the reproduction fall inside the current UTC month. The permanent PostgreSQL regression fails on the old dashboard and advisor output and passes on the canonical report. Confirmation and retry preserve the original type, date, note and amount. Retry leaves the count unchanged.

Authoritative readers use authenticated ownership, confirmed denomination, validated `kind`, normalized `financialDate`, and exact Decimal amounts. The shared predicate in `backend/src/modules/transactions/transactionReports.js:7` establishes eligibility and inclusive periods. The exact summary aggregates in PostgreSQL. INR-only consumers aggregate eligible rows in Decimal for cash flow and expense buckets. Authoritative API amounts are fixed-scale strings. The dashboard's `netSavings` is selected-period net cash flow. Its `netCashFlow` is the all-time difference between recorded income and expenses. Chart coordinates, scores and ratios are derived projections.

The exact summary flags omitted unresolved rows with `complete` and `excludedCount`, while returning eligible per-currency totals. INR-only consumers decline to report if the owner has unresolved or non-INR rows. The structured 409 reports currency, completeness and counts of unresolved and other-denomination rows. Guard and reads share a repeatable-read snapshot. The advisor receives server-computed aggregates with periods and completeness, and its local fallback uses the same amounts. Redaction applies to user text fields and preserves financial values.

Audit classifications are **A** historical evidence or faithful display, **B** authoritative calculation, **C** approximate visualization or heuristic, **D** unsupported legacy functionality, **E** verified correctness defect with its disposition.

| Consumer and source | Classification and disposition |
| --- | --- |
| Transaction summary and owner/date bounds, `backend/src/modules/transactions/transactionReports.js:55–81` | B. SQL `SUM(numeric)` groups by confirmed denomination and validated kind. The owner-wide unresolved count stays conservative for bounded periods. |
| Confirmation and API/export projections, `backend/src/modules/transactions/transactionReports.js:84–108`, `transactionContract.js:47–79`, `transactionsService.js:173–208`, `adapters/CSVExporter.js:3–14`, `adapters/JSONExporter.js:3–14` | A. Original type/date are preserved and exposed as evidence. A confirmed record displays its normalized classification. Exports carry decimal text and currency, with CSV text escaping. The owner-scoped list filters by validated kind (`transactionsService.js:85–110`). |
| Import preview and native form, `backend/src/modules/transactions/transactionsService.js:187–212`, `adapters/CSVImporter.js:41–51`, `adapters/JSONImporter.js:5–14`, `frontend/src/features/transactions/AddTransaction.jsx:50–59` | B/D. Preview validates candidate amount strings, explicit denomination and financial date without posting. Bulk confirmation remains blocked. Form checks assist entry and the server validates the write. |
| Dashboard analytics and breakdowns, `backend/src/modules/analytics/analyticsService.js:191–333` | E/B. Removed raw-type and date comparisons, binary monetary summation, and object-key collisions in category buckets. INR, exact strings and completeness are explicit. Daily and monthly chart coordinates are C and converted after aggregation. |
| Financial health, `backend/src/modules/analytics/analyticsService.js:9–182`, `:335–393` | E/B/C. Corrected classification, date selection and monetary inputs. Health grades and buffer ratios are heuristics. The buffer is measured through the report end. Budget discipline requires a month-start range within one month. Expense stability is unavailable when a positive expense increase has a zero baseline. |
| AI advisor context, `backend/src/modules/ai/aiService.js:26–115`, `aiController.js:13–20`, `providers/FallbackAIProvider.js:6–47` | E/B. Exact deterministic totals and periods replace raw-type filters and float sums. Local fallback consumes those values. Redaction applies to user-authored labels and the question, preserving computed decimal strings. The provider receives aggregates only, with the INR guard applied first. |
| Budget actuals and forecast, `backend/src/modules/budgets/budgetsService.js:10–37`, `transactionReports.js:37–50` | E/B/C. Shared exact category actuals and over-limit comparison. Current month-to-date utilization is independent of the dashboard filter. The projection extrapolates daily spending over the UTC month from day three when eligible spending exists and rounds to cents. Budget configuration keeps its pre-existing INR workflow and numeric write response (`:38–59`). |
| Goal inputs and milestones, `backend/src/modules/goals/goalsService.js:5–62`, `notifications/notificationsService.js:90–119`, `analytics/analyticsService.js:277–283` | B/C. Standalone goal fields have independent inputs. Milestone amount comparisons use Decimal, and reporting displays exact goal amounts with derived progress ratios. E remains on the standalone goals view at `frontend/src/features/goals/Goals.jsx:42–49,188–231`. Its manually configured amounts and totals use floating-point projection, separate from authoritative transaction reporting. |
| Notification budget and anomaly reads, `backend/src/modules/notifications/notificationsService.js:10–54`, `:129–139` | E/B. Uses validated kind, UTC financial dates and shared category totals. Budget thresholds compare exact amounts. Existing notification deduplication and explicit refresh are retained. Anomaly notices display the exact source amount with its validated date. |
| Anomaly classification, `backend/src/modules/transactions/transactionsService.js:49–75`, `analytics/analyticsService.js:395–403` | C/B. The heuristic projects same-currency validated amounts to numbers for a z-score. Reads expose exact money and typed dates for eligible native expenses. |
| Webhook generation, `backend/src/modules/webhooks/webhookService.js:8`, `transactions/transactionsService.js:129–169`, `notifications/providers/InAppProvider.js` | A/B. The event uses owner authorization and minimal IDs rather than classification or monetary arithmetic. The corrected eligibility affects budget notifications upstream; signing and delivery controls are unchanged. |
| Schedules and subscription analysis, `backend/src/modules/subscriptions/subscriptionsService.js:28–38`, `frontend/src/features/subscriptions/Subscriptions.jsx:200–220`, `RecurringTransactions.jsx:240–248` | D/A. Scheduling uses legacy fields, identifies unverified schedule currency and withholds denomination totals. Posting remains blocked. |
| Frontend lists, filters and charts, `frontend/src/features/transactions/Transactions.jsx:42–63`, `:155–166`, `:226–248`, `analytics/Dashboard.jsx:161–199`, `:423–436`, `analytics/widgets/RecentTransactionsWidget.jsx:40–56`, `frontend/src/utils/formatters.js:13–52` | A/B/C. List filters use the backend's validated classification. The UI displays exact amounts and date-only values, with numeric chart projections and explicit reporting errors. Hardcoded converter at `Dashboard.jsx:891` remains illustrative and outside report data. |

### Invariants and rollback

The production-service database tests exercise both noncanonical historical kinds, native transactions, original-value preservation, idempotent confirmation, equivalent date-range equality, exact 0.10 + 0.20, category and budget agreement, scope boundaries, report exclusion counts, denomination separation and owner isolation. HTTP tests exercise both API prefixes and existing security controls. A controlled provider fixture checks exact context and redacted text. The original regression and the additional period cases use independent expected amounts. The independent snapshot regression commits INR and USD inserts and a currency confirmation after the guard read, verifying that the in-flight report keeps its original eligibility, amounts, and exclusion counts.

R1 has no database migration. Deploy its backend and frontend together because exact monetary fields now use strings. A rollback to the original R1 parent reintroduces the reporting discrepancy. Withhold affected analytics and advisor output during such a rollback while keeping authoritative transaction summaries and original evidence available.

### Independent frontend acceptance finding

A late analytics response can replace a newer report without changing the selected filter. The production-built Chrome fixture displayed INR 100.00 income for Current Month, then INR 700.00 from a delayed Previous Month response while Current Month remained selected. The server returned correct amounts for both windows. The frontend response ordering remains a financial correctness blocker. See the [independent gate](RELEASE_READINESS.md#p11-r1-independent-review-gate).

### P1.1-R2 request and zero-value boundaries

Current-period results remain hidden while a different reporting scope loads. A custom report displays its applied dates, and the transaction summary shows its applied range. Reconciliation status, list data, and totals can only render for the active request. On browser session changes, protected state is replaced. The permanent React regression reproduced INR 700.00 overwriting INR 100.00 during a month switch before the fix. Controlled Chrome afterward kept INR 100.00 under Current Month after late successes, incomplete-report responses, and failures. Tests include loading, Strict Mode, unmount, custom ranges, and an old advisor reply arriving after the conversation was cleared.

Budget limits use exact comparisons of posted month-to-date expenses with the configured amount. Below the limit, an eligible warning can still be sent at existing percentage thresholds. At the limit, the in-app notification uses the existing `budget_warning` type and distinct `reached` deduplication key. Above the limit, `exceeded` is true and the existing `budget.exceeded` webhook can be emitted once per exceeded deduplication key. Existing historical alerts and deliveries are retained. A historical false exceedance may already occupy the existing exceeded key. Review candidate records and any receiver-side effects during authorized remediation, with retained audit evidence. The legacy threshold deduplication keys remain per budget rather than per month.

The local advisor distinguishes no activity, positive, balanced and negative recorded net cash flow. Balanced activity returns its exact income, expenses and zero net cash flow for the period. Incomplete and mixed-currency contexts withhold unsupported totals, and the API preserves its structured conflict response. The financial-health explanation uses the exact net cash flow sign and distinguishes a period with no activity. The health score remains a heuristic and its component weights and scoring formula are unchanged.

## P1.2 account compatibility

The [account ledger](ACCOUNT_LEDGER.md) preserves canonical cash-flow semantics for assigned and unassigned income and expenses. Opening positions, internal transfer pairs and their reversals affect account balances only. An audited income or expense reversal retires the original from financial calculations while preserving the original transaction and posting status in history and exports.

## P1.3 recurring financial activity

Each committed [recurring occurrence](RECURRING_ENGINE.md) contributes one dated canonical income or expense. Future and unresolved schedules have no effect on actuals, and audited reversals retain the original posting while removing it from cash flow.

## Verified baseline findings

These references refer to foundation commit `a96c04023ff02998a8a79a9e904cc500eda4f8e9`.

- `backend/prisma/schema.prisma:34` stored amounts exactly but had unrestricted type and date strings and no transaction denomination.
- `backend/src/modules/transactions/transactionsRoutes.js:7` used coercive numeric and date-shape checks. `transactionsService.js:110`, `:166`, `:192`, and `:274` converted amounts to float for serialization, updates, or duplicate checks. CSV/JSON adapters at `CSVImporter.js:40`, `JSONImporter.js:31`, and `JSONExporter.js:10` lost the original decimal representation.
- `backend/src/modules/analytics/analyticsService.js:212` and `:221` loaded multiple periods plus complete history, converted amounts to float, and exposed cumulative cash flow as net worth. The range helper used JavaScript date calculations. `budgets/budgetsService.js:20` and `:30` mixed UTC month slicing, local date calculations and floating-point spending and forecasting. `goals/goalsService.js:13` converted standalone targets to float.
- `backend/src/modules/ai/aiService.js:139` and `:162` derived advisor context from all owner transactions and floating-point totals. `notifications/notificationsService.js:13` calculated budget alerts from unchecked currency. `subscriptions/subscriptionsService.js:5` used local calendar rollover and `:59` bypassed the transaction service when posting.
- `frontend/src/features/transactions/Transactions.jsx:61` summed the visible page and used ₹ for every row. `frontend/src/features/analytics/Dashboard.jsx:87` contained a fixed exchange rate and `:630` displayed a cumulative balance as net worth. `frontend/src/utils/LanguageContext.jsx:14` persisted a presentation preference whose value was used to choose report labels. P1.1 preserves the preference and gives displayed transaction values their own denomination.

## P1.4 statement postings

Only confirmed selected rows join canonical cash flow. The [import contract](IMPORT_PIPELINE.md#financial-mapping-and-review) requires exact amounts and browser-explicit fallback denomination and date mappings. Source reconciliation and selected totals are separate from tracked assets. Reports continue to apply existing currency coverage and reversal rules.
