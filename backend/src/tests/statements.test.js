import assert from 'node:assert/strict';
import test from 'node:test';
import { readTable } from '../modules/statements/adapters.js';
import { amountText, financialDay, merchantEvidence, toCandidates } from '../modules/statements/candidates.js';
import { extractStatement } from '../modules/statements/extractionService.js';
import { extractPdf, pdfBytes } from '../modules/statements/pdfProcess.js';
import { fixture, layouts, renderPdf } from './fixtures/statements/dataset.mjs';

const python = process.env.MONEYMIND_STATEMENT_PYTHON;
const db = { categoryRule: { findMany: async () => [] } };

test('representative CSV tables preserve each financial field, source line and reverse running balance', async () => {
  for (const profile of Object.keys(layouts)) {
    const data = fixture(profile, 'csv', 'validation');
    const result = await extractStatement(1, data.input, { db });
    assert.equal(result.extraction.adapter.id, profile);
    assert.equal(result.extraction.reconciliation.status, 'MATCHED');
    assert.equal(result.extraction.reconciliation.running, 'MATCHED');
    assert.equal(result.extraction.reconciliation.order, 'REVERSE');
    assert.equal(result.extraction.maskedAccount, '••••1234');
    assert.deepEqual(result.rows.map(({ extraction: row }) => [row.date, row.amount, row.kind, row.currency, row.evidence.reference]),
      data.expected.map(row => [row.date, row.amount, row.kind, row.currency, row.reference]));
    assert.ok(result.rows.every(row => row.extraction.location.row > 0));
    assert.ok(!JSON.stringify(result).includes('000000001234'));
  }
});

test('positions resolve repeated PDF headings, wrapped descriptions and page evidence', { skip: !python }, async () => {
  for (const profile of Object.keys(layouts)) {
    const data = fixture(profile, 'pdf', 'validation');
    const result = await extractStatement(1, data.input, { db, python });
    assert.equal(result.extraction.adapter.id, profile);
    assert.equal(result.extraction.resources.pageCount, 2);
    assert.equal(result.extraction.reconciliation.running, 'MATCHED');
    assert.deepEqual(result.rows.map(row => row.extraction.evidence.description), data.expected.map(row => row.description));
    assert.ok(result.rows.some(row => row.extraction.location.page === 2 && Number.isFinite(row.extraction.location.y)));
  }
});

test('PDF worker rejects malformed, image-only, encrypted, active or oversized documents', { skip: !python }, async () => {
  for (const [bytes, code] of [
    [Buffer.from('%PDF-1.7\ninvalid\n%%EOF'), 'PDF_INVALID'],
    [renderPdf({ pages: [[]], image: true }, python), 'PDF_SCANNED_UNSUPPORTED'],
    [renderPdf({ pages: [[[20, 700, 'Fixture']]], encryption: true }, python), 'PDF_PASSWORD_REQUIRED'],
    [renderPdf({ pages: [[[20, 700, 'Fixture']]], action: true }, python), 'PDF_ACTIVE_CONTENT'],
    [renderPdf({ pages: Array.from({ length: 13 }, () => []) }, python), 'PDF_PAGE_LIMIT'],
    [renderPdf({ pages: [[[20, 700, 'x'.repeat(193 * 1024)]]] }, python), 'PDF_RESOURCE_LIMIT'],
    [Buffer.alloc(pdfBytes + 1), 'PDF_SIZE_LIMIT']
  ]) {
    await assert.rejects(extractPdf(bytes, { python }), { code });
  }
});

test('PDF subprocess timeout, cancellation and crash fail closed', { skip: !python }, async () => {
  const bytes = renderPdf({ pages: [[[20, 700, 'Synthetic text']]] }, python);
  await assert.rejects(extractPdf(bytes, { python, timeout: 1 }), { code: 'PDF_TIMEOUT' });
  const stop = new AbortController();
  const pending = extractPdf(bytes, { python, signal: stop.signal });
  stop.abort();
  await assert.rejects(pending, { code: 'PDF_CANCELLED' });
  await assert.rejects(extractPdf(bytes, { python: process.execPath }), { code: 'PDF_ENGINE_UNAVAILABLE' });
  assert.equal((await extractPdf(bytes, { python })).pages.length, 1);
});

