import { Prisma } from '@prisma/client';
import { calendarDate } from '../../shared/finance/calendar.js';
import { FinancialError } from '../../shared/finance/financialError.js';
import { currencyScale, totalsByCurrency } from '../../shared/finance/money.js';
import { legacyClassification, serializeTransaction, transactionId } from './transactionContract.js';

function dateRange({ from, to }) {
  if (from === undefined && to === undefined) return undefined;
  try {
    const gte = calendarDate(from);
    const lte = calendarDate(to);
    if (gte > lte) throw new RangeError('Start must be on or before end');
    return { gte, lte };
  } catch (error) {
    throw new FinancialError(error.message, { field: 'dateRange' });
  }
}

export async function summarizeTransactions(prisma, userId, query) {
  const financialDate = dateRange(query);
  const legacy = { userId, currency: null };
  const [groups, excludedCount] = await prisma.$transaction([
    prisma.transaction.groupBy({
      by: ['currency', 'kind'],
      where: { userId, currency: { not: null }, financialDate },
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
    const row = await db.transaction.findFirst({ where });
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
    const current = await db.transaction.findFirst({ where });
    if (!updated.count && current?.currency !== currency) {
      throw new FinancialError('Currency was already confirmed', { code: 'RECONCILIATION_CONFLICT', status: 409 });
    }
    return serializeTransaction(current);
  });
}
