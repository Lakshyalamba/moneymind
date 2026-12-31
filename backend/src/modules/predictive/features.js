import { Prisma } from '@prisma/client';
import { calendarDate } from '../../shared/finance/calendar.js';
import { formatDate, monthStart, shiftDays } from '../../shared/utils/date.js';
import { firstFutureOccurrence, following } from '../recurrence/calendar.js';
import { daysBetween, limits, minorUnits, money } from './contract.js';

const point = date => ({
  date, income: 0n, expense: 0n, count: 0, refs: [], trackedIncome: 0n, trackedExpense: 0n,
  trackedIncomeCount: 0, trackedExpenseCount: 0, discretionaryExpense: 0n
});

// This tagged, parameterized query uses the accepted signed ledger view. Internal transfers cancel in the owner total.
function journal(db, owner, currency, first, last) {
  return db.$queryRaw`
    SELECT CASE WHEN "financialDate" < ${first}::date THEN NULL ELSE "financialDate" END AS "day",
      SUM(delta) AS amount
    FROM "AccountMovement"
    WHERE "userId" = ${owner} AND currency = ${currency}::"TransactionCurrency" AND "financialDate" <= ${last}::date
    GROUP BY 1 ORDER BY 1 NULLS FIRST
  `;
}

export function summarizeBuckets(daily, currency, period) {
  const buckets = new Map();
  for (const row of daily) {
    const date = calendarDate(row.date);
    const key = period === 'month' ? formatDate(monthStart(date))
      : formatDate(shiftDays(date, -((date.getUTCDay() + 6) % 7)));
    const aggregate = buckets.get(key) ?? { income: 0n, expense: 0n, count: 0, coveredDays: 0, days: 0 };
    if (row.observed) {
      aggregate.income += row.income;
      aggregate.expense += row.expense;
      aggregate.count += row.count;
      aggregate.coveredDays++;
    }
    aggregate.days++;
    buckets.set(key, aggregate);
  }
  return [...buckets].map(([start, row]) => {
    const bucketLength = period === 'month' ? shiftDays(monthStart(calendarDate(start), 1), -1).getUTCDate() : 7;
    const hasEvidence = row.coveredDays > 0;
    return {
      start, coveredDays: row.coveredDays, complete: row.coveredDays === bucketLength,
      count: hasEvidence ? row.count : null, income: hasEvidence ? money(row.income, currency) : null,
      expense: hasEvidence ? money(row.expense, currency) : null,
      net: hasEvidence ? money(row.income - row.expense, currency) : null
    };
  });
}

export function dailyFeatures(rows, dates, currency, firstCovered) {
  const byDay = new Map(dates.map(date => [date, point(date)]));
  const categories = new Map();
  const expenses = [];
  for (const row of rows) {
    const date = formatDate(row.financialDate), item = byDay.get(date);
    if (!item) continue;
    const amount = minorUnits(row.amount, currency);
    item[row.kind] += amount;
    item.count++;
    if (item.refs.length < 3) item.refs.push(row.id);
    const recurring = Boolean(row.recurringOccurrence);
    if (row.accountPosting && !recurring) {
      const field = row.kind === 'income' ? 'trackedIncome' : 'trackedExpense';
      item[field] += amount;
      item[field + 'Count']++;
    }
    if (row.kind !== 'expense') continue;
    if (!recurring) item.discretionaryExpense += amount;
    expenses.push({ id: row.id, date, category: row.category, amount, recurring });
    const category = categories.get(row.category) ?? { amount: 0n, daily: new Map(), count: 0, recentDays: new Set() };
    category.amount += amount;
    category.count++;
    category.daily.set(date, (category.daily.get(date) ?? 0n) + amount);
    category.recentDays.add(date);
    categories.set(row.category, category);
  }
  return {
    daily: [...byDay.values()].map(row => ({ ...row, observed: firstCovered !== null && row.date >= firstCovered })),
    categories, expenses
  };
}

