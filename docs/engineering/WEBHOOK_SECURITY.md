# P0.3 webhook security

## Verified preflight at f467044

Authenticated users registered subscriptions under their own user ID. Reads, CRUD lookups, and dispatch were tenant-filtered. URL validation only checked presence on create and accepted URL updates without a destination policy. The delivery used regular fetch without DNS validation or connection pinning, with default redirect behavior and no explicit DNS, connect, request or response budget. In-memory retries ran up to three times per recipient without a process-wide cap. Deployment proxy and egress settings were unverified. See [old delivery and CRUD](../../backend/src/modules/webhooks/webhookService.js) at f467044, lines 22–54, 62–93 and 97–145, and [controller](../../backend/src/modules/webhooks/webhookController.js) at lines 13–34.

The subscription stored plaintext secrets, accepted custom values and returned entire subscription rows. Failure logs contained destination URLs and raw error messages. Transaction events sent entire transaction objects, including notes, and alert events included messages with financial details. See [schema](../../backend/prisma/schema.prisma) at lines 129–141, [transaction producers](../../backend/src/modules/transactions/transactionsService.js) at lines 156–226, and [alert producer](../../backend/src/modules/notifications/providers/InAppProvider.js) at lines 29–51. Budget GET invoked alert generation in its controller at line 11, and notification GET called the same generator at line 149 of notificationsService. The in-app provider could persist alerts and dispatch webhooks on both paths.

## Destination and connection policy

A single validator serves create, destination updates, activation, rotation and delivery. It accepts absolute HTTPS with port 443, DNS hostnames and up to 2,048 canonical bytes. Standard URL parsing canonicalizes internationalized names to ASCII. Literal IP hosts, ambiguous authority forms, userinfo, whitespace, control characters, fragments and local DNS suffixes are rejected. Paths and query strings are allowed and must not be logged.

Node's DNS Resolver obtains A and AAAA records. A missing record type can be accepted when the other returns valid answers. Other failures, empty answers, more than 32 answers, and mixed permitted/prohibited addresses fail closed. Address parsing and ranges use the already locked ipaddr.js version as an explicit direct dependency. IPv4-mapped IPv6 is normalized to IPv4 before classification. The policy conservatively excludes IANA special-purpose blocks, IPv4 benchmark and documentation ranges, and IPv6 outside global unicast, including supplemental exclusions documented in the implementation. [OWASP SSRF prevention](https://github.com/OWASP/CheatSheetSeries/blob/master/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.md), [IANA IPv4 registry](https://www.iana.org/assignments/iana-ipv4-special-registry), [IANA IPv6 registry](https://www.iana.org/assignments/iana-ipv6-special-registry)

Delivery re-resolves and validates every address for each attempt, then opens exactly one direct TLS socket to the chosen literal. It uses the URL hostname for HTTP Host, SNI and TLS hostname verification, with certificate verification enabled and TLS 1.2 minimum. The socket is released to the HTTP client only after TLS authorization and a matching normalized remote address. There is no second DNS lookup, proxy agent, automatic redirect, alternate-address retry, or pooled socket reuse. Environmental HTTPS proxies cannot replace the custom direct socket.

Deploy with controlled DNS and explicit network-layer egress rules denying internal and metadata destinations. Address classification cannot prove routing intent or prevent the hosting network from routing a public address internally. No public receiver, cloud metadata service or private destination was contacted in verification.

## Limits and failure behavior

Connection establishment has a two-second budget. Total work has a five-second DNS-plus-HTTP deadline. Requests are capped at 16 KiB, response headers and response bodies at 8 KiB each. Responses are discarded without buffering. Redirects, non-success status, excess data, incomplete responses and timeouts fail and release the request, socket and agent. Registration DNS uses a separately bounded validation pool and deadline.

Best-effort delivery runs after domain writes and is not awaited by financial producers. Up to four event dispatches are active per process, one socket per event at a time, capped at 20 recipients. Saturation drops events; there is no pending delivery queue or retry in this phase. Logs record generated event IDs and fixed outcomes. They omit URLs, response bodies, signatures, secrets and financial data. Durable outbox, concurrency across replicas, delivery history, retry and dead-letter scheduling remain P2 work.

## Secrets and ownership

Set a separately generated 32-byte hex WEBHOOK_ENCRYPTION_KEY in production, distinct from AUTH_ACCESS_TOKEN_KEY. Production bootstrap rejects missing, invalid or reused key configuration. The key is required when minting, rotating or decrypting a secret. Store it in the deployment secret manager outside PostgreSQL and backups. AES-256-GCM uses a fresh 96-bit nonce per write. The envelope includes version, key identifier, nonce, tag and ciphertext, with destination ownership bound by subscription ID and user ID as authenticated data.

