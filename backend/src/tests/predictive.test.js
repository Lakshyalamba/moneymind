import assert from 'node:assert/strict';
import test from 'node:test';
import { calendarDate } from '../shared/finance/calendar.js';
import { daysBetween, forecastWindow, minorUnits, money, optionsOf } from '../modules/predictive/contract.js';
import { dailyFeatures, summarizeBuckets, upcomingObligations } from '../modules/predictive/features.js';
import { estimateBand, fitForecast, predict } from '../modules/predictive/model.js';
import { detectAnomalies } from '../modules/predictive/anomalies.js';
import { dateAt, knownTransactions, syntheticDays, trajectory } from './fixtures/predictive/history.mjs';

test('predictive contract separates currencies, horizons and valid UTC cutoffs', () => {
  for (const currency of ['INR', 'USD', 'EUR', 'JPY']) {
    assert.deepEqual(optionsOf({ currency, horizon: '7d', asOf: '2024-02-29' }, '2024-03-01'),
      { currency, horizon: '7d', asOf: '2024-02-29' });
  }
  for (const query of [{ asOf: '2024-02-30' }, { asOf: '2024-03-02' }, { currency: ['USD'] },
    { currency: 'GBP' }, { ownerId: '1' }, { horizon: '900d' }]) {
    assert.throws(() => optionsOf(query, '2024-03-01'), { code: 'INVALID_PREDICTIVE_INPUT' });
  }
  const { start, end, days } = forecastWindow('2024-01-31', 'next-month');
  assert.equal(start, '2024-02-01');
  assert.equal(end, '2024-02-29');
  assert.equal(days.length, 29);
  assert.equal(money(minorUnits('99999999.99', 'EUR') + 2n, 'EUR'), '100000000.01');
  assert.equal(money(-5n, 'EUR'), '-0.05');
  assert.equal(money(356n, 'JPY'), '356');
});

test('canonical features keep genuine zero and uncovered days separate and reconcile periods exactly', () => {
  const dates = daysBetween(calendarDate('2024-04-01'), calendarDate('2024-04-30'));
  const rows = [
    { financialDate: calendarDate('2024-04-02'), id: 1, amount: '1.01', kind: 'expense', category: 'Food', accountPosting: {}, recurringOccurrence: null },
    { financialDate: calendarDate('2024-04-05'), id: 2, amount: '30.00', kind: 'income', category: 'Pay', accountPosting: {}, recurringOccurrence: {} },
    { financialDate: calendarDate('2024-04-08'), id: 3, amount: '3.06', kind: 'expense', category: 'Food', accountPosting: null, recurringOccurrence: null }
  ];
  const feature = dailyFeatures(rows, dates, 'USD', '2024-04-02');
  assert.equal(feature.daily[0].observed, false);
  assert.equal(feature.daily[2].observed, true);
  assert.equal(feature.daily[2].expense, 0n);
  assert.equal(feature.daily[4].income, 3000n);
  assert.equal(feature.daily[4].trackedIncome, 0n);
  assert.equal(feature.daily[7].trackedExpense, 0n);
  assert.equal(feature.categories.get('Food').amount, 407n);
  assert.deepEqual(summarizeBuckets(feature.daily, 'USD', 'month'), [{
    start: '2024-04-01', coveredDays: 29, complete: false, count: 3, income: '30.00', expense: '4.07', net: '25.93'
  }]);
  assert.equal(summarizeBuckets(feature.daily, 'USD', 'week')[1].complete, true);
});

