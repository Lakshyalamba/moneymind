import { TransactionImporter } from './TransactionAdapter.js';

// Parse quoted fields, including escaped quotes and embedded line breaks.
function csvRows(content) {
  const rows = [];
  let row = [];
  let value = '';
  let quoted = false;
  let closed = false;
  function cell() { row.push(value); value = ''; closed = false; }
  function line() {
    cell();
    if (row.some(Boolean)) rows.push(row);
    row = [];
  }
  for (let i = 0; i < content.length; i++) {
    const char = content[i];
    if (quoted) {
      if (char !== '"') value += char;
      else if (content[i + 1] === '"') { value += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (char === ',') cell();
    else if (char === '\n' || char === '\r') {
      line();
      if (char === '\r' && content[i + 1] === '\n') i++;
    } else if (closed) throw new Error('Unexpected data after quoted CSV field');
    else if (char === '"' && !value) quoted = true;
    else if (char === '"') throw new Error('Malformed CSV quote');
    else value += char;
  }
  if (quoted) throw new Error('Unclosed CSV field');
  line();
  return rows;
}

export class CSVImporter extends TransactionImporter {
  parse(content) {
    const [heading, ...rows] = csvRows(content.replace(/^\uFEFF/, ''));
    if (!heading || !rows.length) throw new Error('CSV file is empty or missing headers');
    const headers = heading.map(value => value.trim().toLowerCase());
    for (const field of ['amount', 'type', 'category', 'date']) {
      if (!headers.includes(field)) throw new Error(`CSV is missing required column: ${field}`);
    }
    if (headers.length !== new Set(headers).size) throw new Error('Duplicate CSV column');
    return rows.map(row => {
      if (row.length !== headers.length) throw new Error('Malformed CSV row');
      return Object.fromEntries(['amount', 'type', 'category', 'date', 'currency', 'note']
        .filter(name => headers.includes(name)).map(name => [name, row[headers.indexOf(name)]]));
    });
  }
}
export default CSVImporter;
