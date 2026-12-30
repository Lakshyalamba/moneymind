import { Prisma } from '@prisma/client';
import { add, subtract } from '../../shared/finance/money.js';

function source(userId, period) {
  const start = period?.start ? Prisma.sql`AND t."financialDate" >= ${period.start}::date` : Prisma.empty;
  const end = period?.end ? Prisma.sql`AND t."financialDate" <= ${period.end}::date` : Prisma.empty;
  // Build the owner's reversed source identities once per statement. Without the
  // boundary PostgreSQL can rescan all of an owner's postings for every transaction.
  return Prisma.sql`
    FROM "Transaction" t
    WHERE t."userId" = ${userId} AND t.currency = 'INR'
      AND t.kind IN ('income', 'expense') AND t."financialDate" IS NOT NULL
      ${start} ${end}
      AND NOT EXISTS (
        WITH reversed AS MATERIALIZED (
          SELECT posting."transactionId" FROM "LedgerEvent" reversal
          JOIN "LedgerEvent" posting ON posting.id = reversal."reversesId" AND posting."userId" = reversal."userId"
          WHERE reversal."userId" = ${userId} AND reversal."reversesId" IS NOT NULL
            AND posting."transactionId" IS NOT NULL
        )
        SELECT 1 FROM reversed WHERE reversed."transactionId" = t.id
      )
  `;
}

const cashColumns = Prisma.sql`
  COALESCE(SUM(t.amount) FILTER (WHERE t.kind = 'income'), 0) AS income,
  COALESCE(SUM(t.amount) FILTER (WHERE t.kind = 'expense'), 0) AS expenses
`;

export async function reportCash(db, userId, period) {
  const [row] = await db.$queryRaw`SELECT ${cashColumns}, count(*)::int AS count,
    COUNT(DISTINCT date_trunc('month', t."financialDate")) FILTER (WHERE t.kind = 'expense')::int AS "expenseMonths"
    ${source(userId, period)}`;
  return { ...row, netCashFlow: subtract(row.income, row.expenses) };
}

export async function reportMonthly(db, userId, period) {
  const rows = await db.$queryRaw`
    SELECT to_char(t."financialDate", 'YYYY-MM') AS bucket, ${cashColumns}
    ${source(userId, period)} GROUP BY 1
  `;
  return new Map(rows.map(row => [row.bucket, { ...row, netCashFlow: subtract(row.income, row.expenses) }]));
}

export async function reportExpensesByCategory(db, userId, period, top) {
  const cap = top ? Prisma.sql`LIMIT ${top}` : Prisma.empty;
  const rows = await db.$queryRaw`
    SELECT t.category AS bucket, SUM(t.amount) AS amount
    ${source(userId, period)} AND t.kind = 'expense'
    GROUP BY t.category ORDER BY amount DESC, t.category ASC ${cap}
  `;
  if (top) return new Map(rows.map(row => [row.bucket, row.amount]));
  const amounts = new Map();
  // Keep the accepted JavaScript case folding for matching user-defined category labels.
  for (const row of rows) {
    const category = row.bucket.toLowerCase();
    amounts.set(category, add(amounts.get(category) ?? '0', row.amount));
  }
  return amounts;
}

export async function reportDailyExpenses(db, userId, period) {
  const rows = await db.$queryRaw`
    SELECT to_char(t."financialDate", 'YYYY-MM-DD') AS bucket, SUM(t.amount) AS amount
    ${source(userId, period)} AND t.kind = 'expense' GROUP BY 1
  `;
  return new Map(rows.map(row => [row.bucket, row.amount]));
}

export async function reportExpenseBreakdown(db, userId, period) {
  const fixed = Prisma.sql`lower(t.category) IN ('housing', 'utilities')`;
  const [row] = await db.$queryRaw`
    SELECT COALESCE(SUM(t.amount) FILTER (WHERE ${fixed}), 0) AS fixed,
      COALESCE(SUM(t.amount) FILTER (WHERE ${fixed}
        OR lower(COALESCE(t.note, '')) ~ 'subscription|monthly|recurring'
        OR EXISTS (SELECT 1 FROM "RecurringOccurrence" o WHERE o."transactionId" = t.id AND o."userId" = t."userId")), 0) AS recurring
    ${source(userId, period)} AND t.kind = 'expense'
  `;
  return row;
}
