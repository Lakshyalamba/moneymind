import { calendarDate } from '../../shared/finance/calendar.js';
import { FinancialError } from '../../shared/finance/financialError.js';
import { currencyScale, parseAmount, serializeAmount } from '../../shared/finance/money.js';

const accountTypes = ['CHECKING', 'SAVINGS', 'CASH', 'DIGITAL_WALLET', 'OTHER'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const invalid = (message, field) => new FinancialError(message, { field, code: 'INVALID_LEDGER_INPUT' });
export const conflict = (message, code) => new FinancialError(message, { code, status: 409 });
export const missing = resource => new FinancialError(resource + ' was not found', { code: 'LEDGER_NOT_FOUND', status: 404 });
export const day = date => date.toISOString().slice(0, 10);
export const today = () => day(new Date());

export function object(value, fields) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(field => !fields.includes(field))) throw invalid('Unexpected ledger input');
  return value;
}

export function identifier(value, field = 'id') {
  if (typeof value !== 'string' || !uuid.test(value)) throw invalid('Use a valid identifier', field);
  return value.toLowerCase();
}

export function text(value, field, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max || value.includes('\0')) {
    throw invalid('Use a nonempty value of at most ' + max + ' characters', field);
  }
  return value.trim();
}

export function type(value) {
  if (!accountTypes.includes(value)) throw invalid('Use a supported account type', 'type');
  return value;
}

export function denomination(value) {
  try { currencyScale(value); }
  catch (error) { throw invalid(error.message, 'currency'); }
  return value;
}

export function date(value, field = 'date', allowFuture = false) {
  let parsed;
  try { parsed = calendarDate(value); }
  catch (error) { throw invalid(error.message, field); }
  if (!allowFuture && value > today()) throw invalid('Posting dates cannot be in the future', field);
  return parsed;
}

export function exact(value, currency, field = 'amount', allowZero = false) {
  try {
    const scale = currencyScale(currency);
    if (allowZero && typeof value === 'string' && /^0{1,8}(?:\.0{1,2})?$/.test(value) &&
        (value.split('.')[1]?.length ?? 0) <= scale) return serializeAmount('0', currency);
    return serializeAmount(parseAmount(value, currency), currency);
  } catch (error) {
    throw invalid(error.message, field);
  }
}

export function key(value, required = true) {
  if (value === undefined && !required) return undefined;
  if (typeof value !== 'string' || !/^[A-Za-z0-9._:-]{16,128}$/.test(value)) {
    throw invalid('Use a 16–128 character Idempotency-Key', 'Idempotency-Key');
  }
  return value;
}

export function pagination(query, extras = []) {
  object(query, ['page', 'limit', ...extras]);
  const positive = (value, fallback, max, field) => {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^[1-9]\d{0,4}$/.test(value) || Number(value) > max) {
      throw invalid('Use a positive bounded integer', field);
    }
    return Number(value);
  };
  const page = positive(query.page, 1, 1000, 'page');
  const limit = positive(query.limit, 25, 100, 'limit');
  return { page, limit, skip: (page - 1) * limit };
}

export function pageOf(rows, page, limit) {
  return { items: rows.slice(0, limit), page, limit, hasMore: rows.length > limit };
}
