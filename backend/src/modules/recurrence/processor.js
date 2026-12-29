import { calendarDate } from '../../shared/finance/calendar.js';
import { executeLedgerRequest, ledgerDb, lockAccounts, recordTransaction, writeLedger } from '../ledger/postingService.js';
import { conflict, day, identifier, key, object, today } from '../ledger/ledgerContract.js';
import { transactionData } from '../transactions/transactionContract.js';
import { dispatchEvent } from '../webhooks/webhookService.js';
import { following } from './calendar.js';
import { limitOf, optionalDay } from './contract.js';
import { lockSchedule } from './scheduleService.js';

export async function processDue(userId, input, requestKey, db = ledgerDb) {
  object(input, ['scheduleId', 'limit']);
  const id = identifier(input.scheduleId, 'scheduleId');
  const limit = limitOf(input.limit);
  const cutoff = calendarDate(today());
  const { result, replayed } = await writeLedger(db, tx =>
    executeLedgerRequest(tx, userId, 'recurrence.process', key(requestKey), [id, limit], async () => {
      const schedule = await lockSchedule(tx, userId, id);
      const response = (posted, nextDue) => ({
        scheduleId: id, cutoff: day(cutoff), posted, nextDue: optionalDay(nextDue),
        backlog: Boolean(nextDue && nextDue <= cutoff)
      });
      if (schedule.status === 'PAUSED') throw conflict('Resume this schedule before processing', 'SCHEDULE_PAUSED');
      if (schedule.status === 'ENDED' || schedule.nextDue > cutoff) return response([], schedule.nextDue);
      const account = (await lockAccounts(tx, userId, [schedule.accountId])).get(schedule.accountId);
      const posted = [];
      let nextDue = schedule.nextDue;
      let index = schedule.nextIndex;
      for (let attempt = 0; attempt < limit && nextDue && nextDue <= cutoff; attempt++) {
        const identity = { scheduleId: id, dueDate: nextDue };
        const where = { scheduleId_dueDate: identity };
        const prior = await tx.recurringOccurrence.findUnique({ where });
        if (!prior) {
          await tx.recurringOccurrence.create({ data: { ...identity, userId, currency: schedule.currency } });
          const data = transactionData({
            amount: schedule.amount.toFixed(schedule.currency === 'JPY' ? 0 : 2),
            currency: schedule.currency, type: schedule.kind, date: day(nextDue),
            category: schedule.category, note: schedule.description || schedule.name
          });
          const transaction = await recordTransaction(tx, userId, account, data);
          await tx.recurringOccurrence.update({
            where, data: { transactionId: transaction.id, postingId: transaction.postingId, processedAt: new Date() }
          });
          posted.push({ scheduledDate: day(nextDue), transactionId: transaction.id, postingId: transaction.postingId });
        } else if (!prior.processedAt || !prior.transactionId || !prior.postingId) {
          throw conflict('This occurrence has an incomplete stored outcome', 'OCCURRENCE_INCOMPLETE');
        }
        nextDue = following(schedule, ++index);
      }
      await tx.recurringSchedule.update({
        where: { id },
        data: { nextDue, nextIndex: index, version: { increment: 1 }, ...(!nextDue && {
          status: 'ENDED', endedAt: new Date(), endReason: 'Schedule completed'
        }) }
      });
      return response(posted, nextDue);
    })
  );
  if (!replayed) {
    for (const row of result.posted) void dispatchEvent(userId, 'transaction.created', { id: row.transactionId });
  }
  return result;
}
