import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import { requirePortfolioIngress } from '../shared/middleware/portfolioIngress.js';
import { rateLimit } from '../shared/middleware/rateLimit.js';
import { ingressHeader, signIngress, verifiedIngressIp } from '../shared/security/portfolioIngressProtocol.js';

const key = randomBytes(32).toString('hex');
const a = '192.0.2.14';
const b = '2001:db8::15';

test('ingress proof binds the client, method and full target to a short validity window', () => {
  const now = 1_800_000_000_000;
  const path = '/api/v1/login?demo=1&remark=%2F';
  const proof = signIngress(key, 'POST', path, a, now);
  const verify = (value, timestamp = now) => verifiedIngressIp(key, 'POST', path, value, timestamp);
  assert.equal(verify(proof), a);
  assert.equal(verify(proof, now + 45_000), a);
  assert.equal(verify(proof, now + 46_000), undefined);
  assert.equal(verify(proof, now - 6_000), undefined);
  for (const bad of [undefined, '', 'v2' + proof.slice(2), 'V1' + proof.slice(2), proof + ',' + proof,
    proof.replace(a, '192.0.2.15'), proof.replace(a, 'fe80::1%eth0'), proof.slice(0, -1),
    proof.replace(a, '192.0.2.14,192.0.2.15'), proof + ';extra']) assert.equal(verify(bad), undefined);
  assert.equal(verifiedIngressIp(key, 'GET', path, proof, now), undefined);
  assert.equal(verifiedIngressIp(key, 'POST', '/api/login?demo=1&remark=%2F', proof, now), undefined);
  assert.equal(verifiedIngressIp(key, 'POST', path.replace('%2F', '/'), proof, now), undefined);
  assert.equal(verifiedIngressIp(randomBytes(32).toString('hex'), 'POST', path, proof, now), undefined);
  for (const ip of ['', '192.0.2.14, 192.0.2.15', 'fe80::1%eth0', '999.42.0.1']) {
    assert.throws(() => signIngress(key, 'POST', path, ip, now), /identity unavailable/);
  }
  assert.throws(() => requirePortfolioIngress(), /signing key/);
});

test('portfolio requires trusted ingress before shared alias quotas and allows only direct health', async t => {
  const subjects = new Map();
  const app = express();
  app.use(requirePortfolioIngress(key));
  app.get(['/api/health/live', '/api/v1/health/live', '/api/v1/health/ready'], (_req, res) => res.sendStatus(200));
  const routes = express.Router();
  routes.post('/login', rateLimit('login-ip', 30, {
    consume: async (_db, policy, subject, limit) => {
      assert.equal(policy, 'login-ip');
      const count = (subjects.get(subject) ?? 0) + 1;
      subjects.set(subject, count);
      return { allowed: count <= limit, retryAfter: 15 };
    }
  }), (_req, res) => res.sendStatus(204));
  app.use(['/api/v1', '/api'], routes);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const base = 'http://127.0.0.1:' + server.address().port;
  const ordinary = { 'x-forwarded-for': '192.0.2.99', 'x-real-ip': b, 'cf-connecting-ip': b,
    'x-nf-client-connection-ip': b, forwarded: 'for=192.0.2.99' };

  async function login(path, ip, extra = {}) {
    const headers = ip ? { [ingressHeader]: signIngress(key, 'POST', path, ip) } : {};
    return fetch(base + path, { method: 'POST', headers: { ...headers, ...extra } });
  }
  for (const path of ['/api/login', '/api/v1/login']) {
    for (const headers of [{}, ordinary, { [ingressHeader]: 'malformed', ...ordinary }]) {
      const denied = await login(path, null, headers);
      assert.equal(denied.status, 403);
      assert.equal(denied.headers.get('Cache-Control'), 'no-store');
      assert.equal((await denied.json()).code, 'PORTFOLIO_INGRESS_REQUIRED');
    }
  }
  for (const path of ['/api/health/live', '/api/v1/health/live']) {
    assert.equal((await fetch(base + path)).status, 200);
    assert.equal((await fetch(base + path, { method: 'HEAD' })).status, 200);
    assert.equal((await fetch(base + path, { method: 'POST' })).status, 403);
    assert.equal((await fetch(base + path + '/unexpected')).status, 403);
  }
  for (const [path, method] of [['/api', 'GET'], ['/api/v1/health/ready', 'GET'], ['/api/v1/profile', 'OPTIONS']]) {
    assert.equal((await fetch(base + path, { method, headers: ordinary })).status, 403);
  }
  const readiness = '/api/v1/health/ready';
  const signed = await fetch(base + readiness, { headers: { [ingressHeader]: signIngress(key, 'GET', readiness, a) } });
  assert.equal(signed.status, 200);
  assert.equal(subjects.size, 0);

  for (let i = 0; i < 30; i++) {
    const response = await login(i % 2 ? '/api/login' : '/api/v1/login', a, ordinary);
    assert.equal(response.status, 204);
  }
  for (const path of ['/api/login', '/api/v1/login']) {
    const rejected = await login(path, '::ffff:' + a, ordinary);
    assert.equal(rejected.status, 429);
    assert.equal(rejected.headers.get('Retry-After'), '15');
    assert.equal((await rejected.json()).code, 'RATE_LIMITED');
    assert.equal((await login(path, b, { 'x-forwarded-for': a })).status, 204);
  }
  assert.equal(subjects.size, 2);
});
