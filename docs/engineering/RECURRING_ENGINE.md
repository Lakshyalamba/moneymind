# P1.3 recurring financial engine

## Focused baseline audit

The original `RecurringTransaction` stores amounts in PostgreSQL but carries type, frequency, start, end, next and last-processed dates as text. It has no currency or account identity. The old subscription service converted amounts to JavaScript numbers, used local time and mutable month arithmetic, accepted an arbitrary next date, and could delete schedule evidence. Those choices allow ambiguous dates, month-end drift, missed dates and edits that could reset a mutable deduplication marker. By the accepted P1.2 checkpoint, the posting path deliberately refused due legacy records before making ledger writes. No occurrence identity supported reliable historical replay. Authenticated schedule GET routes were reads. The notification GET routes also remained reads, with explicit notification refresh handling alerts separately. The old schedule forms did not bind an account or verify a currency, and the subscription page withheld costs.

## Decision

Use a typed `RecurringSchedule` and a linked `RecurringOccurrence`. The legacy table remains evidence. Updating it in place would conflate unknown history with verified definitions and invite unsafe backfills. Extending it with one last-processed marker would lose evidence of individual postings and provide no unique occurrence key. A distributed scheduling system is unnecessary for the owner-scoped bounded transaction. P2 can invoke the same owner-scoped service from a trusted worker.

New schedules record owner, asset account, currency, amount, name, description, kind, category, subscription metadata, original start, current anchor, optional end, next due date, status, revision and timestamps. Both income and expenses post through the shared ledger writer. A subscription is an expense schedule. Creation requires the account and currency to agree. The original start, owner, denomination, financial kind and subscription classification stay fixed for a schedule. The API has no recurring transfer or external payment operation.

## Calendar and lifecycle

A financial date is a PostgreSQL DATE and an API string in YYYY-MM-DD form. Due means on or before the current UTC calendar date as captured at invocation. The first occurrence is the explicit start date. End dates are inclusive. Daily and weekly recurrence add exact calendar days from the anchor, with weekly recurrence staying on the anchor weekday. Monthly and yearly recurrence recompute from the anchor for each index and clamp to the shorter target month. A January 31 anchor produces February 28 in 2027, March 31, then April 30. An annual February 29 anchor uses February 28 in non-leap years and returns to February 29 in leap years.

Choose a historical start on a new schedule only when the corresponding activity is known to be unrecorded. The processor retains each scheduled date. Pause retains the next due date and all unposted occurrences. Resume keeps the backlog. End is terminal, preserves all posted evidence, and requires a reason. Ending a backlogged schedule requires affirmative forfeiture of unposted dates. The earliest forfeited due date is retained with the reason. Automatic end after the inclusive last date leaves no forfeited backlog.

An edit supplies the displayed version. Normal edits apply only when the next occurrence is still in the future. To change frequency, supply an explicit new future anchor. The new anchor can replace the unposted future calendar. It cannot regenerate posted dates. The initial start and dated postings remain intact. Changing an account during a backlog is a separate explicit repair operation for an active same-currency account opened by the next due date. Amount, category, date rules and prior postings remain intact during repair. Archived accounts block processing or resumption until reactivation or repair. Recorded expenses can expose a shortfall under the accepted asset ledger policy.

## Legacy activation

Each original record is unresolved while account, currency and prior posting history remain unverified. Unknown frequency, kind or invalid amount is marked unsupported. Ambiguous dates receive a separate reason. Resolution creates a new verified schedule associated with the evidence. It requires explicit currency, account, schedule definition and confirmation that the first eligible date is safe. That date must be after today and any valid prior processing marker. No original text is rewritten. Neither migration nor any GET activates a record or posts activity. The unique legacy link lets concurrent resolutions create at most one schedule. A resolved legacy record still appears as evidence.

## API

Routes below work under `/api` and `/api/v1`. All use owner-scoped authentication. Cookie clients provide the verified browser session context and CSRF for writes. Writes require the owner- and operation-scoped `Idempotency-Key`. List and history requests use a bounded page and limit. Amounts are exact decimal strings and responses distinguish scheduled and processed dates.

