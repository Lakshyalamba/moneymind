import { parse } from 'csv-parse/sync';
import { importError, limits } from '../imports/source.js';

const profiles = [
  ['sbi', 'SBI representative debit and credit', {
    'transaction date': 'date', 'value date': 'valueDate', description: 'description', 'ref no': 'reference',
    debit: 'debit', credit: 'credit', balance: 'balance'
  }, ['transaction date', 'value date', 'ref no', 'debit', 'credit', 'balance'], 'indian'],
  ['hdfc', 'HDFC representative withdrawal and deposit', {
    date: 'date', narration: 'description', 'chq ref no': 'reference', 'value dt': 'valueDate',
    'withdrawal amt': 'debit', 'deposit amt': 'credit', 'closing balance': 'balance'
  }, ['narration', 'chq ref no', 'withdrawal amt', 'deposit amt', 'closing balance'], 'indian'],
  ['icici', 'ICICI representative transaction remarks', {
    'transaction date': 'date', 'value date': 'valueDate', 'transaction remarks': 'description',
    'cheque number': 'reference', 'withdrawal amount': 'debit', 'deposit amount': 'credit', balance: 'balance'
  }, ['transaction date', 'transaction remarks', 'cheque number', 'withdrawal amount', 'deposit amount'], 'indian'],
  ['axis', 'Axis representative signed amount and DR/CR marker', {
    'tran date': 'date', 'value date': 'valueDate', particulars: 'description', 'chq no': 'reference',
    amount: 'amount', 'dr cr': 'direction', balance: 'balance'
  }, ['tran date', 'particulars', 'chq no', 'amount', 'dr cr', 'balance'], 'indian'],
  ['generic', 'Generic structured statement', {
    date: 'date', 'transaction date': 'date', 'value date': 'valueDate', description: 'description', note: 'description',
    narration: 'description', category: 'category', currency: 'currency', amount: 'amount', debit: 'debit', credit: 'credit',
    type: 'direction', 'dr cr': 'direction', 'running balance': 'balance', balance: 'balance', 'source reference': 'reference',
    sourcereference: 'reference'
  }, [], 'plain']
].map(([id, name, headers, required, grouping]) => ({ id, name, headers, required, grouping, version: 1 }));

export const supportedAdapters = profiles.map(({ id, name, version }) => ({ id, name, version }));
const headerKey = text => text.trim().toLowerCase().replace(/\s*\((?:inr|usd|eur|jpy)\)\s*$/i, '')
  .replace(/[^a-z0-9]+/g, ' ').trim();

function statementError(message, code = 'STATEMENT_LAYOUT_UNSUPPORTED') {
  return importError(message, 'file', code, 422);
}

function match(headers, selection) {
  if (!headers.length || headers.length > 12 || headers.some(header => header.length > 75)) return [];
  const keys = headers.map(headerKey);
  return profiles.flatMap(profile => {
    if (selection && profile.id !== selection || !profile.required.every(key => keys.includes(key))) return [];
    const fields = keys.map(key => Object.hasOwn(profile.headers, key) ? profile.headers[key] : null);
    if (fields.some(field => !field) || fields.length !== new Set(fields).size || !fields.includes('date') ||
      !fields.includes('description') || !(fields.includes('amount') || fields.includes('debit') || fields.includes('credit'))) return [];
    const currencies = [...new Set(headers.flatMap(cell => /\((INR|USD|EUR|JPY)\)\s*$/i.exec(cell)?.[1].toUpperCase() ?? []))];
    return [{ profile, fields, currency: currencies.length === 1 ? currencies[0] : null, conflictingCurrency: currencies.length > 1 }];
  });
}

const metadata = {
  'statement currency': 'currency', 'opening balance': 'opening', 'closing balance': 'closing',
  'statement period': 'period', 'account number': 'account', 'date format': 'dateFormat', 'row order': 'order'
};
const foot = /^(?:page\s+\d+(?:\s+(?:of|\/)\s+\d+)?|end of statement|total(?:s| for period)?(?:\s*:\s*[^\n]+)?)$/i;
const headerLike = /\bdate\b/i;
const dateLike = /^(?:\d{4}-\d\d-\d\d|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})$/;

function knownMetadata(text, entry) {
  const pair = /^([a-z ]{3,30})\s*:\s*(\S.*)$/i.exec(text);
  if (!pair) return false;
  const key = metadata[pair[1].toLowerCase().trim()];
  if (!key) return false;
  const replacement = pair[2].trim();
  if (replacement.length > 100) throw statementError('Statement metadata exceeds the supported length', 'STATEMENT_LIMIT');
  if (key in entry && entry[key] !== replacement) {
    throw statementError('Conflicting statement metadata requires a corrected source', 'STATEMENT_METADATA_CONFLICT');
  }
  entry[key] = replacement;
  return true;
}

