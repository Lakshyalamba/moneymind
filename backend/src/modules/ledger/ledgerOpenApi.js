const currency = { type: 'string', enum: ['INR', 'USD', 'EUR', 'JPY'] };
const amount = { type: 'string', example: '12.30', description: 'Exact decimal text. JPY accepts whole units.' };
const date = { type: 'string', format: 'date' };
const uuid = { type: 'string', format: 'uuid' };
const name = { type: 'string', maxLength: 100 };
const type = { type: 'string', enum: ['CHECKING', 'SAVINGS', 'CASH', 'DIGITAL_WALLET', 'OTHER'] };
const reason = { type: 'string', maxLength: 500 };
const query = (name, schema) => ({ name, in: 'query', schema });
const pagination = [query('page', { type: 'integer', minimum: 1, maximum: 1000 }),
  query('limit', { type: 'integer', minimum: 1, maximum: 100 })];
const header = (name, description, required = false) => ({ name, in: 'header', required, schema: { type: 'string' }, description });
const pathId = (schema = uuid) => ({ name: 'id', in: 'path', required: true, schema });

const requestBody = (properties, required = Object.keys(properties)) => ({
  required: true, content: { 'application/json': { schema: { type: 'object', additionalProperties: false, properties,
    ...(required.length ? { required } : { minProperties: 1 }) } } }
});

function operation(summary, options = {}) {
  const { success = 200, parameters = [], body, idempotent = false } = options;
  return {
    summary,
    security: [{ browserSession: [] }, { bearerSession: [] }],
    parameters: [
      header('X-MoneyMind-Session-Context', 'Required for browser-cookie requests. Use the server-verified session context.'),
      ...parameters,
      ...(body ? [header('X-CSRF-Token', 'Required for browser cookie mutations.')] : []),
      ...(idempotent ? [header('Idempotency-Key', 'Stable owner- and operation-scoped key, 16–128 characters.', true)] : [])
    ],
    ...(body && { requestBody: body }),
    responses: {
      [success]: { description: 'Owner-scoped result with decimal strings for all monetary values' },
      400: { description: 'Invalid input or missing required idempotency key' },
      401: { description: 'Session required' },
      403: { description: 'Authorization, origin, or CSRF check failed' },
      404: { description: 'Resource not found for this owner' },
      409: { description: 'Session, posting, idempotency, or account state conflict' }
    }
  };
}

const paths = {
  '/accounts': {
    get: operation('List accounts and total tracked assets per currency', { parameters: [...pagination, query('asOf', date)] }),
    post: operation('Create an asset account and immutable opening entry', {
      success: 201, idempotent: true, body: requestBody({ name, type, currency, openingBalance: amount, openingDate: date })
    })
  },
  '/accounts/{id}': {
    get: operation('Read an account', { parameters: [pathId()] }),
    patch: operation('Edit account display metadata or archive or reactivate it', {
      parameters: [pathId()], body: requestBody({ name, type, archived: { type: 'boolean' } }, [])
    })
  },
  '/accounts/{id}/balance': {
    get: operation('Read an exact account balance and coverage as of an inclusive date', { parameters: [pathId(), query('asOf', date)] })
  },
  '/accounts/{id}/activity': {
    get: operation('Read paginated and optionally date-bounded account activity', {
      parameters: [pathId(), ...pagination, query('from', date), query('to', date)]
    })
  },
  '/accounts/{id}/opening-corrections': {
    post: operation('Append an opening balance correction with a reason', {
      success: 201, idempotent: true, parameters: [pathId()], body: requestBody({ openingBalance: amount, reason })
    })
  },
  '/transfers': {
    get: operation('List original transfers and linked reversals', { parameters: pagination }),
    post: operation('Record an atomic same-currency internal transfer', {
      success: 201, idempotent: true, body: requestBody({ sourceId: uuid, destinationId: uuid, currency, amount, date })
    })
  },
  '/transfers/{id}/reverse': {
    post: operation('Reverse a transfer with a paired offset on the supplied date', {
      success: 201, idempotent: true, parameters: [pathId()], body: requestBody({ date, reason })
    })
  },
  '/account-postings/{id}/reverse': {
    post: operation('Retain and reverse an income or expense posting on its original date', {
      success: 201, idempotent: true, parameters: [pathId()], body: requestBody({ reason })
    })
  },
  '/transactions/{id}/assignment': {
    post: operation('Assign an existing reconciled transaction to an account', {
      idempotent: true, parameters: [pathId({ type: 'integer' })], body: requestBody({ accountId: uuid })
    })
  }
};

export const ledgerOpenApiPaths = Object.fromEntries(['/api', '/api/v1'].flatMap(prefix =>
  Object.entries(paths).map(([path, methods]) => [prefix + path, methods])
));

export const ledgerSecuritySchemes = {
  browserSession: { type: 'apiKey', in: 'cookie', name: '__Host-mm_access' },
  bearerSession: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }
};
