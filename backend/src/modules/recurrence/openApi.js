const uuid = { type: 'string', format: 'uuid' };
const date = { type: 'string', format: 'date' };
const amount = { type: 'string', example: '49.95' };
const text = { type: 'string' };
const version = { type: 'integer', minimum: 1 };
const boolean = { type: 'boolean' };
const frequency = { type: 'string', enum: ['DAILY','WEEKLY','MONTHLY','YEARLY'] };
const properties = {
  name: text, description: text, category: text, provider: { ...text, nullable: true }, subscription: boolean,
  accountId: uuid, currency: { type: 'string', enum: ['INR','USD','EUR','JPY'] },
  kind: { type: 'string', enum: ['income','expense'] }, amount, frequency, startDate: date, endDate: { ...date, nullable: true }
};
const required = ['name','category','accountId','currency','kind','amount','frequency','startDate'];
const param = (name, where, schema, required = false) => ({ name, in: where, schema, required });
const paginated = [param('page','query', { type: 'integer', minimum: 1, maximum: 1000 }),
  param('limit','query', { type: 'integer', minimum: 1, maximum: 100 })];
const filters = [...paginated, param('isSubscription','query', { type: 'string', enum: ['true','false'] })];
const pathId = param('id','path', uuid, true);
const body = (properties, required) => ({ type: 'object', additionalProperties: false, properties, required });

function operation(summary, { parameters = [], input, created = false } = {}) {
  return {
    summary, security: [{ browserSession: [] }, { bearerSession: [] }],
    parameters: [param('X-MoneyMind-Session-Context','header',text), ...parameters, ...(input ? [
      param('X-CSRF-Token','header',text), param('Idempotency-Key','header',text,true)
    ] : [])],
    ...(input && { requestBody: { required: true, content: { 'application/json': { schema: input } } } }),
    responses: {
      [created ? 201 : 200]: { description: 'Owner-scoped recurrence result. Monetary values are exact decimal strings.' },
      400: { description: 'Invalid request' }, 401: { description: 'Authentication required' },
      403: { description: 'Origin or CSRF validation failed' }, 404: { description: 'Schedule not found for this owner' },
      409: { description: 'Session, idempotency, schedule state, or account conflict' }
    }
  };
}

const endpoints = {
  '/recurring': {
    get: operation('List recurring schedules and active backlog count', { parameters: [...filters,
      param('status','query',{ type: 'string', enum: ['ACTIVE','PAUSED','ENDED'] })] }),
    post: operation('Create an account-linked schedule', { input: body(properties, required), created: true })
  },
  '/recurring/legacy': { get: operation('List preserved legacy evidence', { parameters: filters }) },
  '/recurring/legacy/{id}/resolve': {
    post: operation('Resolve one legacy record with a future first eligible date', {
      parameters: [param('id','path',{ type: 'integer' },true)],
      input: body({ ...properties, confirmed: boolean }, [...required,'confirmed']), created: true
    })
  },
  '/recurring/upcoming': { get: operation('Preview up to five dates per schedule without posting', { parameters: filters }) },
  '/recurring/subscription-totals': { get: operation('Recorded current-month spending, next future bills and monthly estimates by currency') },
  '/recurring/process': { post: operation('Record due occurrences for exactly one owner schedule, default three and maximum five', {
    input: body({ scheduleId: uuid, limit: { type: 'integer', minimum: 1, maximum: 5 } }, ['scheduleId'])
  }) },
  '/recurring/{id}': {
    get: operation('Get schedule and its next due date', { parameters: [pathId] }),
    put: operation('Update future configuration or explicitly repair the account', { parameters: [pathId],
      input: body({
        version, name: text, description: text, category: text, provider: { ...text, nullable: true },
        accountId: uuid, amount, frequency, anchorDate: date, endDate: { ...date, nullable: true }, repairAccount: boolean
      }, ['version'])
    })
  },
  '/recurring/{id}/occurrences': { get: operation('List immutable posted occurrence evidence', { parameters: [pathId, ...paginated] }) },
  ...Object.fromEntries(['pause','resume','end'].map(action => ['/recurring/{id}/' + action, {
    post: operation(action === 'resume' ? 'Resume and retain paused backlog' : action + ' this schedule', {
      parameters: [pathId], input: action === 'end'
        ? body({ version, reason: text, forfeitBacklog: boolean }, ['version','reason','forfeitBacklog'])
        : body({ version }, ['version'])
    })
  }]))
};
export const recurrencePaths = Object.fromEntries(['/api','/api/v1'].flatMap(prefix =>
  Object.entries(endpoints).map(([path, value]) => [prefix + path, value])
));