Creation and authenticated POST /webhooks/:id/rotate reveal the new random 256-bit secret once in a no-store response. Ordinary reads and updates omit both legacy plaintext and ciphertext. Caller-supplied secrets are rejected. There is no test-delivery endpoint. Both API prefixes use authenticated request ownership and the existing browser CSRF and origin guards. Lookup and mutations include the owner predicate. The event dispatcher rechecks recipient ownership, enabled state and subscription event settings before sending. An already-started delivery can finish after rotation or deletion.

An additive migration preserves old subscriptions and makes the old plaintext field nullable. Legacy rows are quarantined from delivery without deleting subscriptions or changing their existing enabled preference. The owner can fix an unsafe URL without activating delivery, then explicitly rotate. Rotation revalidates the destination, writes a newly encrypted key and clears old plaintext in one update. Plan recipient cutover before rotation; disable delivery during cutover if needed. Successful reissue qualifies the subscription for v2 delivery subject to its enabled preference. No bulk production conversion runs automatically. Schedule rotation or approved disposal of remaining plaintext and retire the old field in a separately reviewed migration. The rehearsal rotated a synthetic legacy row only.

The key is not present in a database backup. Keep it separately recoverable with equivalent access controls. A lost key requires reissuing affected secrets. Changing the configured key without coordinated reissue makes earlier ciphertext unavailable for delivery. A compatible rollback retains pinning and encryption or disables delivery, rather than restoring the plaintext/unrestricted dispatcher.

## Event and signature v2

The envelope retains eventId, timestamp and eventType and sets payloadVersion to 2.0. transaction.created, transaction.updated and transaction.deleted each carry only a transactionId for receiver correlation. budget.exceeded, goal.completed and subscription.upcoming carry an empty data object. No notes, merchant text, amounts, balances, profile data, financial history or notification messages are sent.

X-MoneyMind-Signature-Version is 2. X-MoneyMind-Timestamp is the integer Unix seconds at delivery. X-MoneyMind-Event-Id duplicates the signed body eventId. X-MoneyMind-Signature is lowercase hex HMAC-SHA256 over the literal delivery timestamp, a period, then the exact transmitted UTF-8 bytes. The signing key is the issued hex string used as text. This replaces the v1 body-only signature. Configure the upgraded receiver and rotate before enabling delivery. No v1 fallback is sent.

Synthetic Node receiver example using the exact raw request buffer and a receiver-owned deduplication store:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

async function accept(headers, raw, secret, replayStore) {
  const stamp = headers['x-moneymind-timestamp'];
  const sig = headers['x-moneymind-signature'];
  if (headers['x-moneymind-signature-version'] !== '2' ||
      typeof stamp !== 'string' || !/^\d{10}$/.test(stamp) ||
      typeof sig !== 'string' || !/^[a-f0-9]{64}$/.test(sig) ||
      Math.abs(Date.now() / 1000 - Number(stamp)) > 300) return false;
  const expected = createHmac('sha256', secret).update(stamp + '.').update(raw).digest();
  if (!timingSafeEqual(expected, Buffer.from(sig, 'hex'))) return false;
  let event;
  try { event = JSON.parse(raw); } catch { return false; }
  if (event?.payloadVersion !== '2.0' ||
      typeof event.eventId !== 'string' ||
      event.eventId !== headers['x-moneymind-event-id']) return false;
  return replayStore.claim(event.eventId);
}
```

The receiver must atomically deduplicate accepted event IDs and keep the replay cache at least through its acceptance window. Coordinate that claim with durable processing or idempotent handling. MoneyMind cannot enforce receiver replay prevention.

## Read-side containment

Budget and notification GETs, including both API prefixes and sidebar polling, no longer generate alerts. The Notifications page's **Check for alerts** control explicitly invokes authenticated POST /notifications/refresh, which is subject to browser CSRF protection. Previously created alerts remain visible. Users now request new evaluations explicitly. Turn time-based generation back into automatic behavior only when the scheduled worker is implemented. Transaction notifications remain best-effort after writes.

## Verified scope

`env -i PATH="$PATH" python3 scripts/migration-rehearsal.py --disposable` completed with 66 tests passed, zero failed, and zero skipped. Test-only resolver and socket fixtures exercised public/special-address policy, mixed answers, rebinding protection, exact-body signatures, redirects and resource bounds. HTTP integration used a socket-only local API with a mock transport that blocked every external attempt.

On the upgrade rehearsal the existing user, financial, and subscription rows were unchanged before the separate rotation. Both subscription rows remained after rotation. User 1 retained 2500.15 income and 842.36 expense, and user 2 retained 1900.40 income and 89.21 expense. Post-rotation restore matched exact totals and metadata and recovered the encrypted secret only with the correct separate key. The 0.040-second backup and 0.037-second restore were measured on a tiny synthetic fixture. They are not production recovery estimates. Hosted egress configuration, a real public TLS receiver and production key recovery remain unverified.
