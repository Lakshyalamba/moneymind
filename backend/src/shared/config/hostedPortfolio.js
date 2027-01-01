import { validIngressKey } from '../security/portfolioIngressProtocol.js';

export const isNeonEndpoint = hostname =>
  /^ep-[a-z0-9-]+(?:\.[a-z0-9-]+)+\.neon\.tech$/.test(hostname ?? '');

export function hasStrictPortfolioTls(url) {
  return url.searchParams.getAll('sslmode').join(',') === 'require' &&
    url.searchParams.getAll('sslaccept').join(',') === 'strict' &&
    [...url.searchParams.keys()].every(key => key === 'sslmode' || key === 'sslaccept');
}

export const isHostedPortfolio = (env = process.env) =>
  env.MONEYMIND_HOSTED_PORTFOLIO === '1' && env.NODE_ENV === 'production';

export function validateHostedPortfolio(env = process.env) {
  if (env.MONEYMIND_HOSTED_PORTFOLIO === undefined) return;
  if (!isHostedPortfolio(env) || env.MONEYMIND_SKIP_ENV_FILE !== '1') {
    throw new Error('Hosted portfolio requires production mode and an explicit process environment.');
  }
  const key = env.MONEYMIND_PORTFOLIO_INGRESS_KEY;
  if (!validIngressKey(key) || [env.AUTH_ACCESS_TOKEN_KEY, env.WEBHOOK_ENCRYPTION_KEY]
    .some(other => other?.toLowerCase() === key.toLowerCase()) || env.MONEYMIND_TRUSTED_PROXY_CIDRS) {
    throw new Error('Hosted portfolio requires a separate ingress signing key and no proxy CIDR overrides.');
  }
  const disabledCredentials = [
    'GEMINI_API_KEY', 'MONEYMIND_COPILOT_GEMINI_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'
  ];
  const disabledFlags = [
    'MONEYMIND_COPILOT_LIVE', 'MONEYMIND_EXTERNAL_CATEGORIZATION',
    'MONEYMIND_WORKER_ENABLED', 'MONEYMIND_WORKER_WEBHOOKS'
  ];
  if (disabledCredentials.some(key => env[key]?.trim()) || disabledFlags.some(key => env[key] === '1') ||
      (env.MONEYMIND_COPILOT_PROVIDER && env.MONEYMIND_COPILOT_PROVIDER !== 'mock')) {
    throw new Error('Hosted portfolio permits only controlled providers and manual processing.');
  }

  const databaseError = 'Hosted portfolio requires the dedicated TLS database and restricted runtime login.';
  let database;
  try {
    database = new URL(env.DATABASE_URL);
  } catch {
    throw new Error(databaseError);
  }
  if (database.protocol !== 'postgresql:' || !isNeonEndpoint(database.hostname) ||
      (database.port && database.port !== '5432') || database.pathname !== '/moneymind_portfolio' ||
      database.username !== 'app_runtime' || !database.password || database.hash || !hasStrictPortfolioTls(database)) {
    throw new Error(databaseError);
  }
}

export function unavailableInPortfolio(_req, res) {
  return res.status(403).json({ code: 'PORTFOLIO_DISABLED', error: 'This feature is unavailable in the hosted portfolio.' });
}
