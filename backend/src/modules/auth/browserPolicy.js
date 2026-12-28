import { isIP } from 'node:net';

export function browserOrigins(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const configured = env.FRONTEND_URL?.split(',').map(value => value.trim()) ?? [];
  if (production && configured.length === 0) {
    throw new Error('Production requires an explicit HTTPS FRONTEND_URL.');
  }
  for (const value of configured) {
    let url;
    try {
      url = new URL(value);
    } catch {
      throw new Error('FRONTEND_URL must contain exact HTTP(S) origins.');
    }
    const host = url.hostname.replace(/\.$/, '');
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(host);
    if (value !== url.origin || !['http:', 'https:'].includes(url.protocol) ||
        (url.protocol === 'http:' && !loopback) ||
        (production && (loopback || host.endsWith('.localhost') || isIP(host.replace(/^\[|\]$/g, ''))))) {
      throw new Error('FRONTEND_URL contains an invalid browser origin for this environment.');
    }
  }
  return new Set(production ? configured : [
    'http://localhost:5173', 'http://127.0.0.1:5173', ...configured
  ]);
}

export const cookieNames = () => process.env.NODE_ENV === 'production'
  ? { access: '__Host-mm_access', refresh: '__Host-mm_refresh', csrf: '__Host-mm_csrf' }
  : { access: 'accessToken', refresh: 'refreshToken', csrf: 'mm_csrf' };

export const cookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax',
  path: '/'
});

export function browserCredentials(req) {
  const names = cookieNames();
  return { access: req.cookies?.[names.access], refresh: req.cookies?.[names.refresh] };
}

export function hasAuthCookies(req) {
  return Object.values(browserCredentials(req)).some(value => value !== undefined) ||
    req.cookies?.accessToken !== undefined || req.cookies?.refreshToken !== undefined;
}

function outsideBrowser(req) {
  return req.headers.origin === undefined && req.headers['sec-fetch-site'] === undefined &&
    !hasAuthCookies(req) && req.cookies?.[cookieNames().csrf] === undefined;
}

export function bearerRequest(req) {
  return outsideBrowser(req) && /^Bearer \S+$/.test(req.headers.authorization ?? '');
}

export function bearerSignIn(req) {
  return outsideBrowser(req) && req.headers['x-moneymind-client'] === 'bearer';
}
