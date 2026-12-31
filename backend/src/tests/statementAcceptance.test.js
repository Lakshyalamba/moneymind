import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractStatement } from '../modules/statements/extractionService.js';
import { challenges } from './fixtures/statements/acceptance.mjs';
import { renderPdf } from './fixtures/statements/dataset.mjs';
import { extractPdf, pdfBytes } from '../modules/statements/pdfProcess.js';

const db = { categoryRule: { findMany: async () => [] } };
const python = process.env.MONEYMIND_STATEMENT_PYTHON;

for (const [label, input, expected, format] of challenges) {
  test('statement acceptance: ' + label, { skip: format === 'pdf' && !python }, async () => {
    const extract = () => extractStatement(1, input(python), { db, python });
    if (expected.error) {
      await assert.rejects(extract(), { code: expected.error });
      return;
    }
    const result = await extract();
    assert.deepEqual(result.rows.map(({ extraction: row }) => [row.amount, row.kind, row.currency]), expected.rows);
    if (expected.profile) assert.equal(result.extraction.adapter.id, expected.profile);
    if (expected.issue) assert.ok(result.rows[0].extraction.issues.includes(expected.issue));
    if (expected.description) assert.equal(result.rows[0].extraction.evidence.description, expected.description);
    if (expected.omit) assert.ok(!JSON.stringify(result).includes(expected.omit));
    if (expected.reconciliation) {
      const check = result.extraction.reconciliation;
      assert.deepEqual([check.status, check.running], expected.reconciliation);
    }
  });
}

test('exact PDF size and twelve-page limits and bounded compressed content', { skip: !python }, async () => {
  const pages = Array.from({ length: 12 }, () => [[35, 650, 'Synthetic statement evidence']]);
  const pdf = renderPdf({ pages, compress: true }, python);
  const boundary = Buffer.concat([pdf, Buffer.alloc(pdfBytes - pdf.length, 32)]);
  assert.equal((await extractPdf(boundary, { python })).pages.length, 12);
  await assert.rejects(extractPdf(Buffer.concat([boundary, Buffer.from(' ')]), { python }), { code: 'PDF_SIZE_LIMIT' });
  const capped = renderPdf({ pages: [[[35, 650, 'x'.repeat(1050000)]]], compress: true }, python);
  assert.ok(capped.length < pdfBytes);
  await assert.rejects(extractPdf(capped, { python }), { code: 'PDF_RESOURCE_LIMIT' });
});

test('two PDF workers hold the shared permit; cancellation returns it', { skip: !python }, async () => {
  const bytes = renderPdf({ pages: [[[35, 650, 'Synthetic statement evidence']]] }, python);
  const controllers = [new AbortController(), new AbortController()];
  const pending = controllers.map(({ signal }) => extractPdf(bytes, { python, signal })
    .then(() => null, error => error.code));
  await assert.rejects(extractPdf(bytes, { python }), { code: 'PDF_BUSY' });
  controllers.forEach(controller => controller.abort());
  assert.deepEqual(await Promise.all(pending), ['PDF_CANCELLED', 'PDF_CANCELLED']);
  assert.equal((await extractPdf(bytes, { python })).pages.length, 1);
  const scratch = await mkdtemp(join(tmpdir(), 'moneymind-worker-output-'));
  try {
    const fixtureWorker = join(scratch, 'fixture-worker');
    // This synthetic trusted test program writes one byte past the parent's stdout budget.
    await writeFile(fixtureWorker, '#!' + process.execPath +
      '\nprocess.stdin.resume(); process.stdout.write(Buffer.alloc(512 * 1024 + 1, 32));\n', { mode: 0o700 });
    await assert.rejects(extractPdf(bytes, { python: fixtureWorker }), { code: 'PDF_RESOURCE_LIMIT' });
    assert.equal((await extractPdf(bytes, { python })).pages.length, 1);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test('exact CSV input and candidate limits preserve the P1.4 handoff', async () => {
  const raw = 'Date,Description,Debit,Currency,Category\n' +
    Array.from({ length: 100 }, () => '2023-11-08,Synthetic,0.01,USD,Other').join('\n') + '\n';
  const boundary = raw.padEnd(48 * 1024, '\n');
  const extract = text => extractStatement(1, {
    format: 'csv', mime: 'text/csv', file: Buffer.from(text).toString('base64'), config: {}
  }, { db });
  assert.equal((await extract(boundary)).rows.length, 100);
  await assert.rejects(extract(boundary + '\n'), { code: 'STATEMENT_SIZE_OR_ENCODING' });
  await assert.rejects(extract(raw + '2023-11-08,Synthetic,0.01,USD,Other'), { code: 'STATEMENT_LIMIT' });
});
