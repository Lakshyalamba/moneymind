import { createHash } from 'node:crypto';
import { parse } from 'csv-parse/sync';
import { visit } from 'jsonc-parser';
import { FinancialError } from '../../shared/finance/financialError.js';

export const limits = Object.freeze({ bytes: 48 * 1024, records: 100, columns: 10, field: 1000, reference: 160 });
export const sourceFields = ['date', 'amount', 'type', 'debit', 'credit', 'currency', 'category', 'note', 'description', 'sourceReference'];
export const digest = value => createHash('sha256').update(value).digest('hex');
export const importError = (message, field, code = 'INVALID_IMPORT_INPUT', status = 400) =>
  new FinancialError(message, { field, code, status });

export function csvRecords(content, headings) {
  let count = 0;
  return parse(content, {
    bom: true,
    columns: headings,
    skip_empty_lines: true,
    max_record_size: 12 * 1024,
    on_record(record) {
      if (++count > limits.records) throw importError('The file exceeds 100 records', 'file');
      return record;
    }
  });
}

function parseCsv(content) {
  return csvRecords(content, columns => {
    const fields = columns.map(column => sourceFields.find(field => field.toLowerCase() === column.trim().toLowerCase()));
    if (fields.length > limits.columns || fields.some(field => !field) || new Set(fields).size !== fields.length ||
        !fields.includes('date') || !fields.some(field => ['amount', 'credit', 'debit'].includes(field))) {
      throw importError('Use unique supported headers including date and amount, debit or credit', 'file');
    }
    return fields;
  });
}

function parseJson(content) {
  const objects = [];
  const bad = () => { throw importError('Use a JSON array of flat row objects with unique keys and string values', 'file'); };
  let depth = 0;
  let count = 0;
  visit(content, {
    onArrayBegin() { if (++depth !== 1) bad(); },
    onArrayEnd() { depth--; },
    onObjectBegin() {
      if (++depth !== 2) bad();
      if (++count > limits.records) throw importError('The file exceeds 100 records', 'file');
      objects.push(new Set());
    },
    onObjectProperty(property) {
      const fields = objects.at(-1);
      if (fields.has(property) || !sourceFields.includes(property)) bad();
      fields.add(property);
    },
    onObjectEnd() { depth--; },
    onLiteralValue(value) { if (depth !== 2 || typeof value !== 'string') bad(); },
    onError: bad
  }, { disallowComments: true });
  const result = JSON.parse(content);
  if (!Array.isArray(result)) bad();
  return result;
}

function unsupportedControls(value) {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127) return true;
  }
  return false;
}

export function readSource(format, encoded) {
  if (!['csv', 'json'].includes(format)) throw importError('Use CSV or JSON', 'format');
  if (typeof encoded !== 'string' || !encoded.length || encoded.length > limits.bytes / 3 * 4 ||
      encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw importError('Use a nonempty base64 file up to 48 KiB', 'file');
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded) throw importError('Use canonical base64 file encoding', 'file');
  let content;
  try { content = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw importError('The file must be valid UTF-8', 'file'); }
  if (!content.trim() || unsupportedControls(content)) {
    throw importError('The file is empty or contains unsupported control characters', 'file');
  }
  let rows;
  try { rows = format === 'csv' ? parseCsv(content) : parseJson(content); }
  catch (error) {
    if (error instanceof FinancialError) throw error;
    throw importError('The file contains malformed records', 'file');
  }
  if (!rows.length) throw importError('The file contains no records', 'file');
  for (const row of rows) {
    if (!Object.keys(row).length || Object.entries(row).some(([field, value]) =>
      value.length > (field === 'sourceReference' ? limits.reference : limits.field) ||
      !value.isWellFormed() || unsupportedControls(value))) {
      throw importError('A record is empty or exceeds the field size limit', 'file');
    }
  }
  return { contentDigest: digest(bytes), rows };
}
