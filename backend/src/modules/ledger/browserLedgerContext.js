import { browserCredentials } from '../auth/browserPolicy.js';
import { rejectSessionContext, sessionContextHeader } from '../auth/sessionContext.js';

// Existing unassigned transaction and bearer clients keep their public contract.
export function requireLedgerContext(req, res, next) {
  if (browserCredentials(req).access && !req.get(sessionContextHeader)) {
    res.removeHeader(sessionContextHeader);
    return rejectSessionContext(res);
  }
  return next();
}
