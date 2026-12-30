import { Router } from 'express';
import { prisma } from '../database/client.js';
import { operationLog } from './telemetry.js';

const unavailable = { database: 'unavailable', quotaStore: 'unknown' };
const quotaProbeFailure = new Set(['55P03', '57014', '42P01', '42501']);

export async function checkDependencies(db, { quota = true } = {}) {
  let connected = false;
  try {
    return await db.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL statement_timeout = '600ms'`;
      await tx.$queryRaw`SELECT 1`;
      connected = true;
      if (!quota) return { database: 'available', quotaStore: 'unknown' };
      const [access] = await tx.$queryRaw`
        SELECT COALESCE(
          has_table_privilege(to_regclass('public."RateLimitCounter"'), 'SELECT') AND
          has_table_privilege(to_regclass('public."RateLimitCounter"'), 'INSERT') AND
          has_table_privilege(to_regclass('public."RateLimitCounter"'), 'UPDATE') AND
          has_table_privilege(to_regclass('public."RateLimitCounter"'), 'DELETE'), false
        ) AS permitted
      `;
      if (!access.permitted) return { database: 'available', quotaStore: 'unavailable' };
      await tx.$queryRaw`SELECT 1 FROM public."RateLimitCounter" LIMIT 1`;
      return { database: 'available', quotaStore: 'available' };
    }, { maxWait: 750, timeout: 1800 });
  } catch (error) {
    if (connected && quotaProbeFailure.has(error?.meta?.code)) {
      return { database: 'available', quotaStore: 'unavailable' };
    }
    return unavailable;
  }
}

function shareProbe(check) {
  let pending;
  return () => {
    pending ??= check().finally(() => { pending = undefined; });
    return pending;
  };
}

export function healthRoutes(isDraining) {
  const router = Router();
  const checkReadiness = shareProbe(() => checkDependencies(prisma));
  const checkLegacy = shareProbe(() => checkDependencies(prisma, { quota: false }));
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.get('/live', (_req, res) => res.json({ status: 'live' }));
  router.get('/ready', async (_req, res) => {
    const draining = isDraining();
    const { database, quotaStore } = draining
      ? { database: 'unknown', quotaStore: 'unknown' }
      : await checkReadiness();
    const ready = !isDraining() && database === 'available' && quotaStore === 'available';
    operationLog('api_dependency_readiness', { requestId: res.locals.requestId, database, quotaStore, ready });
    return res.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : isDraining() ? 'draining' : 'unavailable', database, quotaStore
    });
  });
  router.get('/', async (_req, res) => {
    const { database } = await checkLegacy();
    const connected = database === 'available';
    if (!connected) operationLog('api_database_unavailable', { requestId: res.locals.requestId });
    res.status(connected ? 200 : 500).json({
      status: connected ? 'OK' : 'ERROR', uptime: process.uptime(), timestamp: new Date().toISOString(),
      database: connected ? 'Connected' : 'Disconnected'
    });
  });
  return router;
}
