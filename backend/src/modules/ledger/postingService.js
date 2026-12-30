import { prisma as ledgerDb } from '../../shared/database/client.js';
export { ledgerDb };
import { publishEvent } from '../processing/outbox.js';
import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { compare, serializeAmount, subtract } from '../../shared/finance/money.js';
import { serializeTransaction, transactionId } from '../transactions/transactionContract.js';
import { conflict, date, day, denomination, exact, identifier, invalid, key, missing, object, text, today, type } from './ledgerContract.js';


export async function writeLedger(db, work, options) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await db.$transaction(work, { isolationLevel: 'ReadCommitted', ...options });
    } catch (error) {
      const retry = error.code === 'P2034' || ['40001', '40P01'].includes(error.meta?.code);
      if (!retry) throw error;
      if (attempt === 2) throw conflict('Ledger is busy. Retry with the same key', 'LEDGER_BUSY');
    }
  }
}

export async function executeLedgerRequest(tx, userId, operation, requestKey, input, work) {
  if (requestKey === undefined) return { result: await work(), replayed: false };
  const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const identity = { userId, operation, key: requestKey };
  const { count } = await tx.ledgerRequest.createMany({ data: [{ ...identity, fingerprint }], skipDuplicates: true });
  const where = { userId_operation_key: identity };
  if (!count) {
    const previous = await tx.ledgerRequest.findUniqueOrThrow({ where });
    if (fingerprint !== previous.fingerprint) {
      throw conflict('This idempotency key was used for a different request', 'IDEMPOTENCY_CONFLICT');
    }
    return { result: previous.response, replayed: true };
  }
  const result = JSON.parse(JSON.stringify(await work()));
  await tx.ledgerRequest.update({ where, data: { response: result } });
  return { result, replayed: false };
}

function idempotent(db, userId, operation, requestKey, input, work) {
  return writeLedger(db, tx => executeLedgerRequest(tx, userId, operation, requestKey, input, () => work(tx)));
}

export async function lockAccounts(tx, userId, ids) {
  const unique = [...new Set(ids)];
  const accounts = await tx.$queryRaw`
    SELECT * FROM "FinancialAccount"
    WHERE "userId" = ${userId} AND "id" IN (${Prisma.join(unique.map(id => Prisma.sql`${id}::uuid`))})
    ORDER BY "id" FOR UPDATE
  `;
  if (accounts.length !== unique.length) throw missing('Account');
  return new Map(accounts.map(account => [account.id, account]));
}

export function accepting(account, effectiveDate, currency = account.currency) {
  if (account.archivedAt) throw conflict('Reactivate this account before posting', 'ACCOUNT_ARCHIVED');
  if (currency !== account.currency) throw conflict('Account and posting currencies must match', 'ACCOUNT_CURRENCY_MISMATCH');
  const effective = day(effectiveDate);
  date(effective);
  if (effective < day(account.openingDate)) throw conflict('Posting predates the opening date', 'BEFORE_ACCOUNT_OPENING');
}

function makeEvent(tx, account, input) {
  return tx.ledgerEvent.create({
    data: { id: randomUUID(), userId: account.userId, currency: account.currency, accountId: account.id, ...input }
  });
}

export function viewAccount({ userId: _owner, openingDate, ...row }) {
  return { ...row, openingDate: day(openingDate), archived: row.archivedAt !== null };
}

export function viewEvent({ userId: _owner, amount, financialDate, reversal, ...row }) {
  return {
    ...row, amount: serializeAmount(amount, row.currency), date: day(financialDate),
    ...(reversal !== undefined && { reversedBy: reversal?.id ?? null })
  };
}

export async function createAccount(userId, input, requestKey, db = ledgerDb) {
  object(input, ['name', 'type', 'currency', 'openingBalance', 'openingDate']);
  const currency = denomination(input.currency);
  const openingDate = date(input.openingDate, 'openingDate');
  const name = text(input.name, 'name', 100);
  const accountType = type(input.type);
  const amount = exact(input.openingBalance, currency, 'openingBalance', true);
  const result = await idempotent(db, userId, 'account.create', key(requestKey), [name, accountType, currency, amount, day(openingDate)], async tx => {
    const account = await tx.financialAccount.create({
      data: { id: randomUUID(), userId, name, type: accountType, currency, openingDate }
    });
    const opening = await makeEvent(tx, account, { kind: 'OPENING', amount, financialDate: openingDate });
    return { ...viewAccount(account), openingBalance: amount, openingEventId: opening.id };
  });
  return result.result;
}

