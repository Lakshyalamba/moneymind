import { calendarDate } from '../../shared/finance/calendar.js';
import { FinancialError } from '../../shared/finance/financialError.js';
import { formatDate } from '../../shared/utils/date.js';
import { occurrenceDate } from '../recurrence/calendar.js';
import { minorUnits, money } from '../predictive/contract.js';
import { conflict, invalid, missingReference } from './contract.js';

const zero = 0n;
const min = (a, b) => a < b ? a : b;
const max = (a, b) => a > b ? a : b;
const included = (item, date) => item.start <= date && date <= item.end;
const direction = type => type === 'incomeChange' || type === 'recurringIncome' ? 'income' : 'expense';
const reference = row => row.id + ':' + row.due;

function occurrences(item) {
  if (!item.frequency || item.frequency === 'ONCE') return [item.start];
  const start = calendarDate(item.start);
  const result = [];
  for (let index = 0; index < 367; index++) {
    const day = occurrenceDate(start, item.frequency, index);
    if (!day || formatDate(day) > item.end) break;
    result.push(formatDate(day));
  }
  return result;
}

// Compute the whole signed percentage adjustment once at currency scale, ties to even.
export function roundedRatio(value, divisor) {
  const quotient = value / divisor, remainder = value % divisor;
  const magnitude = remainder < 0n ? -remainder : remainder;
  const roundAway = 2n * magnitude > divisor || (2n * magnitude === divisor && quotient % 2n !== 0n);
  return roundAway ? quotient + (value < 0n ? -1n : 1n) : quotient;
}

function change(value, item) {
  if (item.operation === 'percent') return roundedRatio(value * (10_000n + BigInt(item.basisPoints)), 10_000n);
  if (item.operation === 'increase') return value + item.amount;
  if (item.operation === 'decrease') return max(zero, value - item.amount);
  return item.amount; // replace or pause
}

function compile(items, source) {
  const windows = [];
  const dated = new Map();
  const used = new Set();
  for (const item of items) {
    if (item.type.endsWith('Change')) {
      if (item.scheduleId && !source.obligationById.get(item.scheduleId)?.some(row =>
        row.kind === direction(item.type) && included(item, row.due))) throw missingReference();
      const key = item.scheduleId ?? item.type;
      if (windows.some(other => (other.scheduleId ?? other.type) === key && other.start <= item.end && item.start <= other.end)) {
        throw conflict();
      }
      windows.push(item);
      continue;
    }
    let settlement;
    if (item.type === 'settleOverdue') {
      settlement = source.overdue.get(item.scheduleId + ':' + item.due);
      if (!settlement) throw missingReference();
      const key = reference(settlement);
      if (used.has(key)) throw conflict();
      used.add(key);
    }
    for (const date of occurrences(item)) {
      const list = dated.get(date) ?? [];
      if (item.type === 'allocation' && list.some(event => event.type === 'allocation')) throw conflict();
      list.push({ ...item, settlement });
      dated.set(date, list);
    }
  }
  return { windows, dated };
}

function validateReserve(initial, rules, scenarios) {
  const hasAllocations = scenarios.some(row => row.assumptions.some(item => item.type === 'allocation'));
  if ((rules.goal !== undefined || hasAllocations) && rules.initial === undefined) {
    throw new FinancialError('Provide the initial designated reserve, including an explicit zero when applicable',
      { status: 400, code: 'SIMULATION_RESERVE_REQUIRED', field: 'reserves.initial' });
  }
  const reserve = rules.initial ?? zero;
  if (reserve > max(zero, initial)) throw invalid('reserves.initial');
  if (rules.initialSpendable !== undefined && rules.initialSpendable > initial - reserve) throw invalid('reserves.initialSpendable');
}

