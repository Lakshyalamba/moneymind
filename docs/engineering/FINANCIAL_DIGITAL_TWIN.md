# Financial Digital Twin

MoneyMind P5 compares a single baseline with up to three conditional scenarios in the same currency. An authorized current account snapshot supplies the exact tracked balance, owner-scoped schedule occurrences and the accepted P4 non-recurring income and expense models. A pure simulator applies typed assumptions in date order and keeps accounting in integer minor units. There is no provider traffic, forecasting service, scenario persistence, or financial write. Operational admission counters are the only durable state a simulator request can change.

## Account and hypothetical modes

Account mode reads through the existing repeatable-read financial feature service once. It fits the same P4 income and expense models and validates replacements against future owner-scoped occurrences in that snapshot. Historical cutoffs return a structured unavailable result because edited and reconciled records do not have a complete point-in-time history. An unknown tracked balance, relevant unreconciled records, source caps or inadequate P4 history also return explicit reasons. Unassigned activity, pending obligations, archived schedules and unresolved schedules are exposed as partial source quality where a projection can still run.

Assumption-only mode reads no financial rows. The user supplies the signed opening tracked balance and both daily totals, including explicit zeros where appropriate. A user who wants an essential-expense runway can supply essential costs as the hypothetical daily spending baseline, and add dated commitments or an income interruption. The baseline discloses its source. Existing schedules do not appear unless the user recreates the relevant flows as hypothetical assumptions.

The seven-day, 30-day and next-month modes use the accepted P4 date windows. For 90 days or 12 months, account mode requires explicit daily income and expense assumptions for days after the first 30, with confirmation that those amounts exclude confirmed schedules. The accepted recurrence calendar can extend already-confirmed schedules across that horizon. It does not extend the statistical forecast. Every day is labelled as an opening snapshot, a P4 estimate or an assumption. Cash-balance uncertainty and outcome probabilities are unavailable.

## Workspace

The authenticated Simulator shows a baseline and scenario comparison chart, exact closing and minimum balances, first dated shortfalls, reserve backing and funding gaps, a threshold and savings goal, affected schedules, upcoming obligations and overdue items. Editing stays local until an explicit run. Reset and account replacement clear assumptions and results. Failed requests support explicit retry under normal limits. The workspace is intentionally consistent with the existing shell, and uses labelled controls and text summaries alongside the chart.

The same protected route conventions guard both API prefixes. Browser POSTs require CSRF and the current owner context. Before every comparison the server fixes the owner and currency. A request cannot pass owner or account identifiers, arbitrary executable assumptions, or unauthorised schedule references. See the [contract](SIMULATION_CONTRACTS.md) and [verification](SIMULATION_EVALUATION.md).

## Copilot handoff

The ten existing tools and model payloads are byte-identical to the accepted P4 checkpoint. A future typed simulation evidence view can expose a server-owned snapshot, scenario identifier, exact starting balance, estimated end balance, dated shortfall, and observed versus hypothetical provenance. Resolve it against the active owner's session and bind it to the simulation version, currency and date horizon. P5 leaves results ephemeral, so a future integration must either re-run the validated assumptions locally or use a reviewed owner-scoped receipt. Provider input can contain only allowlisted intent and evidence tags with ephemeral IDs. Scenario names, monetary amounts, schedule identifiers, and raw assumptions stay inside the application. Server rendering must label estimates conditional, preserve missing-data states, and prevent autonomous alteration or action.

## Consolidated P6 handoff

P6 starts with the existing routes and a shared visual system. Use the consistent financial grouping found in Copilot Money, planning-oriented dashboards in Monarch Money, and restrained navigation and focus treatment in Linear as general references. Create original MoneyMind typography, components, charts and identity. Use a neutral surface palette with a muted financial accent, accessible status colors, and tabular numerals for amounts.

### Route and workflow inventory

