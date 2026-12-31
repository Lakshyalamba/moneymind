import { Prisma } from '@prisma/client';
import { ledgerDb } from '../ledger/postingService.js';
import { date, day, identifier, invalid, missing, object, pageOf, pagination, today } from '../ledger/ledgerContract.js';
import { serializeAmount, currencyScale, sum } from '../../shared/finance/money.js';
import { excludeVoidedTransactions } from '../transactions/transactionContract.js';
import { firstFutureOccurrence, following } from './calendar.js';
import { formatSchedule, legacyView } from './contract.js';

const cycle = { DAILY: 365, WEEKLY: 52, MONTHLY: 12, YEARLY: 1 };
const Decimal = Prisma.Decimal.clone({ precision: 80, rounding: Prisma.Decimal.ROUND_HALF_EVEN });

function subscriptionFilter(value) {
  if (value === undefined) return {};
  if (!['true', 'false'].includes(value)) throw invalid('Use true or false', 'isSubscription');
  return { subscription: value === 'true' };
}

export async function listSchedules(userId, query) {
  const { page, limit, skip } = pagination(query, ['isSubscription', 'status']);
  const status = query.status;
  if (status !== undefined && !['ACTIVE', 'PAUSED', 'ENDED'].includes(status)) throw invalid('Invalid schedule status', 'status');
  const scope = { userId, ...subscriptionFilter(query.isSubscription), status };
  const cutoff = date(today());
  return ledgerDb.$transaction(async tx => {
    const [rows, overdue] = await Promise.all([
      tx.recurringSchedule.findMany({
        where: scope, include: { account: { select: { name: true, archivedAt: true } } },
        orderBy: [{ nextDue: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }], skip, take: limit + 1
      }),
      tx.recurringSchedule.count({ where: { ...scope, status: 'ACTIVE', nextDue: { lte: cutoff } } })
    ]);
    return { ...pageOf(rows.map(row => formatSchedule(row, cutoff)), page, limit), overdueSchedules: overdue };
  }, { isolationLevel: 'RepeatableRead' });
}

export async function listLegacy(userId, query) {
  const { page, limit, skip } = pagination(query, ['isSubscription']);
  const { subscription } = subscriptionFilter(query.isSubscription);
  const rows = await ledgerDb.recurringTransaction.findMany({
    where: { userId, isSubscription: subscription },
    include: { adoptedSchedule: { select: { id: true } } }, orderBy: { id: 'asc' }, skip, take: limit + 1
  });
  return pageOf(rows.map(legacyView), page, limit);
}

async function owned(tx, userId, id) {
  const schedule = await tx.recurringSchedule.findFirst({ where: { id, userId } });
  if (!schedule) throw missing('Schedule');
  return schedule;
}

export async function scheduleDetail(userId, value, query) {
  object(query, []);
  const schedule = await owned(ledgerDb, userId, identifier(value));
  const cutoff = date(today());
  return formatSchedule(schedule, cutoff);
}

export function occurrenceHistory(userId, value, query) {
  const id = identifier(value);
  const { page, limit, skip } = pagination(query);
  return ledgerDb.$transaction(async tx => {
    await owned(tx, userId, id);
    const rows = await tx.recurringOccurrence.findMany({
      where: { userId, scheduleId: id }, orderBy: { dueDate: 'desc' }, skip, take: limit + 1,
      include: { transaction: { select: {
        amount: true, kind: true, category: true, accountPosting: { select: {
          accountId: true, reversal: { select: { id: true } }
        } }
      } } }
    });
    const items = rows.map(({ userId: _owner, dueDate, transaction, ...row }) => ({
      ...row, scheduledDate: day(dueDate), amount: serializeAmount(transaction.amount, row.currency),
      kind: transaction.kind, category: transaction.category,
      accountId: transaction.accountPosting.accountId, reversed: Boolean(transaction.accountPosting.reversal)
    }));
    return pageOf(items, page, limit);
  }, { isolationLevel: 'RepeatableRead' });
}

export async function upcoming(userId, query, { bills = false, currency } = {}) {
  const { page, limit, skip } = pagination(query, ['isSubscription']);
  const cutoff = date(today());
  const rows = await ledgerDb.recurringSchedule.findMany({
    where: { userId, ...(bills ? { kind: 'expense', status: 'ACTIVE' } : { status: { not: 'ENDED' } }),
      ...subscriptionFilter(query.isSubscription), ...(currency && { currency }) },
    orderBy: [{ nextDue: 'asc' }, { id: 'asc' }], skip, take: limit + 1,
    include: { account: { select: { archivedAt: true } } }
  });
  const items = rows.map(schedule => {
    const dates = [];
    for (let step = 0; step < 5; step++) {
      const due = following(schedule, schedule.nextIndex + step);
      if (!due) break;
      dates.push({ scheduledDate: day(due), due: due <= cutoff });
    }
    return {
      id: schedule.id, name: schedule.name, dates, status: schedule.status,
      accountUnavailable: Boolean(schedule.account.archivedAt), currency: schedule.currency,
      amount: serializeAmount(schedule.amount, schedule.currency)
    };
  });
  return pageOf(items, page, limit);
}

export function subscriptionTotals(userId, query) {
  object(query, []);
  const cutoff = date(today());
  const month = day(cutoff).slice(0, 7);
  const monthStart = date(month + '-01');
  return ledgerDb.$transaction(async tx => {
    const [estimates, actual, unresolved, schedules] = await Promise.all([
      tx.recurringSchedule.groupBy({
        by: ['currency', 'frequency'], where: { userId, subscription: true, status: 'ACTIVE' },
        _sum: { amount: true }
      }),
      tx.transaction.groupBy({
        by: ['currency'], where: {
          userId, kind: 'expense', financialDate: { gte: monthStart, lte: cutoff }, ...excludeVoidedTransactions,
          recurringOccurrence: { is: { schedule: { subscription: true } } }
        }, _sum: { amount: true }
      }),
      tx.recurringTransaction.count({ where: { userId, isSubscription: true, adoptedSchedule: { is: null } } }),
      tx.recurringSchedule.findMany({
        where: { userId, subscription: true, status: 'ACTIVE', OR: [{ endDate: null }, { endDate: { gt: cutoff } }] },
        select: { currency: true, amount: true, anchorDate: true, endDate: true, frequency: true, nextIndex: true, nextDue: true }
      })
    ]);
    const imminent = schedules.filter(schedule => firstFutureOccurrence(schedule, cutoff));
    const currencies = [...new Set([...estimates, ...actual].map(row => row.currency))].sort();
    return {
      month, unresolvedCount: unresolved,
      totals: currencies.map(currency => {
        const annual = sum(estimates.filter(row => row.currency === currency)
          .map(row => new Decimal(row._sum.amount).times(cycle[row.frequency])));
        return {
          currency, estimatedMonthly: new Decimal(annual).div(12).toFixed(currencyScale(currency)),
          actualMonth: serializeAmount(actual.find(row => row.currency === currency)?._sum.amount ?? '0', currency),
          nextFutureBills: serializeAmount(sum(imminent.filter(row => row.currency === currency).map(row => row.amount)), currency)
        };
      })
    };
  }, { isolationLevel: 'RepeatableRead' });
}
