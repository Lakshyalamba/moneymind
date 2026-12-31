import { calendarDate } from '../../shared/finance/calendar.js';

export const frequencies = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'];
const dayMillis = 86_400_000;
const lastDate = calendarDate('9999-12-31');

export function occurrenceDate(anchor, frequency, index) {
  if (!frequencies.includes(frequency) || !Number.isSafeInteger(index) || index < 0) {
    throw new RangeError('Invalid frequency or occurrence index');
  }
  if (frequency === 'DAILY' || frequency === 'WEEKLY') {
    const days = index * (frequency === 'WEEKLY' ? 7 : 1);
    const time = anchor.getTime() + days * dayMillis;
    return time <= lastDate.getTime() ? new Date(time) : null;
  }
  const monthIndex = anchor.getUTCFullYear() * 12 + anchor.getUTCMonth() +
    index * (frequency === 'YEARLY' ? 12 : 1);
  const year = Math.floor(monthIndex / 12);
  if (year > 9999) return null;
  const month = monthIndex % 12;
  const end = new Date(0);
  end.setUTCFullYear(year, month + 1, 0);
  const occurrence = new Date(0);
  occurrence.setUTCFullYear(year, month, Math.min(anchor.getUTCDate(), end.getUTCDate()));
  return occurrence;
}

export function following(schedule, index) {
  const result = occurrenceDate(schedule.anchorDate, schedule.frequency, index);
  return result && (!schedule.endDate || result <= schedule.endDate) ? result : null;
}

// Find the first unposted date after the cutoff without walking the missed occurrences.
export function firstFutureOccurrence(schedule, cutoff) {
  const { anchorDate, frequency, nextDue, nextIndex } = schedule;
  if (!nextDue) return null;
  if (nextDue > cutoff) return nextDue;
  if (frequency === 'DAILY' || frequency === 'WEEKLY') {
    const step = dayMillis * (frequency === 'WEEKLY' ? 7 : 1);
    const elapsed = Math.floor((cutoff.getTime() - anchorDate.getTime()) / step);
    return following(schedule, Math.max(nextIndex, elapsed + 1));
  }

  const years = cutoff.getUTCFullYear() - anchorDate.getUTCFullYear();
  const elapsed = frequency === 'YEARLY'
    ? years : years * 12 + cutoff.getUTCMonth() - anchorDate.getUTCMonth();
  const index = Math.max(nextIndex, elapsed);
  const candidate = following(schedule, index);
  return candidate && candidate <= cutoff ? following(schedule, index + 1) : candidate;
}