function simulateRow(name, config, input, source) {
  const { currency, rules, window } = config;
  const { windows, dated } = compile(input, source);
  let tracked = source.starting;
  let reserve = rules.initial ?? zero;
  const otherFunds = rules.initialSpendable === undefined ? null : tracked - reserve - rules.initialSpendable;
  const amount = value => value === null ? null : money(value, currency);
  const spendable = () => otherFunds === null ? null : tracked - otherFunds - reserve;
  const backedReserve = () => min(reserve, max(zero, tracked - (otherFunds ?? zero)));
  const reserveValue = value => rules.initial === undefined ? null : amount(value);
  const totals = { income: zero, expense: zero, incomeAdjustment: zero, expenseAdjustment: zero,
    saved: zero, withdrawn: zero, unmatchedAllocationCount: 0 };
  const effects = new Map(input.map(item => [item.id, { income: zero, expense: zero, reserve: zero, applied: 0, skipped: 0 }]));
  const detail = (item, key, delta) => {
    const line = effects.get(item.id);
    line[key] += delta;
    line.applied++;
  };
  const checkpoints = [];
  let shortfall = tracked < zero ? window.asOf : null;
  let spendableShortfall = spendable() !== null && spendable() < zero ? window.asOf : null;
  let thresholdDate = rules.threshold !== undefined && (spendable() ?? tracked) < rules.threshold ? window.asOf : null;
  let goalDate = rules.goal !== undefined && backedReserve() >= rules.goal ? window.asOf : null;
  let least = tracked, leastSpendable = spendable();
  let reserveShortfall = rules.threshold === undefined ? null : max(zero, rules.threshold - (spendable() ?? tracked));
  const observe = date => {
    const liquid = spendable();
    least = min(least, tracked);
    if (liquid !== null) leastSpendable = min(leastSpendable, liquid);
    if (tracked < zero) shortfall ??= date;
    if (liquid !== null && liquid < zero) spendableShortfall ??= date;
    if (rules.threshold !== undefined) {
      const short = max(zero, rules.threshold - (liquid ?? tracked));
      reserveShortfall = max(reserveShortfall, short);
      if (short > zero) thresholdDate ??= date;
    }
  };
  const path = source.days.map(day => {
    const date = day.date, opening = tracked;
    let incomeAdjustment = zero, expenseAdjustment = zero;
    const events = dated.get(date) ?? [];
    const future = source.obligations.get(date) ?? [];
    let confirmedIncome = zero, confirmedExpense = zero;
    for (const row of future) {
      const field = row.kind;
      if (field === 'income') confirmedIncome += row.amount;
      else confirmedExpense += row.amount;
      const replacement = windows.find(item => item.scheduleId === row.id && included(item, date));
      if (!replacement) continue;
      const delta = change(row.amount, replacement) - row.amount;
      if (field === 'income') incomeAdjustment += delta;
      else expenseAdjustment += delta;
      detail(replacement, field, delta);
    }
    for (const item of windows) {
      if (item.scheduleId || !included(item, date)) continue;
      const field = direction(item.type), original = day[field];
      // Only modify existing positive estimated activity. A new paycheck needs an overlay or manual baseline.
      if (original === zero) continue;
      const delta = change(original, item) - original;
      if (field === 'income') incomeAdjustment += delta;
      else expenseAdjustment += delta;
      detail(item, field, delta);
    }
    for (const event of events) {
      if (event.type === 'allocation' || event.type === 'purchase') continue;
      const field = event.settlement?.kind ?? direction(event.type);
      const value = event.settlement?.amount ?? event.amount;
      if (field === 'income') incomeAdjustment += value;
      else expenseAdjustment += value;
      detail(event, field, value);
    }
    const paidIncome = day.income + confirmedIncome + incomeAdjustment;
    const paidExpense = day.expense + confirmedExpense + expenseAdjustment;
    tracked += paidIncome - paidExpense;
    observe(date);
    for (const item of events.filter(event => event.type === 'purchase')) {
      const before = tracked, spendableBefore = spendable();
      tracked -= item.amount;
      expenseAdjustment += item.amount;
      detail(item, 'expense', item.amount);
      checkpoints.push({ id: item.id, date, amount: amount(item.amount), before: amount(before),
        after: amount(tracked), spendableBefore: amount(spendableBefore), spendableAfter: amount(spendable()) });
      observe(date);
    }
    let reserveDelta = zero;
    const allocation = events.find(event => event.type === 'allocation');
    if (allocation) {
      const depositing = allocation.direction === 'deposit';
      if (allocation.amount <= (depositing ? spendable() ?? tracked - reserve : backedReserve())) {
        reserveDelta = depositing ? allocation.amount : -allocation.amount;
        reserve += reserveDelta;
        if (depositing) totals.saved += allocation.amount;
        else totals.withdrawn += allocation.amount;
        detail(allocation, 'reserve', reserveDelta);
      } else {
        effects.get(allocation.id).skipped++;
        totals.unmatchedAllocationCount++;
      }
      observe(date);
    }
    if (rules.goal !== undefined && backedReserve() >= rules.goal) goalDate ??= date;
    totals.income += paidIncome;
    totals.expense += day.expense + confirmedExpense + expenseAdjustment;
    totals.incomeAdjustment += incomeAdjustment;
    totals.expenseAdjustment += expenseAdjustment;
    return { date, provenance: day.provenance, opening: amount(opening),
      estimatedIncome: amount(day.income), estimatedExpenses: amount(day.expense),
      confirmedIncome: amount(confirmedIncome), confirmedExpenses: amount(confirmedExpense),
      incomeAdjustment: amount(incomeAdjustment), expenseAdjustment: amount(expenseAdjustment),
      reserveAllocation: amount(reserveDelta), net: amount(tracked - opening), tracked: amount(tracked),
      designatedReserve: reserveValue(reserve), backedReserve: reserveValue(backedReserve()),
      reserveFundingGap: reserveValue(reserve - backedReserve()), spendable: amount(spendable()) };
  });
  const result = {
    name, path, purchases: checkpoints,
    effects: input.map(item => {
      const row = effects.get(item.id);
      return { id: item.id, type: item.type, applied: row.applied, skipped: row.skipped, start: item.start, end: item.end,
        incomeDelta: amount(row.income), expenseDelta: amount(row.expense), reserveDelta: amount(row.reserve),
        ...(item.scheduleId && { scheduleId: item.scheduleId }), ...(item.due && { due: item.due }),
        ...(item.amount !== undefined && { amount: amount(item.amount) }), ...(item.operation && { scope: item.scope, operation: item.operation }),
        ...(item.direction && { direction: item.direction }), ...(item.frequency && { frequency: item.frequency }),
        ...(item.basisPoints !== undefined && { basisPoints: item.basisPoints }) };
    }),
    summary: {
      start: amount(source.starting), closing: amount(tracked), minimum: amount(least),
      cumulativeIncome: amount(totals.income), cumulativeExpense: amount(totals.expense),
      incomeAdjustment: amount(totals.incomeAdjustment), expenseAdjustment: amount(totals.expenseAdjustment),
      reconciled: source.starting + totals.income - totals.expense === tracked,
      finalReserve: reserveValue(reserve), backedReserve: reserveValue(backedReserve()),
      reserveFundingGap: reserveValue(reserve - backedReserve()), finalSpendable: amount(spendable()),
      minimumSpendable: amount(leastSpendable), saved: amount(totals.saved), withdrawn: amount(totals.withdrawn),
      unmatchedAllocations: totals.unmatchedAllocationCount, shortfall, spendableShortfall,
      thresholdDate, thresholdBasis: otherFunds === null ? 'tracked' : 'assumed_spendable', reserveShortfall: amount(reserveShortfall),
      goalDate, goalMetAtClose: rules.goal === undefined ? null : backedReserve() >= rules.goal,
      goalStatus: rules.goal === undefined ? 'not_requested' : goalDate ? 'reached' : 'not_reached'
    }
  };
  return result;
}

export function simulate(config, input) {
  const { currency, scenarios, rules } = config;
  validateReserve(input.starting, rules, scenarios);
  const obligations = Map.groupBy(input.obligations, item => item.due);
  const obligationById = Map.groupBy(input.obligations, item => item.id);
  const source = { ...input, obligations, obligationById, overdue: new Map(input.overdue.map(item => [reference(item), item])) };
  const baseline = simulateRow('Baseline', config, [], source);
  const results = scenarios.map(({ name, assumptions }) => {
    const scenario = simulateRow(name, config, assumptions, source);
    const difference = scenario.path.map((item, index) => ({ date: item.date,
      tracked: money(minorUnits(item.tracked, currency) - minorUnits(baseline.path[index].tracked, currency), currency) }));
    return { ...scenario, difference, closingDifference: difference.at(-1).tracked };
  });
  return { baseline, scenarios: results };
}
