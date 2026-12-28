import assert from 'node:assert/strict';
import test from 'node:test';
import { createIpRateLimiter } from '../shared/middleware/rateLimit.js';
import { handleRouteError } from '../shared/errors/handler.js';

test('rate-limit state stays bounded and expires without trusting forwarded addresses', () => {
  let time = 0;
  const limit = createIpRateLimiter({ limit: 2, maxClients: 2, windowMs: 60, now: () => time });
  const check = (ip, forwarded) => {
    const res = { status: code => ({ json: () => code }) };
    return limit({ socket: { remoteAddress: ip }, headers: { 'x-forwarded-for': forwarded } }, res, () => 200);
  };
  assert.equal(check('192.0.2.1', '192.0.2.5'), 200);
  assert.equal(check('192.0.2.1', '192.0.2.6'), 200);
  assert.equal(check('192.0.2.1', '192.0.2.7'), 429);
  assert.equal(check('192.0.2.2'), 200);
  assert.equal(check('192.0.2.3'), 429);
  time = 60;
  assert.equal(check('192.0.2.3'), 200);
  assert.equal(check('192.0.2.1'), 200);
});

test('route error reporting keeps raw exception details out of logs and responses', t => {
  const log = t.mock.method(console, 'error', () => {});
  const res = { status: code => ({ json: body => ({ code, body }) }) };
  const error = new Error('synthetic private request details');
  assert.deepEqual(handleRouteError(res, error, 'Fixture'), {
    code: 500, body: { error: 'Internal server error' }
  });
  assert.deepEqual(log.mock.calls.map(call => call.arguments), [['[moneymind-error] Fixture: unexpected failure']]);
});
