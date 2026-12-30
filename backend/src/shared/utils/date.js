import { calendarDate } from '../finance/calendar.js';
import { FinancialError } from '../finance/financialError.js';

export const formatDate = date => date.toISOString().slice(0, 10);

export function shiftDays(date, days) {
  const shifted = new Date(date);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted;
}

export function monthStart(date, offset = 0) {
  const first = new Date(date);
  first.setUTCDate(1);
  first.setUTCHours(0, 0, 0, 0);
  first.setUTCMonth(first.getUTCMonth() + offset);
  return first;
}

export const monthToDate = today => ({ start: formatDate(monthStart(today)), end: formatDate(today) });

export const getThreePeriods = (period, customStart, customEnd, today = new Date()) => {
  const range = (start, end) => {
    const bounds = { start: formatDate(start), end: formatDate(end) };
    calendarDate(bounds.start);
    calendarDate(bounds.end);
    return bounds;
  };
  try {
    if (period === 'custom') {
      if (!customStart || !customEnd) throw new Error('Custom period requires startDate and endDate');
      const start = calendarDate(customStart);
      const end = calendarDate(customEnd);
      if (start > end) throw new Error('Start date cannot be after end date');
      const days = (end - start) / 86_400_000 + 1;
      if (days > 400) throw new Error('Custom report periods are limited to 400 days');
      return {
        current: range(start, end),
        previous: range(shiftDays(start, -days), shiftDays(start, -1)),
        prePrevious: range(shiftDays(start, -2 * days), shiftDays(start, -days - 1))
      };
    }
    const priorMonths = new Map([['last-3-months', 3], ['last-6-months', 6], ['last-12-months', 12]]).get(period) ?? 0;
    const offset = period === 'previous-month' ? -1 : -priorMonths;
    const width = priorMonths || 1;
    const start = monthStart(today, offset);
    const previous = monthStart(today, offset - width);
    return {
      current: range(start, period === 'previous-month' ? shiftDays(monthStart(today), -1) : today),
      previous: range(previous, shiftDays(start, -1)),
      prePrevious: range(monthStart(today, offset - 2 * width), shiftDays(previous, -1))
    };
  } catch (error) {
    throw new FinancialError(error.message, { field: 'dateRange', code: 'INVALID_REPORT_PERIOD' });
  }
};
