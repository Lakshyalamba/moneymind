import { calendarDate } from '../../shared/finance/calendar.js';
import { FinancialError } from '../../shared/finance/financialError.js';
import { currencyScale, serializeAmount } from '../../shared/finance/money.js';
import { formatDate, monthStart, shiftDays } from '../../shared/utils/date.js';

export const version = 'predictive-v1';
export const limits = Object.freeze({ lookback: 196, transactions: 12_000, schedules: 60, categories: 3, timeout: 4500 });
export const horizons = ['7d', '30d', 'next-month'];

export function optionsOf(query, today) {
  const error = field => new FinancialError('Invalid predictive intelligence input', { field, code: 'INVALID_PREDICTIVE_INPUT' });
  if (Object.keys(query).some(key => !['currency', 'horizon', 'asOf'].includes(key))) throw error('query');
  const { currency = 'INR', horizon = '30d', asOf = today } = query;
  try { currencyScale(currency); } catch { throw error('currency'); }
  if (!horizons.includes(horizon)) throw error('horizon');
  try { calendarDate(asOf); } catch { throw error('asOf'); }
  if (asOf > today) throw error('asOf');
  return { currency, horizon, asOf };
}

export function daysBetween(start, end) {
  const length = Math.round((end - start) / 86_400_000) + 1;
  return Array.from({ length }, (_, offset) => formatDate(shiftDays(start, offset)));
}

export function forecastWindow(day, horizon) {
  const origin = calendarDate(day);
  const start = horizon === 'next-month' ? monthStart(origin, 1) : shiftDays(origin, 1);
  const end = horizon === 'next-month' ? shiftDays(monthStart(origin, 2), -1) : shiftDays(origin, horizon === '7d' ? 7 : 30);
  return {
    start: formatDate(start), end: formatDate(end), days: daysBetween(shiftDays(origin, 1), end),
    // The as-of day is excluded from training; tomorrow is the second lead from yesterday.
    trainingGap: 1
  };
}

export const minorUnits = (amount, currency) => BigInt(serializeAmount(amount ?? '0', currency).replace('.', ''));

// Historical sums stay integral per currency. Statistical estimates enter here rounded to one minor unit.
export function money(value, currency) {
  const minor = typeof value === 'bigint' ? value : BigInt(Math.round(value));
  const digits = currencyScale(currency);
  if (!digits) return String(minor);
  const absolute = String(minor < 0n ? -minor : minor).padStart(digits + 1, '0');
  return (minor < 0n ? '-' : '') + absolute.slice(0, -digits) + '.' + absolute.slice(-digits);
}
