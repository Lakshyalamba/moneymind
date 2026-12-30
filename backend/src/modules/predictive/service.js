import { performance } from 'node:perf_hooks';
import { formatDate } from '../../shared/utils/date.js';
import { prisma } from '../../shared/database/client.js';
import { forecastWindow, limits, money, optionsOf, version } from './contract.js';
import { readFeatures, summarizeBuckets } from './features.js';
import { detectAnomalies } from './anomalies.js';
import { estimateBand, fitForecast } from './model.js';

const spendDays = daily => daily.filter(row => row.expense > 0n).length;
const sum = values => values.reduce((total, value) => total + value, 0n);
const modelFor = (rows, field, config) => fitForecast(rows.map(row => Number(row[field])), config);
const unavailable = reason => ({ status: 'insufficient_data', reason });

const anomalyNotes = {
  large_purchase: 'This purchase exceeded the range of recent purchases in the same category.',
  category_spike: 'This category exceeded its recent seven-day range.',
  transaction_frequency: 'The transaction count exceeded the range for the same weekday.',
  weekday_spending: 'Discretionary spending exceeded the range for the same weekday.'
};

export function fitCashModels(observed, config) {
  if (observed.length < 28) return {};
  return {
    income: observed.filter(row => row.trackedIncomeCount).length >= 3 ? modelFor(observed, 'trackedIncome', config) : null,
    discretion: observed.filter(row => row.trackedExpenseCount).length >= 6 ? modelFor(observed, 'trackedExpense', config) : null
  };
}

function fitModels(features, window) {
  const { daily, categories } = features;
  const observed = daily.filter(row => row.observed);
  const offset = window.days.indexOf(window.start), days = window.days.length - offset;
  const config = { offset: offset + window.trainingGap, days };
  if (observed.length < 28 || features.unresolved) return { observed, config, categoryModels: [] };
  const expense = spendDays(observed) >= 6 ? modelFor(observed, 'expense', { ...config, dailyIntervals: true }) : null;
  const { income, discretion } = fitCashModels(observed, config);
  const ordered = [...categories.entries()].sort((a, b) => a[1].amount > b[1].amount ? -1
    : a[1].amount < b[1].amount ? 1 : a[0].localeCompare(b[0]));
  const categoryModels = expense ? ordered.slice(0, limits.categories).map(([category, history]) => ({
    category, count: history.count, historical: history.amount,
    model: history.recentDays.size >= 8 ? fitForecast(observed.map(row => Number(history.daily.get(row.date) ?? 0n)),
      { ...config, minimum: 42 }) : null
  })) : [];
  return { observed, config, expense, income, discretion, categoryModels };
}

function renderBand(center, errors, currency) {
  const band = estimateBand(center, errors);
  return { lower: band.low === null ? null : money(band.low, currency),
    upper: band.high === null ? null : money(band.high, currency), samples: band.samples };
}

function expensesForecast(fit, window, currency, reason) {
  if (!fit.expense) return unavailable(reason);
  const { offset } = fit.config;
  const { expense: model } = fit;
  const estimate = model.daily.slice(offset).reduce((sum, amount) => sum + amount, 0);
  return {
    status: 'ready', method: model.method, validationOrigins: model.origins,
    estimate: money(estimate, currency), ...renderBand(estimate, model.horizonBand, currency),
    daily: model.daily.slice(offset).map((amount, index) => ({ date: window.days[offset - window.trainingGap + index],
      estimate: money(amount, currency), ...renderBand(amount, model.dailyBands[offset + index], currency) })),
    categories: fit.categoryModels.map(({ category, count, historical, model: categoryFit }) => ({
      category, historical: money(historical, currency), count,
      ...(!categoryFit ? unavailable('insufficient_category_history') : {
        status: 'ready', method: categoryFit.method,
        estimate: money(sum(categoryFit.daily.slice(offset).map(BigInt)), currency)
      })
    }))
  };
}

function cashForecast(features, fit, window, currency, reason) {
  if (features.balance === null) return unavailable('no_tracked_accounts');
  if (!fit.income || !fit.discretion) return unavailable(reason === 'incomplete_records' ? reason : 'sparse_tracked_nonrecurring_activity');
  const days = new Map(window.days.map(date => [date, { income: 0n, expense: 0n }]));
  for (const item of features.obligations.items) days.get(item.due)[item.kind] += item.amount;
  let projected = features.balance;
  const rows = window.days.map((date, index) => {
    const confirmed = days.get(date);
    const expectedIncome = BigInt(fit.income.daily[index + window.trainingGap]);
    const expectedExpense = BigInt(fit.discretion.daily[index + window.trainingGap]);
    const net = expectedIncome - expectedExpense + confirmed.income - confirmed.expense;
    projected += net;
    return { date, estimatedIncome: money(expectedIncome, currency), estimatedDiscretionarySpending: money(expectedExpense, currency),
      confirmedIncome: money(confirmed.income, currency), confirmedExpense: money(confirmed.expense, currency),
      estimatedNet: money(net, currency), estimatedBalance: money(projected, currency) };
  });
  return {
    status: features.unassigned || features.obligations.overdue.length || features.obligations.archived || features.unresolvedSchedules
      ? 'partial' : 'ready',
    asOfBalance: money(features.balance, currency), estimatedClosingBalance: money(projected, currency),
    estimatedNet: money(projected - features.balance, currency),
    method: { income: fit.income.method, discretionarySpending: fit.discretion.method },
    daily: rows, uncertainty: 'unavailable'
  };
}

