import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { ACCESS_SECONDS, issueAccessToken, readAccessToken } from './accessToken.js';

const prisma = new PrismaClient();
const sessionLifetime = 30 * 24 * 60 * 60 * 1000;
const refreshFormat = /^mmr_[A-Za-z0-9_-]{43}$/;
const digestOf = token => createHash('sha256').update(token).digest('hex');

function credentialsFor(session) {
  return {
    accessToken: issueAccessToken(session),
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

export async function rotateSession(token) {
  if (typeof token !== 'string' || !refreshFormat.test(token)) return null;
  const digest = digestOf(token);
  return prisma.$transaction(async tx => {
    const candidate = await tx.authRefreshCredential.findUnique({
      where: { digest }, select: { sessionId: true }
    });
    if (!candidate) return null;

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
  const header = req.headers.authorization;
  return req.cookies?.accessToken || (header?.startsWith('Bearer ') ? header.slice(7) : undefined);
}

export async function revokeSession(accessToken, refreshToken) {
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
    await prisma.authSession.updateMany({
      where: { ...where, revokedAt: null },
      data: { revokedAt: new Date() }
    });
  }
}

function cookieOptions() {
  const isProduction = process.env.NODE_ENV === 'production';
  return { httpOnly: true, secure: isProduction, sameSite: isProduction ? 'none' : 'lax' };
}

export function setTokenCookies(res, { accessToken, refreshToken, expiresAt }) {
  const remaining = Math.max(0, expiresAt.getTime() - Date.now());
  res.cookie('accessToken', accessToken, {
    ...cookieOptions(), maxAge: Math.min(ACCESS_SECONDS * 1000, remaining)
  });
  res.cookie('refreshToken', refreshToken, { ...cookieOptions(), maxAge: remaining });
}

export function clearTokenCookies(res) {
  res.clearCookie('accessToken', cookieOptions());
  res.clearCookie('refreshToken', cookieOptions());
}
