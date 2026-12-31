import { formatDate, shiftDays } from '../../../shared/utils/date.js';
import { currencyScale } from '../../../shared/finance/money.js';
import { occurrenceDate } from '../../../modules/recurrence/calendar.js';

const start = new Date('2024-01-01T00:00:00Z');
export const dateAt = index => formatDate(shiftDays(start, index));

function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

export function trajectory([id, split, currency, scenario, seed], length, owner) {
  const draw = random(seed);
  const scale = 10 ** currencyScale(currency);
  const unit = currency === 'INR' ? 21 * scale : currency === 'JPY' ? 120 : scale;
  const anchor = new Date('2024-01-31T00:00:00Z');
  const schedule = { date: dateAt(0), availableAt: dateAt(11), amount: 130 * unit };
  const dates = new Set(Array.from({ length: 12 }, (_, index) => formatDate(occurrenceDate(anchor, 'MONTHLY', index))));
  const records = [];
  let nextId = 0;
  const missing = [];
  const labels = new Map();
  const post = (day, amount, kind, category, options = {}) => records.push({
    id: ++nextId, owner, currency, date: dateAt(day), availableAt: dateAt(day),
    amount, kind, category, recurring: false, ...options
  });
  for (let day = 0; day < length; day++) {
    const weekday = day % 7;
    const noise = Math.round(draw() * 6 - 3);
    let expense = 26 + noise;
    if (scenario === 'weekday') expense += weekday >= 5 ? 41 : -9;
    if (scenario === 'rising') expense += day * .18;
    if (scenario === 'falling') expense = 68 + noise - day * .19;
    if (scenario === 'shock') expense += day >= 145 ? 39 : 0;
    if (scenario === 'sparse' && day % 42) expense = 0;
    if (scenario === 'missing' && day >= 96 && day < 130) missing.push(dateAt(day));
    if (expense > 0) post(day, Math.round(expense * unit), 'expense', 'Groceries');
    if (day % 7 === 4) post(day, (scenario === 'irregular' ? Math.round(90 + draw() * 270) : 190) * unit, 'income', 'Salary');
    if ((scenario === 'recurring' || scenario === 'injections') && dates.has(dateAt(day))) {
      post(day, schedule.amount, 'expense', 'Housing', { recurring: true });
    }
    if (day === 160 && ['stable', 'weekday'].includes(scenario)) {
      post(day, 500 * unit, 'expense', 'Appliance', { legitimate: true });
    }
    if (scenario === 'late-correction' && day % 17 === 0) {
      post(day, 25 * unit, 'expense', 'Dining', { availableAt: dateAt(day + 27), reconciled: true });
      const source = records.at(-1);
      records.push({ ...source, amount: 15 * unit, availableAt: dateAt(day + 49) });
    }
    if (scenario === 'injections' && day === 160 + seed % 5) {
      post(day, (96 + seed % 83) * unit, 'expense', 'Groceries');
      for (let i = 0; i < 5; i++) post(day, 8 * unit, 'expense', 'Groceries');
      labels.set(dateAt(day), ['large_purchase', 'category_spike', 'transaction_frequency', 'weekday_spending']);
    }
    if (day % 19 === 0) post(day, unit * 100, 'transfer', 'Internal');
  }
  return { id, split, currency, scenario, owner, length, records, missing, labels, schedule,
    due: day => dates.has(day) && ['recurring', 'injections'].includes(scenario) };
}

// Versions are selected only among revisions available at the explicit origin. Transfers never become cash features.
export function knownTransactions(records, { owner, currency, cutoff, lastDate }) {
  const latest = new Map();
  for (const item of records) {
    if (item.owner !== owner || item.currency !== currency || item.availableAt > cutoff) continue;
    const previous = latest.get(item.id);
    if (!previous || previous.availableAt < item.availableAt) latest.set(item.id, item);
  }
  return [...latest.values()].filter(row => row.date <= lastDate && !row.void && row.kind !== 'transfer');
}

export function syntheticDays(fixture, cutoff, length, records = fixture.records) {
  const byDay = new Map(Array.from({ length }, (_, index) => {
    const date = dateAt(index);
    return [date, { date, expense: 0n, discretionaryExpense: 0n, income: 0n, count: 0, recurring: 0n, missing: fixture.missing.includes(date) }];
  }));
  const expenseRows = [];
  for (const row of knownTransactions(records, { owner: fixture.owner, currency: fixture.currency, cutoff,
    lastDate: dateAt(length - 1) })) {
    const daily = byDay.get(row.date), amount = BigInt(row.amount);
    if (!daily) continue;
    daily[row.kind] += amount;
    daily.count++;
    if (row.kind === 'expense') {
      if (!row.recurring) daily.discretionaryExpense += amount;
      else daily.recurring += amount;
      expenseRows.push({ ...row, amount });
    }
  }
  return { daily: [...byDay.values()], expenses: expenseRows };
}