test('forecast keeps simpler baselines on ties and exposes unavailable or empirical uncertainty', () => {
  assert.equal(fitForecast(Array(27).fill(0), { days: 7 }), null);
  const constant = fitForecast(Array(90).fill(54), { days: 7 });
  assert.equal(constant.method, 'historical_mean');
  assert.deepEqual(constant.daily, Array(7).fill(54));
  assert.deepEqual(estimateBand(378, constant.horizonBand), { low: 378, high: 378, samples: 8 });
  assert.deepEqual(estimateBand(10, null), { low: null, high: null, samples: 0 });
  const seasonal = Array.from({ length: 120 }, (_, index) => index % 7 === 2 ? 80 : 5);
  const chosen = fitForecast(seasonal, { days: 7, dailyIntervals: true });
  assert.equal(chosen.method, 'seasonal_naive_7');
  assert.deepEqual(chosen.daily, predict('seasonal_naive_7', seasonal, 7));
  assert.equal(chosen.dailyBands.length, 7);
});

test('recurring read preserves leap anchors, inclusive end, deduplication and overdue or archived states', () => {
  const template = {
    id: 'month', name: 'Fixture bill', kind: 'expense', frequency: 'MONTHLY', amount: '17.69',
    anchorDate: calendarDate('2024-01-31'), nextDue: calendarDate('2024-01-31'), nextIndex: 0,
    endDate: calendarDate('2024-03-31'), account: { archivedAt: null }
  };
  const day = '2024-02-15';
  const paid = upcomingObligations([template], [{ scheduleId: 'month', dueDate: calendarDate('2024-02-29') }],
    day, '2024-04-10', 'EUR');
  assert.deepEqual(paid.items.map(row => row.due), ['2024-03-31']);
  assert.deepEqual(paid.overdue.map(row => row.due), ['2024-01-31']);
  const pending = upcomingObligations([template, { ...template, id: 'closed', account: { archivedAt: new Date() } }], [],
    day, '2024-04-10', 'EUR');
  assert.deepEqual(pending.items.map(row => row.due), ['2024-02-29', '2024-03-31']);
  assert.equal(pending.archived, 1);
});

test('versioned synthetic features exclude future knowledge, transfers, and foreign or different-currency data', () => {
  const fixture = trajectory(['test', 'development', 'USD', 'late-correction', 508], 224, 17);
  const original = syntheticDays(fixture, dateAt(62), 62);
  const extra = [
    { id: 600, owner: 17, currency: 'USD', kind: 'expense', date: dateAt(21), availableAt: dateAt(63), amount: 50000 },
    { id: 601, owner: 17, currency: 'USD', kind: 'expense', date: dateAt(65), availableAt: dateAt(40), amount: 70000 },
    { id: 602, owner: 18, currency: 'USD', kind: 'expense', date: dateAt(21), availableAt: dateAt(40), amount: 88000 },
    { id: 603, owner: 17, currency: 'JPY', kind: 'expense', date: dateAt(21), availableAt: dateAt(40), amount: 96000 },
    { id: 604, owner: 17, currency: 'USD', kind: 'transfer', date: dateAt(21), availableAt: dateAt(40), amount: 95000 },
    { ...fixture.records.find(row => row.reconciled), availableAt: dateAt(90), void: true }
  ];
  const revised = [...fixture.records, ...extra];
  assert.deepEqual(syntheticDays(fixture, dateAt(62), 62, revised), original);
  assert.notDeepEqual(syntheticDays(fixture, dateAt(92), 62, revised), syntheticDays(fixture, dateAt(92), 62));
  assert.ok(!knownTransactions(revised, { owner: 17, currency: 'USD', cutoff: dateAt(62), lastDate: dateAt(61) })
    .some(row => row.id >= 600));
});

test('robust detection raises explained anomalies and excludes recurring amounts and sparse histories', () => {
  const row = trajectory(['test', 'development', 'USD', 'injections', 9017], 224, 1);
  const sample = syntheticDays(row, dateAt(166), 166);
  const anomalies = detectAnomalies(sample.daily, sample.expenses);
  assert.deepEqual([...new Set(anomalies.items.map(item => item.type))].sort(),
    ['category_spike', 'large_purchase', 'transaction_frequency', 'weekday_spending']);
  assert.ok(anomalies.items.every(item => item.observed > item.range.high && item.period.end < item.date));
  const sparse = trajectory(['test-sparse', 'development', 'JPY', 'sparse', 9017], 224, 2);
  const cold = syntheticDays(sparse, dateAt(130), 130);
  assert.equal(detectAnomalies(cold.daily, cold.expenses).status, 'insufficient_data');
});