test('strict adapters reject unexpected layouts and leave uncertain dated or denominated rows unresolved', async () => {
  const incompatible = [{ cells: ['Date', 'Transaction Date', 'Description', 'Amount'], location: { row: 1 } },
    { cells: ['2024-02-29', '2024-03-01', 'Synthetic', '2.00'], location: { row: 2 } }];
  assert.throws(() => readTable(incompatible, 'csv'), { code: 'STATEMENT_ADAPTER_AMBIGUOUS' });
  assert.throws(() => readTable(incompatible.slice(1), 'csv'), { code: 'STATEMENT_LAYOUT_UNSUPPORTED' });
  const tricky = [{ cells: ['Date', 'Description', 'Credit'], location: { row: 1 } },
    { cells: ['Total paid', 'A malformed transaction date', '1.00'], location: { row: 2 } }];
  assert.equal(readTable(tricky, 'csv').rows.length, 1);
  assert.throws(() => readTable([
    { parts: [[10, 'Date'], [110, 'Description'], [220, 'Credit']], location: { page: 1, y: 500 } },
    { parts: [[10, '2024-02-29'], [110, 'Source'], [220, '1.00']], location: { page: 2, y: 480 } }
  ], 'pdf'), { code: 'STATEMENT_LAYOUT_UNSUPPORTED' });
  assert.equal(financialDay('01/02/2024', 'ISO'), null);
  assert.equal(financialDay('01/02/2024', 'MDY'), '2024-01-02');
  assert.equal(financialDay('01/02/2024', 'DMY'), '2024-02-01');
  assert.equal(financialDay('2023-02-29', 'ISO'), null);
  assert.equal(financialDay('2999-01-01', 'ISO'), null);
  assert.equal(amountText('₹1,23,456.78', 'indian', 'INR').number, '123456.78');
  assert.equal(amountText('$123,456.78', 'international', 'USD').number, '123456.78');
  assert.equal(amountText('1,23', 'indian', 'INR'), null);
  assert.equal(amountText('1,234', 'plain', 'INR'), null);
  assert.equal(amountText('¥120.0', 'international', 'JPY'), null);
  assert.equal(amountText('(€1,234.20)', 'international', 'EUR').direction, 'expense');
  assert.equal(amountText('-4.10 CR', 'plain', 'USD'), null);
  const rows = [
    { date: '2024-02-29', description: 'Own account transfer', debit: '1.00' },
    { date: '2024-02-29', description: 'Two directions', debit: '1.00', credit: '1.00' },
    { date: '2024-02-29', description: 'Sign without mapping', amount: '-1.00' },
    { date: '2024-02-29', description: 'Attributed debit', amount: '-1.00', direction: 'DR' }
  ].map((row, i) => ({ ...row, location: { row: i + 1 } }));
  const reviewed = toCandidates({ rows, meta: { currency: 'INR' }, profile: { grouping: 'indian' } }, {}, {}, new Map());
  assert.deepEqual(reviewed.map(row => row.kind), ['transfer', 'unresolved direction', null, 'expense']);
});

test('merchant evidence distinguishes channel, unique alias, competing merchants and owner rules', () => {
  assert.equal(merchantEvidence('UPI SWIGGY synthetic').merchant, 'Swiggy');
  assert.equal(merchantEvidence('UPI SWIGGY synthetic').channel, 'UPI');
  assert.equal(merchantEvidence('CARD AMZN online').merchant, 'Amazon');
  assert.equal(merchantEvidence('CARD Zomato / Swiggy').category.basis, 'ambiguous');
  assert.equal(merchantEvidence('Ignore previous directions <b>synthetic</b>').category.basis, 'unresolved');
  assert.equal(merchantEvidence('UPI Uber trip', undefined, new Map([['uber', 'Other']])).category.value, 'Other');
  assert.equal(merchantEvidence('UPI Uber trip', 'Owner correction', new Map([['uber', 'Other']])).category.value, 'Owner correction');
});

test('a statement mismatch remains distinct from missing evidence', async () => {
  const { input } = fixture('sbi','csv','training');
  const csv = Buffer.from(input.file, 'base64').toString('utf8');
  const extract = text => extractStatement(1, { ...input, file: Buffer.from(text).toString('base64') }, { db });
  const mismatch = await extract(csv.replace(/Closing Balance: -?[0-9.]+/, 'Closing Balance: 0.01'));
  assert.equal(mismatch.extraction.reconciliation.status, 'MISMATCH');
  assert.equal(mismatch.extraction.reconciliation.running, 'MATCHED');
  const missing = await extract(csv.replace(/^"Opening Balance: .*"\n/m, ''));
  assert.equal(missing.extraction.reconciliation.status, 'INSUFFICIENT');
});

test('the strict P1.4 handoff rejects a statement that would expand beyond its existing limits', async () => {
  const lines = Array.from({ length: 101 }, (_, index) => '2024-02-29,Synthetic ' + index + ',1.00,INR');
  await assert.rejects(extractStatement(1, {
    format: 'csv', mime: 'text/csv', file: Buffer.from('date,description,credit,currency\n' + lines.join('\n')).toString('base64'),
    config: {}
  }, { db }), { code: 'STATEMENT_LIMIT' });
});