export function updateAccount(userId, value, input, db = ledgerDb) {
  const id = identifier(value);
  object(input, ['name', 'type', 'archived']);
  if (!Object.keys(input).length) throw invalid('Supply account changes');
  const data = {};
  if (input.name !== undefined) data.name = text(input.name, 'name', 100);
  if (input.type !== undefined) data.type = type(input.type);
  if (input.archived !== undefined && typeof input.archived !== 'boolean') throw invalid('Use true or false', 'archived');
  return writeLedger(db, async tx => {
    const account = (await lockAccounts(tx, userId, [id])).get(id);
    if (input.archived !== undefined && input.archived !== Boolean(account.archivedAt)) {
      const at = new Date();
      data.archivedAt = input.archived ? at : null;
      await makeEvent(tx, account, {
        kind: input.archived ? 'ACCOUNT_ARCHIVED' : 'ACCOUNT_REACTIVATED',
        amount: '0', financialDate: date(day(at))
      });
    }
    if (!Object.keys(data).length) return viewAccount(account);
    return viewAccount(await tx.financialAccount.update({ where: { id }, data }));
  });
}

export async function correctOpening(userId, value, input, requestKey, db = ledgerDb) {
  const id = identifier(value);
  object(input, ['openingBalance', 'reason']);
  const reason = text(input.reason, 'reason', 500);
  const account = await db.financialAccount.findFirst({ where: { id, userId } });
  if (!account) throw missing('Account');
  const amount = exact(input.openingBalance, account.currency, 'openingBalance', true);
  const result = await idempotent(db, userId, 'account.correct-opening', key(requestKey), [id, amount, reason], async tx => {
    const current = (await lockAccounts(tx, userId, [id])).get(id);
    accepting(current, current.openingDate);
    const [opening] = await tx.$queryRaw`
      SELECT SUM("delta") AS total FROM "AccountMovement" WHERE "userId" = ${userId} AND "accountId" = ${id}::uuid
      AND "kind" IN ('OPENING','OPENING_INCREASE','OPENING_DECREASE')
    `;
    const diff = subtract(amount, opening.total);
    if (diff.isZero()) throw conflict('Opening balance already matches', 'OPENING_UNCHANGED');
    return viewEvent(await makeEvent(tx, current, {
      kind: diff.isNegative() ? 'OPENING_DECREASE' : 'OPENING_INCREASE',
      amount: diff.abs(), financialDate: current.openingDate, reason
    }));
  });
  return result.result;
}

async function transferable(tx, account, financialDate, amount) {
  const [row] = await tx.$queryRaw`
    WITH daily AS (
      SELECT GREATEST("financialDate", ${day(financialDate)}::date) AS day, SUM("delta") AS net
      FROM "AccountMovement" WHERE "userId" = ${account.userId} AND "accountId" = ${account.id}::uuid
      AND "financialDate" <= ${today()}::date GROUP BY 1
    ), running AS (
      SELECT day, SUM(net) OVER (ORDER BY day) AS balance FROM daily
    )
    SELECT CASE WHEN bool_or(day = ${day(financialDate)}::date) THEN MIN(balance) ELSE 0 END AS available FROM running
  `;
  if (compare(row.available, amount) < 0) {
    throw conflict('Insufficient tracked balance on or after the transfer date', 'INSUFFICIENT_BALANCE');
  }
}

export async function createTransfer(userId, input, requestKey, db = ledgerDb) {
  object(input, ['sourceId', 'destinationId', 'currency', 'amount', 'date']);
  const sourceId = identifier(input.sourceId, 'sourceId');
  const destinationId = identifier(input.destinationId, 'destinationId');
  if (sourceId === destinationId) throw invalid('Choose two different accounts', 'destinationId');
  const currency = denomination(input.currency);
  const amount = exact(input.amount, currency);
  const financialDate = date(input.date);
  const result = await idempotent(db, userId, 'transfer.create', key(requestKey), [sourceId, destinationId, currency, amount, day(financialDate)], async tx => {
    const accounts = await lockAccounts(tx, userId, [sourceId, destinationId]);
    const source = accounts.get(sourceId);
    const destination = accounts.get(destinationId);
    if (source.currency !== destination.currency) throw conflict('FX transfers are unavailable', 'FX_TRANSFER_UNSUPPORTED');
    accepting(source, financialDate, currency);
    accepting(destination, financialDate, currency);
    await transferable(tx, source, financialDate, amount);
    return viewEvent(await makeEvent(tx, source, { kind: 'TRANSFER', destinationId, amount, financialDate }));
  });
  return result.result;
}

