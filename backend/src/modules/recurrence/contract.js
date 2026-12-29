import { calendarDate } from '../../shared/finance/calendar.js';
import { serializeAmount } from '../../shared/finance/money.js';
import { date, day, denomination, exact, identifier, invalid, object, text } from '../ledger/ledgerContract.js';
import { frequencies } from './calendar.js';

export const optionalDay = value => value == null ? null : day(value);
export const configurationFields = [
  'name', 'description', 'category', 'provider', 'subscription', 'accountId', 'currency', 'kind',
  'amount', 'frequency', 'startDate', 'endDate'
];

function description(value) {
  if (value === undefined || value === '') return '';
  return text(value, 'description', 1000);
}

export function configuration(input) {
  object(input, configurationFields);
  const currency = denomination(input.currency);
  const startDate = date(input.startDate, 'startDate', true);
  const endDate = input.endDate == null ? null : date(input.endDate, 'endDate', true);
  if (endDate && endDate < startDate) throw invalid('End date must be on or after the first occurrence', 'endDate');
  if (!frequencies.includes(input.frequency)) throw invalid('Choose a supported recurrence frequency', 'frequency');
  if (!['income', 'expense'].includes(input.kind)) throw invalid('Choose income or expense', 'kind');
  const subscription = input.subscription ?? false;
  if (typeof subscription !== 'boolean' || (subscription && input.kind !== 'expense')) {
    throw invalid('Subscriptions must be expenses', 'subscription');
  }
  if (!subscription && input.provider != null) throw invalid('Provider applies only to subscriptions', 'provider');

  return {
    name: text(input.name, 'name', 100), description: description(input.description),
    category: text(input.category, 'category', 100),
    provider: input.provider == null ? null : text(input.provider, 'provider', 100),
    subscription, accountId: identifier(input.accountId, 'accountId'), currency,
    kind: input.kind, amount: exact(input.amount, currency), frequency: input.frequency, startDate, endDate
  };
}

export function versionOf(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value >= 2147483647) throw invalid('Supply the displayed schedule version', 'version');
  return value;
}

export function limitOf(value = 3) {
  if (!Number.isInteger(value) || value < 1 || value > 5) throw invalid('Occurrence limit must be between 1 and 5', 'limit');
  return value;
}

export function formatSchedule(row, cutoff) {
  const { startDate, anchorDate, endDate, nextDue, unprocessedFrom, amount, ...rest } = row;
  delete rest.userId;
  delete rest.nextIndex;
  return {
    ...rest, startDate: day(startDate), anchorDate: day(anchorDate), endDate: optionalDay(endDate),
    nextDue: optionalDay(nextDue), unprocessedFrom: optionalDay(unprocessedFrom),
    amount: serializeAmount(amount, row.currency),
    backlog: Boolean(nextDue && nextDue <= cutoff)
  };
}

export function legacyView(row) {
  const { adoptedSchedule, amount, ...evidence } = row;
  delete evidence.userId;
  const reasons = ['ACCOUNT_UNVERIFIED', 'CURRENCY_UNVERIFIED', 'OCCURRENCE_HISTORY_UNVERIFIED'];
  if (!frequencies.includes(row.frequency.toUpperCase())) reasons.push('UNSUPPORTED_FREQUENCY');
  if (!['income', 'expense'].includes(row.type)) reasons.push('UNSUPPORTED_KIND');
  if (!amount.isFinite() || !amount.gt(0)) reasons.push('UNSUPPORTED_AMOUNT');
  try {
    for (const value of [row.startDate, row.nextOccurrence, row.endDate, row.lastProcessedDate, row.cancellationDate]) {
      if (value !== null) calendarDate(value);
    }
  } catch {
    reasons.push('AMBIGUOUS_DATE');
  }
  const classification = adoptedSchedule ? 'RESOLVED' :
    reasons.some(reason => reason.startsWith('UNSUPPORTED')) ? 'UNSUPPORTED' : 'UNRESOLVED';
  return { ...evidence, amount: amount.toString(), classification, reasons, scheduleId: adoptedSchedule?.id ?? null };
}
