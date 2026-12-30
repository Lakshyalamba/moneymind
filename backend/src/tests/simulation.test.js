import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { minorUnits } from '../modules/predictive/contract.js';
import { limits, simulationInput, windowOf } from '../modules/simulation/contract.js';
import { roundedRatio, simulate } from '../modules/simulation/engine.js';
import { runSimulation } from '../modules/simulation/service.js';

const bytes = readFileSync(new URL('./fixtures/simulation/cases.json', import.meta.url));
const fixture = JSON.parse(bytes);
const now = new Date(fixture.origin + 'T12:00:00Z');
const manualInput = (assumptions, extras = {}) => ({
  currency: fixture.currency, mode: 'assumptions', horizon: '7d',
  manual: { startingBalance: fixture.start, dailyIncome: fixture.income, dailyExpense: fixture.expense },
  scenarios: [{ name: 'Plan', assumptions }], ...extras
});
const noDb = { $transaction() { assert.fail('Assumption-only mode must not query the database'); } };
const options = { now, db: noDb };

for (const row of fixture.cases) {
  test('versioned simulation fixture: ' + row.name, async () => {
    const body = manualInput(row.assumptions, { ...(row.reserves && { reserves: row.reserves }), ...(row.manual && { manual: row.manual }) });
    const report = await runSimulation(77, body, options);
    assert.equal(report.status, 'ready');
    assert.equal(report.source.snapshotAt, null);
    assert.equal(report.source.quality.status, 'assumption_only');
    const result = report.scenarios[0];
    assert.equal(result.summary.closing, row.closing);
    assert.equal(result.closingDifference, row.difference);
    assert.equal(result.path.length, 8);
    assert.equal(result.summary.reconciled, true);
    assert.equal(report.baseline.summary.reconciled, true);
    if (!row.manual) assert.equal(report.baseline.summary.closing, fixture.baseline);
    if (row.purchase) assert.deepEqual([result.purchases[0].before, result.purchases[0].after], row.purchase);
    for (const [field, expected] of Object.entries({
      shortfall: row.shortfall, thresholdDate: row.breach, reserveShortfall: row.reserveShortfall,
      goalDate: row.goal, goalStatus: row.goalStatus, finalReserve: row.reserve,
      finalSpendable: row.spendable, unmatchedAllocations: row.skipped
    })) if (expected !== undefined) assert.equal(result.summary[field], expected);
    if (!row.assumptions.length) assert.deepEqual(result.path, report.baseline.path);
    const amount = value => minorUnits(value, report.currency);
    let last = amount(report.source.startingBalance);
    for (const day of result.path) {
      assert.equal(amount(day.opening), last);
      const net = amount(day.estimatedIncome) + amount(day.confirmedIncome) + amount(day.incomeAdjustment) -
        amount(day.estimatedExpenses) - amount(day.confirmedExpenses) - amount(day.expenseAdjustment);
      assert.equal(amount(day.net), net);
      assert.equal(amount(day.tracked), last + net);
      last += net;
    }
  });
}

test('exact arithmetic preserves currency scale and rounds percent ties to even', async () => {
  assert.deepEqual([roundedRatio(5n, 2n), roundedRatio(7n, 2n), roundedRatio(-5n, 2n), roundedRatio(-7n, 2n)],
    [2n, 4n, -2n, -4n]);
  for (const [currency, original, income, expense, expected] of [
    ['INR', '100000000.01', '1.01', '3.02', '99999985.94'], ['EUR', '100.01', '1.01', '3.02', '85.94'],
    ['USD', '0.01', '0.03', '0.01', '0.15'], ['JPY', '12', '5', '8', '-9']
  ]) {
    const body = manualInput([], { currency, manual: { startingBalance: original, dailyIncome: income, dailyExpense: expense } });
    const result = await runSimulation(1, body, options);
    assert.equal(result.baseline.summary.closing, expected);
  }
});

test('future assumptions preserve earlier rows and compatible order does not change outputs', async () => {
  const purchase = { id: 'a', type: 'purchase', date: '2024-03-03', amount: '18.00' };
  const extra = { id: 'b', type: 'expense', date: '2024-03-03', amount: '6.00' };
  const first = await runSimulation(1, manualInput([purchase, extra]), options);
  assert.deepEqual(first, await runSimulation(1, manualInput([extra, purchase]), options));
  assert.deepEqual(first.baseline.path.slice(0, 5), first.scenarios[0].path.slice(0, 5));
  assert.equal(first.scenarios[0].summary.closing, '111.00');
});

