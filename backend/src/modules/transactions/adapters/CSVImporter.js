import { TransactionImporter } from './TransactionAdapter.js';

import { csvRecords } from '../../imports/source.js';

export class CSVImporter extends TransactionImporter {
  parse(content) {
    const rows = csvRecords(content, headings => {
      const headers = headings.map(value => value.trim().toLowerCase());
      for (const field of ['amount', 'type', 'category', 'date']) {
        if (!headers.includes(field)) throw new Error(`CSV is missing required column: ${field}`);
      }
      if (headers.length !== new Set(headers).size) throw new Error('Duplicate CSV column');
      return headers;
    });
    if (!rows.length) throw new Error('CSV file is empty or missing headers');
    return rows.map(row => Object.fromEntries(['amount', 'type', 'category', 'date', 'currency', 'note']
      .filter(name => Object.hasOwn(row, name)).map(name => [name, row[name]])));
  }
}
export default CSVImporter;