| Route | Existing workflow | P6 treatment |
| --- | --- | --- |
| `/` | Public landing and authentication entry | Carry typography, spacing and buttons into the app. Keep public content lightweight. |
| `/login`, `/signup` | Password and Google entry, validation, session transitions | Shared auth form and error summary, predictable autofocus and clear loading. Preserve session and account-linking behavior. |
| `/dashboard` | Financial overview, period reports, budget editing, financial health, calculators, predictive forecasts and anomalies | Prioritize balance, cash movement and next actions. Give budgets, health and predictive panels clear landmarks and progressive detail. Keep report scope, provenance, uncertainty and alert history legible. |
| `/transactions` | Search, filters, pagination, reporting, reconciliation and editing | Shared financial table, mobile summaries, disclosure for record detail, exact money and reconciliation status beside each amount. |
| `/add-transaction` | Add categorized, dated, currency-scoped income or expense with account assignment | One prominent entry action. Reuse amount, date and account fields, confirmation feedback and focused error summaries. |
| `/accounts` | Account setup, opening balance, activity, transfers, corrections and archive lifecycle | Balance cards with currency and account state. Reuse transaction table and mutation confirmation patterns. |
| `/imports` | Tabular and statement upload, extracted evidence, review, reconciliation and confirmation | Accessible step sequence, error summary, source-evidence drilldown, and pinned action area. Preserve review and confirmation boundaries. |
| `/recurring`, `/subscriptions` | Schedule and subscription lifecycle, upcoming, due or overdue occurrences, backlog processing | Consistent list, timeline and action menus. Distinguish confirmation, pause, end and unresolved activity by visible text and icons. |
| `/goals` | Savings goal creation, progress and deadlines | Use exact progress labels and date formatting, with responsive goal cards. Keep persisted goals distinct from scenario reserves. |
| `/chat` and floating Copilot | Grounded answers, evidence, limits and session-bound conversation | Consistent composer, evidence cards, progress and abstention displays. Keep owner reset, in-flight cancellation and provider data minimization. |
| `/simulator` | Account or hypothetical comparison, explicit execution, dates, reserve backing and constraints | Use reusable scenario forms, financial summaries, differentiated chart patterns and exact textual alternatives. Keep provenance and unmet funding visible. |
| `/notifications` | Alert lists and read status | Share alert row, timestamps, empty states and a clear unread indicator. |
| `/profile` | Profile and account settings, credentials and explicit OAuth linking | Settings sections with understandable status and confirmations. Preserve session revocation and explicit linking. |

### Delivery and acceptance

1. Inventory current spacing, color and controls in the shell and per-feature styles. Define semantic tokens for text, surfaces, borders, accent and status, a consistent type and spacing scale, and light and dark themes with shared focus indicators. Reuse `AppLayout`, the route boundary, exact formatters and request lifecycle hooks. Keep issues such as manually styled simulator/predictive cards and inconsistent auth, reporting and workspace density visible in the before capture.
2. Build a desktop sidebar with destination groups and a visible current-route state. Use mobile navigation for the principal destinations with an accessible menu for the remainder. Add a skip link and main landmark. Preserve browser history, deep links and session-generation remounts. Establish focus on navigation, restore it after overlays, and keep fixed controls clear of keyboard focus and small viewport content.
3. Build shared financial cards, exact-amount inputs, filter bars, status controls, forms, tables and charts. Keep table headers and sort state available to assistive technology. Use expandable mobile rows where appropriate, visible chart units, text summaries and non-color series distinctions. Standardize loading, empty, incomplete, error, throttled and retry views. Preserve user input on recoverable errors and announce meaningful async changes.
4. Apply the system to authentication and the money workflows first, then dashboard planning, Copilot, predictive intelligence and Simulator. Exercise keyboard-only navigation, clear focus order, modal focus return, screen-reader labels and announcements, WCAG 2.2 AA contrast, reduced motion, 320 px reflow and 200% zoom. Re-run owner-switch, exact accounting, import-approval and simulation regressions.
5. Capture before-and-after images of dashboard, transactions, account detail, statement review, chat, simulator and settings at 1440 × 1000 and 390 × 844 in both themes. Check 768 px and 320 px reflow on dense workflows. Use the same synthetic data and representative populated, empty and error states. Include explicit loading, unavailable and stale-owner acceptance evidence alongside images.
