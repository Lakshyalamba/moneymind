import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarDate } from '../shared/finance/calendar.js';
import { firstFutureOccurrence, following, occurrenceDate } from '../modules/recurrence/calendar.js';
import { configuration } from '../modules/recurrence/contract.js';

const formatted = (anchor, frequency, indices) => indices.map(index =>
  occurrenceDate(calendarDate(anchor), frequency, index)?.toISOString().slice(0, 10) ?? null
);

test('daily and weekly recurrences start at the anchor and cross year boundaries exactly', () => {
  assert.deepEqual(formatted('2026-12-31', 'DAILY', [0,1,2]), ['2026-12-31','2027-01-01','2027-01-02']);
  assert.deepEqual(formatted('2026-12-31', 'WEEKLY', [0,1,2]), ['2026-12-31','2027-01-07','2027-01-14']);
});

test('monthly anchor survives short months and yearly leap-day schedules return to their original anchor', () => {
  assert.deepEqual(formatted('2027-01-31', 'MONTHLY', [0,1,2,3]), ['2027-01-31','2027-02-28','2027-03-31','2027-04-30']);
  assert.deepEqual(formatted('2028-01-31', 'MONTHLY', [0,1,2]), ['2028-01-31','2028-02-29','2028-03-31']);
  assert.deepEqual(formatted('2024-02-29', 'YEARLY', [0,1,2,3,4]), ['2024-02-29','2025-02-28','2026-02-28','2027-02-28','2028-02-29']);
  assert.deepEqual(formatted('9999-12-31', 'DAILY', [0,1]), ['9999-12-31',null]);
});

test('inclusive end dates and UTC calendar arithmetic produce the same schedule across timezones', () => {
  const anchorDate = calendarDate('2024-03-10');
  const endDate = calendarDate('2024-03-11');
  const before = process.env.TZ;
  try {
    for (const zone of ['Pacific/Kiritimati','America/New_York','Asia/Kolkata']) {
      process.env.TZ = zone;
      const schedule = { anchorDate, endDate, frequency: 'DAILY' };
      assert.equal(following(schedule, 0).toISOString(), '2024-03-10T00:00:00.000Z');
      assert.equal(following(schedule, 1).toISOString(), '2024-03-11T00:00:00.000Z');
      assert.equal(following(schedule, 2), null);
    }
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
});

test('calendar configuration rejects extra fields, impossible dates, unknown frequency and excess JPY precision', () => {
  const input = { accountId: '10000000-0000-4000-8000-000000000001', currency: 'JPY',
    name: 'Test', category: 'Other', amount: '25', kind: 'expense', frequency: 'MONTHLY', startDate: '2024-02-29' };
  assert.equal(configuration(input).amount, '25');
  for (const changes of [{ frequency: 'BIWEEKLY' }, { amount: '25.00' }, { startDate: '2023-02-29' },
    { endDate: '2024-02-28' }, { kind: 'income', subscription: true }, { nextDue: '2024-02-29' }]) {
    assert.throws(() => configuration({ ...input, ...changes }), { code: 'INVALID_LEDGER_INPUT' });
  }
});


test('read-only future projection keeps the anchor across arbitrarily old backlog', () => {
  const projection = (anchor, frequency, cutoff, end) => {
    const anchorDate = calendarDate(anchor);
    return firstFutureOccurrence({
      anchorDate, nextDue: anchorDate, nextIndex: 0, frequency, endDate: end ? calendarDate(end) : null
    }, calendarDate(cutoff))?.toISOString().slice(0,10) ?? null;
  };
  assert.equal(projection('0001-01-01','DAILY','2027-03-31'), '2027-04-01');
  assert.equal(projection('2026-12-31','WEEKLY','2027-01-07'), '2027-01-14');
  assert.equal(projection('2027-01-31','MONTHLY','2027-02-28'), '2027-03-31');
  assert.equal(projection('2028-01-31','MONTHLY','2028-02-28'), '2028-02-29');
  assert.equal(projection('2024-02-29','YEARLY','2027-02-28'), '2028-02-29');
  assert.equal(projection('2027-01-31','MONTHLY','2027-02-28','2027-03-30'), null);
  assert.equal(projection('9999-12-31','DAILY','9999-12-31'), null);
});
