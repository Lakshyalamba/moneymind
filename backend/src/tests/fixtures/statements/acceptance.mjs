import { renderPdf } from './dataset.mjs';

const header = [[35, 640, 'Date'], [190, 640, 'Description'], [435, 640, 'Debit'], [555, 640, 'Credit']];
const row = [[35, 615, '2023-11-08'], [190, 615, 'CARD Uber synthetic'], [435, 615, '6.17']];
const currency = [[35, 710, 'Statement Currency: USD']];
const csv = (body, extra = {}) => ({ format: 'csv', mime: 'text/csv', file: Buffer.from(body).toString('base64'), config: {}, ...extra });
const pdf = (pages, python) => ({ format: 'pdf', mime: 'application/pdf', file: renderPdf({ pages }, python).toString('base64'), config: {} });

export const challenges = [
  ['reordered table and distinct same-value payments', () => csv(
    'Synthetic bank name: SBI\nDescription, Credit, Reference ignored, Date'.replace(' Credit, Reference ignored', 'Credit,Source Reference') +
    '\nCARD Uber synthetic,8.41,FICTION-41,2023-11-06\nCARD Uber synthetic,8.41,FICTION-42,2023-11-06',
    { config: { currency: 'EUR', confirmed: true } }),
  { profile: 'generic', rows: [['8.41', 'income', 'EUR'], ['8.41', 'income', 'EUR']] }],
  ['signed debit evidence conflicts with unsigned positive', () => csv(
    'Statement Currency: INR\nDate,Description,Amount,Type\n2023-11-08,UPI Zomato synthetic,6.17,DR',
    { config: { signed: true, confirmed: true } }),
  { rows: [[null, 'unresolved direction', 'INR']], issue: 'CONTRADICTORY_DIRECTION' }],
  ['missing currency with ambiguous decimal', () => csv(
    'Date,Description,Amount,Type\n2023-11-08,CARD Uber synthetic,"8,41",DR'),
  { rows: [[null, 'expense', null]], issue: 'AMOUNT_UNRESOLVED' }],
  ['different running balance despite correct closing', () => csv(
    'Statement Currency: INR\nOpening Balance: 10.00\nClosing Balance: 9.10\nDate,Description,Debit,Running Balance\n2023-11-08,UPI Zomato synthetic,0.90,9.00'),
  { rows: [['0.90', 'expense', 'INR']], reconciliation: ['MATCHED', 'MISMATCH'] }],
  ['contradictory debit and credit', () => csv(
    'Statement Currency: JPY\nDate,Description,Debit,Credit\n2023-11-08,CARD Uber synthetic,5,7'),
  { rows: [[null, 'unresolved direction', 'JPY']], issue: 'CONTRADICTORY_DIRECTION' }],
  ['formatted account number redaction', () => csv(
    'Statement Currency: USD\nAccount Number: 0000 1111 2233\nDate,Description,Debit\n2023-11-08,CARD Uber synthetic 0000-1111-2233,6.17'),
  { rows: [['6.17', 'expense', 'USD']], omit: '0000-1111-2233' }],
  ['wrapped narration and mixed spacing', python => pdf([[
    ...currency, ...header, ...row, [204, 603, 'monthly adjustment narration'], [35, 22, 'Page 1 of 1']
  ]], python),
  { rows: [['6.17', 'expense', 'USD']], description: 'CARD Uber synthetic\nmonthly adjustment narration' }, 'pdf'],
  ['empty second page cannot imply complete extraction', python => pdf([[...currency, ...header, ...row], []], python),
  { error: 'PDF_LAYOUT_UNSUPPORTED' }, 'pdf'],
  ['row on later page without repeated heading', python => pdf([[...currency, ...header, ...row], row], python),
  { error: 'STATEMENT_LAYOUT_UNSUPPORTED' }, 'pdf'],
  ['unfamiliar columns with misleading bank name', () => csv(
    'Institution: HDFC\nDate,Unmapped Narration,Amount\n2023-11-08,Synthetic,7.01'),
  { error: 'STATEMENT_LAYOUT_UNSUPPORTED' }],
  ['contradictory denomination evidence', () => csv(
    'Statement Currency: INR\nDate,Description,Debit,Currency\n2023-11-08,UPI Zomato synthetic,7.01,USD'),
  { error: 'STATEMENT_METADATA_CONFLICT' }],
  ['invalid first date with financial evidence must not disappear', () => csv(
    '2023-11-XX,UPI Zomato synthetic,7.31\nDate,Description,Debit\n2023-11-08,UPI Zomato synthetic,7.01',
    { config: { currency: 'INR', confirmed: true } }),
  { error: 'STATEMENT_LAYOUT_UNSUPPORTED' }]
];
