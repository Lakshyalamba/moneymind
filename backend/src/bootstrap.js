import './loadEnv.js';
import { getAccessSigningKey } from './modules/auth/accessToken.js';

import { webhookEncryptionKey } from './modules/webhooks/webhookSecrets.js';
import { validateHostedPortfolio } from './shared/config/hostedPortfolio.js';

validateHostedPortfolio();
if (process.env.NODE_ENV === 'production') {
  getAccessSigningKey();
  webhookEncryptionKey();
}

await import('./index.js');
