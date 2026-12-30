import assert from 'node:assert/strict';
import test from 'node:test';
import { ipIdentity, rateLimit } from '../shared/middleware/rateLimit.js';
import { handleRouteError } from '../shared/errors/handler.js';

test('quota middleware normalizes network identity and rejects unavailable quota storage', async () => {
  assert.equal(ipIdentity('::ffff:192.0.2.1'), ipIdentity('192.0.2.1'));
  assert.equal(ipIdentity('2001:0DB8::1'), ipIdentity('2001:db8:0:0:0:0:0:1'));
  const headers = {};
  const res = { set: (key, value) => { headers[key] = value; }, status: code => ({ json: body => ({ code, body }) }) };
  const request = { ip: '192.0.2.1', headers: { 'x-forwarded-for': '192.0.2.5' }, user: { userId: 42 } };
  const bounded = rateLimit('fixture', 5, { owner: true, consume: async (_db, operation, identity, limit) => {
    assert.deepEqual([operation, identity, limit], ['fixture', 'owner:42', 5]);
    return { allowed: false, retryAfter: 7 };
  } });
  assert.equal((await bounded(request, res, () => assert.fail())).code, 429);
  assert.equal(headers['Retry-After'], '7');
  const unavailable = rateLimit('fixture', 5, { consume: async () => { throw new Error('fixture'); } });
  assert.equal((await unavailable(request, res, () => assert.fail())).code, 503);
  assert.equal(headers['Retry-After'], '5');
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
