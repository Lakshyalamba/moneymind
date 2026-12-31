import cors from 'cors';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { sessionContextHeader } from '../../modules/auth/sessionContext.js';
import { getAccessSigningKey } from '../../modules/auth/accessToken.js';
import {
  bearerRequest, bearerSignIn, browserCredentials, browserOrigins, cookieNames, cookieOptions, hasAuthCookies
} from '../../modules/auth/browserPolicy.js';

const entryPath = /^\/(login|signup)\/?$/i;
const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
const hex = /^[0-9a-f]{64}$/;
const csrfMaxAge = 60 * 60 * 1000;

function expectedToken(req, nonce, entry) {
  const { access, refresh } = browserCredentials(req);
  return createHmac('sha256', getAccessSigningKey())
    .update(JSON.stringify(['moneymind-browser-csrf-v1', nonce, entry ? 'entry' : 'session',
      entry ? null : [access ?? null, refresh ?? null]]))
    .digest('hex');
}

function verifyCsrf(req, nonce, token, entry) {
  return typeof token === 'string' && hex.test(token) && typeof nonce === 'string' && hex.test(nonce) &&
    timingSafeEqual(Buffer.from(token, 'hex'), Buffer.from(expectedToken(req, nonce, entry), 'hex'));
}

export function issueCsrf(req, res, next) {
  if (req.headers['sec-fetch-site'] === 'cross-site') {
    return res.status(403).json({ error: 'Browser origin denied' });
  }
  try {
    const name = cookieNames().csrf;
    let nonce = req.cookies?.[name];
    if (typeof nonce !== 'string' || !hex.test(nonce)) {
      nonce = randomBytes(32).toString('hex');
      res.cookie(name, nonce, { ...cookieOptions(), maxAge: csrfMaxAge });
    }
    res.set('Cache-Control', 'no-store');
    return res.json({ csrfToken: expectedToken(req, nonce, req.query.intent === 'entry') });
  } catch (error) {
    next(error);
  }
}

export function createBrowserSecurity(env = process.env) {
  const origins = browserOrigins(env);
  const allowCors = cors({
    origin: (origin, done) => done(null, origin !== undefined && origins.has(origin)),
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'Idempotency-Key', sessionContextHeader],
    exposedHeaders: [sessionContextHeader, 'Retry-After', 'X-Request-Id'],
    maxAge: 600
  });

  return {
    cors(req, res, next) {
      res.vary('Origin');
      const origin = req.headers.origin;
      if (origin !== undefined && !origins.has(origin)) {
        return res.status(403).json({ error: 'Browser origin denied' });
      }
      return allowCors(req, res, next);
    },
    protect(req, res, next) {
      res.set('Cache-Control', 'no-store');
      if (hasAuthCookies(req) && req.headers.authorization !== undefined) {
        return res.status(400).json({ error: 'Use one authentication transport' });
      }
      if (safeMethods.has(req.method)) return next();

      const entry = entryPath.test(req.path);
      if (entry ? bearerSignIn(req) : bearerRequest(req)) return next();
      if (!origins.has(req.headers.origin) || req.headers['sec-fetch-site'] === 'cross-site') {
        return res.status(403).json({ error: 'Browser origin denied' });
      }

      const token = req.headers['x-csrf-token'];
      // The cookie names are part of the browser protocol. Read them at the validation boundary.
      const valid = process.env.NODE_ENV === 'production'
        ? verifyCsrf(req, req.cookies?.['__Host-mm_csrf'], token, entry)
        : verifyCsrf(req, req.cookies?.mm_csrf, token, entry);
      if (!valid) {
        return res.status(403).json({ error: 'Invalid CSRF token', code: 'CSRF_INVALID' });
      }
      next();
    }
  };
}
