import { ingressHeader, validIngressKey, verifiedIngressIp } from '../security/portfolioIngressProtocol.js';

const anonymousLiveness = /^\/api(?:\/v1)?\/health\/live(?:\?.*)?$/;

export function requirePortfolioIngress(key) {
  if (!validIngressKey(key)) throw new Error('Hosted portfolio requires a separate ingress signing key.');
  return (req, res, next) => {
    if (['GET', 'HEAD'].includes(req.method) && anonymousLiveness.test(req.originalUrl)) return next();

    const ip = verifiedIngressIp(key, req.method, req.originalUrl, req.get(ingressHeader));
    if (!ip) {
      res.set('Cache-Control', 'no-store');
      return res.status(403).json({ code: 'PORTFOLIO_INGRESS_REQUIRED', error: 'Portfolio ingress required.' });
    }
    res.locals.portfolioClientIp = ip;
    return next();
  };
}
