# MoneyMind AI

MoneyMind is a personal financial intelligence workspace. It joins an exact, owner-scoped account journal with reviewable statement imports, a read-only Copilot, short-horizon cash-flow projections, and what-if simulations.

![MoneyMind dashboard showing synthetic cash flow, balances and financial insights in dark mode](docs/screenshots/dashboard-dark-1440.png)

A transaction list alone cannot explain whether moving money changed spending, how a statement entry was classified, or what an upcoming obligation does to reserves. MoneyMind keeps the source records, recorded balances, forecast evidence, and scenario assumptions visible at the point of use.

| Workspace | What it can do |
| --- | --- |
| Accounts and transactions | Track exact balances by currency, post expenses and income, transfer between tracked accounts, and inspect ledger activity and reversals. |
| Planning | Track budgets, savings goals, recurring obligations and subscriptions. Record due occurrences explicitly. |
| Statement intelligence | Extract supported selectable-text PDFs and bank CSVs, stage supported files, inspect original evidence and duplicate candidates, review decisions, and post a confirmed revision atomically. |
| Copilot | Answer supported questions from ten typed read-only tools. Return structured facts, source context and limitations. Ask for essential information or abstain when evidence is insufficient. |
| Predictive intelligence | Compare simple historical baselines using rolling origins, combine residual cash-flow estimates with known obligations, and flag recent spending patterns for review. |
| Financial Digital Twin | Compare a shared account-based or hypothetical baseline with up to three scenarios. Inspect purchases, income and expense changes, liquidity, reserves and goal dates without posting transactions. |

## How it works

The React and Vite SPA uses a same-origin Express API. Prisma and PostgreSQL store sessions, shared quotas, canonical transactions, the account journal, import revisions and durable jobs. A bounded offline Python and pypdf subprocess extracts selectable PDF text. A separate PostgreSQL-backed worker is available for disposable rehearsals. The default synthetic demo keeps it disabled. [System diagrams](docs/engineering/ARCHITECTURE.md)

- **Financial correctness.** Decimal amounts, currency-specific minor units, UTC calendar dates and typed transaction directions underpin the journal. Same-currency transfers produce two movements without counting as income or expense. Unresolved legacy evidence remains visible. Amounts in different currencies stay separate. [Financial core](docs/engineering/FINANCIAL_CORE.md) · [Account ledger](docs/engineering/ACCOUNT_LEDGER.md)
- **AI Copilot.** The server derives owner identity, selects candidate tools and arguments, and validates every returned fact. The controlled provider orders approved tools and facts. The optional live adapter has a restricted projection and requires explicit approval. [Tool registry](docs/engineering/AI_TOOL_CONTRACTS.md) · [Copilot evaluation](docs/engineering/AI_EVALUATION.md)
- **Predictive intelligence.** The selector compares historical mean, rolling median, weekly seasonal naïve and damped trend on earlier origins. Sparse history can yield abstention. Historical error ranges are empirical. Anomalies are spending-review cues. [Method and evaluation](docs/engineering/ML_EVALUATION.md)
- **Financial Digital Twin.** A single authorized snapshot supplies the grounded baseline. Scenario replay applies explicit assumption overlays. Longer grounded horizons require an explicit continuation. [Simulation contract](docs/engineering/SIMULATION_CONTRACTS.md) · [Evaluation](docs/engineering/SIMULATION_EVALUATION.md)
- **Browser and data security.** Durable sessions, credential rotation, browser session context, exact origins, session-bound CSRF and PostgreSQL-backed quotas protect the API. Import confirmation binds the current revision and an idempotency key to the owner. [Authentication](docs/engineering/AUTHENTICATION.md) · [Import invariants](docs/engineering/IMPORT_INVARIANTS.md)

## Synthetic demo

Use Node.js 22.23.1, npm 10.9.8, Python 3.10+ with venv, and PostgreSQL 16 or 18 tools on the path. Run from a non-root macOS or Linux checkout.

```sh
PRISMA_SKIP_POSTINSTALL_GENERATE=true npm ci --prefix backend
npm ci --prefix frontend
python3 -m venv .venv
.venv/bin/python -m pip install --require-hashes --only-binary=:all: -r backend/statement-worker/requirements.txt
npm run build --prefix backend
npm run build --prefix frontend
.venv/bin/python backend/scripts/demo.py --disposable
```

Open the printed loopback URL and use the run-specific sign-in file. The demo serves the production SPA bundle and starts the API with a restricted role in a newly initialized socket-only database. Setup, migration, sample statement, automatic verification, and cleanup are described in the [demo guide](docs/engineering/DEMO_GUIDE.md).

## Engineering evidence

| Evidence | Accepted or reproduced scope |
| --- | --- |
| Copilot | 116 cases in each of two controlled modes. No observed unauthorized disclosure or mutation in the evaluated corpus. |
| Forecasts | 408 scored synthetic forecasts and 39 abstentions. Empirical range covered 175 of 297 forecasts where a range was available. Anomaly precision 69.57%, recall 100%, F1 82.05% on synthetic labels. |
| Digital Twin | 16 versioned fixtures and 128 generated exact-arithmetic paths, with separate HTTP and owner isolation checks. |
| Extraction | 480 rendered row instances across 30 synthetic statements, representing 240 underlying rows shared between PDF and CSV. |
| Local performance | Matched P5 heavy history SQL improved from 193 ms to 6.7 ms and HTTP p95 from 394 ms to 94 ms. Initial P6 JavaScript gzip fell from 87.8 to 75.6 kB and raw initial CSS from 72.0 to 18.5 kB. |

See the [final validation matrix](docs/engineering/FINAL_VALIDATION.md) for exact test counts, settings, known failures and measurement context. The [API guide](docs/engineering/API_GUIDE.md) complements the built-in `/api/docs` and `/api/openapi.json`.

## Product gallery

| Desktop | Mobile |
| --- | --- |
| [Accounts · light](docs/screenshots/accounts-light-1440.png) | [Dashboard · light](docs/screenshots/dashboard-light-390.png) |
| [Predictive intelligence · dark](docs/screenshots/predictive-dark-1440.png) | [Statement review · light](docs/screenshots/import-review-light-390.png) |
| [Financial Digital Twin · dark](docs/screenshots/simulation-comparison-dark-1440.png) | [Copilot · dark](docs/screenshots/copilot-dark-390.png) |

All seven screenshots use fictional owners and generated records. See the [accessibility review](docs/engineering/UI_ACCESSIBILITY.md) and [design system](docs/engineering/DESIGN_SYSTEM.md) for tested behavior and gaps.

## Project status

MoneyMind was verified locally with disposable PostgreSQL and synthetic records. Forecast and simulation outputs are conditional. Statement adapters cover documented layouts and selectable PDF text. There is no OCR, FX conversion, or live provider evaluation in the portfolio evidence. Budgets and goals retain their INR convention. Hosted staging, operational approval, target database adoption and historical credential containment remain production gates. [Release checklist](docs/engineering/RELEASE_CHECKLIST.md)

[Contributor architecture](docs/ARCHITECTURE.md) · [Engineering progress](docs/engineering/PROGRESS.md) · [Implementation plan](PLANS.md) · [Portfolio and 90-second demo](docs/engineering/PORTFOLIO.md)