export function readStatementCsv(input) {
  let count = 0;
  try {
    return parse(input, {
      skip_empty_lines: true, bom: true, max_record_size: 12 * 1024, relax_column_count: true, info: true,
      on_record(record) {
        if (++count > 140 || record.record.length > 12 || record.record.some(field => field.length > limits.field)) {
          throw statementError('The CSV exceeds statement extraction limits', 'STATEMENT_LIMIT');
        }
        return record;
      }
    });
  } catch (error) {
    if (error.code?.startsWith('STATEMENT_')) throw error;
    throw statementError('The CSV has malformed quoting or record structure', 'STATEMENT_CSV_INVALID');
  }
}

function assignPdf(parts, columns) {
  const cells = Array(columns.length).fill('');
  for (const [x, value] of parts) {
    let index = columns.findLastIndex(origin => x >= origin - 3);
    if (index < 0) index = 0;
    cells[index] += (cells[index] ? ' ' : '') + value;
  }
  return cells;
}

function tableHeader(headers, selection) {
  const candidates = match(headers, selection);
  if (candidates.length > 1) throw statementError('Select an explicit statement format', 'STATEMENT_ADAPTER_AMBIGUOUS');
  const possibleDates = headers.map(headerKey).filter(header => header === 'date' || header === 'transaction date');
  if (possibleDates.length > 1) {
    throw statementError('Map the transaction date column explicitly before uploading', 'STATEMENT_ADAPTER_AMBIGUOUS');
  }
  if (candidates[0]?.conflictingCurrency) throw statementError('The table has conflicting currencies', 'STATEMENT_METADATA_CONFLICT');
  return candidates[0];
}

export function readTable(source, format, selection, pageCount) {
  const meta = {};
  const records = [];
  let schema;
  let columns;
  let last;
  let previousPage;
  let tablePage;
  const populatedPages = new Set();
  for (const { location, cells, parts } of source) {
    const positioned = parts ? [...parts].sort((a, b) => a[0] - b[0]) : null;
    const raw = positioned ? positioned.map(([, value]) => value) : cells;
    const trimmed = raw.map(value => value.trim());
    const nonempty = trimmed.filter(Boolean);
    if (!nonempty.length) continue;
    if (nonempty.length === 1 && (knownMetadata(nonempty[0], meta) || foot.test(nonempty[0]))) {
      last = null;
      continue;
    }
    const possible = trimmed.some(cell => headerLike.test(cell)) ? tableHeader(trimmed, selection) : undefined;
    if (possible) {
      if (schema && (schema.profile.id !== possible.profile.id || schema.fields.join() !== possible.fields.join() ||
        schema.currency !== possible.currency)) throw statementError('The table headings change within this statement');
      schema = possible;
      columns = positioned?.map(([x]) => x);
      if (columns?.some((x, index) => index && x - columns[index - 1] < 20)) {
        throw statementError('The PDF heading columns overlap');
      }
      tablePage = location.page;
      last = null;
      continue;
    }
    if (!schema) {
      if (nonempty.length > 1 || dateLike.test(trimmed[0])) {
        throw statementError('A financial-looking row precedes the supported table header');
      }
      continue;
    }
    if (positioned && tablePage !== location.page) {
      throw statementError('Every PDF transaction page must repeat the supported table header');
    }
    const mapped = positioned ? assignPdf(positioned, columns) : trimmed;
    if (mapped.length !== schema.fields.length) throw statementError('A statement row does not match the table width');
    const evidence = Object.fromEntries(schema.fields.map((field, index) => [field, mapped[index]]));
    if (format === 'pdf' && !evidence.date) {
      if (last && previousPage === location.page && evidence.description &&
          Object.entries(evidence).every(([field, value]) => field === 'description' || !value)) {
        last.description += '\n' + evidence.description;
        continue;
      }
      throw statementError('A PDF table line cannot be attributed to a transaction or known footer');
    }
    if (format === 'pdf' && !dateLike.test(evidence.date)) {
      throw statementError('A PDF table line has no recognizable date position');
    }
    if (records.length === limits.records) throw statementError('Stage at most 100 statement rows at a time', 'STATEMENT_LIMIT');
    previousPage = location.page;
    if (positioned) populatedPages.add(location.page);
    last = { ...evidence, location };
    records.push(last);
  }
  if (!schema || !records.length) throw statementError('No supported transaction table was identified');
  if (schema.currency && meta.currency && meta.currency.toUpperCase() !== schema.currency) {
    throw statementError('The stated currency conflicts with the table heading', 'STATEMENT_METADATA_CONFLICT');
  }
  if (format === 'pdf' && pageCount !== undefined && populatedPages.size !== pageCount) {
    throw statementError('Each PDF page must contain supported transaction rows', 'PDF_LAYOUT_UNSUPPORTED');
  }
  const currency = meta.currency?.toUpperCase() || schema.currency;
  if (currency && records.some(row => row.currency && row.currency.toUpperCase() !== currency)) {
    throw statementError('A row currency conflicts with the statement denomination', 'STATEMENT_METADATA_CONFLICT');
  }
  return { meta: { ...meta, currency }, rows: records, profile: schema.profile };
}
