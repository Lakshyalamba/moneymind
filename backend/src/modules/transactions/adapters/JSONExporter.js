import { TransactionExporter } from './TransactionAdapter.js';

export class JSONExporter extends TransactionExporter {
  export(transactions = []) {
    return JSON.stringify(transactions.map(t => ({
      date: t.date, amount: String(t.amount), type: t.type, category: t.category,
      note: t.note ?? '', currency: t.currency ?? null,
      ...(t.legacy && { originalDate: t.originalDate, originalType: t.originalType }),
      accountId: t.accountId, postingId: t.postingId, postingStatus: t.postingStatus,
      reconciliation: t.reconciliation
    })), null, 2);
  }
}
export default JSONExporter;
