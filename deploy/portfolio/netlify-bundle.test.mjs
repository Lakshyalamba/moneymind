import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./netlify-bundle.mjs', import.meta.url));

test('bundle copies verified SPA files and sets the API proxy first without changing inputs', async t => {
  const root = await mkdtemp(join(tmpdir(), 'mm-netlify-test-'));
  t.after(() => rm(root, { recursive: true }));
  const source = join(root, 'dist');
  const output = join(root, 'publish');
  const fallback = '/* /index.html 200\n';
  await mkdir(join(source, 'assets'), { recursive: true });
  await writeFile(join(source, 'index.html'), '<div id="root"></div>\n');
  await writeFile(join(source, 'assets', 'index-fixture.js'), 'export {};\n');
  await writeFile(join(source, '_redirects'), fallback);
  await writeFile(join(source, '_headers'), 'fixture CSP\n');
  const run = (upstream, destination = output) =>
    spawnSync(process.execPath, [script, source, destination, upstream], { encoding: 'utf8' });
  for (const upstream of ['https://other.invalid', 'http://backend.onrender.com', 'https://user@backend.onrender.com',
    'https://backend.onrender.com?key=1', 'https://backend.onrender.com\n/* /else 200']) {
    assert.equal(run(upstream).status, 1);
  }
  assert.equal(run('https://fixture-backend.onrender.com', join(source, 'nested')).status, 1);
  assert.equal(run('https://fixture-backend.onrender.com').status, 0);
  assert.equal(await readFile(join(output, '_redirects'), 'utf8'),
    '/api https://fixture-backend.onrender.com/api 200!\n' +
    '/api/* https://fixture-backend.onrender.com/api/:splat 200!\n' + fallback);
  assert.equal(await readFile(join(output, '_headers'), 'utf8'), 'fixture CSP\n');
  assert.equal(await readFile(join(source, '_redirects'), 'utf8'), fallback);
  assert.equal(run('https://fixture-backend.onrender.com').status, 1);
  await writeFile(join(source, 'assets', '.env'), 'unexpected input\n');
  assert.equal(run('https://fixture-backend.onrender.com', join(root, 'rejected')).status, 1);
});
