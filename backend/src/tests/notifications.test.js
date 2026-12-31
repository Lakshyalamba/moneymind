import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { PrismaClient } from '@prisma/client';
import { checkAndGenerateAlerts, fetchNotifications } from '../modules/notifications/notificationsService.js';

test('budget thresholds and duplicate notification prevention use the production service', {
  skip: !process.env.DATABASE_URL
}, async () => {
  const prisma = new PrismaClient();
  let user;
  try {
    user = await prisma.user.create({
      data: { name: 'Notification fixture', email: `notifications-${randomUUID()}@fixture.invalid` }
    });
    const date = new Date().toISOString().slice(0, 10);
    const expected = {};
    for (const [category, amount, threshold] of [
      ['under', 45, 0], ['half', 50, 50], ['warning', 75, 75], ['high', 90, 90], ['reached', 100, 'reached'], ['over', 101, 100]
    ]) {
      const budget = await prisma.budget.create({ data: { userId: user.id, category, limit: 100 } });
      await prisma.transaction.create({ data: { userId: user.id, category, amount, type: 'expense', date, currency: 'INR', kind: 'expense', financialDate: new Date(date) } });
      if (threshold) {
        expected[`budget-${budget.id}-${threshold}`] = threshold === 100 ? 'budget_exceeded' : 'budget_warning';
      }
    }

    await checkAndGenerateAlerts(user.id);
    await checkAndGenerateAlerts(user.id);
    const alerts = await fetchNotifications(user.id);
    assert.equal(alerts.length, Object.keys(expected).length);
    assert.deepEqual(Object.fromEntries(alerts.map(({ refId, type }) => [refId, type])), expected);
  } finally {
    if (user) await prisma.user.delete({ where: { id: user.id } });
    await prisma.$disconnect();
  }
});
