import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

const [, , source, destination, upstream] = process.argv;
const usage = 'Usage: node deploy/portfolio/netlify-bundle.mjs <verified-dist> <new-output-dir> <https://service.onrender.com>';
if (!source || !destination || !/^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.onrender\.com$/.test(upstream ?? '') ||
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
await cp(source, destination, { recursive: true });
const apiProxyRules = [
  '/api ' + upstream + '/api 200!',
  '/api/* ' + upstream + '/api/:splat 200!'
];
await writeFile(join(destination, '_redirects'), [...apiProxyRules, fallback, ''].join('\n'));
