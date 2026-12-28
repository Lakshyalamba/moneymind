import './loadEnv.js';
import { getAccessSigningKey } from './modules/auth/accessToken.js';

import { webhookEncryptionKey } from './modules/webhooks/webhookSecrets.js';

if (process.env.NODE_ENV === 'production') {
  getAccessSigningKey();
  webhookEncryptionKey();
}

await import('./index.js');