export async function reverseEvent(userId, value, input, requestKey, transfer, db = ledgerDb) {
  const id = identifier(value);
  object(input, transfer ? ['date', 'reason'] : ['reason']);
  const reason = text(input.reason, 'reason', 500);
  const effectiveDate = transfer ? date(input.date) : null;
  const operation = transfer ? 'transfer.reverse' : 'transaction.reverse';
  const result = await idempotent(db, userId, operation, key(requestKey), [id, effectiveDate && day(effectiveDate), reason], async tx => {
    const original = await tx.ledgerEvent.findFirst({
      where: { id, userId, kind: transfer ? 'TRANSFER' : { in: ['INCOME', 'EXPENSE'] } }
    });
    if (!original) throw missing(transfer ? 'Transfer' : 'Posting');
    const financialDate = effectiveDate ?? original.financialDate;
    if (day(financialDate) < day(original.financialDate)) throw invalid('Reversal cannot predate the transfer', 'date');
    const ids = transfer ? [original.destinationId, original.accountId] : [original.accountId];
    const accounts = await lockAccounts(tx, userId, ids);
    for (const account of accounts.values()) accepting(account, financialDate);
    if (await tx.ledgerEvent.findUnique({ where: { reversesId: id }, select: { id: true } })) {
      throw conflict('This operation has already been reversed', 'ALREADY_REVERSED');
    }
    return viewEvent(await makeEvent(tx, accounts.get(ids[0]), {
      kind: original.kind + '_REVERSAL', reversesId: id, destinationId: ids[1],
      reason, amount: original.amount, financialDate
    }));
  });
  return result.result;
}

export async function postTransaction(db, userId, accountValue, requestKey, fingerprint, data) {
  const accountId = accountValue === undefined ? undefined : identifier(accountValue, 'accountId');
  const incoming = key(requestKey, accountId !== undefined);
  return idempotent(db, userId, 'transaction.create', incoming, [accountId ?? null, fingerprint], async tx => {
    const account = accountId ? (await lockAccounts(tx, userId, [accountId])).get(accountId) : null;
    return recordTransaction(tx, userId, account, data);
  });
}

// The caller owns the transaction and holds any account lock before entering.
export async function recordTransaction(tx, userId, account, data) {
  if (account) {
    if (account.userId !== userId) throw missing('Account');
    accepting(account, data.financialDate, data.currency);
  }
  const row = await tx.transaction.create({ data: { ...data, userId } });
  if (account) {
    row.accountPosting = await makeEvent(tx, account, {
      kind: row.kind.toUpperCase(), amount: row.amount, financialDate: row.financialDate, transactionId: row.id
    });
  }
  await publishEvent(tx, { userId, eventType: 'transaction.created', transactionId: row.id });
  return serializeTransaction(row);
}

export async function assignTransaction(userId, value, input, requestKey, db = ledgerDb) {
  const id = transactionId(value);
  object(input, ['accountId']);
  const accountId = identifier(input.accountId, 'accountId');
  const result = await idempotent(db, userId, 'transaction.assign', key(requestKey), [id, accountId], async tx => {
    const account = (await lockAccounts(tx, userId, [accountId])).get(accountId);
    const [row] = await tx.$queryRaw`SELECT * FROM "Transaction" WHERE "id" = ${id} AND "userId" = ${userId} FOR UPDATE`;
    if (!row) throw missing('Transaction');
    const original = await tx.ledgerEvent.findUnique({ where: { transactionId: id }, include: { reversal: true } });
    if (original) {
      if (original.accountId !== accountId || original.reversal) {
        throw conflict('This transaction already has a posting. Reverse it and record the correction explicitly', 'ASSIGNMENT_CONFLICT');
      }
      return viewEvent(original);
    }
    if (!row.currency || !row.kind || !row.financialDate) {
      throw conflict('Resolve the transaction currency and date before assignment', 'ASSIGNMENT_REQUIRES_RECONCILIATION');
    }
    accepting(account, row.financialDate, row.currency);
    return viewEvent(await makeEvent(tx, account, {
      kind: row.kind.toUpperCase(), amount: row.amount, financialDate: row.financialDate, transactionId: id
    }));
  });
  return result.result;
}
