import { calendarDate } from '../../shared/finance/calendar.js';
import { add, compare, serializeAmount, subtract } from '../../shared/finance/money.js';
import { FinancialError } from '../../shared/finance/financialError.js';
import { accepting } from '../ledger/postingService.js';
import { denomination, exact, identifier, object, text, today } from '../ledger/ledgerContract.js';
import { digest, importError } from './source.js';

function balance(value, currency) {
  if (typeof value !== 'string' || !/^-?\d{1,14}(?:\.\d{1,2})?$/.test(value) ||
      (currency === 'JPY' && value.includes('.'))) throw importError('Use an exact statement balance', 'statement');
  return serializeAmount(value, currency);
}

export function configuration(input) {
  object(input, ['accountId', 'currency', 'dateFormat', 'signed', 'confirmed', 'referenceNamespace', 'statement']);
  const accountId = input.accountId == null ? null : identifier(input.accountId, 'accountId');
  const currency = input.currency == null ? null : denomination(input.currency);
  const dateFormat = input.dateFormat === undefined ? 'ISO' : input.dateFormat;
  if (!['ISO', 'DMY', 'MDY'].includes(dateFormat) ||
      ['signed', 'confirmed'].some(field => input[field] !== undefined && typeof input[field] !== 'boolean')) {
    throw importError('Invalid mapping options', 'config');
  }
  if ((currency || dateFormat !== 'ISO' || input.signed || input.referenceNamespace || input.statement) && input.confirmed !== true) {
    throw importError('Explicitly confirm the statement mapping', 'config');
  }
  const referenceNamespace = input.referenceNamespace === undefined || input.referenceNamespace === null || input.referenceNamespace === ''
    ? null : text(input.referenceNamespace, 'referenceNamespace', 60).toLowerCase();
  let statement = null;
  if (input.statement !== undefined && input.statement !== null) {
    object(input.statement, ['opening', 'closing']);
    if (!accountId || !currency) throw importError('Statement balances require one explicit account and currency', 'statement');
    statement = { opening: balance(input.statement.opening, currency), closing: balance(input.statement.closing, currency) };
  }
  return { accountId, currency, dateFormat, signed: input.signed === true, confirmed: input.confirmed === true, referenceNamespace, statement };
}

export function correction(input) {
  object(input, ['date', 'currency', 'category', 'accountId', 'type', 'amount']);
  const fields = Object.fromEntries(Object.entries(input).map(([field, value]) => [
    field, field === 'accountId' ? identifier(value, field) : text(value, field, field === 'category' ? 100 : 32)
  ]));
  if (fields.date) calendarDateCorrection(fields.date);
  if (fields.currency) denomination(fields.currency);
  return fields;
}

function calendarDateCorrection(value) {
  try { calendarDate(value); } catch (error) { throw importError(error.message, 'date'); }
}

function financialDate(source, override, format) {
  let value = source;
  if (override) value = override;
  else if (format !== 'ISO' && /^\d{2}\/\d{2}\/\d{4}$/.test(value)) {
    const [first, second, year] = value.split('/');
    value = format === 'DMY' ? [year, second, first].join('-') : [year, first, second].join('-');
  }
  calendarDateCorrection(value);
  if (value > today()) throw importError('Financial date cannot be in the future', 'date');
  return value;
}