| Route | Behavior |
| --- | --- |
| `GET/POST /recurring` | List or create typed schedules |
| `GET/PUT /recurring/{id}` | View or edit future fields with the displayed version |
| `POST /recurring/{id}/pause`, `/resume`, `/end` | Transition with version checks and explicit ending policy |
| `GET /recurring/{id}/occurrences` | Dated posted evidence, canonical transaction and journal references, and reversal status |
| `POST /recurring/process` | Record due activity for one schedule with optional limit, returning outcomes and backlog status |
| `GET /recurring/upcoming` | Read-only preview of at most five dates per listed schedule |
| `GET /recurring/legacy`, `POST /recurring/legacy/{id}/resolve` | Read original records and explicitly create an eligible schedule |
| `GET /recurring/subscription-totals` | Per-currency actual recorded month-to-date, next future bill amounts, monthly estimates and unresolved count |

The Accounts-derived picker filters to the confirmed currency. Both recurring and subscription screens expose status, exact amounts, backlog, preview, history, edits, lifecycle actions and structured failures. Processing records activity inside MoneyMind. UI mutations keep their idempotency key for an unchanged manual retry and retire the form and its key on session replacement.

## Subscription and reporting semantics

Projected future amounts never create financial transactions or ledger balances. The current-month actual subscription total selects canonical expense transactions linked to subscription occurrences and excludes audited reversals. The next-future-bills figure counts one bill per active schedule with an occurrence strictly after the UTC cutoff and within the inclusive end date. An older missed occurrence does not suppress that future bill. Projection computes the first future date directly from the anchor and leaves the backlog cursor intact. The figure covers one upcoming bill per schedule. Monthly equivalents use 365 daily or 52 weekly billing cycles per year, 12 monthly or one yearly cycle, divided by 12 and rounded once per denomination. These estimates describe configured active amounts without implying that bills have been paid. No cross-currency total is returned.

Each committed occurrence creates one canonical transaction with its scheduled date. Existing summaries, budget actuals, financial health, reports and exports therefore count the posting once. The dashboard recognizes typed recurring expense activity alongside its existing heuristics for older records. Advisor context distinguishes expected schedule amounts from posted expenses. Its existing INR reporting guard stays in place. Explicit notification refresh can generate upcoming notices for eligible active schedules. Those notices are reminders and use the existing delivery contract. Financial transaction webhook dispatch happens after database commit and remains best-effort.

## Deployment and P2 handoff

Migration `6_recurring_engine` adds the two typed tables, foreign keys, indexes and occurrence triggers. It makes no legacy row changes and does not modify earlier migrations. The application role needs SELECT, INSERT and UPDATE on the new tables, but no DELETE or DDL. Revoke runtime writes to the old recurring table in the release grants. Retain the additive schema, state and evidence during rollback. Disable the recurring processor and UI if rolling back to code that cannot recognize the journal; avoid enabling any retired legacy writer.

The owner-scoped API is suitable for explicit local calls from authorized clients. There is no all-owner public endpoint. A future trusted P2 worker can enumerate eligible owner/schedule identities with bounded queries, call `processDue` with a stable request key per batch and use the returned cursor/backlog to schedule another bounded batch. Automated scheduling, durable delivery and a deployment retry queue require a future phase. The existing production migration guard remains in force.

## Automatic local processing

The P2.1 worker discovers due schedules using the database's UTC date. It takes the owner from the persisted schedule and revalidates the schedule version, UTC cursor and account under the existing locks. The same posting service serves manual and queued processing. Each automatic batch records up to three due occurrences. Subsequent cursors become eligible for new jobs. Pausing or advancing a schedule can cancel stale work. An archived account yields a visible failure. Reactivation or eligible account repair permits a later discovery without losing the original cursor. Job retries use a worker-specific persisted ledger request keyed to the job ID. Occurrence history remains the financial source of truth. The recurring screen offers an explicit refresh for owner-scoped job status and the recorded history.
