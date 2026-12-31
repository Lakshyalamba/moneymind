import { TransactionExporter } from './TransactionAdapter.js';

const fields = ['date', 'amount', 'type', 'category', 'note', 'currency', 'originalDate', 'originalType', 'accountId', 'postingId', 'postingStatus'];

export class CSVExporter extends TransactionExporter {
  export(transactions = []) {
    const rows = transactions.map(transaction => fields.map(field => {
      const raw = String(transaction[field] ?? '');
      const value = field !== 'amount' && /^(?:[\s\p{Cf}]*[=+@-]|[\t\r\n])/u.test(raw.normalize('NFKC')) ? "'" + raw : raw;
      return /[,"\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
    }).join(','));
    return [fields.join(','), ...rows].join('\n') + '\n';
  }
}
export default CSVExporter;
