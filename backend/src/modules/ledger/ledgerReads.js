import { Prisma } from '@prisma/client';
import { serializeAmount } from '../../shared/finance/money.js';
import { date, day, identifier, invalid, missing, object, pageOf, pagination, today } from './ledgerContract.js';
import { ledgerDb, viewAccount, viewEvent } from './postingService.js';

const snapshot = (work, db = ledgerDb) => db.$transaction(work, { isolationLevel: 'RepeatableRead' });
const amount = (value, currency) => serializeAmount(value ?? '0', currency);

async function owned(db, userId, id) {
  const account = await db.financialAccount.findFirst({ where: { id, userId } });
  if (!account) throw missing('Account');
  return account;
}

async function completeness(db, userId, asOf) {
  const where = { userId, accountPosting: { is: null } };
  const [unassignedCount, unresolvedCount] = await Promise.all([
    db.transaction.count({ where: { ...where, financialDate: { lte: asOf }, currency: { not: null }, kind: { not: null } } }),
    db.transaction.count({ where: {
      ...where, AND: [
        { OR: [{ financialDate: null }, { currency: null }, { kind: null }] },
        { OR: [{ financialDate: null }, { financialDate: { lte: asOf } }] }
      ]
    } })
  ]);
  return { complete: unassignedCount === 0 && unresolvedCount === 0, unassignedCount, unresolvedCount };
}

function balanceAt(db, userId, asOf, id) {
  const account = id ? Prisma.sql`AND "accountId" = ${id}::uuid` : Prisma.empty;
  return db.$queryRaw`
    SELECT "accountId", SUM("delta") balance,
      SUM("delta") FILTER (WHERE "kind" IN ('OPENING','OPENING_INCREASE','OPENING_DECREASE')) opening,
      SUM("delta") FILTER (WHERE "kind" = 'INCOME') income,
      SUM(-"delta") FILTER (WHERE "kind" = 'EXPENSE') expenses,
      SUM("delta") FILTER (WHERE "kind" IN ('TRANSFER','TRANSFER_REVERSAL') AND "delta" > 0) incoming,
      SUM(-"delta") FILTER (WHERE "kind" IN ('TRANSFER','TRANSFER_REVERSAL') AND "delta" < 0) outgoing,
      SUM("delta") FILTER (WHERE "kind" IN ('INCOME_REVERSAL','EXPENSE_REVERSAL')) corrections
    FROM "AccountMovement" WHERE "userId" = ${userId} AND "financialDate" <= ${day(asOf)}::date ${account}
    GROUP BY "accountId"
  `;
}

const effective = query => date(query.asOf ?? today(), 'asOf', true);
const movementKeys = ['balance', 'opening', 'income', 'expenses', 'incoming', 'outgoing', 'corrections'];

export function listAccounts(userId, query) {
  const { page, limit, skip } = pagination(query, ['asOf']);
  const asOf = effective(query);
  return snapshot(async db => {
    const [accounts, totals, status] = await Promise.all([
      db.financialAccount.findMany({ where: { userId }, skip, take: limit + 1, orderBy: { id: 'asc' } }),
      db.$queryRaw`
        SELECT a."currency", SUM(m."delta") balance
        FROM "FinancialAccount" a
        LEFT JOIN "AccountMovement" m ON m."accountId" = a."id" AND m."userId" = a."userId"
          AND m."financialDate" <= ${day(asOf)}::date
        WHERE a."userId" = ${userId}
        GROUP BY a."currency" ORDER BY a."currency"::text
      `,
      completeness(db, userId, asOf)
    ]);
    const ids = accounts.map(account => Prisma.sql`${account.id}::uuid`);
    const balances = ids.length ? await db.$queryRaw`
      SELECT "accountId", SUM("delta") balance
      FROM "AccountMovement" WHERE "userId" = ${userId} AND "financialDate" <= ${day(asOf)}::date
        AND "accountId" IN (${Prisma.join(ids)})
      GROUP BY "accountId"
    ` : [];
    const byAccount = new Map(balances.map(row => [row.accountId, row.balance]));
    const rows = accounts.map(account => ({ ...viewAccount(account), balance: amount(byAccount.get(account.id), account.currency) }));
    return {
      ...pageOf(rows, page, limit), asOf: day(asOf), completeness: status,
      trackedAssets: totals.map(row => ({ currency: row.currency, balance: amount(row.balance, row.currency) }))
    };
  });
}

export async function getAccount(userId, value, query) {
  object(query, []);
  return viewAccount(await owned(ledgerDb, userId, identifier(value)));
}

export function getBalance(userId, value, query) {
  object(query, ['asOf']);
  const id = identifier(value);
  const asOf = effective(query);
  return snapshot(async db => {
    const account = await owned(db, userId, id);
    const [[row], status] = await Promise.all([balanceAt(db, userId, asOf, id), completeness(db, userId, asOf)]);
    return {
      accountId: id, asOf: day(asOf), currency: account.currency, completeness: status,
      ...Object.fromEntries(movementKeys.map(name => [name, amount(row?.[name], account.currency)]))
    };
  });
}

export function getActivity(userId, value, query) {
  const { page, limit, skip } = pagination(query, ['from', 'to']);
  const id = identifier(value);
  const gte = query.from === undefined ? undefined : date(query.from, 'from', true);
  const lte = query.to === undefined ? undefined : date(query.to, 'to', true);
  if (gte && lte && gte > lte) throw invalid('Start must be on or before end', 'from');
  return snapshot(async db => {
    await owned(db, userId, id);
    const rows = await db.ledgerEvent.findMany({
      where: { userId, OR: [{ accountId: id }, { destinationId: id }], financialDate: { gte, lte } },
      include: { reversal: { select: { id: true } } },
      orderBy: [{ financialDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }], skip, take: limit + 1
    });
    return pageOf(rows.map(row => {
      const outbound = ['EXPENSE', 'INCOME_REVERSAL', 'OPENING_DECREASE', 'TRANSFER', 'TRANSFER_REVERSAL'].includes(row.kind);
      const administrative = row.kind === 'ACCOUNT_ARCHIVED' || row.kind === 'ACCOUNT_REACTIVATED';
      return { ...viewEvent(row), direction: administrative ? null : row.accountId === id && outbound ? 'OUT' : 'IN' };
    }), page, limit);
  });
}

export async function listTransfers(userId, query) {
  const { page, limit, skip } = pagination(query);
  const rows = await ledgerDb.ledgerEvent.findMany({
    where: { userId, kind: { in: ['TRANSFER', 'TRANSFER_REVERSAL'] } },
    include: {
      account: { select: { name: true } }, destination: { select: { name: true } },
      reversal: { select: { id: true } }
    },
    orderBy: [{ financialDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }], skip, take: limit + 1
  });
  return pageOf(rows.map(({ account, destination, ...row }) => ({
    ...viewEvent(row), sourceName: account.name, destinationName: destination.name
  })), page, limit);
}
