# P1.1 financial transaction core

## Representation and denomination

PostgreSQL `NUMERIC(10,2)` and Prisma Decimal retain existing exact values and avoid rewriting historical storage. Integer minor units would also be exact, but would require denomination-aware conversion and migration of every read and write path. The transaction-wide maximum is 99,999,999.99, or 99,999,999 for zero-decimal JPY. INR, USD and EUR have two decimal places. API writes require an explicit uppercase ISO 4217 currency. The new-transaction form initially selects INR and allows the user to change it before saving. Display preferences are local presentation settings. Account currency, reporting-currency conversion, and FX source and effective-time semantics belong to later work.

The API accepts plain positive decimal **strings** with up to eight whole digits and at most the currency’s scale. It rejects JSON numbers, zero, signed inputs, exponents, non-finite values, unsupported denominations, and excess fractional digits, including trailing fractional zeros in JPY inputs. PostgreSQL otherwise coerces values to the column scale before checking constraints, so all supported writers validate before persistence. Native SQL writers with direct database credentials need the same input contract. PostgreSQL stores exact decimals and SQL `SUM(numeric)` feeds exact denomination buckets. [PostgreSQL numeric types](https://www.postgresql.org/docs/15/datatype-numeric.html)

The shared module uses the bundled Decimal implementation with an isolated 80-digit working precision. Add, subtract, compare and sum preserve the accepted decimal inputs exactly. Signed values and zero are permitted for arithmetic results, including net cash flow. Multiplication by integer factors is exact within the working precision and is used for threshold comparison. Percentage divides after multiplying by 100, returns null on zero denominator, and rounds to four fractional digits with round-half-to-even. Explicit presentation rounding uses the same tie policy. No rounding is applied on ordinary transaction writes. Currency serialization is fixed scale. Charts and the legacy anomaly heuristic are approximate and separate from exact totals. [Prisma PostgreSQL type mapping](https://www.prisma.io/docs/orm/v6/overview/databases/postgresql)

## Dates, categories and transaction type

A financial date is a real Gregorian calendar date `YYYY-MM-DD`, from year 0001 through 9999, stored as PostgreSQL `DATE`. The UTC-midnight JavaScript value is an ORM carrier only. There is no inferred event timestamp. Creation and update timestamps keep their existing audit meaning. Summary ranges are inclusive. A missing pair means all-time. Callers choose explicit date ranges for their reporting calendar, independent of browser timezone. Legacy analytics period calculations are outside this slice.

Native writes use `income` or `expense` and a positive magnitude. Existing custom categories stay text. Category length is 1–100 after trimming and notes are optional up to 1,000 characters. Existing merchant rules and automatic categorization are retained. Transaction currency is fixed after posting. Transfers, accounts and posting adjustments are P1.2 work.

## HTTP contract

Both `/api` and `/api/v1` use the same authorized routes. Owner identity comes from the authenticated session.

| Operation | Contract |
| --- | --- |
| `POST /transactions` | Decimal-string amount, explicit currency, type and valid date. Optional category and note. |
| `PUT /transactions/:id` | Partial native update, validated against the existing denomination. Owner-scoped writes reject conflicting modifications. |
| `GET /transactions` | Paginated raw transaction history with exact amounts, actual denomination and reconciliation metadata. Use `review=true` for legacy rows requiring review. |
| `GET /transactions/summary?from=2024-01-01&to=2024-12-31` | Owner-scoped `totals` of `currency`, `income`, `expenses`, `netCashFlow`, and `count`. Top-level `count`, `excludedCount` and `complete` explain coverage. SQL groups by denomination and type, with an owner/date index. The totals and exclusions share one repeatable-read snapshot. |
| `POST /transactions/:id/reconcile` | Owner confirms a currency for a legacy row. See [reconciliation](LEGACY_RECONCILIATION.md). |
| Export | JSON preserves exact amount text, currency and original legacy text. CSV quotes fields and prefixes formula-like text for spreadsheet safety. |
| Import | Preview validates the original amount strings and denomination with row errors. Bulk confirm returns a documented 409 until P1.4 can handle staged review and idempotency. No automatic duplicate decision is made. |

Validation returns a fixed message, a code and, when available, the affected field. Legacy rows remain visible and protected from ordinary update and delete. Exact cash flow is not labeled net worth.

## Downstream compatibility

Budget forecasting, financial health, analytics and AI advice are legacy INR-only estimates. When an owner has unresolved rows or other denominations, read operations that need transaction-based legacy estimates return a structured 409. The guard and reads share a repeatable-read snapshot. Transaction-derived notification generation and notifications listing use the same restriction, preserving old alert rows while avoiding display as current totals. Budget notification thresholds use exact comparisons. Goal management remains a separate legacy projection. Subscription totals and costs in the advisor are withheld until schedule denominations are verified. Recurring posting is paused when an occurrence is due because existing schedules lack verified denomination. Listing and maintenance remain available. Signed, tenant-scoped webhook events stay minimized and carry no money amounts. The dashboard labels its fixed exchange rate as illustrative, independent of reports.

## Verified baseline findings

These references refer to foundation commit `a96c04023ff02998a8a79a9e904cc500eda4f8e9`.

- `backend/prisma/schema.prisma:34` stored amounts exactly but had unrestricted type and date strings and no transaction denomination.
- `backend/src/modules/transactions/transactionsRoutes.js:7` used coercive numeric and date-shape checks. `transactionsService.js:110`, `:166`, `:192`, and `:274` converted amounts to float for serialization, updates, or duplicate checks. CSV/JSON adapters at `CSVImporter.js:40`, `JSONImporter.js:31`, and `JSONExporter.js:10` lost the original decimal representation.
- `backend/src/modules/analytics/analyticsService.js:212` and `:221` loaded multiple periods plus complete history, converted amounts to float, and exposed cumulative cash flow as net worth. The range helper used JavaScript date calculations. `budgets/budgetsService.js:20` and `:30` mixed UTC month slicing, local date calculations and floating-point spending and forecasting. `goals/goalsService.js:13` converted standalone targets to float.
- `backend/src/modules/ai/aiService.js:139` and `:162` derived advisor context from all owner transactions and floating-point totals. `notifications/notificationsService.js:13` calculated budget alerts from unchecked currency. `subscriptions/subscriptionsService.js:5` used local calendar rollover and `:59` bypassed the transaction service when posting.
- `frontend/src/features/transactions/Transactions.jsx:61` summed the visible page and used ₹ for every row. `frontend/src/features/analytics/Dashboard.jsx:87` contained a fixed exchange rate and `:630` displayed a cumulative balance as net worth. `frontend/src/utils/LanguageContext.jsx:14` persisted a presentation preference whose value was used to choose report labels. P1.1 preserves the preference and gives displayed transaction values their own denomination.
