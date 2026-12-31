import { prisma } from '../../shared/database/client.js';
import { completeINRReport, readLegacyINR } from '../../shared/finance/legacyReports.js';

import { monthStart, monthToDate, shiftDays } from '../../shared/utils/date.js';
import { budgetActual, budgetCategory } from '../transactions/transactionReports.js';
import { reportExpensesByCategory } from '../transactions/reportingQueries.js';
import { compare, subtract } from '../../shared/finance/money.js';


async function budgetSnapshot(userId, period, limit) {
  return readLegacyINR(prisma, userId, db => Promise.all([
    db.budget.findMany({ where: { userId }, orderBy: [{ category: 'asc' }, { id: 'asc' }], take: limit }),
    reportExpensesByCategory(db, userId, period)
  ]));
}

export async function readBudgetActual(userId, limit, period = monthToDate(new Date())) {
  const [budgets, spending] = await budgetSnapshot(userId, period, limit + 1);
  return {
    period, truncated: budgets.length > limit,
    items: budgets.slice(0, limit).map(budget => ({ id: budget.id, category: budget.category, ...budgetActual(budget, spending) }))
  };
}

export const fetchBudgetsWithForecast = async (userId) => {
  const today = new Date();
  const period = monthToDate(today);
  const daysElapsed = today.getUTCDate();
  const totalDaysInMonth = shiftDays(monthStart(today, 1), -1).getUTCDate();
  const daysRemaining = totalDaysInMonth - daysElapsed;
  const [budgets, spending] = await budgetSnapshot(userId, period);
  return budgets.map(budget => {
    const actual = budgetActual(budget, spending);
    const spent = spending.get(budgetCategory(budget));
    const hasData = daysElapsed >= 3 && Boolean(spent);
    const averageDailySpending = hasData ? spent.div(daysElapsed).toFixed(2) : '0.00';
    const projectedSpending = hasData ? spent.times(totalDaysInMonth).div(daysElapsed).toFixed(2) : '0.00';
    const expectedDeficit = hasData ? subtract(projectedSpending, actual.limit).toFixed(2) : '0.00';
    const forecastConfidence = hasData && daysElapsed >= 15 ? 'High' :
      hasData && daysElapsed >= 5 ? 'Medium' : 'Low';
    return {
      ...budget, ...actual, period, reporting: completeINRReport, daysElapsed, daysRemaining,
      averageDailySpending, projectedSpending, expectedDeficit, forecastConfidence, hasData,
      forecastExceedsLimit: hasData && compare(projectedSpending, actual.limit) > 0
    };
  });
};

export const createOrUpdateBudget = async (userId, budgetData) => {
  const { category, limit } = budgetData;

  const budget = await prisma.budget.upsert({
    where: {
      userId_category: {
        userId,
        category
      }
    },
    update: {
      limit: limit.toString()
    },
    create: {
      userId,
      category,
      limit: limit.toString()
    }
  });

  return { ...budget, limit: parseFloat(budget.limit) };
};

export const deleteBudget = async (budgetId, userId) => {
  const existing = await prisma.budget.findFirst({
    where: { id: parseInt(budgetId), userId }
  });
  if (!existing) {
    return null;
  }
  return prisma.budget.delete({
    where: { id: existing.id }
  });
};
