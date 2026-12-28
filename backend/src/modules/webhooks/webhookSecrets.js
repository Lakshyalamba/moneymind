import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { WebhookError } from './destination.js';

export function webhookEncryptionKey(env = process.env) {
  const value = env.WEBHOOK_ENCRYPTION_KEY;
  if (typeof value !== 'string' || value.length !== 64 || !/^[a-f0-9]+$/i.test(value) ||
      value.toLowerCase() === env.AUTH_ACCESS_TOKEN_KEY?.toLowerCase()) {
    throw new WebhookError('webhook-encryption-unavailable', 503);
  }
  return Buffer.from(value, 'hex');
}

const keyId = key => createHash('sha256').update('moneymind-webhook-key-v1').update(key).digest('hex').slice(0, 16);
const aad = ({ id, userId }) => Buffer.from(`moneymind-webhook-v1:${userId}:${id}`);
export const newSigningSecret = () => randomBytes(32).toString('hex');

export function encryptSigningSecret(secret, subscription, key = webhookEncryptionKey()) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(aad(subscription));
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return ['v1', keyId(key), nonce.toString('hex'), cipher.getAuthTag().toString('hex'), encrypted.toString('hex')].join('.');
}

export function decryptSigningSecret(value, subscription, key = webhookEncryptionKey()) {
  if (typeof value !== 'string') throw new WebhookError('webhook-secret-unavailable', 503);
  const match = /^v1\.([a-f0-9]{16})\.([a-f0-9]{24})\.([a-f0-9]{32})\.([a-f0-9]{128})$/.exec(value);
  if (!match || match[1] !== keyId(key)) throw new WebhookError('webhook-secret-unavailable', 503);
  const [, , nonce, tag, ciphertext] = match;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(nonce, 'hex'));
    decipher.setAAD(aad(subscription));
    decipher.setAuthTag(Buffer.from(tag, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'hex')), decipher.final()]).toString('utf8');
  } catch {
    throw new WebhookError('webhook-secret-unavailable', 503);
  }
}