test('weekday forecasts validate the published dates after skipping the incomplete as-of day', () => {
  const window = forecastWindow('2024-02-29', 'next-month');
  const values = Array.from({ length: 119 }, (_, index) => [10, 20, 30, 40, 50, 60, 70][index % 7]);
  const fit = fitForecast(values, { offset: window.trainingGap, days: window.days.length, dailyIntervals: true,
    fixedMethod: 'seasonal_naive_7' });
  assert.equal(window.start, '2024-03-01');
  assert.equal(fit.daily[window.trainingGap], 20);
  assert.equal(fit.daily.slice(window.trainingGap).length, 31);
  assert.deepEqual(estimateBand(20, { low: -600, high: 10, samples: 8 }), { low: 0, high: 30, samples: 8 });
  assert.equal(fitForecast(values.slice(0, 49), { offset: window.trainingGap, days: 30 }).horizonBand, null);
});

test('independent temporal fixture preserves the origin across late edits and avoids future occurrence and threshold leakage', () => {
  const owner = 810, currency = 'EUR', origin = dateAt(97), lastDate = dateAt(96);
  const seed = trajectory(['early', 'development', currency, 'weekday', 178], 160, owner);
  const canonical = seed.records.find(record => record.kind === 'expense');
  const state = [
    ...seed.records,
    { ...canonical, id: 1001, kind: 'opening', date: dateAt(1), availableAt: dateAt(1), amount: 3110 },
    { ...canonical, id: 1002, kind: 'schedule', date: dateAt(5), availableAt: dateAt(5), amount: 926 },
    { ...canonical, id: 1003, kind: 'occurrence', date: dateAt(99), availableAt: dateAt(20), amount: 926 }
  ];
  const base = { owner, currency, cutoff: origin, lastDate };
  const old = knownTransactions(state, base);
  const futureRevisions = [
    { ...canonical, category: 'Updated after origin', availableAt: dateAt(100) },
    { ...canonical, void: true, availableAt: dateAt(102) },
    { ...canonical, id: 1004, date: dateAt(12), availableAt: dateAt(108), reconciled: true, amount: 991 },
    { ...canonical, id: 1005, date: dateAt(15), availableAt: dateAt(109), amount: 395 },
    { ...state.find(row => row.id === 1001), availableAt: dateAt(102), amount: 1111 },
    { ...state.find(row => row.id === 1002), availableAt: dateAt(102), amount: 535 },
    { ...canonical, id: 1006, owner: owner + 1, availableAt: dateAt(4), amount: 9911 },
    { ...canonical, id: 1007, date: dateAt(112), availableAt: dateAt(6), amount: 9991 }
  ];
  assert.deepEqual(knownTransactions([...state, ...futureRevisions], base), old);
  assert.ok(!old.some(row => row.id === 1003));
  assert.notDeepEqual(knownTransactions([...state, ...futureRevisions], { ...base, cutoff: dateAt(115) }), old);
  const amounts = dataset => syntheticDays(seed, origin, 97,
    dataset.filter(record => ['expense', 'income', 'transfer'].includes(record.kind)));
  const early = amounts(state);
  const late = amounts([...state, ...futureRevisions]);
  assert.deepEqual(fitForecast(early.daily.map(row => Number(row.expense)), { days: 7, offset: 1 }),
    fitForecast(late.daily.map(row => Number(row.expense)), { days: 7, offset: 1 }));
  assert.deepEqual(detectAnomalies(early.daily, early.expenses), detectAnomalies(late.daily, late.expenses));
});
