import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runSimulation } from '../src/modules/simulation/service.js';

const bytes = readFileSync(new URL('../src/tests/fixtures/simulation/cases.json', import.meta.url));
const fixtureHash = createHash('sha256').update(bytes).digest('hex');
assert.equal(fixtureHash, 'cc9bfb481bd12fbec1c57c926eee53d9af32fa35ce848f03393a5de8d9c23f2a');
const fixture = JSON.parse(bytes);
const now = new Date(fixture.origin + 'T12:00:00Z');
const db = { $transaction() { assert.fail('Assumption-only evaluation must not read financial history'); } };
const base = { currency: fixture.currency, mode: 'assumptions',
  manual: { startingBalance: fixture.start, dailyIncome: fixture.income, dailyExpense: fixture.expense } };

const cases = [];
for (const expected of fixture.cases) {
  const result = await runSimulation(1, { ...base, ...(expected.reserves && { reserves: expected.reserves }),
    ...(expected.manual && { manual: expected.manual }), horizon: '7d',
    scenarios: [{ name: expected.name, assumptions: expected.assumptions }] }, { now, db });
  const scenario = result.scenarios[0];
  assert.equal(scenario.summary.closing, expected.closing, expected.name);
  assert.equal(scenario.closingDifference, expected.difference, expected.name);
  assert.equal(scenario.summary.reconciled, true, expected.name);
  cases.push({ name: expected.name, passed: true, endingDifference: scenario.closingDifference });
}

const workloads = {
  ...base, horizon: '12m', reserves: { initial: '10.00', initialSpendable: '90.00', goal: '500.00' },
  scenarios: [1, 2, 3].map((index) => ({ name: 'Synthetic sensitivity ' + index, assumptions: [
    { id: 'a', type: 'purchase', date: '2024-03-01', amount: String(index * 6) },
    { id: 'b', type: 'allocation', direction: 'deposit', amount: String(index * 3), start: '2024-03-31', frequency: 'MONTHLY' },
    { id: 'c', type: 'expenseChange', scope: 'estimated', operation: 'percent', basisPoints: index * 300, start: '2024-04-01' }
  ] }))
};
const times = [];
const baselineRss = process.memoryUsage().rss;
let sampledRss = baselineRss;
let last;
for (let iteration = 0; iteration < 25; iteration++) {
  const started = performance.now();
  last = await runSimulation(1, workloads, { now, db });
  times.push(performance.now() - started);
  sampledRss = Math.max(sampledRss, process.memoryUsage().rss);
  assert.ok(last.scenarios.every(row => row.summary.reconciled));
}
times.sort((a, b) => a - b);
const p = fraction => Number(times[Math.ceil(fraction * times.length) - 1].toFixed(2));
console.log(JSON.stringify({ version: fixture.version, hash: fixtureHash, cases, workload: {
  days: last.baseline.path.length, scenarios: last.scenarios.length, samples: times.length, p50Ms: p(.5), p95Ms: p(.95),
  baselineRss, sampledRss, responseBytes: Buffer.byteLength(JSON.stringify(last))
} }, null, 2));
