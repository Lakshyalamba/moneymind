import { createHash } from 'node:crypto';
import ipaddr from 'ipaddr.js';
import { operationLog } from '../operations/telemetry.js';
import { prisma } from '../database/client.js';

const windowSeconds = 60;
const cleanupSize = 250;
const ipSlotDigits = 5;
const unavailable = { error: 'Request quota temporarily unavailable. Try again shortly.', code: 'RATE_LIMIT_UNAVAILABLE' };

export function ipIdentity(address) {
  if (typeof address !== 'string' || !ipaddr.isValid(address)) return 'local';
  return ipaddr.process(address).toNormalizedString();
}

export async function consumeQuota(db, policy, identity, limit) {
  const digest = createHash('sha256').update(identity).digest('hex');
  const ownerId = identity.startsWith('owner:') ? Number(identity.slice(6)) : null;
  // The fixed slot count caps anonymous cardinality. Collisions share the stricter budget.
  const key = ownerId === null ? digest.slice(0, ipSlotDigits).padEnd(64, '0') : digest;
  const [result] = await db.$transaction(async tx => {
    // Keep a busy counter or a maintenance lock from holding the API pool indefinitely.
    await tx.$executeRaw`SET LOCAL lock_timeout = '750ms'`;
    return tx.$queryRaw`
      WITH quota_window AS (
        SELECT to_timestamp((floor(extract(epoch FROM statement_timestamp()) / ${windowSeconds}::int) + 1)
          * ${windowSeconds}::int) AS ends
      ), allowance AS (
        INSERT INTO "RateLimitCounter" AS counter (policy, identity, "expiresAt", used, "ownerId")
        SELECT ${policy}, ${key}, ends, 1, ${ownerId}::int FROM quota_window
        ON CONFLICT (policy, identity) DO UPDATE SET
          used = CASE WHEN counter."expiresAt" < EXCLUDED."expiresAt" THEN 1 ELSE counter.used + 1 END,
          "expiresAt" = EXCLUDED."expiresAt"
        WHERE counter."expiresAt" < EXCLUDED."expiresAt"
          OR (counter."expiresAt" = EXCLUDED."expiresAt" AND counter.used < ${limit})
        RETURNING used
      )
      SELECT EXISTS (SELECT 1 FROM allowance) AS allowed,
        GREATEST(1, LEAST(${windowSeconds}::int, ceil(extract(epoch FROM (ends - statement_timestamp())))::int))
        AS "retryAfter" FROM quota_window
    `;
  }, { maxWait: 1500, timeout: 2500 });
  return result;
}

export function cleanupRateLimits(db = prisma) {
  return db.$executeRaw`
    WITH expired AS (
      SELECT policy, identity FROM "RateLimitCounter" WHERE "expiresAt" <= statement_timestamp()
      ORDER BY "expiresAt", policy, identity LIMIT ${cleanupSize} FOR UPDATE SKIP LOCKED
    )
    DELETE FROM "RateLimitCounter" counter USING expired
    WHERE counter.policy = expired.policy AND counter.identity = expired.identity
  `;
}

export function rateLimit(policy, limit, { owner = false, consume = consumeQuota,
  message = 'Too many requests. Try again shortly.' } = {}) {
  return async (req, res, next) => {
    const address = res.locals?.portfolioClientIp ?? req.ip ?? req.socket?.remoteAddress;
    const subject = owner ? 'owner:' + req.user.userId : 'ip:' + ipIdentity(address);
    let result;
    try {
      result = await consume(prisma, policy, subject, limit);
    } catch (error) {
      const timeout = ['P1008', 'P2024', 'P2028', '55P03', '57014'].includes(error?.code) ||
        ['55P03', '57014'].includes(error?.meta?.code);
      operationLog('quota_decision', { requestId: res.locals?.requestId, policy, outcome: timeout ? 'timeout' : 'unavailable' });
      res.set('Retry-After', '5');
      return res.status(503).json(unavailable);
    }
    if (result.allowed) return next();
    operationLog('quota_decision', { requestId: res.locals?.requestId, policy, outcome: 'rejected' });
    res.set('Retry-After', String(result.retryAfter));
    return res.status(429).json({ error: message, code: 'RATE_LIMITED' });
  };
}

export function configureTrustedProxy(app, configured = process.env.MONEYMIND_TRUSTED_PROXY_CIDRS) {
  if (!configured) return;
  const values = configured.split(',').map(value => value.trim());
  if (values.length > 16 || values.some(value => {
    try { return ipaddr.parseCIDR(value)[1] === 0; }
    catch { return true; }
  })) throw new Error('Invalid trusted proxy CIDRs');
  app.set('trust proxy', values);
}

export const financialMutationQuota = rateLimit('financial-owner', 90, { owner: true });
