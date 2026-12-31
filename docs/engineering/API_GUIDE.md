# MoneyMind API contracts

The demo serves machine-readable OpenAPI 3.0 at `/api/openapi.json` and interactive documentation at `/api/docs`. The same handlers are mounted under `/api/v1`. Both documentation aliases serve the same contract. The specification describes the supported primary surfaces, including browser entry and session endpoints. Current route-level validation governs constraints and optional fields.

## Browser requests

1. From the approved SPA origin, request `GET /api/auth/csrf?intent=entry`. Retain the returned cookie and proof in the active browser.
2. Send `POST /api/login` with JSON email and password, an exact trusted `Origin`, and the proof in `X-CSRF-Token`. Sign-up also requires a name. A browser login sets cookies and returns `X-MoneyMind-Session-Context`.
3. Request `GET /api/auth/csrf` for the current session proof. Use it for browser writes with the current context. Send that context on financial reads and other session-bound requests. A browser session change invalidates the previous context.
4. Use `POST /api/auth/refresh-token` and `POST /api/auth/logout` with the current proof and context. Fetch a fresh proof with the new cookie state after refreshing. Keep credential handling in the browser auth client.

Approved non-browser clients enter with `X-MoneyMind-Client: bearer`, no Origin, browser fetch metadata, or session cookies. They use `Authorization: Bearer <access-token>` on subsequent protected requests. Browser and bearer transports are mutually exclusive. Google OAuth initiation and linking are POSTs that use browser proof. Linking requires an authenticated session, the current context and password confirmation. The GET callback validates the persisted one-time OAuth state, PKCE, and the relevant session binding. [Authentication details](AUTHENTICATION.md)

## Endpoints and examples

Examples omit the headers above. UUIDs, digests and dates are illustrative. When a response includes `items`, use the endpoint’s documented paging parameters.

| Surface | Primary routes | Example contract |
| --- | --- | --- |
| Transactions | `GET /api/transactions`, `GET /api/transactions/summary`, `POST /api/transactions`, `PUT /api/transactions/{id}` | An expense payload can use `{"date":"2025-03-01","amount":"12.30","currency":"INR","type":"expense","category":"Groceries"}`. |
| Accounts | `GET /api/accounts`, `POST /api/accounts`, `GET /api/accounts/{id}/activity` | A list can include `"trackedAssets":[{"currency":"INR","balance":"86674.00"}]`. Opening requires an account type, currency, exact amount, date and idempotency key. |
| Transfers | `POST /api/transfers`, `POST /api/transfers/{id}/reverse` | Use two owner accounts in the same currency and an idempotency key. Read the transfer and its linked account activity. |
| Recurrence | `GET /api/recurring`, `GET /api/recurring/upcoming`, `POST /api/recurring/process` | Schedule mutation uses typed date and frequency fields. Processing is an explicit, bounded operation with a durable request receipt. |
| Extraction and staging | `GET /api/transactions/import/formats`, `POST /api/transactions/import/extract`, `POST /api/transactions/import/batches` | Extraction accepts canonical base64 PDF or CSV, matching MIME and extension, and optional mapping. Direct staging accepts supported CSV or JSON. A preview contains `id`, `revision`, `digest`, and a review summary. |
| Review and confirm | `GET /api/transactions/import/batches/{id}/rows`, `POST …/{id}/review`, `POST …/{id}/confirm`, `GET …/{id}/receipt` | Review sends the current `revision` and `digest` with row decisions. Confirm sends the latest pair and `Idempotency-Key`. Confirmation returns `{result, replayed}`. Retrying with the same key returns the same `result` with `replayed: true`. The receipt endpoint returns the preserved `result`. |
| Copilot | `POST /api/ai/copilot` | `{"question":"Show my financial summary"}` can return `status`, `facts`, `limitations` and `nextSteps`. A supported question can abstain when required evidence is missing. |
| Predictive intelligence | `GET /api/predictive?currency=INR&horizon=7d` | Returns a versioned current snapshot with `ready`, `insufficient_data` or `unavailable`. A ready response supplies expense or cash-flow estimates with source context. |
| Digital Twin | `POST /api/simulations` | `{"currency":"INR","mode":"assumptions","horizon":"7d","manual":{"startingBalance":"25000.00","dailyIncome":"0.00","dailyExpense":"120.00"},"scenarios":[{"name":"Comparison","assumptions":[]}]}` returns a baseline and scenario paths or a structured unavailable state. |

Supported canonical currencies are INR, USD, EUR and JPY. Send exact decimal strings with up to two fractional digits for INR, USD and EUR, and whole units for JPY. Calendar dates use `YYYY-MM-DD`. Keep per-currency totals separate. Budgets and goals use their existing INR semantics. JSON body shape, allowed fields, currency, date, money, size, and owner references are checked at the appropriate boundary. [Financial contract](FINANCIAL_CORE.md)

Expect JSON errors with an `error` or `code` and occasional validated `field`. Typical statuses are `400` for invalid input, `401` for absent or invalid credentials, `403` for browser origin or proof rejection, `404` for an inaccessible or missing owner resource, `409` for conflicting revisions, keys or changed context, `413` for body size, and `422` for unsupported statement content. Shared PostgreSQL quotas return `429` and `Retry-After` when the budget is exhausted. Back off on `503` and use the same idempotency key if retrying a financial operation. [Quota policy](RATE_LIMITING.md)
