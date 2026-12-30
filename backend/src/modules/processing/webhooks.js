import { Prisma } from '@prisma/client';
import { WebhookError } from '../webhooks/destination.js';
import { decryptSigningSecret } from '../webhooks/webhookSecrets.js';
import { signPayload } from '../webhooks/webhookService.js';
import { deliverWebhook } from '../webhooks/webhookTransport.js';
import { JobFailure } from './contracts.js';
import { eventBody, jobData } from './outbox.js';
import { isCurrentLease } from './queue.js';

const pageSize = 20;
const transient = new Set([
  'destination-dns', 'delivery-connection', 'delivery-connect-timeout',
  'delivery-deadline', 'delivery-response-incomplete'
]);
const knownPermanent = new Set([
  'destination-address', 'destination-url', 'delivery-address-mismatch',
  'delivery-response-too-large', 'payload-too-large',
  'webhook-secret-unavailable', 'webhook-encryption-unavailable'
]);

const eligible = event => Prisma.sql`
  FROM "OutboxEvent" event
  JOIN "WebhookSubscription" subscription ON subscription."userId" = event."userId"
  WHERE event.id = ${event.id}::uuid AND event."userId" = ${event.userId}
    AND subscription."isActive" AND subscription."encryptedSecret" IS NOT NULL
    AND subscription.events && ARRAY[event."eventType"::text, '*'::text]
    AND subscription."deliveryChangedAt" <= event."occurredAt"
`;

async function eventFor(db, job) {
  const event = await db.outboxEvent.findUnique({ where: { id_userId: { id: job.eventId, userId: job.userId } } });
  if (!event || event.payloadVersion !== 2) throw new JobFailure('invalid_event');
  return event;
}

export function fanout(db, job) {
  return db.$transaction(async tx => {
    if (!await isCurrentLease(tx, job, { lock: true })) return { state: 'CANCELLED', code: 'lease_lost' };
    const event = await eventFor(tx, job);
    const candidates = await tx.$queryRaw`
      SELECT subscription.id, subscription."deliveryRevision" ${eligible(event)}
        AND subscription.id > ${job.payload.after}
      ORDER BY subscription.id LIMIT ${pageSize + 1}
    `;
    const page = candidates.slice(0, pageSize);
    const data = page.map(({ id, deliveryRevision }) => jobData('WEBHOOK_DELIVERY', event.userId, event.id,
      'delivery:' + event.id + ':' + id, { subscriptionId: id, revision: deliveryRevision }));
    if (candidates.length > pageSize) {
      const after = page.at(-1).id;
      data.push(jobData('WEBHOOK_FANOUT', event.userId, event.id, 'fanout:' + event.id + ':' + after, { after }));
    }
    if (data.length) await tx.durableJob.createMany({ data, skipDuplicates: true });
    return { count: page.length };
  });
}

function failure(error) {
  if (!(error instanceof WebhookError)) throw error;
  if (error.code === 'delivery-status') {
    const status = error.httpStatus;
    const retry = status === 408 || status === 429 || (status >= 500 && status < 600);
    throw new JobFailure(status === 429 ? 'receiver_rate_limited' : retry ? 'receiver_transient' : 'receiver_rejected',
      { retry, retryAfterMs: error.retryAfterMs });
  }
  if (transient.has(error.code)) throw new JobFailure(error.code.replaceAll('-', '_'), { retry: true });
  throw new JobFailure(knownPermanent.has(error.code) ? error.code.replaceAll('-', '_') : 'webhook_rejected');
}

export async function deliver(db, job, { encryptionKey, transport = deliverWebhook } = {}) {
  const event = await eventFor(db, job);
  const [subscription] = await db.$queryRaw`
    SELECT subscription.id, subscription."userId", subscription.url, subscription."encryptedSecret" ${eligible(event)}
      AND subscription.id = ${job.payload.subscriptionId} AND subscription."deliveryRevision" = ${job.payload.revision}
  `;
  if (!subscription) return { state: 'CANCELLED', code: 'subscription_changed' };
  if (!await isCurrentLease(db, job)) return { state: 'CANCELLED', code: 'lease_lost' };
  try {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const body = eventBody(event);
    const secret = decryptSigningSecret(subscription.encryptedSecret, subscription, encryptionKey);
    await transport(subscription.url, body, {
      'X-MoneyMind-Event': event.eventType,
      'X-MoneyMind-Event-Id': event.id,
      'X-MoneyMind-Delivery-Id': job.id,
      'X-MoneyMind-Attempt': String(job.attempts),
      'X-MoneyMind-Signature-Version': '2',
      'X-MoneyMind-Timestamp': timestamp,
      'X-MoneyMind-Signature': signPayload(body, secret, timestamp)
    });
    return {};
  } catch (error) {
    return failure(error);
  }
}
