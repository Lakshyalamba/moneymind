const uuid = { type: 'string', format: 'uuid' };
const money = { type: 'string', description: 'Exact plain decimal text' };
const currency = { type: 'string', enum: ['INR', 'USD', 'EUR', 'JPY'] };
const object = (properties, required = []) => ({ type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false });
const revision = {
  revision: { type: 'integer', minimum: 1, maximum: 40 },
  digest: { type: 'string', pattern: '^[a-f0-9]{64}$' }
};
const config = object({
  accountId: { ...uuid, nullable: true }, currency: { ...currency, nullable: true },
  dateFormat: { type: 'string', enum: ['ISO', 'DMY', 'MDY'] },
  signed: { type: 'boolean', description: 'Positive credit and negative debit' },
  confirmed: { type: 'boolean', description: 'Required with batch currency, date format, signed convention, reference namespace or balances' },
  referenceNamespace: { type: 'string', nullable: true, maxLength: 60, description: 'Owner attests references are stable and unique within the named account source' },
  statement: object({ opening: money, closing: money }, ['opening', 'closing'])
});
const upload = object({
  format: { type: 'string', enum: ['csv', 'json'] },
  file: { type: 'string', format: 'byte', maxLength: 65536, description: 'Canonical base64 of up to 48 KiB of UTF-8' },
  config
}, ['format', 'file', 'config']);
const binding = object(revision, Object.keys(revision));
const review = object({
  ...revision, config, changes: {
    type: 'array', maxItems: 100, items: object({
      rowId: uuid, action: { type: 'string', enum: ['SELECT', 'EXCLUDE', 'PENDING'] }, reason: { type: 'string', maxLength: 300 },
      correction: object({ accountId: uuid, currency, date: { type: 'string', format: 'date' },
        amount: money, type: { type: 'string', enum: ['income', 'expense'] }, category: { type: 'string', maxLength: 100 } })
    }, ['rowId', 'action'])
  }
}, [...Object.keys(revision), 'changes']);

function endpoint(summary, { schema, id, paged, rows, confirmation, created, mutation } = {}) {
  const header = (name, description, required = false) => ({ name, in: 'header', description, required, schema: { type: 'string' } });
  return {
    summary,
    tags: ['Statement imports'],
    security: [{ browserSession: [] }, { bearerSession: [] }],
    parameters: [
      ...(id ? [{ name: 'id', in: 'path', required: true, schema: uuid }] : []),
      header('X-MoneyMind-Session-Context', 'Required with a browser session'),
      ...(schema || mutation ? [header('X-CSRF-Token', 'Required for cookie mutations')] : []),
      ...(confirmation ? [header('Idempotency-Key', 'Persistent owner-scoped confirmation key', true)] : []),
      ...(paged ? ['page', 'limit', ...(rows ? ['revision'] : [])].map(name => ({ name, in: 'query', schema: { type: 'integer', minimum: 1 } })) : [])
    ],
    ...(schema && { requestBody: { required: true, content: { 'application/json': { schema } } } }),
    responses: {
      [created ? 201 : 200]: { description: 'Owner-scoped data with exact monetary strings and private, no-store caching' },
      400: { description: 'Malformed input' }, 401: { description: 'Authentication required' }, 403: { description: 'Browser security check failed' },
      404: { description: 'Owner resource unavailable' }, 409: { description: 'Preview, lifecycle, financial evidence or key conflict' },
      413: { description: 'HTTP request too large' }, 415: { description: 'Unsupported request encoding' }, 429: { description: 'Import request rate limit reached' }
    }
  };
}

const extractionUpload = object({
  format: { type: 'string', enum: ['pdf', 'csv'] },
  mime: { type: 'string', enum: ['application/pdf', 'text/csv', 'text/plain', 'application/csv', 'application/vnd.ms-excel'] },
  extension: { type: 'string', enum: ['pdf', 'csv'] },
  file: { type: 'string', format: 'byte', maxLength: 1048576 },
  adapter: { type: 'string', enum: ['sbi', 'hdfc', 'icici', 'axis', 'generic'] },
  grouping: { type: 'string', enum: ['plain', 'indian', 'international'] },
  config
}, ['format', 'mime', 'file', 'config']);
const extraction = endpoint('Extract a PDF or bank CSV and stage its owner-scoped review', { schema: extractionUpload, created: true });
Object.assign(extraction.responses, {
  408: { description: 'Extraction cancelled or timed out' },
  422: { description: 'Unsupported document or extraction limit' },
  503: { description: 'Extraction process unavailable or busy' }
});

const routes = {
  '/formats': { get: endpoint('List supported statement adapter variants and extraction limits') },
  '/extract': { post: extraction },
  '/preview': { post: endpoint('Stage an immutable statement preview', { schema: upload, created: true }) },
  '/confirm': { post: endpoint('Confirm an approved import revision by batch ID', {
    schema: object({ batchId: uuid, ...revision }, ['batchId', ...Object.keys(revision)]), confirmation: true
  }) },
  '/batches': {
    get: endpoint('List statement imports', { paged: true }),
    post: endpoint('Stage an immutable statement preview', { schema: upload, created: true })
  },
  '/batches/{id}': {
    get: endpoint('Read the latest preview and reconciliation summary', { id: true }),
    delete: endpoint('Remove expired or cancelled staging', { id: true, mutation: true })
  },
  '/batches/{id}/rows': { get: endpoint('Read evidence, normalized data, validation and duplicate candidates', { id: true, paged: true, rows: true }) },
  '/batches/{id}/review': { post: endpoint('Append validated decisions or corrections as a new revision', { id: true, schema: review }) },
  '/batches/{id}/confirm': { post: endpoint('Post the approved revision atomically or replay its receipt', { id: true, schema: binding, confirmation: true }) },
  '/batches/{id}/receipt': { get: endpoint('Read the committed financial receipt', { id: true }) },
  '/batches/{id}/cancel': { post: endpoint('Cancel an unconfirmed revision', { id: true, schema: binding }) }
};
export const importPaths = Object.fromEntries(['/api', '/api/v1'].flatMap(prefix =>
  Object.entries(routes).map(([path, methods]) => [prefix + '/transactions/import' + path, methods])));