export function upcomingObligations(schedules, posted, asOf, end, currency, boundary = limits.schedules * 63) {
  const cutoff = calendarDate(asOf);
  const dueAlready = new Set(posted.map(row => row.scheduleId + ':' + formatDate(row.dueDate)));
  const items = [];
  const overdue = [];
  let archived = 0;
  for (const schedule of schedules) {
    if (schedule.account.archivedAt) {
      archived++;
      continue;
    }
    const amount = minorUnits(schedule.amount, currency);
    if (schedule.nextDue && schedule.nextDue <= cutoff) {
      const due = formatDate(schedule.nextDue);
      if (!dueAlready.has(schedule.id + ':' + due)) {
        overdue.push({ id: schedule.id, name: schedule.name, due, kind: schedule.kind, amount });
      }
    }
    const first = firstFutureOccurrence(schedule, cutoff);
    if (!first || formatDate(first) > end) continue;
    // Recover the anchored index without walking any unpaid backlog.
    let low = schedule.nextIndex;
    let high = Math.max(low, Math.floor((first - schedule.anchorDate) / 86_400_000));
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      const candidate = following(schedule, middle);
      if (!candidate || candidate >= first) high = middle;
      else low = middle + 1;
    }
    for (let index = low, due = first; due && formatDate(due) <= end; due = following(schedule, ++index)) {
      const date = formatDate(due);
      if (!dueAlready.has(schedule.id + ':' + date)) {
        if (items.length === boundary) return { truncated: true };
        items.push({ id: schedule.id, name: schedule.name, due: date, kind: schedule.kind, amount });
      }
    }
  }
  items.sort((a, b) => a.due.localeCompare(b.due) || a.id.localeCompare(b.id));
  return { items, overdue, archived };
}

