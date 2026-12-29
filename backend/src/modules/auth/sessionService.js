import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { bearerRequest, browserCredentials, cookieNames, cookieOptions } from './browserPolicy.js';
import { ACCESS_SECONDS, issueAccessToken, readAccessToken } from './accessToken.js';

import { requireSessionContext, sessionContext, sessionContextCookie, sessionContextHeader } from './sessionContext.js';

const prisma = new PrismaClient();
const sessionLifetime = 30 * 24 * 60 * 60 * 1000;
const refreshFormat = /^mmr_[A-Za-z0-9_-]{43}$/;
const digestOf = token => createHash('sha256').update(token).digest('hex');

function credentialsFor(session) {
  return {
    accessToken: issueAccessToken(session),
    context: sessionContext(session.id),
    refreshToken: 'mmr_' + randomBytes(32).toString('base64url'),
    expiresAt: session.expiresAt
  };
}

export async function createSession(userId, database = prisma) {
  const session = { id: randomUUID(), userId, expiresAt: new Date(Date.now() + sessionLifetime) };
  const credentials = credentialsFor(session);
  await database.authSession.create({
    data: { ...session, credentials: { create: { digest: digestOf(credentials.refreshToken) } } }
  });
  return credentials;
}

export async function rotateSession(token, expectedContext) {
  if (typeof token !== 'string' || !refreshFormat.test(token)) return null;
  const digest = digestOf(token);
  return prisma.$transaction(async tx => {
    const candidate = await tx.authRefreshCredential.findUnique({
      where: { digest }, select: { sessionId: true }
    });
    if (!candidate) return null;
    requireSessionContext(candidate.sessionId, expectedContext);

    // Serialize refresh and logout on the family row. Read consumption after taking the lock.
    const [session] = await tx.$queryRaw`
      SELECT "id", "userId", "expiresAt", "revokedAt"
      FROM "AuthSession" WHERE "id" = ${candidate.sessionId}::uuid FOR UPDATE
    `;
    const now = new Date();
    if (!session || session.revokedAt || session.expiresAt <= now) return null;

    const credential = await tx.authRefreshCredential.findUnique({
      where: { digest }, select: { consumedAt: true }
    });
    if (!credential) return null;
    if (credential.consumedAt) {
      await tx.authSession.update({ where: { id: session.id }, data: { revokedAt: now } });
      return null;
    }

    const successor = credentialsFor(session);
    await tx.authRefreshCredential.update({ where: { digest }, data: { consumedAt: now } });
    await tx.authRefreshCredential.create({
      data: { digest: digestOf(successor.refreshToken), sessionId: session.id }
    });
    return successor;
  }, { isolationLevel: 'ReadCommitted' });
}

export async function authenticateAccess(token) {
  const identity = readAccessToken(token);
  if (!identity) return null;
  const session = await prisma.authSession.findFirst({
    where: { id: identity.sessionId, userId: identity.userId, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true }
  });
  return session ? identity : null;
}

export function accessFromRequest(req) {
  return browserCredentials(req).access ||
    (bearerRequest(req) ? req.headers.authorization.slice(7) : undefined);
}

export async function revokeSession(accessToken, refreshToken, expectedContext) {
  const identity = readAccessToken(accessToken);
  let where;
  if (identity) {
    where = { id: identity.sessionId, userId: identity.userId };
  } else if (typeof refreshToken === 'string' && refreshFormat.test(refreshToken)) {
    const credential = await prisma.authRefreshCredential.findUnique({
      where: { digest: digestOf(refreshToken) }, select: { sessionId: true }
    });
    if (credential) where = { id: credential.sessionId };
  }
  if (where) {
    requireSessionContext(where.id, expectedContext);
    await prisma.authSession.updateMany({
      where: { ...where, revokedAt: null },
      data: { revokedAt: new Date() }
    });
  }
}

export function setTokenCookies(res, { accessToken, refreshToken, expiresAt, context }, { newSession = false } = {}) {
  const remaining = Math.max(0, expiresAt.getTime() - Date.now());
  const names = cookieNames();
  res.cookie(names.access, accessToken, {
    ...cookieOptions(), maxAge: Math.min(ACCESS_SECONDS * 1000, remaining)
  });
  res.cookie(names.refresh, refreshToken, { ...cookieOptions(), maxAge: remaining });
  // A script-readable invalidation marker. Authentication never consults this cookie.
  res.cookie(sessionContextCookie(), context, { ...cookieOptions(), httpOnly: false, maxAge: remaining });
  res.set(sessionContextHeader, context);
  if (newSession) res.cookie(names.csrf, randomBytes(32).toString('hex'), { ...cookieOptions(), maxAge: remaining });
}

export function clearTokenCookies(res) {
  res.clearCookie(sessionContextCookie(), { ...cookieOptions(), httpOnly: false });
  for (const name of new Set([...Object.values(cookieNames()), 'accessToken', 'refreshToken', 'mm_csrf'])) {
    res.clearCookie(name, cookieOptions());
  }
}
