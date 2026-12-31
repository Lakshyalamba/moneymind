import assert from 'node:assert/strict';
import { createAccount, ledgerDb } from '../../modules/ledger/postingService.js';
import { getBalance } from '../../modules/ledger/ledgerReads.js';
import { createSchedule } from '../../modules/recurrence/scheduleService.js';
import { processDue } from '../../modules/recurrence/processor.js';

try {
  const account = await createAccount(1, {
    name: 'Recurring recovery', type: 'CHECKING', currency: 'INR', openingDate: '2024-01-01', openingBalance: '50'
  }, 'recover-recurring-account');
  const schedule = await createSchedule(1, {
    accountId: account.id, name: 'Recovery bill', category: 'Recovery', kind: 'expense', amount: '1.25',
    currency: 'INR', frequency: 'MONTHLY', startDate: '2024-01-31', endDate: '2024-02-29'
  }, 'recover-recurring-schedule');
  const first = await processDue(1, { scheduleId: schedule.id }, 'recover-recurring-process');
  assert.deepEqual(first.posted.map(row => row.scheduledDate), ['2024-01-31','2024-02-29']);
  assert.equal(await ledgerDb.recurringOccurrence.count({ where: { scheduleId: schedule.id } }), 2);
  assert.equal(await ledgerDb.transaction.count({ where: { recurringOccurrence: { is: { scheduleId: schedule.id } } } }), 2);
  assert.equal((await getBalance(1, account.id, {})).balance, '47.50');
} finally {
  await ledgerDb.$disconnect();
}
