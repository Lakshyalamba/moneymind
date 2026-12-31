import express from 'express';
import { authenticateToken } from '../../shared/middleware/auth.js';
import { rateLimit } from '../../shared/middleware/rateLimit.js';
import { chatWithAI } from './aiController.js';
import { requireLedgerContext } from '../ledger/browserLedgerContext.js';
import { copilotTurn } from './copilot/controller.js';

const router = express.Router();

const preliminary = rateLimit('ai-ip', 40);
export const aiRateLimiter = rateLimit('ai-owner', 10, { owner: true });

router.post('/chat', preliminary, authenticateToken, requireLedgerContext, aiRateLimiter,
  express.json({ limit: '16kb', inflate: false }), chatWithAI);

router.post('/copilot', preliminary, authenticateToken, requireLedgerContext, aiRateLimiter,
  express.json({ limit: '12kb', inflate: false }), copilotTurn);

export default router;
