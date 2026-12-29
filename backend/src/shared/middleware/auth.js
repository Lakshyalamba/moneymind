import { bearerRequest } from '../../modules/auth/browserPolicy.js';
import {
  rejectSessionContext, requireSessionContext, SessionContextMismatch, sessionContextHeader
} from '../../modules/auth/sessionContext.js';
import { accessFromRequest, authenticateAccess } from '../../modules/auth/sessionService.js';

export const authenticateToken = async (req, res, next) => {
  const token = accessFromRequest(req);
  if (!token) {
    return res.status(401).json({ error: 'Access token required', code: 'SESSION_REQUIRED' });
  }

  let identity;
  try {
    identity = await authenticateAccess(token);
    if (identity) {
      const context = requireSessionContext(identity.sessionId, req.get(sessionContextHeader));
      res.set(sessionContextHeader, context);
    }
  } catch (error) {
    if (error instanceof SessionContextMismatch) return rejectSessionContext(res);
    return res.status(503).json({ error: 'Session verification is temporarily unavailable' });
  }
  if (!identity) {
    if (bearerRequest(req)) return res.status(403).json({ error: 'Invalid or expired token' });
    return res.status(401).json({ error: 'Invalid or expired session', code: 'SESSION_REQUIRED' });
  }
  req.user = identity;
  next();
};
