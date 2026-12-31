# Contributor architecture

MoneyMind is a React/Vite and Express application backed by PostgreSQL. The [engineering diagrams](engineering/ARCHITECTURE.md) show the current architecture and deployment boundaries.

| Directory | Responsibilities |
| --- | --- |
| `frontend/src/features` | Route and workspace components for accounts, statements, recurring schedules, Copilot, predictions and simulations. |
| `frontend/src/utils` and `frontend/src/components` | Shared API transport and UI, including browser session coordination and generation-aware rendering. |
| `backend/src/index.js` and `backend/src/routes.js` | HTTP bootstrap, middleware order, OpenAPI and both API mounts. |
| `backend/src/modules` | Owner-scoped domain routes and services for finance, processing and intelligence. |
| `backend/src/shared` | Prisma, quotas, browser security, error handling and operations. |
| `backend/prisma` | Versioned PostgreSQL schema and migrations. The optional legacy seed has its own disposable-target guard. |
| `backend/statement-worker` | Offline selectable-text PDF extraction. |
| `backend/scripts` | Disposable migrations and test rehearsals, release artifact checks, local demo and evaluation runners. |

Build, database migration, application startup and fixture loading are independent operations. Extend financial behavior using the existing exact money, typed date, owner scope and idempotency contracts. Preserve the centralized browser boundary for new API routes. [Demo workflow](engineering/DEMO_GUIDE.md) · [API guide](engineering/API_GUIDE.md) · [Financial core](engineering/FINANCIAL_CORE.md)
