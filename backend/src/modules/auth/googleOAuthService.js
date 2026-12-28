import { createHash, createHmac, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { getAccessSigningKey } from './accessToken.js';
import { createSession } from './sessionService.js';

const prisma = new PrismaClient();
export const googleTransactionLifetime = 5 * 60 * 1000;
const randomValue = () => randomBytes(32).toString('base64url');
const opaque = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const digest = value => createHash('sha256').update(value).digest('hex');

// Keep the PKCE verifier out of both PostgreSQL and browser cookies. The state and
// browser secret are independently random, and the verifier is domain-separated.
export function googleVerifier(state, browser) {
  return createHmac('sha256', getAccessSigningKey())
    .update(JSON.stringify(['moneymind-google-pkce-v1', state, browser]))
    .digest('base64url');
}

export async function startGoogleTransaction(purpose, sessionId = null) {
  const state = randomValue();
  const browser = randomValue();
  await prisma.googleOAuthTransaction.create({
    data: {
      stateDigest: digest(state), browserDigest: digest(browser), purpose, sessionId,
      expiresAt: new Date(Date.now() + googleTransactionLifetime)
    }
  });
  return { state, browser };
}

export async function consumeGoogleTransaction(state, browser) {
  if (!opaque(state) || !opaque(browser)) return null;
  const [transaction] = await prisma.$queryRaw`
    UPDATE "GoogleOAuthTransaction"
    SET "consumedAt" = clock_timestamp() AT TIME ZONE 'UTC'
    WHERE "stateDigest" = ${digest(state)} AND "browserDigest" = ${digest(browser)}
      AND "consumedAt" IS NULL AND "expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC')
    RETURNING "purpose"::text AS "purpose", "sessionId", "expiresAt"
  `;
  return transaction ?? null;
}

export async function verifyLinkPassword(userId, password) {
  if (typeof password !== 'string' || password.length === 0 || Buffer.byteLength(password, 'utf8') > 72) {
    return false;
  }
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { password: true } });
  return Boolean(user?.password) && bcrypt.compare(password, user.password);
}

export function signInWithGoogle(identity) {
  return prisma.$transaction(async tx => {
    const linked = await tx.user.findUnique({ where: { googleId: identity.subject }, select: { id: true } });
    if (linked) return createSession(linked.id, tx);
    const collision = await tx.user.findFirst({
      where: { email: { equals: identity.email, mode: 'insensitive' } }, select: { id: true }
    });
    if (collision) return null;
    const user = await tx.user.create({
      data: { name: identity.name, email: identity.email, googleId: identity.subject },
      select: { id: true }
    });
    return createSession(user.id, tx);
  });
}

export function linkGoogleIdentity(identity, userId, sessionId, deadline) {
  return prisma.$transaction(async tx => {
    // Share the session lock used by logout and refresh reuse revocation.
    const [session] = await tx.$queryRaw`
      SELECT "expiresAt", "revokedAt" FROM "AuthSession"
      WHERE "id" = ${sessionId}::uuid AND "userId" = ${userId} FOR UPDATE
    `;
    const now = new Date();
    if (!session || session.revokedAt || session.expiresAt <= now || deadline <= now) return false;
    const update = await tx.user.updateMany({
      where: { id: userId, OR: [{ googleId: null }, { googleId: identity.subject }] },
      data: { googleId: identity.subject }
    });
    // User.googleId's existing unique index arbitrates cross-account races.
    return update.count === 1;
  });
}
