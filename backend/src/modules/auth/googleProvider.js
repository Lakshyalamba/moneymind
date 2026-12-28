import { createHash } from 'node:crypto';
import { browserOrigins } from './browserPolicy.js';

export const googleEndpoints = Object.freeze({
  authorization: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  userInfo: 'https://openidconnect.googleapis.com/v1/userinfo'
});

export function googleConfiguration(env = process.env) {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: secret, BACKEND_URL: origin } = env;
  if (!clientId && !secret) return null;
  if (!clientId || !secret || !browserOrigins(env).has(origin)) {
    throw new Error('Google OAuth requires both credentials and a BACKEND_URL matching a trusted browser origin.');
  }
  return { clientId, secret, origin, redirectUri: origin + '/api/auth/google/callback' };
}

export function googleAuthorizationUrl(config, state, verifier) {
  const url = new URL(googleEndpoints.authorization);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    scope: 'openid email profile',
    state,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    prompt: 'select_account'
  });
  return url.href;
}

export async function googleIdentity(config, code, verifier, transport = globalThis.fetch) {
  if (typeof code !== 'string' || !/^[!-~]{1,2048}$/.test(code) ||
      typeof verifier !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(verifier)) {
    throw new Error('Invalid Google exchange input.');
  }
  const request = (url, options) => transport(url, {
    ...options, redirect: 'error', signal: AbortSignal.timeout(8000)
  });
  const exchange = await request(googleEndpoints.token, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, code_verifier: verifier,
      client_id: config.clientId, client_secret: config.secret, redirect_uri: config.redirectUri
    })
  });
  if (!exchange.ok) throw new Error('Google token exchange failed.');
  const token = await exchange.json();
  if (typeof token?.token_type !== 'string' || token.token_type.toLowerCase() !== 'bearer' ||
      typeof token.access_token !== 'string' || !/^[A-Za-z0-9._~+/-]{1,4096}={0,2}$/.test(token.access_token)) {
    throw new Error('Google returned an invalid access credential.');
  }
  const result = await request(googleEndpoints.userInfo, {
    headers: { Authorization: 'Bearer ' + token.access_token }
  });
  if (!result.ok) throw new Error('Google identity lookup failed.');
  const profile = await result.json();
  if (typeof profile?.sub !== 'string' || !/^[A-Za-z0-9_-]{1,255}$/.test(profile.sub) ||
      profile.email_verified !== true || typeof profile.email !== 'string' ||
      profile.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email)) {
    throw new Error('Google returned an invalid identity.');
  }
  return {
    subject: profile.sub,
    email: profile.email.toLowerCase(),
    name: typeof profile.name === 'string' && profile.name.trim() ? profile.name.trim().slice(0, 150) : 'Google User'
  };
}
