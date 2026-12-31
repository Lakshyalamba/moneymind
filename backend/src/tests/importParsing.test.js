import assert from 'node:assert/strict';
import test from 'node:test';
import { configuration, normalize, reconcile } from '../modules/imports/normalize.js';
import { limits, readSource } from '../modules/imports/source.js';
import { CSVExporter } from '../modules/transactions/adapters/CSVExporter.js';

const encoded = input => Buffer.from(input).toString('base64');
const source = { date: '2024-02-29', amount: '0.10', type: 'expense', category: 'Fixture', note: 'Synthetic purchase' };
const id = '84a994ef-a327-4b5d-9bea-e18a4d66a324';
const account = { id, currency: 'INR', openingDate: new Date('2023-01-01'), archivedAt: null };
const config = (updates = {}) => configuration({ accountId: id, currency: 'INR', confirmed: true, ...updates });
const normalized = (changes, settings = config(), corrected = {}, accounts = new Map([[id, account]])) =>
  normalize({ ...source, ...changes }, settings, corrected, accounts);
const hasError = (result, field) => assert.ok(result.errors.some(error => error.field === field));

test('bounded CSV preserves UTF-8 BOM, delimiters, escaped quotes, multiline and optional cells', () => {
  const csv = '\uFEFFdate,amount,type,category,description,sourceReference\r\n2024-02-29,0.10,expense,Fixture,"Café, ""A""\r\nreceipt",\r\n';
  const parsed = readSource('csv', encoded(csv));
  assert.deepEqual(parsed.rows, [{ date: '2024-02-29', amount: '0.10', type: 'expense', category: 'Fixture',
    description: 'Café, "A"\r\nreceipt', sourceReference: '' }]);
  assert.notEqual(parsed.contentDigest, readSource('csv', encoded(csv.slice(1))).contentDigest);
  assert.equal(readSource('csv', encoded(csv.replaceAll('\r\n', '\n'))).rows.length, 1);
});

test('CSV rejects bad quotes, inconsistent widths, duplicate and unsupported headers and excessive rows', () => {
  for (const input of [
    'date,amount\n2024-02-29,"0.10', 'date,amount\n2024-02-29,0.10,extra', 'date,DATE,amount\n1,2,3',
    'date,amount,unknown\n1,2,3', 'date\n2024-02-29', 'date,amount\n' + '2024-02-29,0.1\n'.repeat(101)
  ]) assert.throws(() => readSource('csv', encoded(input)), { code: 'INVALID_IMPORT_INPUT' });
});

test('JSON accepts flat exact strings and rejects malformed, nested, duplicate and unsupported values', () => {
  assert.deepEqual(readSource('json', encoded('\uFEFF' + JSON.stringify([source]))).rows, [source]);
  for (const input of [
    '[', '{}', '[]', '[{}]', '[1]', '[{"amount":1.23}]', '[{"amount":null}]', '[{"amount":true}]',
    '[{"date":["2024-02-29"]}]', '[{"note":{}}]', '[{"amount":"0.10","amount":"0.20"}]',
    '[{"other":"0.10"}]', '[{"note":"\\u0000"}]', '[{"note":"\\ud800"}]', '[{"date":"2024-01-01"},]',
    JSON.stringify(Array.from({ length: 101 }, () => source))
  ]) assert.throws(() => readSource('json', encoded(input)), { code: 'INVALID_IMPORT_INPUT' });
});

test('import rejects oversize inputs, unsupported encoding, format, references and fields', () => {
  for (const [format, content] of [
    ['csv', Buffer.alloc(48 * 1024 + 1, 'a')], ['csv', Buffer.from([0xff, 0xfe, 0x00, 0x61])],
    ['zip', Buffer.from('fixture')], ['json', Buffer.from(JSON.stringify([{ note: 'a'.repeat(1001) }]))],
    ['json', Buffer.from(JSON.stringify([{ sourceReference: 'a'.repeat(161) }]))]
  ]) assert.throws(() => readSource(format, encoded(content)), { code: 'INVALID_IMPORT_INPUT' });
});

test('production adapters accept exactly 48 KiB and 100 records across both formats', () => {
  const variants = [
    ['csv', 'date,amount,category\n' + '2024-02-29,0.10,Fixture\n'.repeat(100), '\n'],
    ['json', JSON.stringify(Array.from({ length: 100 }, () => source)), ' ']
  ];
  for (const [format, base, pad] of variants) {
    const maximum = base.padEnd(limits.bytes, pad);
    assert.equal(Buffer.byteLength(maximum), 49152);
    assert.equal(readSource(format, encoded(maximum)).rows.length, 100);
    assert.throws(() => readSource(format, encoded(maximum + pad)), { code: 'INVALID_IMPORT_INPUT' });
  }
  assert.throws(() => readSource('csv', encoded('date,amount,type,debit,credit,currency,category,note,description,sourceReference,other\n1,1,1,1,1,1,1,1,1,1,1')),
    { code: 'INVALID_IMPORT_INPUT' });
});