function direction(source, revised, signed, currency) {
  if (/^(?:internal(?:[ _-]+(?:bank[ _-]+)?transfer)?|transfer)$/.test(source.type)) {
    throw importError('Internal movements require separate transfer reconciliation', 'type', 'IMPORT_TRANSFER_UNRESOLVED');
  }
  const kind = revised.type ?? source.type;
  if (kind && !['income', 'expense'].includes(kind)) throw importError('Resolve the transaction kind', 'type');
  const amounts = ['debit', 'credit'].filter(field => source[field]);
  for (const field of amounts) {
    const value = source[field];
    if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(value) || (currency === 'JPY' && value.includes('.'))) {
      throw importError('Use an exact nonnegative debit or credit', field);
    }
  }
  const sides = amounts.filter(field => !/^0+(?:\.0+)?$/.test(source[field]));
  const input = revised.amount ?? source.amount;
  if (sides.length > 1 || (sides.length && input)) throw importError('Use one amount or one nonzero debit or credit', 'amount');
  if (sides.length) {
    const expected = sides[0] === 'debit' ? 'expense' : 'income';
    if (kind && kind !== expected) throw importError('Kind conflicts with debit or credit', 'type');
    return { type: expected, amount: source[sides[0]] };
  }
  if (!input) throw importError('Supply a nonzero amount', 'amount');
  if (input.startsWith('-') || input.startsWith('+') || signed) {
    if (!signed) throw importError('Explicitly confirm the signed amount convention', 'amount');
    const expected = input.startsWith('-') ? 'expense' : 'income';
    if (kind && kind !== expected) throw importError('Kind conflicts with the signed amount', 'type');
    return { type: expected, amount: input.replace(/^[+-]/, '') };
  }
  if (!kind) throw importError('Resolve the kind or confirm a signed amount convention', 'type');
  return { type: kind, amount: input };
}

export function normalize(evidence, config, revised, accounts) {
  const source = Object.fromEntries(Object.entries(evidence).map(([field, value]) => [field, value.trim()]));
  source.type = source.type?.toLowerCase();
  const accountId = revised.accountId ?? config.accountId;
  const account = accounts.get(accountId);
  const errors = [];
  const field = (name, action) => {
    try { return action(); }
    catch (error) {
      if (!(error instanceof FinancialError)) throw error;
      errors.push({ field: error.field ?? name, message: error.message, code: error.code });
      return null;
    }
  };
  const date = field('date', () => financialDate(source.date, revised.date, config.dateFormat));
  const currency = field('currency', () => denomination(revised.currency ?? (source.currency || config.currency)));
  const flow = field('amount', () => direction(source, revised, config.signed, currency));
  const category = field('category', () => text(revised.category ?? source.category, 'category', 100));
  const note = field('description', () => {
    if (source.note && source.description && source.note !== source.description) {
      throw importError('Use one description or matching note and description', 'description');
    }
    return source.description || source.note || '';
  });
  field('accountId', () => {
    if (!account) throw importError('Assign an owned account', 'accountId');
    if (date && currency) accepting(account, calendarDate(date), currency);
  });
  const amount = flow && currency ? field('amount', () => exact(flow.amount, currency)) : null;
  const data = errors.length ? null : { accountId, date, currency, type: flow.type, amount, category, note };
  const reference = source.sourceReference || null;
  const sourceIdentity = data && config.referenceNamespace && reference
    ? digest(JSON.stringify([config.referenceNamespace, reference])) : null;
  return { data, errors, sourceIdentity, reference };
}

export function reconcile(rows, config) {
  if (!config.statement) return { status: 'INSUFFICIENT', explanation: 'No owner-confirmed opening and closing balances' };
  const { opening, closing } = config.statement;
  const scope = { opening, closing, currency: config.currency };
  if (rows.some(row => !row.data || row.data.accountId !== config.accountId ||
      row.data.currency !== config.currency || row.correctedFinancialValues ||
      row.candidates.some(candidate => candidate.sharedReference))) {
    return { status: 'INSUFFICIENT', ...scope, explanation: 'Unresolved, corrected, repeated-reference or out-of-scope source rows' };
  }
  let computed = opening;
  for (const { data } of rows) {
    computed = data.type === 'income' ? add(computed, data.amount) : subtract(computed, data.amount);
  }
  return {
    ...scope, computed: serializeAmount(computed, config.currency),
    difference: serializeAmount(subtract(computed, closing), config.currency),
    status: compare(computed, closing) === 0 ? 'MATCHED' : 'MISMATCH',
    explanation: 'Opening plus all source credits less all source debits compared with the stated closing balance'
  };
}
