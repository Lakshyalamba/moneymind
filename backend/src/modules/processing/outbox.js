import { createHash, randomUUID } from 'node:crypto';
import { assertJob } from './contracts.js';

export const transactionEvents = ['transaction.created', 'transaction.updated', 'transaction.deleted'];
export const alertEvents = ['budget.exceeded', 'goal.completed', 'subscription.upcoming'];

export function jobData(kind, userId, eventId, dedupeKey, payload) {
  const job = { kind, userId, eventId, dedupeKey, payload, payloadVersion: 1 };
  assertJob(job);
  return job;
}

export async function publishEvent(tx, { userId, eventType, transactionId = null, reference }) {
  const transaction = transactionEvents.includes(eventType);
  if (transaction ? !Number.isInteger(transactionId) || transactionId < 1 : !alertEvents.includes(eventType) || transactionId !== null) {
    throw new TypeError('Unsupported outbox event');
  }
  const id = randomUUID();
  const subject = reference ?? transactionId ?? id;
  const dedupeKey = eventType + ':' + createHash('sha256').update(String(subject)).digest('hex');
  const inserted = await tx.outboxEvent.createMany({
    data: [{ id, userId, eventType, transactionId, dedupeKey }], skipDuplicates: true
  });
  if (inserted.count) {
    await tx.durableJob.create({ data: jobData('WEBHOOK_FANOUT', userId, id, 'fanout:' + id + ':0', { after: 0 }) });
  }
  return inserted.count ? id : null;
}

export function eventBody(event) {
  return JSON.stringify({
    eventId: event.id, timestamp: event.occurredAt.toISOString(),
    eventType: event.eventType, payloadVersion: '2.0',
    data: event.transactionId === null ? {} : { transactionId: event.transactionId }
  });
}
