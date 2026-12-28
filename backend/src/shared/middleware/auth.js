import { bearerRequest } from '../../modules/auth/browserPolicy.js';
import { accessFromRequest, authenticateAccess } from '../../modules/auth/sessionService.js';

export const authenticateToken = async (req, res, next) => {
  const token = accessFromRequest(req);
  if (!token) {
    return res.status(401).json({ error: 'Access token required', code: 'SESSION_REQUIRED' });
  }

  let identity;
  try {
    identity = await authenticateAccess(token);
  } catch {
    return res.status(503).json({ error: 'Session verification is temporarily unavailable' });
  }
  if (!identity) {
    if (bearerRequest(req)) return res.status(403).json({ error: 'Invalid or expired token' });
    return res.status(401).json({ error: 'Invalid or expired session', code: 'SESSION_REQUIRED' });
  }
  req.user = identity;
  next();
};
