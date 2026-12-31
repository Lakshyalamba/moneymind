import { createHmac } from 'node:crypto';
import { getAccessSigningKey } from './accessToken.js';

export const sessionContextHeader = 'X-MoneyMind-Session-Context';
export const sessionContextCookie = () => process.env.NODE_ENV === 'production' ? '__Host-mm_context' : 'mm_context';

export function sessionContext(sessionId) {
  return createHmac('sha256', getAccessSigningKey())
    .update('moneymind-browser-session-context-v1:' + sessionId)
    .digest('hex');
}

export class SessionContextMismatch extends Error {}

export function requireSessionContext(sessionId, expected) {
  const context = sessionContext(sessionId);
  if (expected !== undefined && expected !== context) throw new SessionContextMismatch();
  return context;
}

export function rejectSessionContext(res) {
  return res.status(409).json({ code: 'SESSION_CONTEXT_CHANGED', error: 'The browser session changed.' });
}
