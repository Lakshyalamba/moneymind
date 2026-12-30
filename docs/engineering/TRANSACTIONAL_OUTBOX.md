# Transactional outbox

`OutboxEvent` is a stable, owner-scoped event ID, event name, payload contract version, optional transaction ID and database-clock occurrence time. An owner-scoped unique deduplication key identifies a logical event. Creating the event and the first fan-out job is one database transaction. No receiver lookup, DNS or outbound HTTP happens inside the financial transaction.

| Event | Commit boundary |
|---|---|
| `transaction.created` | Shared `recordTransaction` call for ordinary creation, accepted recurring occurrence and selected import confirmation |
| `transaction.updated` | Successful edit of an eligible unposted transaction, with a new identity per edit |
| `transaction.deleted` | Successful deletion of an eligible unposted transaction |
| `budget.exceeded` | Newly persisted in-app notification at the accepted exact threshold |
| `goal.completed` | Newly persisted 100% milestone alert |
| `subscription.upcoming` | Newly persisted upcoming notification |

The notification's existing owner/reference uniqueness arbitrates simultaneous creation. The existing accepted request keys and receipt replays share the committed result and create no duplicate logical events. Previews, excluded rows, reconciliation, schedule changes, account assignment and transfers have no new webhook type. The rollout migration does not backfill events. The app role cannot update or delete events. User deletion cascades within this schema if the existing financial and user-deletion policy permits it.

The payload given to receivers is version 2.0. It contains the stable event ID and occurrence timestamp, event name and either the transaction ID or an empty data object. No raw bank evidence or financial descriptions enter the queue. Job IDs are processing correlation identifiers and the event foreign key binds webhook jobs to their owner's event.

A ledger reversal or opening correction is an append-only compensating journal entry. It leaves the original transaction unchanged and has no corresponding v2 webhook type. Transfer creation and reversal are account movements outside the transaction webhook contract. A corrected transaction newly recorded through the normal posting path generates its own creation event. A keyed create or import confirmation uses the stored result after a lost response. Standalone transaction creation still permits the existing keyless request contract, and an intentional repeat of a keyless create or edit is a separate operation.
