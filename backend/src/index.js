import express from 'express';
import cookieParser from 'cookie-parser';
import routes from './routes.js';
import simulationRoutes from './modules/simulation/routes.js';
import aiRoutes from './modules/ai/aiRoutes.js';
import { prisma } from './shared/database/client.js';
import importRoutes from './modules/imports/importRoutes.js';
import { handleRouteError } from './shared/errors/handler.js';
import { cleanupRateLimits, configureTrustedProxy, rateLimit } from './shared/middleware/rateLimit.js';
import { healthRoutes } from './shared/operations/health.js';
import { observeRequest, operationLog } from './shared/operations/telemetry.js';
import { createBrowserSecurity } from './shared/middleware/browserSecurity.js';

const app = express();
configureTrustedProxy(app);
const PORT = process.env.PORT || 3333;

const browserSecurity = createBrowserSecurity();
let draining = false;
app.use(observeRequest);

// 1. Secure HTTP Headers Middleware
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Content-Security-Policy', "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  next();
});

app.use(browserSecurity.cors);

app.use(['/api/v1/health', '/api/health'], healthRoutes(() => draining));
app.use((_req, res, next) => {
  if (draining) return res.status(503).json({ code: 'API_DRAINING' });
  return next();
});
app.use(rateLimit('http-ip', 200));

app.use(cookieParser());
app.use(['/api/v1/transactions/import', '/api/transactions/import'], browserSecurity.protect, importRoutes);
app.use(['/api/v1/ai', '/api/ai'], browserSecurity.protect, aiRoutes);
app.use(['/api/v1/simulations', '/api/simulations'], browserSecurity.protect, simulationRoutes);

const preliminary = express.Router();
preliminary.post('/login', rateLimit('login-ip', 30));
preliminary.post('/signup', rateLimit('signup-ip', 30));
preliminary.post('/auth/refresh-token', rateLimit('refresh-ip', 45));
preliminary.post('/auth/google', rateLimit('oauth-ip', 30));
preliminary.post('/auth/google/link', rateLimit('oauth-link-ip', 30));
preliminary.get('/auth/google/callback', rateLimit('oauth-callback-ip', 45));
app.use(['/api/v1', '/api'], preliminary, express.json(), browserSecurity.protect, routes);

// 3. Centralized Production Error Handler (Hides DB details, stack traces)
app.use((err, _req, res, next) => {
  if (res.headersSent) return next(new Error('Response failed after headers were sent'));
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
  if (err.type === 'encoding.unsupported' || err.type === 'charset.unsupported') {
    return res.status(415).json({ error: 'Unsupported request encoding' });
  }
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request body too large' });
  return handleRouteError(res, err);
});

const server = app.listen(PORT, () => {
  operationLog('api_started');
});

server.on('error', () => {
  operationLog('api_startup_failed');
  process.exit(1);
});

let cleaning;
const timer = setInterval(() => {
  if (cleaning) return;
  cleaning = cleanupRateLimits().catch(() => {
    operationLog('rate_limit_cleanup_failed');
  }).finally(() => { cleaning = undefined; });
}, 5000);
timer.unref();

function shutdown() {
  if (draining) return;
  draining = true;
  operationLog('api_draining');
  clearInterval(timer);
  const deadline = setTimeout(() => {
    operationLog('api_drain_timeout');
    process.exit(1);
  }, 10_000);
  deadline.unref();
  server.close(async () => {
    try {
      await cleaning;
      await prisma.$disconnect();
    } catch {
      operationLog('api_database_shutdown_failed');
      process.exitCode = 1;
    } finally {
      clearTimeout(deadline);
      operationLog('api_stopped');
    }
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
