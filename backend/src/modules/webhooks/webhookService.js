import { createHmac } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { validateDestination, WebhookError } from './destination.js';
import { encryptSigningSecret, newSigningSecret, webhookEncryptionKey } from './webhookSecrets.js';

import { transactionEvents, alertEvents } from '../processing/outbox.js';

const prisma = new PrismaClient();
const supportedEvents = new Set([...transactionEvents, ...alertEvents, '*']);
const capacity = 4;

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

export function createWebhookService({ database = prisma, resolve } = {}) {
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

  return { listSubscriptions, createSubscription, updateSubscription, deleteSubscription, rotateSubscription };
}

export const { listSubscriptions, createSubscription, updateSubscription, deleteSubscription,
  rotateSubscription } = createWebhookService();
