import { performance } from 'node:perf_hooks';
import { prisma } from '../../shared/database/client.js';
import { formatDate } from '../../shared/utils/date.js';
import { version as forecastVersion, money } from '../predictive/contract.js';
import { readFeatures } from '../predictive/features.js';
import { fitCashModels } from '../predictive/service.js';
import { limits, simulationInput } from './contract.js';
import { simulate } from './engine.js';

const sum = values => values.reduce((total, value) => total + value, 0n);
const zero = { dailyIncome: 0n, dailyExpense: 0n };

function makeDays(window, model, assumptions) {
  return window.days.map((date, index) => {
    if (index === 0) return { date, provenance: 'opening_snapshot', income: 0n, expense: 0n };
    if (model && date <= window.forecast.end) {
      return { date, provenance: 'predictive', income: BigInt(model.income.daily[index]),
        expense: BigInt(model.discretion.daily[index]) };
    }
    return { date, provenance: 'assumption', income: assumptions.dailyIncome, expense: assumptions.dailyExpense };
  });
}

function scheduleSummary(rows, currency) {
  const groups = Map.groupBy(rows, row => row.id);
  return [...groups.values()].map(group => {
    const first = group[0];
    return { id: first.id, name: first.name, kind: first.kind, firstDate: first.due, lastDate: group.at(-1).due,
      occurrences: group.length, nextAmount: money(first.amount, currency), total: money(sum(group.map(row => row.amount)), currency) };
  });
}

const limitations = [
  'Future balances are conditional estimates. The simulator has no probabilities or cash-balance confidence intervals.',
  'Tracked balances may include archived accounts and are different from liquid cash or total wealth.',
  'Overdue items stay outside baseline cash flow. Only the earliest pending item per schedule is shown and can be explicitly settled once.',
  'Virtual reserves are earmarks inside tracked balance. Uncovered reserves remain designated and cannot fund withdrawals or count toward a savings goal.',
  'Purchase checkpoints apply the model’s daily flows before purchases. They do not establish intraday cash availability.'
];

export async function runSimulation(owner, body, { db = prisma, now = new Date(), timing = () => {} } = {}) {
  const today = formatDate(now);
  const request = simulationInput(body, today);
  const { version, currency, mode, horizon, window, continuation, manual, rules } = request;
  const meta = { version, currency, horizon, mode, asOf: window.asOf, end: window.end, uncertainty: 'unavailable' };
  const unavailable = reason => ({ ...meta, status: 'unavailable', reason, limitations });
  if (mode === 'account' && window.asOf !== today) return unavailable('historical_snapshot_unavailable');
  if (mode === 'account' && window.extended && !continuation) return unavailable('continuation_required');

  if (continuation && !continuation.excludesConfirmed) return unavailable('continuation_scope_required');

  const began = performance.now();
  let snapshot;
  let model;
  let starting = manual?.startingBalance;
  const supplied = manual ?? continuation ?? zero;
  if (mode === 'account') {
    snapshot = await readFeatures(db, owner, { asOf: window.asOf, currency }, window.end, { obligationLimit: limits.obligations });
    if (snapshot.cutoffChanged) return unavailable('cutoff_changed');
    if (snapshot.truncated) return unavailable('source_limit');
    if (snapshot.balance === null) return unavailable('starting_balance_unavailable');
    if (snapshot.unresolved) return unavailable('incomplete_records');
    starting = snapshot.balance;
  }
  const extracted = performance.now();
  if (snapshot) {
    const offset = window.forecast.days.indexOf(window.forecast.start);
    model = fitCashModels(snapshot.daily.filter(row => row.observed), {
      days: window.forecast.days.length - offset, offset: offset + window.forecast.trainingGap
    });
    if (!model.income || !model.discretion) return unavailable('forecast_history_insufficient');
  }
  const fitted = performance.now();
  const obligations = snapshot?.obligations.items ?? [];
  const overdue = snapshot?.obligations.overdue ?? [];
  const result = simulate(request, { starting, days: makeDays(window, model, supplied), obligations, overdue });
  const quality = snapshot ? {
    status: snapshot.unassigned || overdue.length || snapshot.obligations.archived || snapshot.unresolvedSchedules ? 'partial' : 'supported',
    unassigned: snapshot.unassigned, unresolved: snapshot.unresolved, unresolvedSchedules: snapshot.unresolvedSchedules,
    archivedSchedules: snapshot.obligations.archived, historicalRows: snapshot.count, overdueCount: overdue.length
  } : { status: 'assumption_only' };
  const amount = value => value === undefined ? null : money(value, currency);
  const notes = [...limitations];
  if (snapshot && window.extended) {
    notes.push('After the P4 cutoff, supplied daily amounts exclude confirmed scheduled flows, which are added separately on their due dates.');
  }
  if (!snapshot) notes.push('This path uses hypothetical inputs only. No account balances, obligations or financial history were read.');
  const response = {
    ...meta, status: 'ready', source: {
      snapshotAt: snapshot?.snapshotAt.toISOString() ?? null, balanceOrigin: snapshot ? 'account_journal' : 'user_assumption',
      startingBalance: amount(starting), forecastVersion: model ? forecastVersion : null, forecastThrough: model ? window.forecast.end : null,
      method: model ? { income: model.income.method, expenses: model.discretion.method } : null,
      quality
    },
    assumptions: {
      initialReserve: amount(rules.initial), initialSpendable: amount(rules.initialSpendable),
      threshold: amount(rules.threshold), goal: amount(rules.goal),
      manual: manual && { dailyIncome: amount(manual.dailyIncome), dailyExpense: amount(manual.dailyExpense) },
      continuation: continuation && {
        dailyIncome: amount(continuation.dailyIncome), dailyExpense: amount(continuation.dailyExpense),
        excludesConfirmed: continuation.excludesConfirmed
      }
    },
    obligations: {
      occurrenceCount: obligations.length, schedules: scheduleSummary(obligations, currency),
      overdue: overdue.map(item => ({ ...item, amount: amount(item.amount) }))
    },
    ...result, limitations: notes
  };
  timing({ feature: extracted - began, baseline: fitted - extracted, simulation: performance.now() - fitted });
  return response;
}
