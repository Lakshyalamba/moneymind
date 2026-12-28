# MoneyMind

MoneyMind is a personal finance management web application that helps users track their transactions, monitor subscriptions, analyze spending habits, evaluate financial health scores, forecast monthly budgets, and interact with an AI-powered financial advisor.

---

## Technical Stack

- **Frontend**: React, React Router, Recharts, React Icons, Vite
- **Backend**: Node.js, Express, Prisma, persistent browser sessions
- **Database & ORM**: PostgreSQL, Prisma Client
- **AI Integrations**: Google Gemini API (`gemini-2.5-flash-lite`)

---

## Features

1. **Transaction Ledger**: Logs income and expenses, automatically categorizing descriptions and detecting standard deviation anomalies.
2. **Budget Projections**: Configures monthly limits, calculating daily spending rates and projecting end-of-period statuses.
3. **Savings Goals**: Monitors target values and highlights achievement milestones.
4. **Subscription Center**: Lists recurring active payments, monthly totals, and flags upcoming renewals.
5. **Financial Health Index**: Computes a 0-100 grade based on rolling savings and budget behaviors.
6. **AI Advisor**: Serves context-scoped advice directly related to the user's real transactions.

---

## Installation & Setup

### Prerequisites
- Node.js 22 LTS and npm 10.9.8. Run `nvm use` from the root.
- PostgreSQL Database instance

### Installation and local development

Install both projects from their lockfiles with `npm ci`. Use `PRISMA_SKIP_POSTINSTALL_GENERATE=true npm ci` in `backend/` before explicit client generation. From `backend/`, run `npm run build` to generate Prisma Client. Configure `backend/.env` from the example with a dedicated local PostgreSQL database. Start each app with `npm run dev` from its own directory. Open the Vite URL so browser requests use the same-origin `/api` proxy. For hosted routing and session behavior, see [browser authentication](docs/engineering/AUTHENTICATION.md#browser-authentication-p02b). Optional Google sign-in requires the [Google OAuth configuration](docs/engineering/AUTHENTICATION.md#google-oauth-p02c).

Initialize a verified disposable database with the checked-in baseline before starting the backend. See the [migration guide](docs/engineering/DATABASE_MIGRATIONS.md) for the local rehearsal and production approval gate, and the [backend lifecycle guide](backend/README.md) for development and demo data.

---

## Extension Points & Developer Guides

MoneyMind is built to be modular and highly extensible. Contributors can read the following guides to learn how to add custom extensions:

- **[AI Provider Customization](docs/EXTENSIBILITY.md#1-adding-a-custom-ai-provider)**: Learn how to add new LLM suppliers.
- **[Transaction Categorization Mappings](docs/EXTENSIBILITY.md#2-adding-a-transaction-categorizer)**: Add rules or strategies for transaction description categorizers.
- **[Format Importers / Exporters](docs/EXTENSIBILITY.md#4-adding-an-importer-or-exporter)**: Support alternative CSV/JSON file ingestion.
- **[Notification Plugs](docs/NOTIFICATIONS.md)**: Integrate email/SMS warning alerts.
- **[Engineering Gates](docs/engineering/CI_QUALITY_GATES.md)** — Tests, coverage, audits and isolated database checks.
- **[Dependency Baseline](docs/engineering/DEPENDENCIES.md)** — Runtime, artifacts and audit remediation.
- **[Browser Security](docs/engineering/SECURITY_HARDENING.md)** — Calculator restrictions and host headers.
- **[Webhook Pipelines](docs/engineering/WEBHOOK_SECURITY.md)**: Configure destination safety, v2 signatures, and secret rotation.
- **[Theme Customization](docs/THEMES.md)**: Customize Light / Dark styling design tokens.

