import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ingressHeader, verifiedIngressIp } from '../../backend/src/shared/security/portfolioIngressProtocol.js';

const script = fileURLToPath(new URL('./netlify-bundle.mjs', import.meta.url));

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'mm-netlify-test-'));
  t.after(() => rm(root, { recursive: true }));
  const source = join(root, 'dist');
  const output = join(root, 'bundle');
  const fallback = '/* /index.html 200\n';
  await mkdir(join(source, 'assets'), { recursive: true });
  await writeFile(join(source, 'index.html'), '<div id="root"></div>\n');
  await writeFile(join(source, 'assets', 'index-fixture.js'), 'export {};\n');
  await writeFile(join(source, '_redirects'), fallback);
  await writeFile(join(source, '_headers'), 'fixture CSP\n');
  const run = (destination = output, args = []) =>
    spawnSync(process.execPath, [script, source, destination, ...args], { encoding: 'utf8' });
  return { source, output, fallback, run };
}

test('bundle separates edge code and secrets from static files, before the SPA fallback', async t => {
  const { source, output, fallback, run } = await fixture(t);
  assert.equal(run(join(source, 'nested')).status, 1);
  assert.equal(run(output, ['https://legacy.onrender.com']).status, 1);
  assert.equal(run().status, 0);
  assert.deepEqual((await readdir(join(output, 'public'))).sort(),
    ['_headers', '_redirects', 'api-unavailable.json', 'assets', 'index.html']);
  assert.equal(await readFile(join(output, 'public', '_redirects'), 'utf8'),
    '/api /api-unavailable.json 404!\n/api/* /api-unavailable.json 404!\n' + fallback);
  assert.match(await readFile(join(output, 'public', '_headers'), 'utf8'), /^fixture CSP\n/);
  assert.equal(await readFile(join(source, '_redirects'), 'utf8'), fallback);
  assert.deepEqual(await readdir(join(output, 'netlify', 'edge-functions')), ['portfolio-api.js']);
  assert.equal(run().status, 1);
  await writeFile(join(source, 'assets', '.env'), 'unexpected input\n');
  assert.equal(run(output + '-rejected').status, 1);
});

test('edge uses platform context, preserves API HTTP semantics, and fails closed', async t => {
  const { output, run } = await fixture(t);
  assert.equal(run().status, 0);
  const edge = await import(pathToFileURL(join(output, 'netlify', 'edge-functions', 'portfolio-api.js')));
  assert.deepEqual(edge.config.path, ['/api', '/api/*']);
  assert.equal(edge.config.onError, 'fail');

  const key = randomBytes(32).toString('hex');
  const upstream = 'https://fixture-api.onrender.com';
  const env = { MONEYMIND_PORTFOLIO_INGRESS_KEY: key, MONEYMIND_PORTFOLIO_UPSTREAM: upstream };
  let seen = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    seen++;
    assert.equal(url, upstream + '/api/v1/login?sample=%2F');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.get('cookie'), 'fixture=local');
    assert.equal(options.headers.get('origin'), 'https://fixture.netlify.app');
    assert.equal(options.headers.get('x-csrf-token'), 'local-proof');
    assert.equal(options.headers.get('idempotency-key'), 'local-request');
    for (const header of ['x-forwarded-for', 'forwarded', 'x-nf-client-connection-ip', 'x-real-ip', 'cf-connecting-ip']) {
      assert.equal(options.headers.get(header), null);
    }
    assert.equal(verifiedIngressIp(key, 'POST', '/api/v1/login?sample=%2F', options.headers.get(ingressHeader)),
      '2001:db8::10');
    assert.equal(await new Response(options.body).text(), '{"example":true}');
    return new Response('{"example":true}', { status: 429, headers: [
      ['Content-Type', 'application/json'], ['Set-Cookie', 'one=fixture; Secure; HttpOnly'],
      ['Set-Cookie', 'two=fixture; Secure; HttpOnly'], ['Retry-After', '13'],
      ['X-MoneyMind-Session-Context', 'fixture-context'], [ingressHeader, 'not-a-public-header'],
      ['Cache-Control', 'public, max-age=30']
    ] });
  });
  const previous = globalThis.Netlify;
  globalThis.Netlify = { env: { get: name => env[name] } };
  t.after(() => {
    if (previous === undefined) delete globalThis.Netlify;
    else globalThis.Netlify = previous;
  });
  const url = 'https://fixture.netlify.app/api/v1/login?sample=%2F';
  const request = () => new Request(url, { method: 'POST', body: '{"example":true}', headers: {
    [ingressHeader]: 'forged', 'x-forwarded-for': '192.0.2.11', 'x-real-ip': '192.0.2.12',
    forwarded: 'for=192.0.2.13', 'cf-connecting-ip': '192.0.2.14',
    'x-nf-client-connection-ip': '192.0.2.15', cookie: 'fixture=local',
    origin: 'https://fixture.netlify.app', 'x-csrf-token': 'local-proof', 'idempotency-key': 'local-request'
  } });
  const response = await edge.default(request(), { ip: '2001:db8::10' });
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('retry-after'), '13');
  assert.equal(response.headers.get('x-moneymind-session-context'), 'fixture-context');
  assert.equal(response.headers.get(ingressHeader), null);
  assert.equal(response.headers.getSetCookie().length, 2);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('netlify-cdn-cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { example: true });

  for (const ip of [undefined, '192.0.2.10, 192.0.2.20', 'fe80::2%lo0']) {
    assert.equal((await edge.default(request(), { ip })).status, 503);
  }
  delete env.MONEYMIND_PORTFOLIO_INGRESS_KEY;
  assert.equal((await edge.default(request(), { ip: '192.0.2.10' })).status, 503);
  env.MONEYMIND_PORTFOLIO_UPSTREAM = 'https://unapproved.invalid';
  assert.equal((await edge.default(request(), { ip: '192.0.2.10' })).status, 503);
  assert.equal(seen, 1);
});
