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

async function summaryInSnapshot(db, userId, period, { currency, category } = {}) {
  const [groups, excludedCount] = await Promise.all([
    db.transaction.groupBy({
      by: ['currency', 'kind'],
      where: {
        ...reportingWhere(userId, period, currency),
        ...(category !== undefined && { category: { equals: category, mode: 'insensitive' } })
      },
      _sum: { amount: true },
      _count: { _all: true }
    }),
    db.transaction.count({ where: { userId, currency: null } })
  ]);
  const totals = totalsByCurrency(groups.map(group => ({
    currency: group.currency, kind: group.kind, amount: group._sum.amount, count: group._count._all
  })));
  return {
    from: period?.start ?? null, to: period?.end ?? null, totals,
    count: totals.reduce((count, group) => count + group.count, 0),
    excludedCount, complete: excludedCount === 0
  };
}

const reportingSnapshot = (db, work) => db.$transaction(work, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

export function summarizeTransactions(prisma, userId, query, filters) {
  const period = dateRange(query);
  return reportingSnapshot(prisma, tx => summaryInSnapshot(tx, userId, period, filters));
}

export function summarizeComparison(db, userId, current, previous, filters) {
  return reportingSnapshot(db, async tx => {
    const [first, second] = await Promise.all([
      summaryInSnapshot(tx, userId, dateRange(current), filters),
      summaryInSnapshot(tx, userId, dateRange(previous), filters)
    ]);
    return { current: first, previous: second };
  });
}

export function spendingByCurrency(db, userId, query, currencies) {
  const period = dateRange(query);
  return reportingSnapshot(db, async tx => {
    const [groups, excludedCount] = await Promise.all([
      Promise.all(currencies.map(currency => tx.transaction.groupBy({
        by: ['category'],
        where: { ...reportingWhere(userId, period, currency), kind: 'expense' },
        orderBy: [{ _sum: { amount: 'desc' } }, { category: 'asc' }],
        take: query.limit + 1,
        _sum: { amount: true }, _count: { _all: true }
      }))),
      tx.transaction.count({ where: { userId, currency: null } })
    ]);
    return {
      excludedCount, truncated: groups.some(rows => rows.length > query.limit),
      rows: groups.flatMap((rows, index) => rows.slice(0, query.limit).map(row => ({
        category: row.category, currency: currencies[index],
        amount: serializeAmount(row._sum.amount, currencies[index]), count: row._count._all
      })))
    };
  });
}

export function canonicalTransactionEvidence(db, userId, query) {
  const period = dateRange(query);
  return reportingSnapshot(db, async tx => {
    const filters = {
      userId,
      ...(query.id !== undefined && { id: query.id }),
      ...(query.accountId !== undefined && { accountPosting: { is: { accountId: query.accountId } } })
    };
    if (query.accountId !== undefined && !await tx.financialAccount.findFirst({
      where: { id: query.accountId, userId }, select: { id: true }
    })) return null;
    if (query.id !== undefined && !await tx.transaction.findFirst({ where: filters, select: { id: true } })) return null;
    const order = query.sort === 'largest' ? { amount: 'desc' } : { financialDate: 'desc' };
    const currencies = query.sort === 'largest' && !query.currency ? ['INR', 'USD', 'EUR', 'JPY'] : [query.currency];
    const rows = await Promise.all(currencies.map(currency => tx.transaction.findMany({
      where: {
        AND: [reportingWhere(userId, period, currency), filters,
          query.kind ? { kind: query.kind } : {}, query.category ? { category: { equals: query.category, mode: 'insensitive' } } : {}]
      },
      select: { id: true, financialDate: true, currency: true, amount: true, kind: true, category: true },
      orderBy: [order, { id: 'desc' }], take: query.limit + 1
    })));
    const excludedCount = await tx.transaction.count({ where: { userId, currency: null } });
    return { rows: rows.flatMap(group => group.slice(0, query.limit)), truncated: rows.some(group => group.length > query.limit), excludedCount };
  });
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
