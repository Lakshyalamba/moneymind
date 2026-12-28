import { accessFromRequest, authenticateAccess } from '../../modules/auth/sessionService.js';

export const authenticateToken = async (req, res, next) => {
  const token = accessFromRequest(req);
  if (!token) {
    return res.status(401).json({ error: 'Access token required' });
  }

  let identity;
  try {
    identity = await authenticateAccess(token);
  } catch {
    return res.status(503).json({ error: 'Session verification is temporarily unavailable' });
  }
  if (!identity) {
    return res.status(403).json({ error: 'Invalid or expired token' });
  }
  req.user = identity;
  next();
};
