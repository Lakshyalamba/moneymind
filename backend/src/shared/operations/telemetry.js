import { randomUUID } from 'node:crypto';

const methods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const domains = new Set(['accounts', 'analytics', 'auth', 'budgets', 'goals', 'health', 'notifications',
  'openapi.json', 'processing', 'predictive', 'recurring', 'simulations', 'subscriptions', 'transactions', 'transfers', 'webhooks', 'ai']);

export function operationLog(event, fields = {}) {
  console.log(JSON.stringify({ time: new Date().toISOString(), event, ...fields }));
}

function operation(path) {
  const [, prefix, first, second, third] = path.split('/');
  if (prefix !== 'api') return 'other';
  const [area, detail] = first === 'v1' ? [second, third] : [first, second];
  if (area === 'transactions' && detail === 'import') return 'import';
  if (area === 'login' || area === 'signup') return 'auth';
  return domains.has(area) ? area : 'other';
}

export function observeRequest(req, res, next) {
  const id = randomUUID();
  const started = performance.now();
  const label = operation(req.path);
  res.locals.requestId = id;
  res.set('X-Request-Id', id);
  res.once('close', () => operationLog('http_request', {
    requestId: id,
    operation: label,
    method: methods.has(req.method) ? req.method : 'OTHER',
    status: res.writableFinished ? res.statusCode : 0,
    durationMs: Math.round(performance.now() - started)
  }));
  next();
}
