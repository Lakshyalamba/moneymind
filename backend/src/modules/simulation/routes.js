import express from 'express';
import { handleRouteError } from '../../shared/errors/handler.js';
import { authenticateToken } from '../../shared/middleware/auth.js';
import { rateLimit } from '../../shared/middleware/rateLimit.js';
import { requireLedgerContext } from '../ledger/browserLedgerContext.js';
import { horizons, limits, simulationVersion } from './contract.js';
import { runSimulation } from './service.js';

const router = express.Router();
const ipQuota = rateLimit('simulation-ip', 30);
const ownerQuota = rateLimit('simulation-owner', 8, { owner: true });
let active = 0;

router.post('/', ipQuota, authenticateToken, requireLedgerContext, ownerQuota,
  express.json({ limit: limits.body, inflate: false }), async (req, res) => {
    if (Object.keys(req.query).length) return res.status(400).json({ code: 'INVALID_SIMULATION_INPUT', field: 'query' });
    if (active >= limits.concurrent) return res.status(503).set('Retry-After', '2').json({ code: 'SIMULATION_BUSY' });
    active++;
    try {
      return res.json(await runSimulation(req.user.userId, req.body, {
        timing: durations => res.set('Server-Timing', Object.entries(durations)
          .map(([key, value]) => key + ';dur=' + value.toFixed(1)).join(', '))
      }));
    } catch (error) {
      if (['P2024', 'P2028', '57014'].includes(error.code) || error.meta?.code === '57014') {
        return res.status(503).set('Retry-After', '2').json({ code: 'SIMULATION_TIMEOUT' });
      }
      return handleRouteError(res, error, 'Financial simulation');
    } finally { active--; }
  });

export const simulationPaths = Object.fromEntries(['/api', '/api/v1'].map(prefix => [prefix + '/simulations', { post: {
  summary: 'Compare read-only financial simulations in one currency',
  description: 'Uses one authorized current snapshot, or explicit hypothetical opening balance and daily cash flows. No financial records are written.',
  security: [{ browserSession: [] }, { bearerSession: [] }],
  parameters: ['X-MoneyMind-Session-Context', 'X-CSRF-Token'].map(name => ({ name, in: 'header',
    description: 'Required for authenticated browser sessions', schema: { type: 'string' } })),
  requestBody: { required: true, content: { 'application/json': { schema: {
    type: 'object', additionalProperties: false, required: ['currency', 'mode', 'scenarios'], properties: {
      currency: { type: 'string', enum: ['INR', 'USD', 'EUR', 'JPY'] },
      mode: { type: 'string', enum: ['account', 'assumptions'] }, version: { type: 'string', enum: [simulationVersion] },
      horizon: { type: 'string', enum: horizons }, asOf: { type: 'string', format: 'date' },
      reserves: { type: 'object' }, manual: { type: 'object' },
      continuation: { type: 'object', additionalProperties: false, required: ['dailyIncome', 'dailyExpense', 'excludesConfirmed'],
        description: 'Required for account horizons beyond 30 days. Confirmed dated flows are modelled separately.',
        properties: { dailyIncome: { type: 'string' }, dailyExpense: { type: 'string' },
          excludesConfirmed: { type: 'boolean', enum: [true] } } },
      scenarios: { type: 'array', minItems: 1, maxItems: limits.scenarios, items: {
        type: 'object', required: ['name', 'assumptions'], properties: { name: { type: 'string', maxLength: 60 },
          assumptions: { type: 'array', maxItems: limits.assumptions, items: { type: 'object' } } }
      } }
    }
  } } } },
  responses: Object.fromEntries([
    [200, 'Reconciled baseline and scenario paths, or structured unavailable state'], [400, 'Invalid input'],
    [401, 'Authentication required'], [403, 'Browser origin or CSRF rejected'], [404, 'Scoped schedule unavailable'],
    [409, 'Conflicting assumptions or changed browser context'], [413, 'Body too large'], [429, 'Shared request limit'],
    [503, 'Simulation capacity or deadline exceeded']
  ].map(([status, description]) => [status, { description }]))
} }]));

export default router;
