import { calendarDate } from '../../shared/finance/calendar.js';
import { FinancialError } from '../../shared/finance/financialError.js';
import { currencyScale } from '../../shared/finance/money.js';
import { formatDate, shiftDays } from '../../shared/utils/date.js';
import { daysBetween, forecastWindow, minorUnits } from '../predictive/contract.js';
import { occurrenceDate } from '../recurrence/calendar.js';

export const simulationVersion = 'simulation-v1';
export const horizons = ['7d', '30d', 'next-month', '90d', '12m'];
export const limits = Object.freeze({ scenarios: 3, assumptions: 8, obligations: 6000, body: '24kb', concurrent: 4 });
export const invalid = field => new FinancialError('Invalid simulation input', { field, code: 'INVALID_SIMULATION_INPUT' });
export const conflict = () => new FinancialError('Assumptions affect the same flow on overlapping dates', { code: 'SIMULATION_CONFLICT' });
export const missingReference = () => new FinancialError('Schedule is unavailable for this simulation', { status: 404, code: 'SIMULATION_SCHEDULE_UNAVAILABLE' });

const idPattern = /^[a-zA-Z0-9_-]{1,32}$/;
const schedulePattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const types = {
  purchase: ['date', 'amount'],
  expense: ['date', 'amount'],
  recurringExpense: ['start', 'end', 'amount', 'frequency'],
  recurringIncome: ['start', 'end', 'amount', 'frequency'],
  incomeChange: ['start', 'end', 'scope', 'scheduleId', 'operation', 'amount', 'basisPoints'],
  expenseChange: ['start', 'end', 'scope', 'scheduleId', 'operation', 'amount', 'basisPoints'],
  allocation: ['start', 'end', 'amount', 'frequency', 'direction'],
  settleOverdue: ['scheduleId', 'due', 'date']
};

function object(input, keys, field) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !keys.includes(key))) {
    throw invalid(field);
  }
}

function day(value, field) {
  try { return calendarDate(value); } catch { throw invalid(field); }
}

function amount(value, currency, field, { signed = false, positive = false } = {}) {
  if (typeof value !== 'string' || value.trim() !== value || !(signed ? /^-?\d{1,12}(?:\.\d{1,2})?$/ : /^\d{1,12}(?:\.\d{1,2})?$/).test(value)
      || (value.split('.')[1]?.length ?? 0) > currencyScale(currency)) throw invalid(field);
  const result = minorUnits(value, currency);
  if (positive && result === 0n) throw invalid(field);
  return result;
}

export function windowOf(asOf, horizon) {
  const start = calendarDate(asOf);
  const extended = horizon === '90d' || horizon === '12m';
  const forecast = forecastWindow(asOf, extended ? '30d' : horizon);
  const end = horizon === '90d' ? shiftDays(start, 90)
    : horizon === '12m' ? occurrenceDate(start, 'YEARLY', 1) : calendarDate(forecast.end);
  if (!end) throw invalid('horizon');
  return { asOf, end: formatDate(end), days: daysBetween(start, end), forecast, extended };
}

function assumption(input, currency, window) {
  const type = input?.type;
  if (typeof type !== 'string' || !Object.hasOwn(types, type)) throw invalid('assumptions.type');
  object(input, ['id', 'type', ...types[type]], 'assumptions');
  const { id, scheduleId, scope, operation, basisPoints, direction, frequency } = input;
  if (typeof id !== 'string' || !idPattern.test(id)) throw invalid('assumptions.id');
  if (scheduleId !== undefined && (typeof scheduleId !== 'string' || !schedulePattern.test(scheduleId))) throw invalid('scheduleId');
  const start = input.date ?? input.start;
  const end = input.date ?? input.end ?? window.end;
  day(start, 'assumptions.start');
  day(end, 'assumptions.end');
  if (start < window.asOf || end > window.end || start > end) throw invalid('assumptions.dates');
  const normalized = { id, type, start, end };
  if (type === 'settleOverdue') {
    day(input.due, 'due');
    if (!scheduleId || input.due > window.asOf) throw invalid('due');
    return { ...normalized, scheduleId, due: input.due };
  }
  if (type.endsWith('Change')) {
    if (!['estimated', 'schedule'].includes(scope) || (scope === 'schedule') !== Boolean(scheduleId)) throw invalid('scope');
    if (!['increase', 'decrease', 'replace', 'percent', 'pause'].includes(operation)) throw invalid('operation');
    if (operation === 'percent') {
      if (input.amount !== undefined || !Number.isSafeInteger(basisPoints) || basisPoints < -10_000 || basisPoints > 100_000) {
        throw invalid('basisPoints');
      }
      return { ...normalized, scope, scheduleId, operation, basisPoints };
    }
    if (basisPoints !== undefined || (operation === 'pause' && input.amount !== undefined)) throw invalid('assumptions');
    return { ...normalized, scope, scheduleId, operation,
      amount: operation === 'pause' ? 0n : amount(input.amount, currency, 'amount', { positive: operation !== 'replace' }) };
  }
  if (type === 'allocation' || type.startsWith('recurring')) {
    const allowed = type === 'allocation' ? ['ONCE', 'MONTHLY'] : ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'];
    if (!allowed.includes(frequency)) throw invalid('frequency');
    if (type === 'allocation' && !['deposit', 'withdraw'].includes(direction)) throw invalid('direction');
    if (frequency === 'ONCE' && input.end !== undefined) throw invalid('end');
    return { ...normalized, frequency, direction, amount: amount(input.amount, currency, 'amount', { positive: true }) };
  }
  return { ...normalized, amount: amount(input.amount, currency, 'amount', { positive: true }) };
}

