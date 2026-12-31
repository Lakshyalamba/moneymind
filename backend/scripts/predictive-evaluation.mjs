import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { currencyScale } from '../src/shared/finance/money.js';
import { forecastWindow, limits } from '../src/modules/predictive/contract.js';
import { average, estimateBand, fitForecast, methodNames, predict } from '../src/modules/predictive/model.js';
import { detectAnomalies } from '../src/modules/predictive/anomalies.js';
import { dateAt, syntheticDays, trajectory } from '../src/tests/fixtures/predictive/history.mjs';

const fixture = readFileSync(new URL('../src/tests/fixtures/predictive/trajectories.json', import.meta.url));
const datasetHash = createHash('sha256').update(fixture).digest('hex');
assert.equal(datasetHash, 'b0021a3116f75aac89ab7d4fd9eb66aac280610417eb27039706dc8957fc8882');
const generator = readFileSync(new URL('../src/tests/fixtures/predictive/history.mjs', import.meta.url));
const generatorHash = createHash('sha256').update(generator).digest('hex');
assert.equal(generatorHash, '7e424d04f7680a0b25e99b609ed8f94a47fe4cf389619e2acfce1a76e803478c');
const config = JSON.parse(fixture);
const split = process.argv[2] ?? 'evaluation';
assert.ok(['development', 'evaluation'].includes(split));

const sum = values => values.reduce((total, value) => total + value, 0);
const divide = (a, b) => b ? a / b : null;
const round = value => value === null ? null : Number(value.toFixed(4));
const chosen = config.trajectories.map((spec, index) => trajectory(spec, config.length, index + 1));
const records = chosen.flatMap(row => row.records);
const selected = chosen.filter(row => row.split === split);
const outcomes = [];
const cash = [];
const challenges = [];
const marks = { tp: 0, fp: 0, tn: 0, fn: 0, abstainedWindows: 0 };
let forecastAttempts = 0, coldStartAbstentions = 0, missingAbstentions = 0;
const counts = Object.fromEntries(methodNames.map(name => [name, 0]));
const start = performance.now();

for (const row of selected) {
  const truth = syntheticDays(row, dateAt(config.length + 80), config.length, records).daily;
  for (let origin = config.originStart; origin + 7 < config.length; origin += config.originStride) {
    const asOf = dateAt(origin);
    const { daily } = syntheticDays(row, asOf, origin, records);
    const usable = daily.slice(-limits.lookback);
    for (const horizon of config.horizons) {
      const window = forecastWindow(asOf, horizon);
      if (window.end >= dateAt(config.length)) continue;
      const startIndex = window.days.indexOf(window.start);
      const offset = startIndex + window.trainingGap, days = window.days.length - startIndex;
      if (truth.some(day => day.date >= window.start && day.date <= window.end && day.missing)) continue;
      forecastAttempts++;
      const missing = usable.some(day => day.missing);
      const cold = usable.filter(day => day.expense > 0n).length < 6;
      if (missing || cold) {
        if (missing) missingAbstentions++;
        else coldStartAbstentions++;
        continue;
      }
      const train = usable.map(day => Number(day.expense));
      const actual = sum(truth.filter(day => day.date >= window.start && day.date <= window.end).map(day => Number(day.expense)));
      const scale = average(train.slice(7).map((value, index) => Math.abs(value - train[index]))) * days;
      const fitted = fitForecast(train, { offset, days });
      assert.ok(fitted);
      counts[fitted.method]++;
      const predictions = Object.fromEntries(methodNames.map(name => [name, sum(predict(name, train, days + offset).slice(offset))]));
      const estimate = sum(fitted.daily.slice(offset));
      const band = estimateBand(estimate, fitted.horizonBand);
      const outcome = { id: row.id, scenario: row.scenario, currency: row.currency, origin: asOf, horizon, actual,
        chosenMethod: fitted.method, selected: estimate, models: predictions, scale,
        band: band.low === null ? null : { low: band.low, high: band.high,
          covered: actual >= band.low && actual <= band.high, samples: band.samples } };
      outcomes.push(outcome);
      if (row.scenario === 'recurring') {
        const discretionary = fitForecast(usable.map(day => Number(day.discretionaryExpense)), { offset, days });
        const income = fitForecast(usable.map(day => Number(day.income)), { offset, days });
        const target = truth.filter(day => day.date >= window.start && day.date <= window.end);
        const actualNet = sum(target.map(day => Number(day.income - day.expense)));
        const known = row.schedule.availableAt <= asOf
          ? window.days.slice(startIndex).filter(row.due).length * row.schedule.amount : 0;
        const forecastIncome = sum(income.daily.slice(offset));
        cash.push({ currency: row.currency, horizon, actual: actualNet,
          withoutSchedule: forecastIncome - estimate,
          recurrenceAware: forecastIncome - sum(discretionary.daily.slice(offset)) - known });
      }
    }
  }
  for (const origin of [84, 112, 140, 166, 194]) {
    const fixed = syntheticDays(row, dateAt(origin), origin, records);
    if (fixed.daily.some(day => day.missing)) { marks.abstainedWindows++; continue; }
    const observed = detectAnomalies(fixed.daily, fixed.expenses);
    if (observed.status !== 'ready') { marks.abstainedWindows++; continue; }
    const lastSeven = fixed.daily.slice(-7).map(day => day.date);
    for (const label of config.anomalyLabels) {
      const predicted = observed.items.some(item => item.type === label);
      const expected = lastSeven.some(day => row.labels.get(day)?.includes(label));
      const mark = expected ? (predicted ? 'tp' : 'fn') : (predicted ? 'fp' : 'tn');
      marks[mark]++;
      if (mark === 'fp' || mark === 'fn') challenges.push({ id: row.id, origin: dateAt(origin), label, mark });
    }
  }
}

