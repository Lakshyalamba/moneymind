import express from 'express';
import { authenticateToken } from '../../shared/middleware/auth.js';
import { rateLimit } from '../../shared/middleware/rateLimit.js';
import { chatWithAI } from './aiController.js';

const router = express.Router();

const preliminary = rateLimit('ai-ip', 40);
export const aiRateLimiter = rateLimit('ai-owner', 10, { owner: true });

router.post('/chat', preliminary, authenticateToken, aiRateLimiter,
  express.json({ limit: '16kb', inflate: false }), chatWithAI);

export default router;
