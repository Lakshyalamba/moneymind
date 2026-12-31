# Transfer and posting invariants

## Representation and integrity

Each transfer has a stable UUID, owner, positive canonical amount, explicit currency and effective date, and two distinct active account identifiers. The source and destination composite foreign keys share the same owner and denomination. The account-scoped journal view produces exactly one negative movement and one positive movement from that row. There is no independently editable transfer side. A reversal references one original transfer, swaps its accounts, uses the same denomination and amount, and takes effect no earlier than the original date. Original rows are immutable. Journal entries and reversal links remain available to accounts and transfer history.

PostgreSQL enforces kind shape, exact JPY units, controlled opening, composite ownership and denomination, a unique posting per transaction, a unique reversal per original, and amount, date and direction agreement with the original evidence. The service enforces active status, the current UTC posting-date boundary, and transfer funds while holding account locks. Opening creation writes the account and its initial entry in the same transaction. Runtime permissions and an append-only trigger protect journal writes. The shared application role relies on owner-scoped queries for reads. This design uses no per-tenant database role. Direct INSERT privileges support the application transaction. They do not independently enforce the full posting workflow.

An INR 5,000.00 transfer from INR 65,000.00 to INR 7,000.00 changes the two positions to INR 60,000.00 and INR 12,000.00. Combined same-currency assets stay INR 72,000.00. No cash-flow or budget event is created. Transfer reversals also conserve same-currency positions independently of the original transfer date.

## Transaction ordering

At PostgreSQL Read Committed, a write first reserves or checks the idempotency key, then locks all affected account rows in UUID order. Duplicate requests wait for the key reservation and see the committed outcome. All state and funds checks run after acquiring account locks. Assignment additionally locks its transaction row before inspecting or attaching it. Ordinary edit and delete of unassigned transactions use the same transaction row lock. Archiving or reactivating uses the account lock and writes the audit event and status in the same transaction. Reads with several accounting queries use a repeatable-read snapshot.

The service retries only known deadlock or serialization failures with a bounded three-attempt loop. External webhook and categorization effects are outside the write transaction. A test aborts the database transaction after seeing two projected movements and before commit. Neither movement, the transfer event nor its idempotency reservation survives.

## Idempotency

Money-moving requests supply an `Idempotency-Key` of 16–128 allowed ASCII characters. The database key is the authenticated owner, operation and supplied key. A hash of normalized IDs, dates, exact amounts and relevant inputs distinguishes another intent. The reservation, journal write and serialized response commit together. A duplicate returns the original response, including its stable ID, after process restart or response loss. A different intent with the same key returns 409. Financial request keys and their outcome records have no automatic expiry. Retention or privileged deletion requires an explicit policy because deleting keys can permit a duplicate.

The SPA uses the same key when retrying an unchanged, ambiguous request within the same mounted form. It never automatically replays a financial mutation, and changing authentication removes the form and its key. The server binds browser requests to the verified session context before the handler. A request already authorized for the original owner can finish for that owner.

## Scope

The journal records internal movements in MoneyMind. It performs no bank execution or currency conversion. Nonzero archived assets remain in their denomination totals. Recurrence, bulk import, liabilities, and executable financial AI tooling require separate phases.
