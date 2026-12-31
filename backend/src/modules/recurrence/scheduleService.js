import { randomUUID } from 'node:crypto';
import { calendarDate } from '../../shared/finance/calendar.js';
import { executeLedgerRequest, ledgerDb, lockAccounts, writeLedger } from '../ledger/postingService.js';
import { conflict, date, day, identifier, invalid, key, missing, object, text, today } from '../ledger/ledgerContract.js';
import { transactionId } from '../transactions/transactionContract.js';
import { configuration, configurationFields, formatSchedule, versionOf } from './contract.js';

const configEditFields = ['name', 'description', 'category', 'provider', 'accountId', 'amount', 'frequency', 'anchorDate', 'endDate'];
const terminal = () => conflict('This schedule has ended', 'SCHEDULE_ENDED');
const archived = account => {
  if (account.archivedAt) throw conflict('Reactivate the selected account or explicitly choose an active replacement', 'ACCOUNT_ARCHIVED');
};

export async function lockSchedule(tx, userId, id) {
  const [schedule] = await tx.$queryRaw`
    SELECT * FROM "RecurringSchedule" WHERE "userId" = ${userId} AND id = ${id}::uuid FOR UPDATE
  `;
  if (!schedule) throw missing('Schedule');
  return schedule;
}

function validateAccount(account, currency, firstDate) {
  archived(account);
  if (account.currency !== currency) throw conflict('Account and schedule currencies must match', 'ACCOUNT_CURRENCY_MISMATCH');
  if (day(firstDate) < day(account.openingDate)) {
    throw conflict('The first eligible occurrence predates the account opening', 'BEFORE_ACCOUNT_OPENING');
  }
}

function operation(db, userId, name, requestKey, input, work) {
  return writeLedger(db, tx => executeLedgerRequest(tx, userId, name, key(requestKey), input, () => work(tx)));
}

export async function createSchedule(userId, input, requestKey, db = ledgerDb) {
  const cutoff = calendarDate(today());
  const data = configuration(input);
  const { result } = await operation(db, userId, 'recurrence.create', requestKey, data, async tx => {
    const account = (await lockAccounts(tx, userId, [data.accountId])).get(data.accountId);
    validateAccount(account, data.currency, data.startDate);
    return formatSchedule(await tx.recurringSchedule.create({
      data: { ...data, id: randomUUID(), userId, anchorDate: data.startDate, nextDue: data.startDate }
    }), cutoff);
  });
  return result;
}

export async function resolveLegacy(userId, value, input, requestKey, db = ledgerDb) {
  const legacyId = transactionId(value);
  object(input, [...configurationFields, 'confirmed']);
  const { confirmed, ...definition } = input;
  if (confirmed !== true) throw invalid('Confirm the first date and that earlier activity must remain untouched', 'confirmed');
  const data = configuration(definition);
  const cutoff = calendarDate(today());
  const { result } = await operation(db, userId, 'recurrence.resolve', requestKey, [legacyId, data], async tx => {
    const [legacy] = await tx.$queryRaw`
      SELECT * FROM "RecurringTransaction" WHERE "userId" = ${userId} AND "id" = ${legacyId}
    `;
    if (!legacy) throw missing('Legacy schedule');
    if (await tx.recurringSchedule.findUnique({ where: { legacyId }, select: { id: true } })) {
      throw conflict('This legacy schedule was already resolved', 'LEGACY_ALREADY_RESOLVED');
    }
    let lastKnown;
    try { lastKnown = calendarDate(legacy.lastProcessedDate); } catch { /* Untrusted legacy text is retained as evidence. */ }
    if (data.startDate <= cutoff || (lastKnown && data.startDate <= lastKnown)) {
      throw conflict('Choose a future first date after any recorded historical processing marker', 'LEGACY_START_TOO_EARLY');
    }
    if (data.subscription !== legacy.isSubscription) throw invalid('Keep the original subscription classification', 'subscription');
    const account = (await lockAccounts(tx, userId, [data.accountId])).get(data.accountId);
    validateAccount(account, data.currency, data.startDate);
    const id = randomUUID();
    const added = await tx.recurringSchedule.createMany({ skipDuplicates: true,
      data: [{ ...data, id, userId, legacyId, anchorDate: data.startDate, nextDue: data.startDate }]
    });
    if (!added.count) throw conflict('This legacy schedule was already resolved', 'LEGACY_ALREADY_RESOLVED');
    return formatSchedule(await tx.recurringSchedule.findUniqueOrThrow({ where: { id } }), cutoff);
  });
  return result;
}