test('account inputs keep schedule replacements, overlays and overdue settlement distinct', () => {
  const salary = '024dd86a-2b92-43fb-8fa5-2254f00f729c';
  const rent = 'a2a164fb-d0b0-41cb-aca2-a8bd11de9572';
  const debt = '9f3fdbb7-8f60-495e-8c9c-d74350589e05';
  const request = simulationInput({ currency: 'USD', mode: 'account', horizon: '7d', scenarios: [
    { name: 'Plan', assumptions: [
      { id: 'salary', type: 'incomeChange', scope: 'schedule', scheduleId: salary,
        operation: 'replace', amount: '30.00', start: '2024-02-28' },
      { id: 'rent', type: 'expenseChange', scope: 'schedule', scheduleId: rent,
        operation: 'replace', amount: '17.00', start: '2024-02-28' },
      { id: 'overdue', type: 'settleOverdue', scheduleId: debt, due: '2024-02-26', date: '2024-02-28' },
      { id: 'added', type: 'recurringExpense', start: '2024-02-28', end: '2024-02-29', amount: '5.00', frequency: 'DAILY' }
    ] }
  ] }, fixture.origin);
  const obligations = [{ id: salary, due: '2024-02-28', kind: 'income', amount: 2000n },
    { id: rent, due: '2024-02-28', kind: 'expense', amount: 2000n },
    { id: debt, due: '2024-02-28', kind: 'expense', amount: 300n }];
  const overdue = [{ id: debt, due: '2024-02-26', kind: 'expense', amount: 200n }];
  const days = request.window.days.map(date => ({ date, provenance: 'predictive', income: 0n, expense: 0n }));
  const input = { starting: 10000n, days, obligations, overdue };
  const result = simulate(request, input);
  assert.equal(result.baseline.summary.closing, '97.00');
  assert.equal(result.scenarios[0].summary.closing, '98.00');
  assert.equal(result.scenarios[0].path[1].confirmedExpenses, '23.00');
  assert.equal(result.scenarios[0].path[1].expenseAdjustment, '4.00');
  assert.throws(() => simulate(request, { ...input, obligations: obligations.slice(1) }), { code: 'SIMULATION_SCHEDULE_UNAVAILABLE' });
});

test('strict contract rejects unsupported currency, amounts, dates, horizon, reference, scope and excess inputs', async () => {
  const purchase = { id: 'p', type: 'purchase', date: '2024-02-29', amount: '1.00' };
  for (const body of [
    manualInput([], { ownerId: 88 }), manualInput([], { accountId: 'foreign' }), manualInput([], { currency: 'GBP' }),
    manualInput([purchase], { currency: 'JPY' }), manualInput([{ ...purchase, amount: '1e3' }]),
    manualInput([{ ...purchase, amount: '1\n' }]), manualInput([{ ...purchase, amount: 1 }]),
    manualInput([{ ...purchase, date: '2024-02-30' }]), manualInput([{ ...purchase, date: '2024-03-07' }]),
    manualInput([{ ...purchase, amount: '0.00' }]), manualInput([], { horizon: '18m' }),
    manualInput([], { asOf: '2024-02-28' }), manualInput([], { manual: { startingBalance: '100.00' } }),
    manualInput([purchase, purchase]), manualInput(Array.from({ length: limits.assumptions + 1 }, (_, id) => ({ ...purchase, id: 'x' + id }))),
    manualInput([], { scenarios: Array.from({ length: limits.scenarios + 1 }, (_, i) => ({ name: String(i), assumptions: [] })) }),
    manualInput([{ id: 'c', type: 'incomeChange', start: '2024-02-28', operation: 'pause' }])
  ]) {
    assert.throws(() => simulationInput(body, fixture.origin), { code: 'INVALID_SIMULATION_INPUT' });
  }
  const adjustment = { id: 'x', type: 'incomeChange', scope: 'estimated', start: '2024-02-28', operation: 'pause' };
  await assert.rejects(runSimulation(1, manualInput([adjustment, { ...adjustment, id: 'y' }]), options), { code: 'SIMULATION_CONFLICT' });
  await assert.rejects(runSimulation(1, manualInput([], { reserves: { goal: '20.00' } }), options), { code: 'SIMULATION_RESERVE_REQUIRED' });
});

test('long assumptions are explicit and leap/month-end recurrence stays anchored', async () => {
  assert.equal(windowOf('2024-02-29', '12m').end, '2025-02-28');
  const unavailable = await runSimulation(1, { currency: 'EUR', mode: 'account', horizon: '12m',
    scenarios: [{ name: 'Plan', assumptions: [] }] }, options);
  assert.equal(unavailable.reason, 'continuation_required');
  const past = await runSimulation(1, { currency: 'EUR', mode: 'account', asOf: '2024-02-26', horizon: '7d',
    scenarios: [{ name: 'Plan', assumptions: [] }] }, options);
  assert.equal(past.reason, 'historical_snapshot_unavailable');
  const plan = [{ id: 'bill', type: 'recurringExpense', amount: '1.00', start: '2024-03-31', end: '2024-06-30', frequency: 'MONTHLY' }];
  const report = await runSimulation(1, manualInput(plan, { horizon: '12m' }), options);
  assert.deepEqual(report.scenarios[0].path.filter(row => row.expenseAdjustment !== '0.00').map(row => row.date),
    ['2024-03-31', '2024-04-30', '2024-05-31', '2024-06-30']);
  assert.ok(report.scenarios[0].path.length <= 367);
  assert.equal(report.scenarios[0].closingDifference, '-4.00');
});

test('fixture source is versioned and machine-readable', t => {
  t.diagnostic(JSON.stringify({ version: fixture.version, cases: fixture.cases.length,
    hash: createHash('sha256').update(bytes).digest('hex') }));
  assert.equal(new Set(fixture.cases.map(row => row.name)).size, 16);
});