test('normalization preserves exact values, rejects unsupported scales and validates JPY units', () => {
  assert.deepEqual(normalized({ amount: '0.1' }).data, { accountId: id, date: source.date, currency: 'INR', type: 'expense',
    amount: '0.10', category: source.category, note: source.note });
  for (const amount of ['0', '1.001', '1e-2', '10,000.00', '100000000', '']) hasError(normalized({ amount }), 'amount');
  const jpy = config({ currency: 'JPY' });
  const yen = new Map([[id, { ...account, currency: 'JPY' }]]);
  assert.equal(normalized({ amount: '12' }, jpy, {}, yen).data.amount, '12');
  hasError(normalized({ amount: '12.0' }, jpy, {}, yen), 'amount');
});

test('financial dates require calendar validity, explicit ambiguous mapping and no future dates', () => {
  for (const date of ['2023-02-29', '01/02/2024', '9999-01-01', '2024-02-29T00:00:00Z']) hasError(normalized({ date }), 'date');
  assert.equal(normalized({ date: '01/02/2024' }, config({ dateFormat: 'DMY' })).data.date, '2024-02-01');
  assert.equal(normalized({ date: '01/02/2024' }, config({ dateFormat: 'MDY' })).data.date, '2024-01-02');
  assert.equal(normalized({ date: '01/02/2024' }, config(), { date: '2024-02-01' }).data.date, '2024-02-01');
});

test('explicit signed and separate debit or credit rules reject contradictory evidence and internal transfers', () => {
  const signed = config({ signed: true });
  assert.equal(normalized({ amount: '-0.29' }, signed).data.amount, '0.29');
  assert.equal(normalized({ amount: '+0.29', type: '' }, signed).data.type, 'income');
  hasError(normalized({ amount: '-0.29' }), 'amount');
  hasError(normalized({ amount: '-0.29', type: 'income' }, signed), 'type');
  assert.equal(normalized({ amount: '', type: '', debit: '0', credit: '0.10' }).data.type, 'income');
  hasError(normalized({ amount: '', debit: '0.20', credit: '0.10' }), 'amount');
  hasError(normalized({ amount: '', debit: '-0.20' }), 'debit');
  hasError(normalized({ amount: '', debit: '0.000', credit: '0.10' }), 'debit');
  hasError(normalized({ type: '' }), 'type');
  hasError(normalized({ type: 'internal transfer' }, config(), { type: 'expense' }), 'type');
});

test('normalization requires explicit currency, category and an eligible account', () => {
  assert.throws(() => configuration({ currency: 'INR' }), { code: 'INVALID_IMPORT_INPUT' });
  assert.throws(() => configuration({ dateFormat: 'DMY' }), { code: 'INVALID_IMPORT_INPUT' });
  hasError(normalized({}, configuration({ accountId: id })), 'currency');
  hasError(normalized({ currency: 'EUR' }), 'accountId');
  hasError(normalized({}, configuration({ currency: 'INR', confirmed: true })), 'accountId');
  hasError(normalized({ category: '' }), 'category');
  assert.equal(normalized({ category: '' }, config(), { category: 'Other' }).data.category, 'Other');
});

test('statement reconciliation uses exact source scope and exposes discrepancies', () => {
  const rows = [{ ...normalized({ amount: '0.10', type: 'income' }), candidates: [] },
    { ...normalized({ amount: '0.03' }), candidates: [] }];
  const checked = config({ statement: { opening: '1.00', closing: '1.07' } });
  assert.equal(reconcile(rows, checked).status, 'MATCHED');
  const mismatch = reconcile(rows, config({ statement: { opening: '1.00', closing: '1.08' } }));
  assert.equal(mismatch.status, 'MISMATCH');
  assert.equal(mismatch.difference, '-0.01');
  assert.equal(reconcile(rows, config()).status, 'INSUFFICIENT');
  assert.equal(reconcile([...rows, { errors: ['amount'] }], checked).status, 'INSUFFICIENT');
});

test('CSV export protects spreadsheet cells while retaining exact financial output', () => {
  const exporter = new CSVExporter();
  for (const note of ['=1+1', '+2', '-2', '@2', '\tplain', '\uFEFF=1+1', ' =1+1', '＝1+1', '＠2']) {
    const output = exporter.export([{ ...source, note }]);
    assert.ok(output.includes(',' + "'" + note + ','));
    assert.ok(output.includes(',0.10,'));
  }
});
