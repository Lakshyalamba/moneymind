import assert from 'node:assert/strict';
import test from 'node:test';
import { upcomingObligations } from '../modules/predictive/features.js';
import { runSimulation } from '../modules/simulation/service.js';

const now = new Date('2024-01-31T12:00:00Z');
const noFinancialReads = { $transaction() { assert.fail('Unexpected financial history read'); } };
const options = { now, db: noFinancialReads };
const baseline = {
  currency: 'USD', mode: 'assumptions', horizon: '7d',
  manual: { startingBalance: '100.00', dailyIncome: '0', dailyExpense: '0' }
};
const purchase = (id, date, amount) => ({ id, date, amount, type: 'purchase' });
const transfer = (id, start, amount, direction) => ({ id, start, amount, direction, type: 'allocation', frequency: 'ONCE' });
const plan = (name, ...assumptions) => ({ name, assumptions });

test('reserve remains earmarked after a spendable shortfall and cannot fund an uncovered withdrawal', async () => {
  const result = await runSimulation(1, { ...baseline,
    reserves: { initial: '40.00', initialSpendable: '20.00', threshold: '10.00', goal: '40.00' },
    scenarios: [plan('Interrupted goal', purchase('purchase', '2024-02-01', '40.00'),
      transfer('withdraw', '2024-02-02', '30.00', 'withdraw'))]
  }, options);
  const { summary, purchases } = result.scenarios[0];
  assert.deepEqual([purchases[0].before, purchases[0].after, purchases[0].spendableAfter], ['100.00', '60.00', '-20.00']);
  assert.equal(summary.unmatchedAllocations, 1);
  assert.equal(summary.finalReserve, '40.00');
  assert.equal(summary.backedReserve, '20.00');
  assert.equal(summary.reserveFundingGap, '20.00');
  assert.equal(summary.spendableShortfall, '2024-02-01');
  assert.equal(summary.thresholdDate, '2024-02-01');
  assert.equal(summary.reserveShortfall, '30.00');
  assert.equal(summary.goalDate, '2024-01-31');
  assert.equal(summary.goalMetAtClose, false);
});

test('long account continuation must explicitly exclude confirmed flows before financial reads', async () => {
  const request = { currency: 'EUR', mode: 'account', horizon: '90d', scenarios: [plan('Control')] };
  assert.equal((await runSimulation(1, request, options)).reason, 'continuation_required');
  for (const scope of [{}, { excludesConfirmed: false }]) {
    const response = await runSimulation(1, { ...request,
      continuation: { dailyIncome: '10.00', dailyExpense: '2.00', ...scope }
    }, options);
    assert.equal(response.reason, 'continuation_scope_required');
  }
});

test('same-day estimated flows precede purchases in deterministic ID order and final-day charges apply once', async () => {
  const salary = { id: 'salary', type: 'recurringIncome', amount: '50.00', frequency: 'MONTHLY', start: '2024-02-01', end: '2024-02-01' };
  const rent = { id: 'rent', type: 'recurringExpense', amount: '35.00', frequency: 'MONTHLY', start: '2024-02-01', end: '2024-02-01' };
  const loss = { id: 'loss', type: 'incomeChange', scope: 'estimated', operation: 'decrease', amount: '2.00', start: '2024-02-01', end: '2024-02-01' };
  const events = [purchase('b', '2024-02-01', '20.00'), salary, purchase('a', '2024-02-01', '10.00'),
    rent, loss, purchase('end', '2024-02-07', '5.00'), transfer('save', '2024-02-01', '8.00', 'deposit')];
  const request = { ...baseline, manual: { ...baseline.manual, dailyIncome: '5.00', dailyExpense: '4.00' },
    reserves: { initial: '0.00', goal: '8.00' }, scenarios: [plan('Control'), plan('Week', ...events), plan('Single', events[5])] };
  const result = await runSimulation(1, request, options);
  const [, week, single] = result.scenarios;
  assert.deepEqual(result.scenarios[0].path, result.baseline.path);
  assert.deepEqual(week.purchases.map(({ id, before, after }) => [id, before, after]),
    [['a', '114.00', '104.00'], ['b', '104.00', '84.00'], ['end', '90.00', '85.00']]);
  assert.equal(week.summary.closing, '85.00');
  assert.equal(week.summary.finalReserve, '8.00');
  assert.equal(week.summary.finalSpendable, null);
  assert.equal(week.summary.goalDate, '2024-02-01');
  assert.equal(single.closingDifference, '-5.00');
  assert.deepEqual(await runSimulation(1, { ...request, scenarios: [plan('Control'), plan('Week', ...[...events].reverse()), plan('Single', events[5])] }, options), result);
});

