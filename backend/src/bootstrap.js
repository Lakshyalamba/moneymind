import './loadEnv.js';
import { getAccessSigningKey } from './modules/auth/accessToken.js';

if (process.env.NODE_ENV === 'production') getAccessSigningKey();

await import('./index.js');
