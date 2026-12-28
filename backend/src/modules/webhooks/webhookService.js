import { createHmac, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { validateDestination, WebhookError } from './destination.js';
import { deliverWebhook } from './webhookTransport.js';
import { decryptSigningSecret, encryptSigningSecret, newSigningSecret, webhookEncryptionKey } from './webhookSecrets.js';

const prisma = new PrismaClient();
const transactionEvents = ['transaction.created', 'transaction.updated', 'transaction.deleted'];
const alertEvents = ['budget.exceeded', 'goal.completed', 'subscription.upcoming'];
const supportedEvents = new Set([...transactionEvents, ...alertEvents, '*']);
const capacity = 4;
const fanout = 20;

const subscriptionFields = {
  id: true, userId: true, url: true, events: true, isActive: true, encryptedSecret: true,
  createdAt: true, updatedAt: true
};

function publicSubscription({ encryptedSecret, ...row }) {
  return { ...row, status: !encryptedSecret ? 'rotation_required' : (row.isActive ? 'active' : 'disabled') };
}

function subscriptionId(id) {
  const value = Number(id);
  if (!/^[1-9][0-9]*$/.test(String(id)) || !Number.isInteger(value) || value > 2147483647) {
    throw new WebhookError('subscription-id-invalid');
  }
  return value;
}

function validateEvents(events) {
  if (!Array.isArray(events) || events.length === 0 || events.length > supportedEvents.size ||
      !events.every(event => supportedEvents.has(event)) || new Set(events).size !== events.length) {
    throw new WebhookError('event-types-invalid');
  }
}

export function signPayload(body, secret, timestamp) {
  return createHmac('sha256', secret).update(String(timestamp)).update('.').update(body).digest('hex');
}

function eventBody(eventId, eventType, data) {
  let minimized;
  if (transactionEvents.includes(eventType) && Number.isInteger(data?.id) && data.id > 0) {
    minimized = { transactionId: data.id };
  } else if (alertEvents.includes(eventType)) {
    minimized = {};
  } else {
    throw new WebhookError('event-invalid');
  }

  return JSON.stringify({
    eventId, timestamp: new Date().toISOString(), eventType, payloadVersion: '2.0', data: minimized
  });
}

export function createWebhookService({
  database = prisma, resolve, transport = deliverWebhook, logger = console
} = {}) {
  let activeEvents = 0;
  let activeValidation = 0;

  async function checkedUrl(url) {
    if (activeValidation >= capacity) throw new WebhookError('destination-validation-busy', 503);
    activeValidation++;
    try {
      return (await validateDestination(url, { resolve })).url.href;
    } finally {
      activeValidation--;
    }
  }

  async function dispatchEvent(userId, eventType, data) {
    const eventId = randomUUID();
    if (activeEvents >= capacity) {
      logger.warn('webhook_delivery', { eventId, outcome: 'capacity' });
      return;
    }

    activeEvents++;
    try {
      const body = eventBody(eventId, eventType, data);
      const where = { userId, isActive: true, encryptedSecret: { not: null }, events: { hasSome: [eventType, '*'] } };
      const recipients = await database.webhookSubscription.findMany({
        where, select: { id: true }, orderBy: { id: 'asc' }, take: fanout + 1
      });
      if (recipients.length > fanout) logger.warn('webhook_delivery', { eventId, outcome: 'fanout_limit' });
      for (const { id } of recipients.slice(0, fanout)) {
        try {
          const current = await database.webhookSubscription.findFirst({ where: { ...where, id },
            select: { id: true, userId: true, url: true, encryptedSecret: true } });
          if (!current) continue;
          const secret = decryptSigningSecret(current.encryptedSecret, current);
          const timestamp = Math.floor(Date.now() / 1000);
          await transport(current.url, body, {
            'X-MoneyMind-Event-Id': eventId,
            'X-MoneyMind-Timestamp': String(timestamp),
            'X-MoneyMind-Signature-Version': '2',
            'X-MoneyMind-Signature': signPayload(body, secret, timestamp),
            'X-MoneyMind-Attempt': '1'
          }, { resolve });
          logger.info('webhook_delivery', { eventId, outcome: 'delivered' });
        } catch (error) {
          logger.warn('webhook_delivery', { eventId, outcome: error instanceof WebhookError ? error.code : 'failure' });
        }
      }
    } catch {
      logger.warn('webhook_delivery', { eventId, outcome: 'dispatch-failure' });
    } finally {
      activeEvents--;
    }
  }

  async function listSubscriptions(userId) {
    const rows = await database.webhookSubscription.findMany({ where: { userId }, select: subscriptionFields });
    return rows.map(publicSubscription);
  }

  async function createSubscription(userId, { url, events, secret }) {
    if (secret !== undefined) throw new WebhookError('custom-secret-unsupported');
    validateEvents(events);
    const key = webhookEncryptionKey();
    const destination = await checkedUrl(url);
    const signingSecret = newSigningSecret();
    const row = await database.$transaction(async tx => {
      const newRow = await tx.webhookSubscription.create({
        data: { userId, url: destination, events, isActive: false }, select: { id: true, userId: true }
      });
      return tx.webhookSubscription.update({
        where: { id: newRow.id, userId }, select: subscriptionFields,
        data: { encryptedSecret: encryptSigningSecret(signingSecret, newRow, key), isActive: true }
      });
    });
    return { ...publicSubscription(row), secret: signingSecret };
  }

  async function updateSubscription(id, userId, { url, events, isActive, secret }) {
    const where = { id: subscriptionId(id), userId };
    const existing = await database.webhookSubscription.findUnique({ where, select: subscriptionFields });
    if (!existing) return null;
    if (secret !== undefined) throw new WebhookError('custom-secret-unsupported');
    if (events !== undefined) validateEvents(events);
    if (isActive !== undefined && typeof isActive !== 'boolean') throw new WebhookError('enabled-flag-invalid');
    if (isActive && !existing.encryptedSecret) throw new WebhookError('rotation-required', 409);
    const destination = url === undefined && !isActive ? undefined : await checkedUrl(url === undefined ? existing.url : url);
    return updateOwned({ ...where, ...(isActive && url === undefined ? { url: existing.url } : {}) }, {
      ...(destination !== undefined && { url: destination }),
      ...(events !== undefined && { events }),
      ...(isActive !== undefined && { isActive })
    });
  }

  async function updateOwned(where, data) {
    try {
      return publicSubscription(await database.webhookSubscription.update({ where, data, select: subscriptionFields }));
    } catch (error) {
      if (error.code === 'P2025') return null;
      throw error;
    }
  }

  async function rotateSubscription(id, userId) {
    const where = { id: subscriptionId(id), userId };
    const existing = await database.webhookSubscription.findUnique({ where, select: subscriptionFields });
    if (!existing) return null;
    const key = webhookEncryptionKey();
    const url = await checkedUrl(existing.url);
    const secret = newSigningSecret();
    const row = await updateOwned({ ...where, url: existing.url }, {
      url, secret: null, encryptedSecret: encryptSigningSecret(secret, existing, key)
    });
    return row && { ...row, secret };
  }

  async function deleteSubscription(id, userId) {
    const targetId = subscriptionId(id);
    const result = await database.webhookSubscription.deleteMany({ where: { id: targetId, userId } });
    return result.count === 0 ? null : { id: targetId };
  }

  return { listSubscriptions, createSubscription, updateSubscription, deleteSubscription, rotateSubscription, dispatchEvent };
}

export const { listSubscriptions, createSubscription, updateSubscription, deleteSubscription,
  rotateSubscription, dispatchEvent } = createWebhookService();