function byGroup(rows, id, summarize) {
  const groups = Map.groupBy(rows, id);
  return Object.fromEntries([...groups].sort(([a], [b]) => a.localeCompare(b)).map(([key, group]) => [key, summarize(group)]));
}

function score(rows, pick, currency) {
  const errors = rows.map(row => Math.abs(pick(row) - row.actual));
  const divisor = 10 ** currencyScale(currency);
  const normalized = rows.flatMap((row, index) => row.scale ? [errors[index] / row.scale] : []);
  return {
    count: rows.length, mae: round(average(errors) / divisor), rmse: round(Math.sqrt(average(errors.map(error => error ** 2))) / divisor),
    mase: round(normalized.length ? average(normalized) : null), maseCount: normalized.length,
    wape: round(divide(sum(errors), sum(rows.map(row => Math.abs(row.actual)))))
  };
}

const level = rows => {
  const currency = rows[0].currency;
  const bands = rows.filter(row => row.band).map(row => row.band);
  return {
    selected: score(rows, row => row.selected, currency),
    baselines: Object.fromEntries(methodNames.map(name => [name, score(rows, row => row.models[name], currency)])),
    coverage: { covered: bands.filter(band => band.covered).length, calibrated: bands.length, attempts: rows.length,
      meanWidth: bands.length ? round(average(bands.map(band => band.high - band.low)) / 10 ** currencyScale(currency)) : null }
  };
};
const { tp, fp, tn, fn } = marks;
console.log(JSON.stringify({
  datasetVersion: config.version, protocolVersion: 2, datasetHash, generatorHash, split, owners: selected.length, trajectories: selected.map(({ id, scenario, currency }) => ({ id, scenario, currency })),
  currencies: [...new Set(selected.map(row => row.currency))].sort(), forecastAttempts, coldStartAbstentions,
  missingAbstentions, forecastOrigins: new Set(outcomes.map(row => row.origin)).size,
  evaluatedOwnerOrigins: new Set(outcomes.map(row => row.id + ':' + row.origin)).size, selection: counts,
  currencyHorizon: byGroup(outcomes, row => row.currency + '/' + row.horizon, level),
  scenarioHorizon: byGroup(outcomes, row => row.scenario + '/' + row.currency + '/' + row.horizon, level),
  cashFlow: byGroup(cash, row => row.currency + '/' + row.horizon, rows => ({
    withoutSchedule: score(rows, row => row.withoutSchedule, rows[0].currency),
    recurrenceAware: score(rows, row => row.recurrenceAware, rows[0].currency)
  })),
  anomalies: { ...marks, precision: round(divide(tp, tp + fp)), recall: round(divide(tp, tp + fn)),
    f1: round(divide(2 * tp, 2 * tp + fp + fn)), falsePositiveRate: round(divide(fp, fp + tn)), challenges },
  misses: outcomes.filter(row => Math.abs(row.selected - row.actual) > Math.abs(row.models.historical_mean - row.actual))
    .reduce((total, row) => ({ ...total, [row.scenario]: (total[row.scenario] ?? 0) + 1 }), {}),
  elapsedMs: Math.round(performance.now() - start), rssBytes: process.memoryUsage().rss
}, null, 2));
