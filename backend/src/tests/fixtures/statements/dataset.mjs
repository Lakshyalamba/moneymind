import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('pdf_fixture.py', import.meta.url));

export const layouts = {
  sbi: ['Transaction Date', 'Value Date', 'Description', 'Ref No.', 'Debit', 'Credit', 'Balance'],
  hdfc: ['Date', 'Narration', 'Chq./Ref.No.', 'Value Dt', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'],
  icici: ['Transaction Date', 'Value Date', 'Transaction Remarks', 'Cheque Number', 'Withdrawal Amount', 'Deposit Amount', 'Balance'],
  axis: ['Tran Date', 'Value Date', 'Particulars', 'Chq No', 'Amount', 'DR/CR', 'Balance'],
  generic: ['Date', 'Description', 'Source Reference', 'Debit', 'Credit', 'Running Balance']
};

const trainingMerchants = [
  ['UPI Zomato', 'Zomato', 'Food & Dining'], ['UPI Swiggy', 'Swiggy', 'Food & Dining'],
  ['CARD Amazon', 'Amazon', 'Shopping'], ['UPI Uber', 'Uber', 'Transportation']
];
const validationMerchants = [
  ['NEFT salary December', null, 'Salary'], ['CARD Amazon Pay', 'Amazon', 'Shopping'],
  ['UPI Zomato lunch', 'Zomato', 'Food & Dining'], ['IMPS Uber Trip return', 'Uber', 'Transportation']
];
const heldOutMerchants = [
  ['RTGS salary April', null, 'Salary'], ['CARD Netflix membership', 'Netflix', 'Entertainment'],
  ['UPI Flipkart order', 'Flipkart', 'Shopping'], ['CARD Swiggy dinner', 'Swiggy', 'Food & Dining']
];
const aprilDates = ['2024-04-03', '2024-04-04', '2024-04-05', '2024-04-06',
  '2024-04-07', '2024-04-08', '2024-04-09', '2024-04-10'];
const dates = ['2024-02-29', '2024-03-01', '2024-03-02', '2024-03-03'];
const labels = ['2024-02-29', '2024-03-01', '2024-03-02', '2024-03-03',
  '2024-03-04', '2024-03-05', '2024-03-06', '2024-03-07'];
const codes = ['INR', 'USD', 'EUR', 'JPY'];
const config = { confirmed: true };
const csvCell = value => '"' + value.replaceAll('"', '""') + '"';

function money(units, currency) {
  const absolute = Math.abs(units);
  const text = currency === 'JPY' ? String(absolute)
    : Math.floor(absolute / 100) + '.' + String(absolute % 100).padStart(2, '0');
  return units < 0 ? '-' + text : text;
}

function indian(value) {
  const [whole, fraction] = value.split('.');
  const tail = whole.slice(-3);
  const head = whole.slice(0, -3).replace(/\B(?=(?:\d{2})+(?!\d))/g, ',');
  return (head ? head + ',' : '') + tail + (fraction ? '.' + fraction : '');
}

function visualRows(profile, row, rawAmount, rawDate, split) {
  const debit = row.kind === 'expense' ? rawAmount : '';
  const credit = row.kind === 'income' ? rawAmount : '';
  const balance = row.balance;
  const reference = row.reference;
  const description = split && row.wrapped ? row.description.split('\n')[0] : row.description;
  if (profile === 'generic') return [rawDate, description, reference, debit, credit, balance];
  if (profile === 'hdfc') return [rawDate, description, reference, rawDate, debit, credit, balance];
  if (profile === 'axis') return [rawDate, rawDate, description, reference, rawAmount, debit ? 'DR' : 'CR', balance];
  return [rawDate, rawDate, description, reference, debit, credit, balance];
}

export function renderPdf(plan, python = process.env.MONEYMIND_STATEMENT_PYTHON) {
  if (!python) throw new Error('Set MONEYMIND_STATEMENT_PYTHON to render synthetic fixtures');
  const result = spawnSync(python, ['-IB', script], { input: JSON.stringify(plan), maxBuffer: 2 * 1024 * 1024 });
  if (result.status !== 0) throw new Error('Synthetic PDF writer failed');
  return result.stdout;
}

export function fixture(profile, format, split, python) {
  const index = Object.keys(layouts).indexOf(profile);
  const heldOut = split === 'held-out';
  const extended = split !== 'training';
  const reverse = split === 'validation' || (heldOut && index % 2 === 1);
  const currency = codes[(index + (heldOut ? 3 : extended ? 2 : 0)) % codes.length];
  const opening = currency === 'JPY' ? 25000 : 20000000;
  const merchants = heldOut ? heldOutMerchants : extended ? validationMerchants : trainingMerchants;
  const calendar = heldOut ? aprilDates : extended ? labels : dates;
  let balance = opening;
  const expected = Array.from({ length: 16 }, (_, rowIndex) => {
    const [name, merchant, category] = merchants[rowIndex % merchants.length];
    const kind = rowIndex % 4 === 0 ? 'income' : 'expense';
    const units = currency === 'INR' && rowIndex === 1 ? 12345678 : (heldOut ? 71 : extended ? 39 : 20) + rowIndex * (heldOut ? 29 : extended ? 43 : 3);
    balance += kind === 'income' ? units : -units;
    const wrapped = format === 'pdf' && rowIndex === 3;
    return {
      date: calendar[Math.floor(rowIndex * calendar.length / 16)], amount: money(units, currency), kind,
      currency, merchant, category, reference: 'FICT-' + profile.toUpperCase() + '-' + (rowIndex + 1),
      description: name + (wrapped ? '\nReference narrative continues' : ''), wrapped, balance: money(balance, currency)
    };
  });
  if (reverse) expected.reverse();
  const meta = [
    'Statement Currency: ' + currency, 'Opening Balance: ' + money(opening, currency), 'Closing Balance: ' + money(balance, currency),
    'Account Number: 000000001234', 'Statement Period: ' + (heldOut ? '2024-04-01 to 2024-04-15' : '2024-02-29 to 2024-03-08'),
    'Date Format: ' + (heldOut ? 'MM/DD/YYYY' : extended ? 'DD/MM/YYYY' : 'YYYY-MM-DD'),
    'Row Order: ' + (reverse ? 'reverse chronological' : 'chronological')
  ];
  const raw = expected.map(row => {
    const [year, month, date] = row.date.split('-');
    const formattedDate = heldOut ? [month, date, year].join('/') : extended ? [date, month, year].join('/') : row.date;
    return visualRows(profile, row, currency === 'INR' && profile !== 'generic' ? indian(row.amount) : row.amount,
      formattedDate, format === 'pdf');
  });
  const header = layouts[profile];
  let bytes;
  let plan;
  if (format === 'csv') {
    const dense = [...meta.map(value => [value]), header, ...raw.slice(0, 8), header, ...raw.slice(8)];
    bytes = Buffer.from((extended ? '\uFEFF' : '') + dense.map(row => row.map(csvCell).join(',')).join(extended ? '\r\n' : '\n'));
  } else {
    const parts = extended ? [raw.slice(0, 9), raw.slice(9)] : [raw];
    const x = header.map((_label, column) => 25 + column * 125);
    const desc = profile === 'hdfc' || profile === 'generic' ? 1 : 2;
    let ordinal = 0;
    const pages = parts.map((part, page) => {
      const lines = page === 0 ? meta.map((value, row) => [25, 720 - row * 15, value]) : [];
      lines.push(...header.map((value, col) => [x[col], 590, value]));
      let y = 565;
      for (const cells of part) {
        lines.push(...cells.map((value, col) => [x[col], y, value]));
        if (expected[ordinal++].wrapped) { y -= 13; lines.push([x[desc], y, 'Reference narrative continues']); }
        y -= 24;
      }
      lines.push([25, 22, 'Page ' + (page + 1) + ' of ' + parts.length]);
      return lines;
    });
    plan = { pages };
    bytes = renderPdf(plan, python);
  }
  return {
    id: [profile, format, split].join('-'), expected, plan, balance: money(balance, currency),
    input: { format, extension: format, mime: format === 'pdf' ? 'application/pdf' : 'text/csv', file: bytes.toString('base64'), config }
  };
}
