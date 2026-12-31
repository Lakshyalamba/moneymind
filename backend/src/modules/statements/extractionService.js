import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { object } from '../ledger/ledgerContract.js';
import { ledgerDb } from '../ledger/postingService.js';
import { configuration } from '../imports/normalize.js';
import { stageExtracted } from '../imports/importService.js';
import { digest, importError, limits, readSource } from '../imports/source.js';
import { readStatementCsv, readTable, supportedAdapters } from './adapters.js';
import { merchantEvidence, statementFacts, toCandidates } from './candidates.js';
import { deadlineMs, extractPdf, pdfBytes } from './pdfProcess.js';
import { isHostedPortfolio } from '../../shared/config/hostedPortfolio.js';

const contractVersion = 1;
const mimeTypes = {
  pdf: ['application/pdf'],
  csv: ['text/csv', 'text/plain', 'application/csv', 'application/vnd.ms-excel']
};

export const formatInfo = () => ({
  contractVersion, adapters: supportedAdapters,
  pdfAvailable: !isHostedPortfolio() && Boolean(process.env.MONEYMIND_STATEMENT_PYTHON?.startsWith('/')),
  limits: { csvBytes: limits.bytes, pdfBytes, pdfPages: 12, records: limits.records, deadlineMs }
});

function content(input) {
  if (!Object.hasOwn(mimeTypes, input.format) || !mimeTypes[input.format].includes(input.mime) ||
      (input.extension !== undefined && input.extension !== input.format)) {
    throw importError('Choose a PDF or CSV with its matching format and media type', 'format');
  }
  const cap = input.format === 'pdf' ? pdfBytes : limits.bytes;
  const file = input.file;
  if (typeof file !== 'string' || !file.length || file.length > cap * 4 / 3 || file.length % 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(file)) {
    throw importError('The statement exceeds its size limit or has an invalid encoding', 'file', 'STATEMENT_SIZE_OR_ENCODING');
  }
  const bytes = Buffer.from(file, 'base64');
  if (bytes.length > cap || bytes.toString('base64') !== file) {
    throw importError('Use canonical base64 statement bytes within the file limit', 'file', 'STATEMENT_SIZE_OR_ENCODING');
  }
  return bytes;
}

async function locate(bytes, format, signal, python) {
  if (format === 'pdf') {
    const { pages, engine, textBytes, peakMemoryBytes } = await extractPdf(bytes, { signal, python });
    return {
      records: pages.flatMap((lines, page) => lines.map(([y, parts]) => ({ location: { page: page + 1, y }, parts }))),
      resource: { pageCount: pages.length, textBytes, peakMemoryBytes }, engine
    };
  }
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw importError('Use a UTF-8 statement CSV', 'file', 'STATEMENT_CSV_INVALID', 422); }
  if ([...text].some(character => character < ' ' && !['\t', '\r', '\n'].includes(character) || character === '\x7f')) {
    throw importError('Use valid text in statement CSV fields', 'file', 'STATEMENT_CSV_INVALID', 422);
  }
  return {
    records: readStatementCsv(text).map(({ record, info }) => ({ location: { row: info.lines }, cells: record })),
    resource: { pageCount: null, textBytes: bytes.length, peakMemoryBytes: null }, engine: 'csv-parse/7.0.3'
  };
}

export async function extractStatement(userId, input, { signal, python, db = ledgerDb } = {}) {
  object(input, ['format', 'mime', 'extension', 'file', 'adapter', 'grouping', 'config']);
  if (input.format === 'pdf' && isHostedPortfolio()) {
    throw importError('PDF uploads are disabled in the hosted portfolio', 'file', 'PDF_ENGINE_UNAVAILABLE', 503);
  }
  const config = configuration(input.config);
  if (input.adapter !== undefined && !supportedAdapters.some(adapter => adapter.id === input.adapter)) {
    throw importError('Choose a supported statement adapter', 'adapter');
  }
  if (input.grouping !== undefined && !['indian', 'international', 'plain'].includes(input.grouping)) {
    throw importError('Choose a supported decimal grouping convention', 'grouping');
  }
  const start = performance.now();
  const bytes = content(input);
  const extracted = await locate(bytes, input.format, signal, python);
  const table = readTable(extracted.records, input.format, input.adapter, extracted.resource.pageCount);
  const declaredDate = { 'DD/MM/YYYY': 'DMY', 'MM/DD/YYYY': 'MDY', 'YYYY-MM-DD': 'ISO' }[table.meta.dateFormat?.toUpperCase()];
  if (declaredDate && config.dateFormat !== 'ISO' && declaredDate !== config.dateFormat) {
    throw importError('The selected date mapping conflicts with the source declaration', 'dateFormat', 'STATEMENT_METADATA_CONFLICT', 422);
  }
  if (table.rows.some(row => Object.entries(row).some(([field, value]) =>
    field !== 'location' && (value.length > (field === 'reference' ? limits.reference : limits.field) ||
      !value.isWellFormed() || [...value].some(char => char < ' ' && !['\t', '\n', '\r'].includes(char)))))) {
    throw importError('A statement value exceeds its evidence limit or contains invalid text', 'file', 'STATEMENT_LIMIT', 422);
  }

  const keys = new Set();
  for (const { description } of table.rows) {
    const { merchant } = merchantEvidence(description);
    const first = description.trim().split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9]/g, '');
    if (first.length > 2) keys.add(first);
    if (merchant) keys.add(merchant.toLowerCase().replace(/[^a-z0-9]/g, ''));
  }
  const existing = keys.size ? await db.categoryRule.findMany({
    where: { userId, pattern: { in: [...keys] } }, select: { pattern: true, category: true }
  }) : [];
  const rows = toCandidates(table, config, input, new Map(existing.map(rule => [rule.pattern, rule.category])));
  const originalDigest = digest(bytes);
  const handoff = Buffer.from(JSON.stringify(rows.map(row => row.canonical)));
  const parsed = readSource('json', handoff.toString('base64'));
  const extraction = {
    id: randomUUID(), contractVersion, sourceFormat: input.format, sourceDigest: originalDigest,
    adapter: { id: table.profile.id, name: table.profile.name, version: table.profile.version },
    engine: extracted.engine, grouping: input.grouping ?? table.profile.grouping,
    dateMapping: config.dateFormat, signedMapping: config.signed,
    ...statementFacts(table, rows, config, input.grouping ?? table.profile.grouping),
    resources: { inputBytes: bytes.length, ...extracted.resource, durationMs: Math.round(performance.now() - start) },
    unresolvedRows: rows.filter(row => row.issues.length).length
  };
  return {
    extraction, rows: rows.map(({ canonical: _canonical, ...row }, index) => ({
      source: parsed.rows[index], extraction: row
    })), config: { ...config, signed: false }
  };
}

export async function extractAndStage(userId, input, options) {
  const result = await extractStatement(userId, input, options);
  if (options?.signal?.aborted) throw importError('The extraction was cancelled', 'file', 'STATEMENT_CANCELLED', 408);
  return stageExtracted(userId, result, options?.db);
}
