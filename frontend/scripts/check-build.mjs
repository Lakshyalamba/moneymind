import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';

const dist = new URL('../dist/', import.meta.url);
const html = await readFile(new URL('index.html', dist), 'utf8');
const netlifyHeaders = await readFile(new URL('_headers', dist), 'utf8');
const vercel = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url)));
const vercelHeaders = Object.fromEntries(vercel.headers.find(({ source }) => source === '/(.*)')
  .headers.map(({ key, value }) => [key, value]));
const policy = /^\s*Content-Security-Policy: (.+)$/m.exec(netlifyHeaders)?.[1];
assert.ok(policy, 'Build must include the Netlify CSP');
assert.equal(policy, vercelHeaders['Content-Security-Policy'], 'Both hosts must serve the same CSP');

const directives = new Map(policy.split('; ').map((entry) => {
  const [name, ...values] = entry.split(' ');
  return [name, values.join(' ')];
}));
assert.equal(directives.get('script-src'), "'self'");
assert.equal(directives.get('script-src-attr'), "'none'");
assert.equal(directives.get('connect-src'), "'self'");
assert.equal(directives.get('frame-ancestors'), "'none'");
assert.ok(!policy.includes("'unsafe-eval'"));
for (const [name, value] of Object.entries(vercelHeaders)) {
  assert.ok(netlifyHeaders.includes(`  ${name}: ${value}\n`), `Missing Netlify header ${name}`);
}

const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script(?=[\s/>])[^>]*>/gi)];
assert.ok(scripts.length > 0, 'Build must provide a script entry point');
for (const [, attributes, body] of scripts) {
  assert.equal(body.trim(), '', 'Inline scripts are blocked by CSP');
  const src = /(?:^|\s)src="(\/assets\/[\w.-]+\.js)"/.exec(attributes)?.[1];
  assert.ok(src, 'Script entries must be local built assets');
  assert.ok((await stat(new URL(src.slice(1), dist))).isFile(), `Missing build asset ${src}`);
}
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'Inline event handlers are blocked by CSP');
console.log('SPA headers and script assets verified');
