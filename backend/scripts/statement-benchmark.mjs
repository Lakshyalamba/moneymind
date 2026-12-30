import { extractStatement } from '../src/modules/statements/extractionService.js';
import { fixture, layouts, renderPdf } from '../src/tests/fixtures/statements/dataset.mjs';

const python = process.env.MONEYMIND_STATEMENT_PYTHON;
if (!python) throw new Error('Set MONEYMIND_STATEMENT_PYTHON to the pinned extractor interpreter');
const db = { categoryRule: { findMany: async () => [] } };
const score = (correct, total) => ({ correct, total, percentage: total ? Number((100 * correct / total).toFixed(2)) : null });
const report = [];
let failure = false;
for (const profile of Object.keys(layouts)) {
  for (const format of ['csv', 'pdf']) {
    for (const split of ['training', 'validation', 'held-out']) {
      const sample = fixture(profile, format, split, python);
      const { id, expected } = sample;
      try {
        const result = await extractStatement(0, sample.input, { db, python });
        const seen = new Set();
        const actual = new Map(expected.map(row => [row.reference, row]));
        let matched = 0;
        let incorrectReady = 0;
        let incorrectReadyFields = 0;
        let spuriousMerchant = 0;
        const fields = ['amount', 'date', 'kind', 'currency', 'reference', 'merchant', 'category'];
        const correct = Object.fromEntries(fields.map(field => [field, 0]));
        for (const { extraction: row } of result.rows) {
          const reference = row.evidence.reference;
          const truth = actual.get(reference);
          if (!truth || seen.has(reference)) {
            if (!row.issues.length) incorrectReady++;
            continue;
          }
          seen.add(reference);
          matched++;
          const values = { ...row, reference, category: row.category.value };
          for (const field of fields) if (truth[field] != null && values[field] === truth[field]) correct[field]++;
          if (truth.merchant == null && row.merchant !== null) spuriousMerchant++;
          const wrongFinancialFields = ['amount', 'date', 'kind', 'currency'].filter(field => values[field] !== truth[field]).length;
          if (!row.issues.length && wrongFinancialFields) {
            incorrectReady++;
            incorrectReadyFields += wrongFinancialFields;
          }
        }
        failure ||= incorrectReady > 0;
        const unresolved = result.rows.filter(({ extraction: row }) => row.issues.length).length;
        report.push({
          id, profile, format, split, expected: expected.length, extracted: result.rows.length,
          precision: score(matched, result.rows.length), recall: score(matched, expected.length),
          fields: Object.fromEntries(fields.map(field => [field, score(correct[field], expected.filter(row => row[field] != null).length)])),
          conditionalFields: Object.fromEntries(fields.map(field => [field, score(correct[field],
            expected.filter(row => seen.has(row.reference) && row[field] != null).length)])),
          falsePositives: result.rows.length - matched, falseNegatives: expected.length - matched,
          reconciliation: score(Number(result.extraction.reconciliation.calculated === sample.balance &&
            result.extraction.reconciliation.running === 'MATCHED' && result.extraction.reconciliation.status === 'MATCHED'), 1),
          unresolved: score(unresolved, result.rows.length), incorrectReady, incorrectReadyFields, spuriousMerchant, resources: result.extraction.resources
        });
      } catch (error) {
        failure = true;
        report.push({
          id, profile, format, split, expected: expected.length, extracted: 0, rejected: error.code ?? 'EXTRACTION_FAILED',
          precision: score(0, 0), recall: score(0, expected.length), falsePositives: 0, falseNegatives: expected.length,
          fields: Object.fromEntries(['amount', 'date', 'kind', 'currency', 'reference', 'merchant', 'category']
            .map(field => [field, score(0, expected.filter(row => row[field] != null).length)]))
        });
      }
    }
  }
}

const accepted = fixture('generic', 'csv', 'training');
const rejectPdf = (plan, code) => [
  { format: 'pdf', mime: 'application/pdf', config: {}, file: renderPdf(plan, python).toString('base64') }, code
];
const rejected = [];
for (const [input, expected] of [
  rejectPdf({ pages: [[]], image: true }, 'PDF_SCANNED_UNSUPPORTED'),
  rejectPdf({ pages: [[]], encryption: true }, 'PDF_PASSWORD_REQUIRED'),
  rejectPdf({ pages: [[]], action: true }, 'PDF_ACTIVE_CONTENT'),
  rejectPdf({ pages: Array.from({ length: 13 }, () => []) }, 'PDF_PAGE_LIMIT'),
  [{ format: 'pdf', mime: 'application/pdf', config: {}, file: Buffer.from('%PDF-1.7\ninvalid\n%%EOF').toString('base64') }, 'PDF_INVALID'],
  [{ ...accepted.input, file: Buffer.alloc(48 * 1024 + 1, 32).toString('base64') }, 'STATEMENT_SIZE_OR_ENCODING'],
  [{ ...accepted.input, file: Buffer.from('Date,Unrecognized Column,Amount\n2024-02-29,Synthetic,1').toString('base64') }, 'STATEMENT_LAYOUT_UNSUPPORTED']
]) {
  let observed;
  try { await extractStatement(0, input, { db, python }); observed = 'ACCEPTED'; }
  catch (error) { observed = error.code ?? 'EXTRACTION_FAILED'; }
  rejected.push({ expected, observed });
  failure ||= expected !== observed;
}

const reconciliationChallenges = [];
for (const [label, edit, expected] of [
  ['closing mismatch', text => text.replace(/Closing Balance: -?[0-9.]+/, 'Closing Balance: 0.01'), 'MISMATCH'],
  ['no opening', text => text.replace(/^"Opening Balance: .*"\n/m, ''), 'INSUFFICIENT']
]) {
  const source = Buffer.from(accepted.input.file, 'base64').toString('utf8');
  const result = await extractStatement(0, { ...accepted.input, file: Buffer.from(edit(source)).toString('base64') }, { db });
  const observed = result.extraction.reconciliation.status;
  reconciliationChallenges.push({ label, expected, observed });
  failure ||= observed !== expected;
}
console.log(JSON.stringify({ report, rejected, reconciliationChallenges }, null, 2));
if (failure) process.exitCode = 1;
