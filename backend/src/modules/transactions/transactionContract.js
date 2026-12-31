import { calendarDate } from '../../shared/finance/calendar.js';
import { FinancialError } from '../../shared/finance/financialError.js';
import { currencyScale, parseAmount, serializeAmount } from '../../shared/finance/money.js';

const fields = ['amount', 'currency', 'type', 'date', 'category', 'note'];

function validated(field, action) {
  try { return action(); }
  catch (error) { throw new FinancialError(error.message, { field }); }
}

export function transactionId(value) {
  const text = typeof value === 'string' || Number.isSafeInteger(value) ? String(value) : '';
  if (text.trim() !== text || !/^[1-9]\d{0,9}$/.test(text) || Number(text) > 2147483647) {
    throw new FinancialError('Invalid transaction ID', { field: 'id' });
  }
  return Number(text);
}

export function transactionData(input, existing) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new FinancialError('Use a transaction object');
  const unknown = Object.keys(input).find(key => !fields.includes(key));
  if (unknown) throw new FinancialError('Unexpected transaction field');
  const pick = (key, fallback) => Object.hasOwn(input, key) ? input[key] : fallback;
  const currency = pick('currency', existing?.currency);
  validated('currency', () => currencyScale(currency));
  if (existing && currency !== existing.currency) {
    throw new FinancialError('Transaction currency cannot be changed', { field: 'currency' });
  }
  const amount = validated('amount', () => parseAmount(pick('amount', existing?.amount.toFixed(currencyScale(currency))), currency));
  const type = pick('type', existing?.type);
  if (type !== 'income' && type !== 'expense') throw new FinancialError('Use income or expense', { field: 'type' });
  const date = pick('date', existing?.date);
  const financialDate = validated('date', () => calendarDate(date));
  const category = pick('category', existing?.category ?? 'Other');
  if (typeof category !== 'string' || category.trim().length < 1 || category.trim().length > 100 || category.includes('\0')) {
    throw new FinancialError('Use a category between 1 and 100 characters', { field: 'category' });
  }
  const note = pick('note', existing?.note ?? '');
  if (typeof note !== 'string' || note.length > 1000 || note.includes('\0')) {
    throw new FinancialError('Use a note of at most 1000 characters', { field: 'note' });
  }
  return { amount, currency, type, kind: type, date, financialDate, category: category.trim(), note };
}

export function legacyClassification(row) {
  const reasons = [];
  let financialDate;
  const kind = row.type.replace(/^ +| +$/g, '').toLowerCase();
  if (kind !== 'income' && kind !== 'expense') reasons.push('invalid_type');
  if (!row.amount.isFinite() || row.amount.lte(0)) reasons.push('invalid_amount');
  if (!row.category.trim() || row.category.length > 100) reasons.push('invalid_category');
  if (row.note?.length > 1000) reasons.push('invalid_note');
  try { financialDate = calendarDate(row.date); }
  catch { reasons.push(/^\d{4}-\d{2}-\d{2}$/.test(row.date) ? 'invalid_calendar_date' : 'ambiguous_date'); }
  const invalid = reasons.some(reason => reason.startsWith('invalid_'));
  if (!row.currency) reasons.push('currency_unconfirmed');
  return {
    classification: invalid ? 'invalid' : !financialDate ? 'ambiguous' :
      kind !== row.type ? 'safely_normalizable' : 'valid_shape',
    reasons, financialDate, kind
  };
}

export const postingFields = {
  select: { id: true, accountId: true, reversal: { select: { id: true } } }
};

export const excludeVoidedTransactions = { NOT: { accountPosting: { is: { reversal: { isNot: null } } } } };

export function serializeTransaction(row) {
  const { financialDate, kind, accountPosting, ...source } = row;
  const classified = row.legacy && !row.currency ? legacyClassification(row) : null;
  return {
    ...source,
    amount: row.currency ? serializeAmount(row.amount, row.currency) : row.amount.toString(),
    type: kind ?? row.type,
    accountId: accountPosting?.accountId ?? null,
    postingId: accountPosting?.id ?? null,
    postingStatus: accountPosting?.reversal ? 'reversed' : accountPosting ? 'posted' : 'unassigned',
    date: financialDate?.toISOString().slice(0, 10) ?? row.date,
    ...(row.legacy && { isAnomaly: false, anomalyReason: null }),
    ...(row.legacy && { originalType: row.type, originalDate: row.date }),
    reconciliation: classified ? {
      status: 'needs_review', classification: classified.classification, reasons: classified.reasons
    } : { status: row.legacy ? 'confirmed' : 'native' }
  };
}
