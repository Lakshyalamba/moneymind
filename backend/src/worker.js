import { isAbsolute } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { webhookEncryptionKey } from './modules/webhooks/webhookSecrets.js';

function localConfiguration(env) {
  if (env.NODE_ENV === 'production' || env.MONEYMIND_WORKER_ENABLED !== '1') throw new Error('worker_disabled');
  const url = new URL(env.MONEYMIND_WORKER_DATABASE_URL);
  const socket = url.searchParams.get('host');
  const local = socket ? url.hostname === 'localhost' && isAbsolute(socket) :
    ['127.0.0.1', '[::1]'].includes(url.hostname);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !local ||
      [...url.searchParams.keys()].some(key => !['schema', 'host'].includes(key)) ||
      url.searchParams.getAll('host').length > 1 ||
      (url.searchParams.has('schema') && url.searchParams.get('schema') !== 'public')) {
    throw new Error('worker_database_not_local');
  }
  url.searchParams.set('connection_limit', '4');
  url.searchParams.set('pool_timeout', '3');
  url.searchParams.set('connect_timeout', '3');
  const delivery = env.MONEYMIND_WORKER_WEBHOOKS === '1';
  return { datasourceUrl: url.toString(), delivery, encryptionKey: delivery ? webhookEncryptionKey(env) : undefined };
}

async function main() {
  const { datasourceUrl, ...options } = localConfiguration(process.env);
  const { runWorker } = await import('./modules/processing/worker.js');
  const db = new PrismaClient({ datasourceUrl });
  const stop = new AbortController();
  let deadline;
  const shutdown = () => {
    if (stop.signal.aborted) return;
    stop.abort();
    console.log(JSON.stringify({ event: 'worker_draining' }));
    deadline = setTimeout(() => {
      console.error(JSON.stringify({ event: 'worker_drain_timeout' }));
      process.exit(1);
    }, 25_000);
    deadline.unref();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  try {
    await db.$connect();
    await db.$queryRaw`SELECT 1 FROM "DurableJob" LIMIT 1`;
    console.log(JSON.stringify({ event: 'worker_started', delivery: options.delivery }));
    await runWorker(db, { ...options, signal: stop.signal });
  } finally {
    await db.$disconnect();
    clearTimeout(deadline);
    console.log(JSON.stringify({ event: 'worker_stopped' }));
    process.removeListener('SIGINT', shutdown);
    process.removeListener('SIGTERM', shutdown);
  }
}

main().catch(() => {
  console.error(JSON.stringify({ event: 'worker_startup_failed' }));
  process.exitCode = 1;
});