function obligationView(obligations, window, currency) {
  const { items, overdue, archived } = obligations;
  const shown = items.filter(row => row.due >= window.start);
  const subtotal = kind => money(sum(shown.filter(row => row.kind === kind).map(row => row.amount)), currency);
  const show = rows => rows.slice(0, 12).map(row => ({ ...row, amount: money(row.amount, currency) }));
  return { count: shown.length, items: show(shown), income: subtotal('income'), expense: subtotal('expense'),
    overdueCount: overdue.length, overdue: show(overdue), archivedSchedules: archived };
}

function anomalyView(features, observed, currency) {
  if (features.unresolved) return unavailable('incomplete_records');
  const { status, items } = detectAnomalies(observed, features.expenses);
  if (status !== 'ready') return unavailable('insufficient_anomaly_history');
  return { status, items: items.map(item => {
    const frequency = item.type === 'transaction_frequency';
    const format = value => frequency ? value : money(value, currency);
    return { ...item, explanation: anomalyNotes[item.type], observed: format(item.observed),
      range: { low: format(item.range.low), high: format(item.range.high) },
      evidence: item.evidence.map(id => 'transaction:' + id) };
  }) };
}

const commonLimitations = [
  'Forecasts estimate future activity from recorded history and confirmed schedules.',
  'Zero means no recorded activity inside the observed window. Missing history appears as unavailable.',
  'Category estimates are independent. They do not add up to the total forecast.',
  'Ranges show observed model errors inside the current snapshot. Coverage for live accounts is unknown.',
  'Tracked balances can include archived-account balances. Cash projections omit overdue obligations and estimated balance ranges.'
];

export async function getPredictiveIntelligence(owner, query, { db = prisma, now = new Date(), timing = () => {} } = {}) {
  const today = formatDate(now);
  const options = optionsOf(query, today);
  const { asOf, currency, horizon } = options;
  const window = forecastWindow(asOf, horizon);
  const metadata = { version, currency, horizon, asOf, generatedAt: now.toISOString(), window: { start: window.start, end: window.end } };
  if (asOf !== today) {
    return { ...metadata, status: 'unavailable', reason: 'historical_snapshot_unavailable',
      limitations: ['MoneyMind cannot reconstruct historical corrections, category edits, or schedule changes. Use the current UTC date.'] };
  }
  const started = performance.now();
  const features = await readFeatures(db, owner, options, window.end);
  const extracted = performance.now();
  if (features.cutoffChanged) {
    return { ...metadata, status: 'unavailable', reason: 'cutoff_changed',
      limitations: ['The UTC date changed before the financial snapshot was acquired. Retry for the new date.'] };
  }
  if (features.truncated) {
    timing({ feature: extracted - started });
    return { ...metadata, status: 'unavailable', reason: 'source_limit',
      limitations: ['The safe transaction or schedule limit was reached. No estimate was computed from a truncated history.'] };
  }
  const fit = fitModels(features, window);
  const fitted = performance.now();
  const { observed } = fit;
  const reason = features.unresolved ? 'incomplete_records' : !observed.length ? 'no_history'
    : observed.length < 28 ? 'short_history' : 'sparse_activity';
  const expense = expensesForecast(fit, window, currency, reason);
  const response = {
    ...metadata, dataCutoffAt: features.snapshotAt.toISOString(), status: expense.status === 'ready' ? 'ready' : 'insufficient_data',
    source: { observations: observed.length, rows: features.count, training: observed.length
      ? { start: observed[0].date, end: observed.at(-1).date } : null,
    unresolved: features.unresolved, unassigned: features.unassigned, unresolvedSchedules: features.unresolvedSchedules,
    complete: features.unresolved === 0, suitability: features.unresolved ? 'incomplete' : observed.length >= 56 ? 'seasonal'
      : observed.length >= 28 ? 'short_term' : observed.length ? 'sparse' : 'none' },
    history: {
      daily: features.daily.slice(-60).map(row => ({
        date: row.date, weekday: new Date(row.date + 'T00:00:00Z').getUTCDay(), month: row.date.slice(0, 7),
        income: row.observed ? money(row.income, currency) : null,
        expense: row.observed ? money(row.expense, currency) : null,
        net: row.observed ? money(row.income - row.expense, currency) : null,
        count: row.observed ? row.count : null
      })),
      weekly: summarizeBuckets(features.daily, currency, 'week'),
      monthly: summarizeBuckets(features.daily, currency, 'month'),
      balances: features.balances.slice(-60),
      categories: [...features.categories].sort((a, b) => a[1].amount === b[1].amount
        ? a[0].localeCompare(b[0]) : a[1].amount > b[1].amount ? -1 : 1)
        .slice(0, 12).map(([category, summary]) => ({ category, count: summary.count, expense: money(summary.amount, currency) }))
    },
    expense, cash: cashForecast(features, fit, window, currency, reason),
    obligations: obligationView(features.obligations, window, currency),
    anomalies: anomalyView(features, observed, currency), limitations: commonLimitations
  };
  timing({ feature: extracted - started, model: fitted - extracted, projection: performance.now() - fitted });
  return response;
}
