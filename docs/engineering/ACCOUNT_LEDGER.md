# P1.2 multi-account asset ledger

## Decision

Keep the existing transaction table as the canonical source for income and expense reporting. Add an append-only account journal where each event records one financial fact. A transfer has one stored amount and both account identifiers. The database view projects its source debit and destination credit. A position can be reconstructed with exact aggregates and does not depend on a cached balance.

Adding just an account column and two independently stored transfer transactions would mix internal movements into the reporting surface and require additional cross-row constraints for paired edits. A general double-entry chart of accounts would require offset accounts, liability and equity semantics, and a larger reporting and reconciliation change. The selected journal applies double-sided conservation to transfers and tracks asset activity with less scope. It leaves room for typed journal entries from later recurrence, import and AI tools through the same owner, date, currency and idempotency rules. Each current write reserves its request and commits one unit of work. Future batch producers need their own transaction boundary and source identity.

## Accounts and opening position

An account has a UUID, owner, name, type, currency, opening date, lifecycle timestamps and an archive timestamp. Types are checking, savings, cash, digital wallet and other financial asset. Currency and opening date are immutable. Supported denominations are INR, USD, EUR and JPY. Only display name, account type and archive status are editable.

Creation writes one immutable opening event, including a zero opening when appropriate. Opening balances may be zero or positive. The opening date is an explicit UTC financial date. Its amount contributes to tracked assets and is excluded from income, expenses and budgets. Corrections accept the corrected absolute opening amount and a reason. The service records the exact delta dated to the opening date, preserving previous evidence. Reports for earlier dates therefore reflect corrected evidence.

Ordinary recorded expenses and explicit corrections can leave an account with a negative tracked balance. This lets recorded outflows and incomplete historical assignments remain visible. A deficit represents a shortfall in the recorded asset position. Liability accounting and credit facilities are outside this ledger. A new transfer must have sufficient tracked funds on its effective date and every later recorded date through today. This conservative check also covers backdated transfers. A correction or transfer reversal can reveal a shortfall by restoring the recorded history.

Accounts can be archived with a nonzero balance. Archived positions remain included in tracked assets and available in account activity. Archive and reactivation create separate immutable administrative events. They have no balance effect. Both accounts must be active for a transfer or a reversal, and an archived account must be reactivated before any new financial entry.

## Balance and completeness

Balance is the exact signed sum of journal movements through the inclusive requested financial date. The default date is today in UTC. The API returns canonical decimal strings and absolute subtotals for income, expenses and transfer directions, a signed correction subtotal, and the corrected opening balance. Grouped asset balances are separate for each currency and include archived positions. Liabilities are outside the calculation.

The owner-wide completeness object distinguishes assigned activity, eligible unassigned transactions through the selected date, and unresolved records with unknown or relevant dates. A true completeness flag covers recorded MoneyMind activity. It carries no claim of reconciliation to a bank. Opening balances should represent assets at the opening boundary. Assign historical entries from that date forward only when the opening position has not already included those entries.

## Existing reports and evidence

An owner can explicitly assign eligible posted or reconciled records to an active account in the same currency. The service preserves the original transaction, enforces one initial posting per original row and returns that posting on repeat assignment to the same account. Unresolved rows remain outside account reports until successfully reconciled. A future-dated transaction can still exist in the compatibility transaction API. Assignment rejects it until its effective date, using the same rule as new account-linked postings. Conflicting assignment returns a structured conflict. To correct the account, reverse the old posting with a reason and create a replacement on the intended account. Original records and both correction events remain visible.

An account-linked income or expense replaces direct editing with an audited full reversal and, when needed, a replacement transaction. Reversal offsets the same amount on the original date and excludes the voided transaction from canonical reports. It keeps the original row in transaction lists and exports with its posting status. Opening events, transfer events and their reversals are absent from the canonical income and expense table. Consequently they cannot inflate dashboard or advisor cash flow, budget usage, financial health, anomaly selection or notification inputs. Account assignment alone changes ledger coverage without altering existing canonical cash flow. The INR-only guard still applies to unresolved or other-currency transaction facts. Holding a USD account alone does not block an INR transaction report.

Legacy clients can continue recording unassigned transactions, and can use an idempotency key. The account UI also allows explicit unassigned recording. Account-linked records require a key. The original post-commit transaction-created webhook remains limited to a new canonical transaction. Ledger-only events introduce no webhook events or provider calls. Durable webhook delivery is separate P2 work.

## HTTP contracts

Both `/api` and `/api/v1` expose these routes. Browser cookie requests use the verified session context and CSRF for mutations. The existing authorization rules apply to bearer API clients. Every account identifier is resolved within the authenticated owner. All list endpoints use bounded pagination. Request dates are calendar dates; current financial posts cannot be future dated. See the running OpenAPI document for request shapes and responses.

| Route | Contract |
|---|---|
| `GET /accounts`, `GET /accounts/{id}` | Paged accounts, denomination totals, completeness and account details |
| `POST /accounts`, `PATCH /accounts/{id}` | Open an account or update display metadata and archive state |
| `GET /accounts/{id}/balance`, `GET /accounts/{id}/activity` | Inclusive `asOf` balance and bounded activity with optional `from` and `to` |
| `POST /accounts/{id}/opening-corrections` | Append an opening adjustment with a required reason |
| `GET /transfers`, `POST /transfers`, `POST /transfers/{id}/reverse` | History, creation and paired reversal |
| `POST /transactions`, `POST /transactions/{id}/assignment` | Existing transaction creation with optional `accountId` and explicit assignment |
| `POST /account-postings/{id}/reverse` | Full, reasoned correction of an income or expense posting |

## Scheduled postings

The [recurring engine](RECURRING_ENGINE.md) calls the shared transaction and account journal writer inside its own occurrence transaction. A committed occurrence links the canonical transaction and ledger event. Future dates remain projections until processed.

## Migration and deployment

Migration `5_account_ledger` is additive. It introduces account, event and idempotency tables, a signed movement view, and constraints, triggers and indexes. Existing financial history stays in place. It also introduces a composite key on the existing Transaction table to enforce owner consistency on its posting link. Fresh and upgraded databases undergo Prisma drift checks and explicit catalog checks for SQL objects Prisma does not model.

The release role owns migration DDL. The application requires SELECT, INSERT and UPDATE on accounts and request records, SELECT and INSERT on events, and SELECT on the movement view. The runtime role has no journal UPDATE, DELETE or TRUNCATE grant. The append-only trigger protects existing events even if UPDATE or DELETE are later granted by mistake. Direct SQL using the runtime role can still append a structurally valid journal row. Active account, current-date, sufficient-funds, lifecycle and request-key checks require the posting service and its transaction. The role is shared by the backend and carries no per-owner grant. Maintain the application as the only supported ledger writer. Retain the additive schema and ledger records during any application rollback. A pre-ledger reader lacks reversal-aware reporting and a pre-ledger writer cannot manage the account journal. If rolling application code back across this boundary, pause ledger and old transaction writes and suppress reports that could include voided entries until using a compatible reader again. Approve an actual target schema comparison, backups, grants and restore before considering production adoption.

## Statement import postings

[Atomic import](IMPORT_INVARIANTS.md) reserves a durable request and locks its batch and relevant accounts before calling the shared ledger writer. Each selected row becomes one canonical transaction and one owned journal posting in the import transaction. Statement balances are reconciliation evidence. They create no ledger events.
