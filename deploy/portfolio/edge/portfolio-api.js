import { ingressHeader, signIngress } from '../portfolio-ingress-protocol.mjs';

export const config = { path: ['/api', '/api/*'], onError: 'fail' };

const requestHeaders = [
  'accept', 'authorization', 'content-encoding', 'content-type', 'cookie', 'origin', 'sec-fetch-site',
  'access-control-request-headers', 'access-control-request-method', 'idempotency-key',
  'x-csrf-token', 'x-moneymind-client', 'x-moneymind-session-context'
];
const responseHeaders = [
  'access-control-allow-credentials', 'access-control-allow-headers', 'access-control-allow-methods',
  'access-control-allow-origin', 'access-control-expose-headers', 'access-control-max-age',
  'content-disposition', 'content-security-policy', 'content-type', 'referrer-policy',
  'retry-after', 'vary', 'x-content-type-options', 'x-frame-options', 'x-moneymind-session-context', 'x-request-id'
];

function noCache() {
  return new Headers({
    'Cache-Control': 'private, no-store',
    'CDN-Cache-Control': 'no-store',
    'Netlify-CDN-Cache-Control': 'no-store'
  });
}

function unavailable(status) {
  return Response.json({ code: 'PORTFOLIO_UPSTREAM_UNAVAILABLE', error: 'Portfolio API unavailable.' },
    { status, headers: noCache() });
}

export default async function portfolioApi(request, context) {
  const upstream = Netlify.env.get('MONEYMIND_PORTFOLIO_UPSTREAM');
  const key = Netlify.env.get('MONEYMIND_PORTFOLIO_INGRESS_KEY');
  if (!/^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.onrender\.com$/.test(upstream ?? '')) {
    return unavailable(503);
  }

  const url = new URL(request.url);
  if (!/^\/api(?:\/|$)/.test(url.pathname)) return unavailable(404);
  const target = url.pathname + url.search;
  const headers = new Headers();
  for (const name of requestHeaders) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  headers.set('Accept-Encoding', 'identity');
  try {
    // Use only the platform context. No inbound forwarding or proof header is passed through.
    headers.set(ingressHeader, signIngress(key, request.method, target, context.ip));
  } catch {
    return unavailable(503);
  }

  try {
    const response = await fetch(upstream + target, {
      method: request.method, headers, body: request.body, duplex: 'half',
      redirect: 'error', signal: AbortSignal.timeout(38_000)
    });
    const output = noCache();
    for (const name of responseHeaders) {
      const value = response.headers.get(name);
      if (value !== null) output.set(name, value);
    }
    for (const value of response.headers.getSetCookie()) output.append('Set-Cookie', value);
    return new Response(response.body, { status: response.status, headers: output });
  } catch {
    return unavailable(502);
  }
}
