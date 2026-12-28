import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';

const issuer = 'moneymind';
const audience = 'moneymind-api';
const algorithm = 'HS256';
const tokenType = 'at+jwt';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const ACCESS_SECONDS = 15 * 60;

export function getAccessSigningKey() {
  const value = process.env.AUTH_ACCESS_TOKEN_KEY;
  if (!value || !/^[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error('AUTH_ACCESS_TOKEN_KEY must contain 32 random bytes encoded as hexadecimal.');
  }
  return Buffer.from(value, 'hex');
}

export function issueAccessToken({ id, userId, expiresAt }) {
  const key = getAccessSigningKey();
  const issuedAt = Math.floor(Date.now() / 1000);
  return jwt.sign({
    purpose: 'access',
    sid: id,
    iat: issuedAt,
    exp: Math.min(issuedAt + ACCESS_SECONDS, Math.floor(expiresAt.getTime() / 1000))
  }, key, {
    algorithm,
    issuer,
    audience,
    subject: String(userId),
    jwtid: randomUUID(),
    header: { typ: tokenType }
  });
}

export function readAccessToken(token) {
  if (typeof token !== 'string' || token.length > 2048) return null;
  const key = getAccessSigningKey();
  try {
    const { header, payload } = jwt.verify(token, key, {
      algorithms: [algorithm], issuer, audience, complete: true
    });
    const { sub, purpose, sid, jti, iat, exp, aud } = payload;
    if (header.typ !== tokenType || purpose !== 'access' || aud !== audience ||
        typeof sid !== 'string' || !uuid.test(sid) || typeof jti !== 'string' || !uuid.test(jti) ||
        typeof sub !== 'string' || !/^[1-9][0-9]{0,9}$/.test(sub) || Number(sub) > 2147483647 ||
        !Number.isInteger(iat) || !Number.isInteger(exp) || exp <= iat || exp - iat > ACCESS_SECONDS ||
        iat > Math.floor(Date.now() / 1000)) {
      return null;
    }
    return { userId: Number(sub), sessionId: sid };
  } catch {
    return null;
  }
}