function requireVersion(schedule, version) {
  if (schedule.version !== version) throw conflict('Schedule changed. Reload it before making another edit', 'SCHEDULE_CHANGED');
  if (schedule.status === 'ENDED') throw terminal();
}

export async function editSchedule(userId, value, input, requestKey, db = ledgerDb) {
  const id = identifier(value);
  object(input, [...configEditFields, 'version', 'repairAccount']);
  const { version, repairAccount = false, ...changes } = input;
  versionOf(version);
  if (!Object.keys(changes).length || typeof repairAccount !== 'boolean') throw invalid('Supply schedule changes');
  if (repairAccount && (Object.keys(changes).length !== 1 || changes.accountId === undefined)) {
    throw invalid('Account repair must supply only the replacement account', 'accountId');
  }
  const cutoff = calendarDate(today());
  const fingerprint = [id, version, repairAccount, configEditFields.map(field => [field, changes[field]])];
  const { result } = await operation(db, userId, 'recurrence.edit', requestKey, fingerprint, async tx => {
    const schedule = await lockSchedule(tx, userId, id);
    requireVersion(schedule, version);
    if (!repairAccount && schedule.nextDue <= cutoff) {
      throw conflict('Resolve due activity before changing future configuration', 'SCHEDULE_HAS_BACKLOG');
    }
    const resetting = changes.anchorDate !== undefined;
    if (changes.frequency !== undefined && changes.frequency !== schedule.frequency && !resetting) {
      throw invalid('Changing frequency requires a new first occurrence date', 'anchorDate');
    }
    const anchorDate = resetting ? date(changes.anchorDate, 'anchorDate', true) : schedule.anchorDate;
    if (resetting && (anchorDate <= cutoff || anchorDate < schedule.startDate)) {
      throw invalid('The revised first date must be in the future and on or after the original start', 'anchorDate');
    }
    const nextDue = resetting ? anchorDate : schedule.nextDue;
    const existing = formatSchedule(schedule, cutoff);
    const fields = Object.fromEntries(Object.entries(changes).filter(([name]) => name !== 'anchorDate'));
    const data = configuration({
      ...Object.fromEntries(configurationFields.map(field => [field, existing[field]])),
      ...fields, startDate: day(anchorDate)
    });
    if (data.endDate && data.endDate < nextDue) throw invalid('End date cannot omit the next occurrence. Use End schedule instead', 'endDate');
    const account = (await lockAccounts(tx, userId, [data.accountId])).get(data.accountId);
    validateAccount(account, data.currency, nextDue);
    const saved = await tx.recurringSchedule.update({
      where: { id }, data: {
        ...data, startDate: schedule.startDate, anchorDate, nextDue, nextIndex: resetting ? 0 : schedule.nextIndex,
        version: { increment: 1 }
      }
    });
    return formatSchedule(saved, cutoff);
  });
  return result;
}

export async function changeStatus(userId, value, action, input, requestKey, db = ledgerDb) {
  const id = identifier(value);
  object(input, action === 'end' ? ['version', 'reason', 'forfeitBacklog'] : ['version']);
  const version = versionOf(input.version);
  const reason = action === 'end' ? text(input.reason, 'reason', 500) : null;
  if (action === 'end' && typeof input.forfeitBacklog !== 'boolean') throw invalid('Confirm whether to end with pending occurrences');
  const cutoff = calendarDate(today());
  const { result } = await operation(db, userId, 'recurrence.' + action, requestKey,
    [id, version, reason, input.forfeitBacklog ?? null], async tx => {
      const schedule = await lockSchedule(tx, userId, id);
      requireVersion(schedule, version);
      const status = { pause: 'PAUSED', resume: 'ACTIVE', end: 'ENDED' }[action];
      if (!status) throw invalid('Unsupported schedule action');
      if (schedule.status === status) return formatSchedule(schedule, cutoff);
      if (status === 'ACTIVE') {
        const account = (await lockAccounts(tx, userId, [schedule.accountId])).get(schedule.accountId);
        validateAccount(account, schedule.currency, schedule.nextDue);
      }
      const backlog = schedule.nextDue <= cutoff;
      if (status === 'ENDED' && backlog && !input.forfeitBacklog) {
        throw conflict('Confirm that past due activity should remain unposted before ending', 'SCHEDULE_HAS_BACKLOG');
      }
      const data = status === 'ENDED' ? {
        status, endedAt: new Date(), endReason: reason, unprocessedFrom: backlog ? schedule.nextDue : null, nextDue: null
      } : { status };
      return formatSchedule(await tx.recurringSchedule.update({ where: { id }, data: { ...data, version: { increment: 1 } } }), cutoff);
    });
  return result;
}
