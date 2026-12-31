import { spawn } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { basename, extname, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

const [directory, dist, port] = process.argv.slice(2);
const socket = join(directory, 'api.sock');
const origin = 'http://127.0.0.1:' + port;
const headerLines = (await readFile(join(dist, '_headers'), 'utf8')).split('\n').slice(1).filter(Boolean);
const headers = Object.fromEntries(headerLines.map(line => {
  const colon = line.indexOf(':');
  return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
}));
const assetTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

const child = spawn(process.execPath, ['src/bootstrap.js'], {
  env: {
    PATH: process.env.PATH, NODE_ENV: 'development', PORT: socket,
    DATABASE_URL: process.env.DATABASE_URL, MONEYMIND_SKIP_ENV_FILE: '1',
    FRONTEND_URL: origin, BACKEND_URL: origin, AUTH_ACCESS_TOKEN_KEY: process.env.AUTH_ACCESS_TOKEN_KEY,
    MONEYMIND_COPILOT_PROVIDER: 'mock', MONEYMIND_STATEMENT_PYTHON: process.env.MONEYMIND_STATEMENT_PYTHON
  },
  stdio: 'ignore'
});

const app = createServer(async (req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  if (path.startsWith('/api/')) {
    const upstream = request({ socketPath: socket, path: req.url, method: req.method, headers: req.headers }, reply => {
      res.writeHead(reply.statusCode, reply.headers);
      reply.pipe(res);
    });
    res.once('close', () => { if (!res.writableEnded) upstream.destroy(); });
    upstream.on('error', () => { if (!res.headersSent) res.writeHead(503); res.end(); });
    req.pipe(upstream);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  const file = path.startsWith('/assets/') ? join('assets', basename(path)) : 'index.html';
  try {
    const bytes = await readFile(join(dist, file));
    res.writeHead(200, { ...headers, 'Content-Type': assetTypes[extname(file)] ?? 'application/octet-stream' });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  } catch {
    res.writeHead(404).end();
  }
});

const stop = () => {
  app.closeAllConnections();
  app.close();
  child.kill();
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
child.once('exit', code => {
  app.closeAllConnections();
  app.close();
  if (code !== 0) process.exitCode = 1;
});

try {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (child.exitCode !== null) throw new Error('Demo API startup failed');
    if (await stat(socket).then(() => true, () => false)) break;
    await pause(50);
  }
  await stat(socket);
  app.on('error', () => { process.exitCode = 1; stop(); });
  app.listen(Number(port), '127.0.0.1');
} catch {
  process.exitCode = 1;
  stop();
  console.error('Disposable demo failed to start');
}