function flows(input, currency, field, withBalance = false) {
  object(input, ['dailyIncome', 'dailyExpense', ...(withBalance ? ['startingBalance'] : ['excludesConfirmed'])], field);
  if (!withBalance && input.excludesConfirmed !== undefined && typeof input.excludesConfirmed !== 'boolean') {
    throw invalid(field + '.excludesConfirmed');
  }
  return {
    dailyIncome: amount(input.dailyIncome, currency, field + '.dailyIncome'),
    dailyExpense: amount(input.dailyExpense, currency, field + '.dailyExpense'),
    ...(withBalance
      ? { startingBalance: amount(input.startingBalance, currency, field + '.startingBalance', { signed: true }) }
      : { excludesConfirmed: input.excludesConfirmed === true })
  };
}

export function simulationInput(body, today) {
  object(body, ['version', 'currency', 'mode', 'horizon', 'asOf', 'manual', 'continuation', 'reserves', 'scenarios'], 'body');
  const { version = simulationVersion, currency, mode, horizon = '30d', asOf = today, reserves, scenarios } = body;
  if (version !== simulationVersion) throw invalid('version');
  try { currencyScale(currency); } catch { throw invalid('currency'); }
  if (!['account', 'assumptions'].includes(mode)) throw invalid('mode');
  if (!horizons.includes(horizon)) throw invalid('horizon');
  day(asOf, 'asOf');
  if (asOf > today) throw invalid('asOf');
  const window = windowOf(asOf, horizon);
  if ((mode === 'account' && body.manual !== undefined) ||
      (body.continuation !== undefined && (mode !== 'account' || !window.extended))) throw invalid('baseline');
  if (!Array.isArray(scenarios) || !scenarios.length || scenarios.length > limits.scenarios) throw invalid('scenarios');
  const sets = scenarios.map(scenario => {
    object(scenario, ['name', 'assumptions'], 'scenarios');
    if (typeof scenario.name !== 'string' || !scenario.name.trim() || scenario.name.length > 60 ||
      /[\p{Cc}\p{Bidi_Control}]/u.test(scenario.name)) throw invalid('scenarios.name');
    if (!Array.isArray(scenario.assumptions) || scenario.assumptions.length > limits.assumptions) throw invalid('assumptions');
    const items = scenario.assumptions.map(item => assumption(item, currency, window));
    if (new Set(items.map(item => item.id)).size !== items.length) throw invalid('assumptions.id');
    if (mode === 'assumptions' && items.some(item => item.scheduleId)) throw missingReference();
    return { name: scenario.name.trim(), assumptions: items.sort((a, b) => a.id.localeCompare(b.id)) };
  });
  if (new Set(sets.map(row => row.name)).size !== sets.length) throw invalid('scenarios.name');
  const rules = {};
  if (reserves !== undefined) {
    object(reserves, ['initial', 'initialSpendable', 'threshold', 'goal'], 'reserves');
    for (const key of ['initial', 'initialSpendable', 'threshold', 'goal']) {
      if (reserves[key] !== undefined) rules[key] = amount(reserves[key], currency, 'reserves.' + key, { signed: key === 'initialSpendable' });
    }
  }
  return { version, currency, mode, horizon, window, rules, scenarios: sets,
    manual: mode === 'assumptions' ? flows(body.manual, currency, 'manual', true) : null,
    continuation: body.continuation === undefined ? null : flows(body.continuation, currency, 'continuation') };
}
