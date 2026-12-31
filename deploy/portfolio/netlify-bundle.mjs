import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

const [, , source, destination] = process.argv;
const usage = 'Usage: node deploy/portfolio/netlify-bundle.mjs <verified-dist> <new-output-dir>';
if (process.argv.length !== 4 || !source || !destination ||
    resolve(destination) === resolve(source) || resolve(destination).startsWith(resolve(source) + sep)) {
  throw new Error(usage);
}

const fallback = '/* /index.html 200';
const inventory = await readdir(source, { withFileTypes: true });
const asset = /^[A-Za-z0-9_-]+\.(?:js|css|woff2|svg|png|webp|ico|webmanifest)$/;
if (inventory.length !== 4 || !inventory.some(entry => entry.name === 'assets' && entry.isDirectory()) ||
    !['index.html', '_headers', '_redirects'].every(name =>
      inventory.some(entry => entry.name === name && entry.isFile()))) {
  throw new Error('Expected the verified MoneyMind SPA inventory.');
}
const assets = await readdir(join(source, 'assets'), { withFileTypes: true });
if (!assets.length || assets.some(entry => !entry.isFile() || !asset.test(entry.name))) {
  throw new Error('Unexpected file in the verified SPA assets.');
}
if ((await readFile(join(source, '_redirects'), 'utf8')).trim() !== fallback) {
  throw new Error('Expected the verified MoneyMind SPA fallback as the only original rewrite.');
}
await mkdir(destination);
const publish = join(destination, 'public');
const edge = join(destination, 'netlify', 'edge-functions');
await mkdir(edge, { recursive: true });
await cp(source, publish, { recursive: true });
await cp(new URL('./edge/portfolio-api.js', import.meta.url), join(edge, 'portfolio-api.js'));
await cp(new URL('../../backend/src/shared/security/portfolioIngressProtocol.js', import.meta.url),
  join(destination, 'netlify', 'portfolio-ingress-protocol.mjs'));
await writeFile(join(destination, 'netlify.toml'), '[build]\npublish = "public"\n');
const apiDenyRules = ['/api /api-unavailable.json 404!', '/api/* /api-unavailable.json 404!'];
await writeFile(join(publish, '_redirects'), [...apiDenyRules, fallback, ''].join('\n'));
await writeFile(join(publish, 'api-unavailable.json'), '{"code":"PORTFOLIO_UPSTREAM_UNAVAILABLE"}\n');
await writeFile(join(publish, '_headers'), '\n/api-unavailable.json\n  Cache-Control: no-store\n',
  { flag: 'a' });