export function readFeatures(db, owner, { asOf, currency }, forecastEnd, { obligationLimit = limits.schedules * 63 } = {}) {
  const last = calendarDate(asOf), trainingEnd = shiftDays(last, -1), trainingStart = shiftDays(trainingEnd, 1 - limits.lookback);
  const first = formatDate(trainingStart), end = formatDate(trainingEnd);
  return db.$transaction(async tx => {
    // The repeatable snapshot contains current corrections only. Past origins are refused before this function runs.
    await tx.$executeRaw`SET LOCAL statement_timeout = '2200ms'`;
    const [{ snapshotAt, snapshotDay }] = await tx.$queryRaw`
      SELECT transaction_timestamp() AS "snapshotAt", ((transaction_timestamp() AT TIME ZONE 'UTC')::date)::text AS "snapshotDay"
    `;
    if (snapshotDay !== asOf) return { cutoffChanged: true };
    const canonical = Prisma.sql`
      entry."userId" = ${owner} AND entry.currency = ${currency}::"TransactionCurrency"
      AND entry.kind IN ('income', 'expense')
    `;
    // Match the reporting reversal relation via its owner/currency keys. Keep the lookup
    // correlated to the unique posting ID so stale table statistics cannot expand the joins.
    const notReversed = Prisma.sql`
      NOT EXISTS (
        SELECT 1 FROM "LedgerEvent" posting
        WHERE posting."transactionId" = entry.id AND posting."userId" = entry."userId"
          AND EXISTS (
            SELECT 1 FROM "LedgerEvent" reversal
            WHERE reversal."reversesId" = posting.id AND reversal."userId" = posting."userId"
              AND reversal.currency = posting.currency
            OFFSET 0
          )
        OFFSET 0
      )
    `;
    const [rows, prior, unresolved, [{ count: unassigned }], accounts, movement, schedules, unresolvedSchedules] = await Promise.all([
      tx.$queryRaw`
        SELECT entry.id, entry.amount, entry.kind::text, entry.category, entry."financialDate"
        FROM "Transaction" entry
        WHERE ${canonical} AND ${notReversed} AND entry."financialDate" BETWEEN ${first}::date AND ${end}::date
        ORDER BY entry."financialDate", entry.id LIMIT ${limits.transactions + 1}
      `,
      tx.$queryRaw`
        SELECT 1 FROM "Transaction" entry
        WHERE ${canonical} AND ${notReversed} AND entry."financialDate" < ${first}::date
        LIMIT 1
      `,
      tx.transaction.count({ where: {
        userId: owner, AND: [
          { OR: [{ currency }, { currency: null }] },
          { OR: [{ financialDate: null }, { financialDate: { lte: last } }] },
          { OR: [{ currency: null }, { financialDate: null }, { kind: null }] }
        ]
      } }),
      tx.$queryRaw`
        SELECT COUNT(*)::int AS count FROM "Transaction" entry
        WHERE ${canonical} AND entry."financialDate" BETWEEN ${first}::date AND ${asOf}::date
          AND NOT EXISTS (
            SELECT 1 FROM "LedgerEvent" posting
            WHERE posting."transactionId" = entry.id AND posting."userId" = entry."userId"
          )
      `,
      tx.financialAccount.aggregate({ where: { userId: owner, currency, openingDate: { lte: last } },
        _count: { _all: true }, _min: { openingDate: true } }),
      journal(tx, owner, currency, first, asOf),
      tx.recurringSchedule.findMany({
        where: { userId: owner, currency, status: 'ACTIVE', nextDue: { lte: calendarDate(forecastEnd) } },
        take: limits.schedules + 1, orderBy: [{ nextDue: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, kind: true, amount: true, frequency: true, anchorDate: true,
          nextDue: true, nextIndex: true, endDate: true, account: { select: { archivedAt: true } } }
      }),
      tx.recurringTransaction.count({ where: { userId: owner, adoptedSchedule: { is: null } } })
    ]);
    if (rows.length > limits.transactions || schedules.length > limits.schedules) {
      return { truncated: true, count: rows.length, unresolved, unassigned, unresolvedSchedules };
    }
    const dates = daysBetween(trainingStart, trainingEnd);
    const firstCovered = prior.length ? first : rows.length ? formatDate(rows[0].financialDate) : null;
    // PostgreSQL receives one ID array. Eager-loading this many Prisma relations builds deep OR trees.
    const postings = rows.length ? await tx.$queryRaw`
      SELECT posting."transactionId", occurrence."transactionId" IS NOT NULL AS recurring
      FROM "LedgerEvent" posting
      LEFT JOIN "RecurringOccurrence" occurrence ON occurrence."userId" = posting."userId"
        AND occurrence."transactionId" = posting."transactionId"
      WHERE posting."userId" = ${owner} AND posting."currency" = ${currency}::"TransactionCurrency"
        AND posting."transactionId" = ANY(${rows.map(row => row.id)}::int[])
    ` : [];
    const linked = new Map(postings.map(row => [row.transactionId, row]));
    const features = dailyFeatures(rows.map(row => ({ ...row, accountPosting: linked.has(row.id),
      recurringOccurrence: linked.get(row.id)?.recurring })), dates, currency, firstCovered);
    const posted = schedules.length ? await tx.recurringOccurrence.findMany({
      where: { userId: owner, currency, scheduleId: { in: schedules.map(row => row.id) },
        transactionId: { not: null }, OR: [
          { dueDate: { gte: last, lte: calendarDate(forecastEnd) } },
          ...schedules.filter(row => row.nextDue < last).map(row => ({ scheduleId: row.id, dueDate: row.nextDue }))
        ] },
      select: { scheduleId: true, dueDate: true },
      take: obligationLimit + 1
    }) : [];
    if (posted.length > obligationLimit) return { truncated: true };
    const obligations = upcomingObligations(schedules, posted, asOf, forecastEnd, currency, obligationLimit);
    if (obligations.truncated) return { truncated: true };
    const byDate = new Map(movement.map(row => [row.day ? formatDate(row.day) : null, minorUnits(row.amount, currency)]));
    let balance = byDate.get(null) ?? 0n;
    const firstAccountDay = accounts._min.openingDate && formatDate(accounts._min.openingDate);
    const balances = firstAccountDay ? [...dates, asOf].map(date => {
      balance += byDate.get(date) ?? 0n;
      return { date, balance: date >= firstAccountDay ? money(balance, currency) : null };
    }) : [];
    return { ...features, balances, snapshotAt, balance: firstAccountDay ? balance : null, firstCovered, obligations,
      count: rows.length, unresolved, unassigned, unresolvedSchedules };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 900, timeout: limits.timeout });
}
