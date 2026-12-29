import { Prisma } from '@prisma/client';
import { calendarDate } from '../../shared/finance/calendar.js';
import { FinancialError } from '../../shared/finance/financialError.js';
import { add, compare, currencyScale, percentage, serializeAmount, subtract, sum, totalsByCurrency } from '../../shared/finance/money.js';
import { excludeVoidedTransactions, legacyClassification, postingFields, serializeTransaction, transactionId } from './transactionContract.js';

export function reportingWhere(userId, period, currency) {
  return {
    userId,
    ...excludeVoidedTransactions,
    currency: currency ?? { not: null },
    kind: { in: ['income', 'expense'] },
    financialDate: {
      not: null,
      ...(period && { gte: calendarDate(period.start), lte: calendarDate(period.end) })
    }
  };
}

export const reportingFields = { kind: true, currency: true, financialDate: true, amount: true, category: true, note: true };

export function cashFlow(rows) {
  const income = sum(rows.filter(row => row.kind === 'income').map(row => row.amount));
  const expenses = sum(rows.filter(row => row.kind === 'expense').map(row => row.amount));
  return { income, expenses, netCashFlow: subtract(income, expenses) };
}

export function expenseTotals(rows, key) {
  const totals = new Map();
  for (const row of rows) {
    if (row.kind !== 'expense') continue;
    const name = key(row);
    totals.set(name, add(totals.get(name) ?? '0', row.amount));
  }
  return totals;
}

export const budgetCategory = row => row.category.toLowerCase();

export function budgetActual(budget, totals) {
  const spent = totals.get(budgetCategory(budget)) ?? '0';
  return {
    spent: serializeAmount(spent, 'INR'),
    limit: serializeAmount(budget.limit, 'INR'),
    remaining: serializeAmount(subtract(budget.limit, spent), 'INR'),
    percentageUsed: compare(budget.limit, '0') > 0 ? Number(percentage(spent, budget.limit)) : 0,
    exceeded: compare(spent, budget.limit) > 0
  };
}

function dateRange({ from, to }) {
  if (from === undefined && to === undefined) return undefined;
  try {
    const gte = calendarDate(from);
    const lte = calendarDate(to);
    if (gte > lte) throw new RangeError('Start must be on or before end');
    return { start: from, end: to };
  } catch (error) {
    throw new FinancialError(error.message, { field: 'dateRange' });
  }
}

export async function summarizeTransactions(prisma, userId, query) {
  const period = dateRange(query);
  const legacy = { userId, currency: null };
  const [groups, excludedCount] = await prisma.$transaction([
    prisma.transaction.groupBy({
      by: ['currency', 'kind'],
      where: reportingWhere(userId, period),
      _sum: { amount: true },
      _count: { _all: true }
    }),
    prisma.transaction.count({ where: legacy })
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  const totals = totalsByCurrency(groups.map(group => ({
    currency: group.currency, kind: group.kind, amount: group._sum.amount, count: group._count._all
  })));
  return {
    from: query.from ?? null, to: query.to ?? null, totals,
    count: totals.reduce((count, group) => count + group.count, 0),
    excludedCount, complete: excludedCount === 0
  };
}

export async function confirmLegacyCurrency(prisma, id, userId, body) {
  const currency = body?.currency;
  if (!body || Object.keys(body).length !== 1) throw new FinancialError('Supply only the confirmed currency');
  try { currencyScale(currency); }
  catch (error) { throw new FinancialError(error.message, { field: 'currency' }); }
  return prisma.$transaction(async db => {
    const where = { id: transactionId(id), userId, legacy: true };
    const row = await db.transaction.findFirst({ where, include: { accountPosting: postingFields } });
    if (!row) return null;
    if (row.currency === currency) return serializeTransaction(row);
    if (row.currency) throw new FinancialError('Currency was already confirmed', { code: 'RECONCILIATION_CONFLICT', status: 409 });
    const { classification, kind, financialDate } = legacyClassification(row);
    if (classification === 'ambiguous' || classification === 'invalid' || row.amount.decimalPlaces() > currencyScale(currency)) {
      throw new FinancialError('This transaction requires individual remediation before confirmation',
        { code: 'RECONCILIATION_REQUIRED', status: 409 });
    }
    const updated = await db.transaction.updateMany({
      where: { ...where, currency: null }, data: { currency, kind, financialDate, updatedAt: row.updatedAt }
    });
    const current = await db.transaction.findFirst({ where, include: { accountPosting: postingFields } });
    if (!updated.count && current?.currency !== currency) {
      throw new FinancialError('Currency was already confirmed', { code: 'RECONCILIATION_CONFLICT', status: 409 });
    }
    return serializeTransaction(current);
  });
}
