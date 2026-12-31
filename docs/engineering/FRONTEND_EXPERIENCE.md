# P6 premium frontend experience

P6 presents MoneyMind as a personal finance workspace with original branding, calm neutral surfaces and compact financial detail. Its presentation reuses the existing finance, account, recurrence, import, AI and simulation contracts.

## Routing and workflows

| Surface | Local implementation |
| --- | --- |
| Landing, login, signup | Capability-led landing, shared authentication frame, persistent appearance, labelled inputs and password visibility controls. Password and existing Google entry, linking and session recovery remain available. |
| Dashboard | Tracked balances grouped by currency lead the overview. Report period, exact income and expense metrics, charts, recent activity, budgets, goals, health, predictive evidence and calculators remain accessible. Tracked balances cover recorded activity in the account journal. |
| Transactions and entry | Accessible responsive transaction table, exact signed amounts, record status, date-range summary, full-list currency selection, search, review and unassigned filters, pagination, focused editing and explicit reconciliation. |
| Accounts | Opening balances, transfer history and account management remain on the existing ledger. The tracked overview comes before setup forms and keeps archived, unresolved and unassigned evidence visible. |
| Statement imports | Upload and review phases, source reconciliation, separate counters for duplicates and unresolved rows, per-record evidence and explicit confirmation. Preview stays separate from financial posting. |
| Recurring bills, subscriptions and goals | Labelled status and due-date summaries, existing scheduling and processing controls, and a saved-amount edit on goal cards. Budget progress includes remaining amounts and threshold warnings. Health identifies its basis as a recorded INR heuristic. |
| Copilot | Responsive composer, evidence cards and limitations, starter questions, explicit reading feedback, cancellation, retry and rate-limit states. Session-bound conversations and the ten-tool provider contract stay in place. |
| Predictive intelligence | Dashboard anchor for the forecasting workspace, selectable currency and horizon, confirmed and overdue obligations, observed and estimated chart styles, empirical error ranges, model/sufficiency details and unusual activity. |
| Financial Digital Twin | Explicit run and reset, exact input fields, result invalidation feedback, labelled conditional outputs, multiple stroke patterns and exact summaries for shortfalls, reserves and savings goals. |
| Alerts and settings | Alerts are accessible from the shell. Settings brings appearance, preferences and explicit Google linking together. |

The desktop sidebar groups Workspace, Planning and Intelligence. Smaller widths use a keyboard-dismissible native navigation drawer. Existing URLs and session ownership are preserved. Dashboard anchors expose budgets, health and predictive intelligence without exposing new backend routes. Native dialogs give the user a focused editing flow and return focus after dismissal.

## Rollback

P6 is a frontend and documentation change set. Reverting to the accepted P5 frontend restores its visual layout without touching financial rows, migrations, lockfiles, API contracts or security gates. Appearance uses the existing local preference key. P5 can still render its light and dark defaults.

## P7 final validation handoff

### Outcome A — Portfolio-ready locally

- Prepare an accurate README and supported-feature map. Explain the browser-to-API boundary, financial ledger and reporting, deterministic simulator, predictive pipeline, and Copilot provider boundary in architecture diagrams.
- Curate synthetic dashboard, reconciliation, statement review, Copilot, forecasting, comparison and mobile screenshots. Verify reproducible setup and demo against disposable PostgreSQL with controlled providers.
- Document setup, API routes and authentication, security boundaries, financial invariants, evaluations, measured benchmark scope and known limitations. Use verified achievements in résumé bullets.
- Script a short demo. Sign in, show denomination-specific tracked balances, review an import before confirmation, ask Copilot for a sourced amount, and compare two simulator scenarios. Identify the data and provider responses as synthetic or controlled.

### Outcome B — Production release readiness

- Locally investigate the existing CodeQL token-validation path from cookie authentication and API mount to validation on writes. Evaluate security-preserving placement or refactoring, and independently regress missing, invalid and stale browser context plus supported client auth. Keep the scanner and release gate active.
- Obtain owner approval, hosted staging and restricted identities for target database drift and migration adoption, runtime grants, worker and extractor isolation, credential rotation and historical containment. Exercise backups and restore before target adoption.
- Verify deployment, rollback, alerts, logs and escalation on staging with synthetic records. Document retention and recovery for database and worker operations.
- Request separate authorization for any live-provider evaluation. Define provider terms, consent, egress, billing and monitoring in advance.

Outcome A is achievable with the local synthetic environment. Outcome B depends on security verification and approved external systems. P7 remains a handoff.
