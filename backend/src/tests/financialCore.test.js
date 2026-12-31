import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { PrismaClient } from '@prisma/client';
import { calendarDate } from '../shared/finance/calendar.js';
import { add, compare, parseAmount, percentage, roundAmount, serializeAmount, subtract, sum, totalsByCurrency } from '../shared/finance/money.js';
import { legacyClassification, transactionData } from '../modules/transactions/transactionContract.js';
import { confirmLegacyCurrency, summarizeTransactions } from '../modules/transactions/transactionReports.js';

test('authoritative decimal arithmetic is exact and rounding is explicit', () => {
  assert.equal(serializeAmount(add('0.1', '0.2'), 'USD'), '0.30');
  assert.equal(serializeAmount(sum(Array(10_001).fill('0.01')), 'USD'), '100.01');
  assert.equal(serializeAmount(subtract('0.20', '0.30'), 'INR'), '-0.10');
  assert.equal(compare('0.00', '0'), 0);
  assert.equal(roundAmount('1.125', 'USD'), '1.12');
  assert.equal(roundAmount('1.135', 'USD'), '1.14');
  assert.equal(percentage('1', '3'), '33.3333');
  assert.equal(percentage('0', '0'), null);
  assert.equal(serializeAmount(parseAmount('99999999.99', 'EUR'), 'EUR'), '99999999.99');
  for (const invalid of ['999999999', '12.345', '0', '-2', ' 1', '1\n', '1e2', '1junk', 'NaN', 'Infinity', Infinity, NaN, 1, true, []]) {
    assert.throws(() => parseAmount(invalid, 'EUR'), RangeError);
  }
  assert.throws(() => parseAmount('1.0', 'JPY'), RangeError);
  assert.throws(() => parseAmount('1', 'ZZZ'), RangeError);
  assert.equal(serializeAmount(parseAmount('100', 'JPY'), 'JPY'), '100');
});

test('calendar dates are validated and independent of DST and process timezone', () => {
  const old = process.env.TZ;
  try {
    for (const zone of ['Pacific/Honolulu', 'Pacific/Auckland', 'America/New_York']) {
      process.env.TZ = zone;
      for (const date of ['0001-01-01', '2024-02-29', '2024-03-10', '2024-12-31', '2025-01-01']) {
        assert.equal(calendarDate(date).toISOString(), date + 'T00:00:00.000Z');
      }
    }
  } finally {
    if (old === undefined) delete process.env.TZ;
    else process.env.TZ = old;
  }
  for (const date of ['0000-01-01', '2023-02-29', '2024-04-31', '2024-1-01', '2024-02-29T00:00:00Z']) {
    assert.throws(() => calendarDate(date), RangeError);
  }
});

test('currency totals never collapse denominations', () => {
  assert.deepEqual(totalsByCurrency([
    { currency: 'USD', kind: 'income', count: 1, amount: '0.10' },
    { currency: 'USD', kind: 'expense', count: 1, amount: '0.20' },
    { currency: 'JPY', kind: 'expense', count: 1, amount: '50' }
  ]), [
    { currency: 'JPY', income: '0', expenses: '50', netCashFlow: '-50', count: 1 },
    { currency: 'USD', income: '0.10', expenses: '0.20', netCashFlow: '-0.10', count: 2 }
  ]);
});

test('disposable Postgres enforces the financial contract and quarantines legacy rows', {
  skip: !process.env.DATABASE_URL
}, async () => {
  const db = new PrismaClient();
  const ids = [];
  try {
    for (const name of ['one', 'two']) ids.push((await db.user.create({
      data: { name, email: randomUUID() + '@fixture.invalid' }
    })).id);
    const [userId, otherId] = ids;
    const input = { amount: '0.10', currency: 'USD', type: 'income', category: 'Custom', date: '2024-02-29' };
    const spending = { ...input, amount: '0.20', type: 'expense' };
    for (const row of [input, spending, { ...spending, currency: 'JPY', amount: '50' }]) {
      await db.transaction.create({ data: { ...transactionData(row), userId } });
    }
    await assert.rejects(db.transaction.create({
      data: { ...transactionData(spending), currency: 'JPY', userId }
    }), /Transaction_financial_contract/);
    await db.transaction.create({ data: { ...transactionData(input), userId: otherId } });
    const legacyInput = { userId, legacy: true, amount: '4.15', type: ' Expense ', date: '2024-01-31', category: 'Custom' };
    const legacy = await db.transaction.create({ data: legacyInput });
    const ambiguous = await db.transaction.create({ data: { ...legacyInput, date: '2024-02-01T01:00:00+02:00' } });
    const invalid = await db.transaction.create({ data: { ...legacyInput, amount: '-2.50' } });
    assert.equal(legacyClassification(legacy).classification, 'safely_normalizable');
    assert.equal(legacyClassification(ambiguous).classification, 'ambiguous');
    assert.equal(legacyClassification(invalid).classification, 'invalid');
    assert.equal(await confirmLegacyCurrency(db, legacy.id, otherId, { currency: 'USD' }), null);
    for (const id of [ambiguous.id, invalid.id]) await assert.rejects(confirmLegacyCurrency(db, id, userId, { currency: 'USD' }), { code: 'RECONCILIATION_REQUIRED' });
    const confirmed = await confirmLegacyCurrency(db, legacy.id, userId, { currency: 'EUR' });
    assert.equal(confirmed.amount, '4.15');
    assert.equal(confirmed.originalType, ' Expense ');
    assert.equal(confirmed.originalDate, '2024-01-31');
    assert.deepEqual(await confirmLegacyCurrency(db, legacy.id, userId, { currency: 'EUR' }), confirmed);
    await assert.rejects(confirmLegacyCurrency(db, legacy.id, userId, { currency: 'USD' }), { code: 'RECONCILIATION_CONFLICT' });
    const feb = await summarizeTransactions(db, userId, { from: '2024-02-01', to: '2024-02-29' });
    assert.equal(feb.count, 3);
    assert.equal(feb.complete, false);
    assert.equal(feb.excludedCount, 2);
    assert.deepEqual(feb.totals, [
      { currency: 'JPY', income: '0', expenses: '50', netCashFlow: '-50', count: 1 },
      { currency: 'USD', income: '0.10', expenses: '0.20', netCashFlow: '-0.10', count: 2 }
    ]);
  } finally {
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
});
