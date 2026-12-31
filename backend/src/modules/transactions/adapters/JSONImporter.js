import { TransactionImporter } from './TransactionAdapter.js';

export class JSONImporter extends TransactionImporter {
  parse(content) {
    let parsed;
    try { parsed = JSON.parse(content); }
    catch { throw new Error('Invalid JSON syntax'); }
    if (!Array.isArray(parsed) || parsed.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
      throw new Error('Root element of JSON transaction import must be an array of transaction objects');
    }
    return parsed.map(row => Object.fromEntries(['amount', 'type', 'category', 'date', 'currency', 'note']
      .filter(name => Object.hasOwn(row, name)).map(name => [name, row[name]])));
  }
}
export default JSONImporter;