test('JPY estimated changes round each daily half tie and preserve a negative starting balance', async () => {
  const result = await runSimulation(1, { ...baseline, currency: 'JPY',
    manual: { startingBalance: '-13', dailyIncome: '3', dailyExpense: '5' },
    scenarios: [plan('Half', { id: 'income', type: 'incomeChange', start: '2024-02-01', scope: 'estimated',
      operation: 'percent', basisPoints: -5000 }, { id: 'expense', type: 'expenseChange', start: '2024-02-01',
      scope: 'estimated', operation: 'percent', basisPoints: -5000 })]
  }, options);
  const row = result.scenarios[0];
  assert.deepEqual(row.path.map(day => day.tracked), Array(8).fill('-13'));
  assert.equal(row.summary.cumulativeIncome, '14');
  assert.equal(row.summary.cumulativeExpense, '14');
  assert.equal(row.summary.shortfall, '2024-01-31');
  assert.equal(row.closingDifference, '14');
});

test('monthly allocations preserve tracked totals and the first crossing survives a funded withdrawal', async () => {
  const result = await runSimulation(1, { ...baseline, horizon: '12m',
    reserves: { initial: '0', initialSpendable: '100', goal: '40' },
    scenarios: [plan('Savings', { ...transfer('month', '2024-01-31', '20', 'deposit'), frequency: 'MONTHLY',
      end: '2024-04-30' }, transfer('release', '2024-05-01', '50', 'withdraw'))]
  }, options);
  const row = result.scenarios[0];
  assert.deepEqual(row.path.filter(day => day.reserveAllocation === '20.00').map(day => day.date),
    ['2024-01-31', '2024-02-29', '2024-03-31', '2024-04-30']);
  assert.equal(row.summary.goalDate, '2024-02-29');
  assert.equal(row.summary.goalMetAtClose, false);
  assert.equal(row.summary.finalReserve, '30.00');
  assert.equal(row.summary.finalSpendable, '70.00');
  assert.equal(row.summary.closing, '100.00');
  assert.equal(row.path.length, 367);
  assert.equal(row.path.at(-1).date, '2025-01-31');
});

test('generated independent cent and whole-unit totals reconcile at each date', async () => {
  let seed = 229;
  const next = limit => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed % limit;
  };
  for (const currency of ['INR', 'USD', 'EUR', 'JPY']) {
    const divisor = currency === 'JPY' ? 1 : 100;
    const decimal = units => (units / divisor).toFixed(divisor === 1 ? 0 : 2);
    for (let iteration = 0; iteration < 32; iteration++) {
      const initial = next(25000) - 2000, income = next(999), expense = next(999);
      const day = next(7) + 1, price = next(20000) + 1;
      const expected = Array.from({ length: 8 }, (_, i) => {
        const difference = i >= day ? -price : 0;
        const buy = i === day ? price : 0;
        const base = initial + i * (income - expense);
        return [decimal(base + difference - (i ? income - expense - buy : 0)), decimal(base + difference),
          decimal(i ? income - expense - buy : 0), decimal(difference)];
      });
      const result = await runSimulation(1, { ...baseline, currency,
        manual: { startingBalance: decimal(initial), dailyIncome: decimal(income), dailyExpense: decimal(expense) },
        scenarios: [plan('Purchase', purchase('p', '2024-02-0' + day, decimal(price)))] }, options);
      const scenario = result.scenarios[0];
      assert.deepEqual(scenario.path.map((row, i) => [row.opening, row.tracked, row.net, scenario.difference[i].tracked]), expected);
      assert.deepEqual([scenario.summary.cumulativeIncome, scenario.summary.cumulativeExpense, scenario.summary.reconciled],
        [decimal(7 * income), decimal(7 * expense + price), true]);
    }
  }
});

test('confirmed obligations stay anchored across month end and skip a previously posted occurrence', () => {
  const day = value => new Date(value + 'T00:00:00Z');
  const schedule = (id, anchor, frequency, end, next = anchor, account = { archivedAt: null }) => ({
    id, name: id, kind: 'expense', amount: '5.00', frequency,
    anchorDate: day(anchor), nextDue: day(next), nextIndex: next === anchor ? 0 : 1, endDate: day(end), account
  });
  const result = upcomingObligations([
    schedule('monthly', '2024-01-31', 'MONTHLY', '2024-04-30'),
    schedule('annual', '2024-02-29', 'YEARLY', '2025-02-28'),
    schedule('weekly', '2024-02-22', 'WEEKLY', '2024-03-07'),
    schedule('archived', '2024-02-28', 'MONTHLY', '2024-04-30', '2024-02-28', { archivedAt: day('2024-02-25') })
  ], [{ scheduleId: 'weekly', dueDate: day('2024-02-29') }], '2024-02-27', '2025-02-28', 'USD');
  assert.deepEqual(result.overdue.map(row => [row.id, row.due]), [['monthly', '2024-01-31'], ['weekly', '2024-02-22']]);
  assert.deepEqual(result.items.map(row => [row.id, row.due]), [
    ['annual', '2024-02-29'], ['monthly', '2024-02-29'], ['weekly', '2024-03-07'],
    ['monthly', '2024-03-31'], ['monthly', '2024-04-30'], ['annual', '2025-02-28']
  ]);
  assert.equal(result.archived, 1);
});
