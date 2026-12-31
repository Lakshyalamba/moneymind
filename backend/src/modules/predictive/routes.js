import express from 'express';
import { handleRouteError } from '../../shared/errors/handler.js';
import { authenticateToken } from '../../shared/middleware/auth.js';
import { rateLimit } from '../../shared/middleware/rateLimit.js';
import { requireLedgerContext } from '../ledger/browserLedgerContext.js';
import { getPredictiveIntelligence } from './service.js';

const router = express.Router();
const ipQuota = rateLimit('predictive-ip', 30);
const ownerQuota = rateLimit('predictive-owner', 8, { owner: true });
let active = 0;

router.get('/predictive', ipQuota, authenticateToken, requireLedgerContext, ownerQuota, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (active >= 4) return res.status(503).set('Retry-After', '2').json({ code: 'PREDICTIVE_BUSY' });
  active++;
  try {
    return res.json(await getPredictiveIntelligence(req.user.userId, req.query, {
      timing: durations => res.set('Server-Timing', Object.entries(durations)
        .map(([name, duration]) => name + ';dur=' + duration.toFixed(1)).join(', '))
    }));
  } catch (error) {
    if (error.code === 'P2028' || error.meta?.code === '57014') {
      return res.status(503).set('Retry-After', '2').json({ code: 'PREDICTIVE_TIMEOUT' });
    }
    return handleRouteError(res, error, 'Predictive intelligence');
  } finally { active--; }
});

const responses = Object.fromEntries([
  [200, 'Current owner forecast, source quality and version, or a structured unavailable state'],
  [400, 'Invalid query input'], [401, 'Authentication required'], [403, 'Browser request rejected'],
  [409, 'Browser session context changed'], [429, 'Shared request limit'], [503, 'Prediction capacity or deadline exceeded']
].map(([status, description]) => [status, { description }]));

responses[200].content = { 'application/json': { schema: {
  type: 'object', required: ['version', 'status', 'currency', 'horizon', 'asOf', 'generatedAt', 'window'],
  properties: {
    version: { type: 'string', enum: ['predictive-v1'] },
    status: { type: 'string', enum: ['ready', 'insufficient_data', 'unavailable'] },
    currency: { type: 'string', enum: ['INR', 'USD', 'EUR', 'JPY'] },
    horizon: { type: 'string', enum: ['7d', '30d', 'next-month'] },
    asOf: { type: 'string', format: 'date' },
    generatedAt: { type: 'string', format: 'date-time' },
    dataCutoffAt: { type: 'string', format: 'date-time' },
    window: { type: 'object', properties: { start: { type: 'string', format: 'date' }, end: { type: 'string', format: 'date' } } },
    ...Object.fromEntries(['source', 'history', 'expense', 'cash', 'obligations', 'anomalies']
      .map(name => [name, { type: 'object' }])),
    limitations: { type: 'array', items: { type: 'string' } },
    reason: { type: 'string' }
  }
} } };

export const predictivePaths = Object.fromEntries(['/api', '/api/v1'].map(prefix => [prefix + '/predictive', { get: {
  summary: 'Read owner-scoped predictive intelligence from the current UTC financial snapshot',
  security: [{ browserSession: [] }, { bearerSession: [] }],
  parameters: [
    { name: 'currency', in: 'query', schema: { type: 'string', enum: ['INR', 'USD', 'EUR', 'JPY'], default: 'INR' } },
    { name: 'horizon', in: 'query', schema: { type: 'string', enum: ['7d', '30d', 'next-month'], default: '30d' } },
    { name: 'asOf', in: 'query', schema: { type: 'string', format: 'date' }, description: 'Defaults to the current UTC date' },
    { name: 'X-MoneyMind-Session-Context', in: 'header', schema: { type: 'string' } }
  ],
  responses
} }]));

export default router;
