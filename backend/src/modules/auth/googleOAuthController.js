import { readAccessToken } from './accessToken.js';
import { browserCredentials, cookieOptions } from './browserPolicy.js';
import { googleAuthorizationUrl, googleConfiguration, googleIdentity } from './googleProvider.js';
import * as google from './googleOAuthService.js';
import { setTokenCookies } from './sessionService.js';

const bindingCookie = () => process.env.NODE_ENV === 'production' ? '__Host-mm_google' : 'mm_google';

export function createGoogleOAuth() {
  const config = googleConfiguration();

  async function start(req, res, purpose) {
    if (!config) return res.status(501).json({ error: 'Google authentication is unavailable' });
    if (req.body?.returnTo !== undefined || req.query.returnTo !== undefined) {
      return res.status(400).json({ error: 'Custom return destinations are not supported' });
    }
    try {
      let sessionId = null;
      if (purpose === 'LINK') {
        if (!browserCredentials(req).access || !await google.verifyLinkPassword(req.user.userId, req.body?.password)) {
          return res.status(403).json({ error: 'Confirm your current MoneyMind password to link Google' });
        }
        sessionId = req.user.sessionId;
      }
      const { state, browser } = await google.startGoogleTransaction(purpose, sessionId);
      const url = googleAuthorizationUrl(config, state, google.googleVerifier(state, browser));
      res.cookie(bindingCookie(), browser, { ...cookieOptions(), maxAge: google.googleTransactionLifetime });
      return res.json({ authorizationUrl: url });
    } catch {
      return res.status(503).json({ error: 'Google authentication is temporarily unavailable' });
    }
  }

  return {
    signIn: (req, res) => start(req, res, 'SIGN_IN'),
    link: (req, res) => start(req, res, 'LINK'),
    async callback(req, res) {
      res.set('Referrer-Policy', 'no-referrer');
      if (!config) return res.status(501).json({ error: 'Google authentication is unavailable' });
      let failure = '/login?google=failed';
      try {
        const browser = req.cookies?.[bindingCookie()];
        const { state, code, error, iss, returnTo } = req.query;
        const transaction = await google.consumeGoogleTransaction(state, browser);
        if (!transaction) return res.redirect(303, config.origin + failure);
        const linking = transaction.purpose === 'LINK';
        if (linking) failure = '/profile?google=failed';
        if (returnTo !== undefined || error !== undefined ||
            (iss !== undefined && iss !== 'https://accounts.google.com')) {
          return res.redirect(303, config.origin + failure);
        }
        const current = linking ? readAccessToken(browserCredentials(req).access) : null;
        if (linking && (!current || current.sessionId !== transaction.sessionId)) {
          return res.redirect(303, config.origin + failure);
        }
        const identity = await googleIdentity(config, code, google.googleVerifier(state, browser));
        if (linking) {
          if (!await google.linkGoogleIdentity(identity, current.userId, current.sessionId, transaction.expiresAt)) {
            return res.redirect(303, config.origin + failure);
          }
          return res.redirect(303, config.origin + '/profile?google=linked');
        }
        const credentials = await google.signInWithGoogle(identity);
        if (!credentials) return res.redirect(303, config.origin + failure);
        setTokenCookies(res, credentials, { newSession: true });
        return res.redirect(303, config.origin + '/dashboard?session=established');
      } catch {
        // Do not log URLs, callback parameters, provider errors, or credentials.
        return res.redirect(303, config.origin + failure);
      }
    }
  };
}
