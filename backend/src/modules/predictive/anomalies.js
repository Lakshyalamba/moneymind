import { calendarDate } from '../../shared/finance/calendar.js';
import { median } from './model.js';

export function robustRange(values, increment = 1) {
  const center = median(values);
  const deviation = median(values.map(value => Math.abs(value - center)));
  // Freeze the zero-variance policy. A tiny rounding change is not an unusual purchase.
  const radius = Math.max(4 * 1.4826 * deviation, center * 0.5, increment);
  return { low: Math.floor(Math.max(0, center - radius)), high: Math.ceil(center + radius) };
}

const weekday = day => calendarDate(day).getUTCDay();

export function detectAnomalies(daily, expenses) {
  if (daily.length < 49) return { status: 'insufficient_data', items: [] };
  const reference = daily.slice(-63, -7);
  if (reference.filter(row => row.count > 0).length < 12) return { status: 'insufficient_data', items: [] };
  const recent = daily.slice(-7);
  const start = recent[0].date;
  const categoryHistory = new Map();
  const dayOf = new Map(reference.map((day, index) => [day.date, Math.floor(index / 7)]));
  const dayExpenses = new Map();
  for (const event of expenses) {
    if (event.recurring || event.date < reference[0].date) continue;
    const history = categoryHistory.get(event.category) ?? {
      amounts: [], weekday: Array.from({ length: 7 }, () => []),
      weekly: Array(Math.floor(reference.length / 7)).fill(0), recent: []
    };
    if (event.date >= start) {
      history.recent.push(event);
      const ids = dayExpenses.get(event.date) ?? [];
      if (ids.length < 3) ids.push(event.id);
      dayExpenses.set(event.date, ids);
    } else {
      const amount = Number(event.amount);
      history.amounts.push(amount);
      history.weekday[weekday(event.date)].push(amount);
      const index = dayOf.get(event.date);
      if (history.weekly[index] !== undefined) history.weekly[index] += amount;
    }
    categoryHistory.set(event.category, history);
  }
  const result = [];
  const add = (type, date, category, observed, range, evidence = []) => {
    if (observed <= range.high) return;
    result.push({
      type, date, category, observed, range, evidence,
      period: { start: reference[0].date, end: reference.at(-1).date },
      score: Math.min(99, Math.round((observed - range.high) / Math.max(1, range.high) * 100) / 100)
    });
  };
  for (const [category, history] of categoryHistory) {
    if (history.amounts.length < 8) continue;
    const weekdayRanges = new Map();
    let categoryRange;
    for (const event of history.recent) {
      const day = weekday(event.date);
      if (!weekdayRanges.has(day)) {
        const peers = history.weekday[day];
        weekdayRanges.set(day, peers.length >= 6 ? robustRange(peers) : (categoryRange ??= robustRange(history.amounts)));
      }
      add('large_purchase', event.date, category, Number(event.amount), weekdayRanges.get(day), [event.id]);
    }
    if (history.weekly.filter(Boolean).length >= 4) {
      const total = history.recent.reduce((sum, event) => sum + Number(event.amount), 0);
      add('category_spike', recent.at(-1).date, category, total, robustRange(history.weekly),
        history.recent.slice(0, 3).map(event => event.id));
    }
  }
  for (const item of recent) {
    const samples = reference.filter(row => weekday(row.date) === weekday(item.date));
    if (samples.length < 6) continue;
    const count = samples.map(row => row.count);
    if (count.some(Boolean)) add('transaction_frequency', item.date, null, item.count, robustRange(count, 2), item.refs);
    const spending = samples.map(row => Number(row.discretionaryExpense));
    if (spending.some(Boolean)) {
      add('weekday_spending', item.date, null, Number(item.discretionaryExpense), robustRange(spending),
        dayExpenses.get(item.date));
    }
  }
  return { status: 'ready', items: result.sort((a, b) => b.score - a.score || a.date.localeCompare(b.date)).slice(0, 8) };
}
