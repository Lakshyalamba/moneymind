import express from 'express';
import cookieParser from 'cookie-parser';
import routes from './routes.js';
import importRoutes from './modules/imports/importRoutes.js';
import { handleRouteError } from './shared/errors/handler.js';
import { createIpRateLimiter } from './shared/middleware/rateLimit.js';
import { createBrowserSecurity } from './shared/middleware/browserSecurity.js';

const app = express();
const PORT = process.env.PORT || 3333;

const browserSecurity = createBrowserSecurity();

// 1. Secure HTTP Headers Middleware
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Content-Security-Policy', "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  next();
});

const globalRateLimiter = createIpRateLimiter({
  limit: 200, message: 'Too many requests. Please try again later.'
});
app.use((req, res, next) => req.path === '/api/health' ? next() : globalRateLimiter(req, res, next));

app.use(browserSecurity.cors);

app.use(cookieParser());
app.use(['/api/v1/transactions/import', '/api/transactions/import'], browserSecurity.protect, importRoutes);

app.use(express.json());

app.use(['/api/v1', '/api'], browserSecurity.protect, routes);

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
  console.log(`Server running on port ${PORT}`);
});

server.on('error', (error) => {
  console.error('Server failed to start:', error);
  process.exit(1);
});
