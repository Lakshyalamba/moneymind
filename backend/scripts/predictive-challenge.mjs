import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { forecastWindow } from '../src/modules/predictive/contract.js';
import { estimateBand, fitForecast, predict } from '../src/modules/predictive/model.js';
import { detectAnomalies } from '../src/modules/predictive/anomalies.js';
import { dateAt } from '../src/tests/fixtures/predictive/history.mjs';

const data = readFileSync(new URL('../src/tests/fixtures/predictive/independent-challenges.json', import.meta.url));
const digest = createHash('sha256').update(data).digest('hex');
assert.equal(digest, '988b0f3af09200581b610dba404ba0ed0268374c9a44a938e8ed21e00e8eec4a');
const config = JSON.parse(data);
assert.equal(config.start, dateAt(0));
const sum = rows => rows.reduce((a, b) => a + b, 0);

function materialize(scenario, seed) {
  const expenses = [];
  const daily = Array.from({ length: config.days }, (_, index) => {
    const date = dateAt(index), week = Math.floor(index / 7), weekday = index % 7;
    const wave = (index * seed + week * 5) % 13;
    let regular = scenario === 'stable' ? seed : seed + wave;
    if (scenario === 'weekday') regular = weekday === 2 ? 370 : weekday === 5 ? 190 : 40;
    if (scenario === 'rising-discretionary') regular += Math.floor(index * 1.1);
    if (scenario === 'sparse' && index % 47 !== 0) regular = 0;
    if (scenario === 'zero-activity' && index >= 76 && index < 155) regular = 0;
    const recurring = scenario === 'month-end-bill' && dateAt(index + 1).slice(8) === '01' ? 300 : 0;
    const large = scenario === 'legitimate' && index === 137 ? 800 : 0;
    const injected = scenario === 'injected' && index === 138 ? 9 : 0;
    const expense = regular + recurring + large + 124 * injected;
    let income = weekday === 3 ? 1100 : 0;
    if (scenario === 'income-cut' && index >= config.origin) income = weekday === 3 ? 240 : 0;
    if (scenario === 'irregular-income') income = index % 13 === wave ? 550 + seed * wave : 0;
    for (const [amount, category, isRecurring] of [
      [regular, 'Home', false], [large, 'One-off equipment', false], [recurring, 'Confirmed bill', true],
      ...Array.from({ length: injected }, () => [124, 'Home', false])
    ]) if (amount) expenses.push({ id: expenses.length + 1, date, amount: BigInt(amount), category, recurring: isRecurring });
    return { date, expense, income, discretionaryExpense: BigInt(expense - recurring),
      count: Number(Boolean(regular)) + Number(Boolean(income)) + Number(Boolean(large)) + Number(Boolean(recurring)) + injected,
      missing: scenario === 'missing' && index >= 90 && index < 107 };
  });
  return { daily, expenses };
}

const rows = config.cases.map(([id, currency, scenario, seed]) => {
  const { daily, expenses } = materialize(scenario, seed);
  const available = daily.slice(0, config.origin);
  const cutoff = dateAt(config.origin);
  const state = available.some(row => row.missing) ? 'missing' :
    available.filter(row => row.expense > 0).length < 6 ? 'sparse' : 'ready';
  const anomaly = state === 'ready' ? detectAnomalies(available, expenses.filter(row => row.date < cutoff)) : { status: 'insufficient_data', items: [] };
  const types = [...new Set(anomaly.items.map(item => item.type))].sort();
  const cases = config.horizons.map(horizon => {
    const window = forecastWindow(cutoff, horizon);
    const offset = window.days.indexOf(window.start), days = window.days.length - offset;
    if (state !== 'ready') return { horizon, status: state };
    const effectiveOffset = offset + (window.trainingGap ?? 0);
    const train = available.map(row => row.expense);
    const target = daily.filter(day => day.date >= window.start && day.date <= window.end);
    assert.equal(target.length, days);
    const fit = fitForecast(train, { offset: effectiveOffset, days });
    const point = sum(fit.daily.slice(effectiveOffset));
    const mean = sum(predict('historical_mean', train, effectiveOffset + days).slice(effectiveOffset));
    const actual = sum(target.map(row => row.expense));
    const band = estimateBand(point, fit.horizonBand);
    const income = fitForecast(available.map(row => row.income), { offset: effectiveOffset, days });
    return { horizon, method: fit.method, actual, forecast: point, absoluteError: Math.abs(point - actual),
      meanAbsoluteError: Math.abs(mean - actual), covered: band.low === null ? null : actual >= band.low && actual <= band.high,
      predictedIncome: sum(income.daily.slice(effectiveOffset)), actualIncome: sum(target.map(row => row.income)) };
  });
  const verified = [];
  if (scenario === 'weekday') {
    const expected = daily[config.origin + 1].expense;
    const forecast = fitForecast(available.map(row => row.expense), { days: 7, offset: 1, fixedMethod: 'seasonal_naive_7' });
    assert.equal(forecast.daily[1], expected);
    verified.push('weekday_for_first_future_date');
  }
  if (scenario === 'stable') assert.ok(cases.every(row => row.absoluteError === 0));
  const expectedTypes = scenario === 'injected'
    ? ['category_spike', 'large_purchase', 'transaction_frequency', 'weekday_spending'] : [];
  const detected = types.filter(type => expectedTypes.includes(type));
  const missed = expectedTypes.filter(type => !types.includes(type));
  const extra = types.filter(type => !expectedTypes.includes(type));
  if (['missing', 'sparse'].includes(scenario)) assert.ok(cases.every(row => row.status === state));
  return { id, currency, scenario, state, anomaly: { state: anomaly.status, types, detected, missed, extra }, verified, cases };
});
console.log(JSON.stringify({ version: config.version, digest, origin: dateAt(config.origin), units: 'minor', rows }, null, 2));
