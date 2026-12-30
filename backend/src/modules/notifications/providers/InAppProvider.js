import { PrismaClient } from '@prisma/client';
import NotificationProvider from './NotificationProvider.js';
import { publishEvent } from '../../processing/outbox.js';

const prisma = new PrismaClient();

function webhookType(type, refId) {
  if (type === 'budget_exceeded') return 'budget.exceeded';
  if (type === 'goal_milestone' && refId?.endsWith('-100')) return 'goal.completed';
  if (type === 'upcoming_subscription') return 'subscription.upcoming';
  return null;
}

export class InAppProvider extends NotificationProvider {
  constructor(db = prisma) {
    super('in-app');
    this.db = db;
  }

  async send({ userId, type, title, message, refId }) {
    try {
      await this.db.$transaction(async tx => {
        const inserted = await tx.notification.createMany({
          data: [{ userId, type, title, message, refId, isRead: false }], skipDuplicates: true
        });
        const eventType = webhookType(type, refId);
        if (inserted.count && eventType) await publishEvent(tx, { userId, eventType, reference: refId });
      });
      return true;
    } catch {
      console.error('[InAppProvider] Failed to create in-app notification');
      return false;
    }
  }
}

export default InAppProvider;
