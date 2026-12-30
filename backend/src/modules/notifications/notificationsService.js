import { reportExpensesByCategory } from '../transactions/reportingQueries.js';
import { prisma } from '../../shared/database/client.js';
import { compare, percentage, serializeAmount } from '../../shared/finance/money.js';
import { calendarDate } from '../../shared/finance/calendar.js';
import { readLegacyINR } from '../../shared/finance/legacyReports.js';
import { formatDate, monthToDate, shiftDays } from '../../shared/utils/date.js';
import { budgetCategory, reportingWhere } from '../transactions/transactionReports.js';
import notificationRegistry from './providers/Registry.js';


export const checkAndGenerateAlerts = async (userId) => {
  const today = new Date();
  const period = monthToDate(today);
  const [totals, anomalies, budgets] = await readLegacyINR(prisma, userId, db => Promise.all([
    reportExpensesByCategory(db, userId, period),
    db.transaction.findMany({ where: { ...reportingWhere(userId, undefined, 'INR'), kind: 'expense', isAnomaly: true, legacy: false },
      orderBy: [{ financialDate: 'desc' }, { id: 'desc' }], take: 100 }),
    db.budget.findMany({ where: { userId } })
  ]));
  try {

    // 1. Budgets Alerts
    for (const b of budgets) {
      const spent = totals.get(budgetCategory(b));
      if (!spent) continue;
      const limit = b.limit;
      if (limit.lte(0)) continue;
      const percentageUsed = percentage(spent, limit);

      let type = 'budget_warning';
      let title = '';
      let message = '';
      let threshold = 0;

      const limitComparison = compare(spent, limit);
      if (limitComparison > 0) {
        type = 'budget_exceeded';
        title = `Budget Exceeded: ${b.category}`;
        message = `You spent ₹${serializeAmount(spent, 'INR')} exceeding your budget limit of ₹${serializeAmount(limit, 'INR')}.`;
        threshold = 100;
      } else if (limitComparison === 0) {
        title = `Budget Limit Reached: ${b.category}`;
        message = `You reached your ₹${serializeAmount(limit, 'INR')} budget limit for ${b.category}.`;
        threshold = 'reached';
      } else if (compare(spent.times(100), limit.times(90)) >= 0) {
        title = `High Alert: ${b.category} Budget`;
        message = `You have used ${percentageUsed}% of your ₹${serializeAmount(limit, 'INR')} budget limit.`;
        threshold = 90;
      } else if (compare(spent.times(100), limit.times(75)) >= 0) {
        title = `Warning: ${b.category} Budget`;
        message = `You have used ${percentageUsed}% of your ₹${serializeAmount(limit, 'INR')} budget limit.`;
        threshold = 75;
      } else if (compare(spent.times(100), limit.times(50)) >= 0) {
        title = `Info: ${b.category} Budget`;
        message = `You have used ${percentageUsed}% of your ₹${serializeAmount(limit, 'INR')} budget limit.`;
        threshold = 50;
      }

      if (threshold) {
        const refId = `budget-${b.id}-${threshold}`;
        await notificationRegistry.dispatch({
          userId,
          type,
          title,
          message,
          refId
        });
      }
    }

    // 2. Upcoming Recurring & Subscription Alerts
    const dueToday = calendarDate(formatDate(today));
    const recurring = await prisma.recurringSchedule.findMany({
      where: {
        userId,
        status: 'ACTIVE', account: { archivedAt: null },
        nextDue: { gte: dueToday, lte: shiftDays(dueToday, 3) }
      }
    });

    for (const item of recurring) {
      const type = item.subscription ? 'upcoming_subscription' : 'upcoming_recurring';
      const title = item.subscription ? 'Upcoming Subscription Renewal' : 'Upcoming Scheduled Bill';
      const message = `Your ${item.subscription ? 'subscription' : 'scheduled bill'} for ${item.name} of ${item.currency} ${serializeAmount(item.amount, item.currency)} is due on ${formatDate(item.nextDue)}.`;
      const refId = `recurring-${item.id}-${formatDate(item.nextDue)}`;

      await notificationRegistry.dispatch({
        userId,
        type,
        title,
        message,
        refId
      });
    }

    // 3. Goal Milestones
    const goals = await prisma.goal.findMany({ where: { userId } });
    for (const g of goals) {
      const target = g.targetAmount;
      const current = g.currentAmount;
      if (target.lte(0)) continue;
      const progress = percentage(current, target);

      let title = '';
      let message = '';
      let milestone = 0;

      if (compare(current.times(100), target.times(100)) >= 0) {
        title = `Goal Achieved: ${g.title}`;
        message = `Congratulations! You have reached 100% of your ₹${serializeAmount(target, 'INR')} target for ${g.title}!`;
        milestone = 100;
      } else if (compare(current.times(100), target.times(90)) >= 0) {
        title = `Almost There: ${g.title}`;
        message = `You have reached ${progress}% of your ₹${serializeAmount(target, 'INR')} target for ${g.title}.`;
        milestone = 90;
      } else if (compare(current.times(100), target.times(50)) >= 0) {
        title = `Halfway Milestone: ${g.title}`;
        message = `You have reached ${progress}% of your ₹${serializeAmount(target, 'INR')} target for ${g.title}.`;
        milestone = 50;
      }

      if (milestone > 0) {
        const refId = `goal-${g.id}-${milestone}`;
        await notificationRegistry.dispatch({
          userId,
          type: 'goal_milestone',
          title,
          message,
          refId
        });
      }
    }

    // 4. Unusual Spending Alerts
    for (const tx of anomalies) {
      const refId = `anomaly-${tx.id}`;
      await notificationRegistry.dispatch({
        userId,
        type: 'unusual_spending',
        title: 'Unusual Spending Detected',
        message: `Unusual spend of ₹${serializeAmount(tx.amount, 'INR')} in category ${tx.category} on ${formatDate(tx.financialDate)}. ${tx.anomalyReason}`,
        refId
      });
    }

  } catch (err) {
    console.error('Error generating alerts:', err.message);
  }
};

export const fetchNotifications = async (userId) => {
  return readLegacyINR(prisma, userId, db => db.notification.findMany({
    where: { userId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100
  }));
};

export const markAsRead = async (notificationId, userId) => {
  return prisma.notification.update({
    where: { id: parseInt(notificationId), userId },
    data: { isRead: true }
  });
};

export const markAllAsRead = async (userId) => {
  return prisma.notification.updateMany({
    where: { userId, isRead: false },
    data: { isRead: true }
  });
};

export const deleteNotification = async (notificationId, userId) => {
  return prisma.notification.delete({
    where: { id: parseInt(notificationId), userId }
  });
};

export const clearAllNotifications = async (userId) => {
  return prisma.notification.deleteMany({
    where: { userId }
  });
};
