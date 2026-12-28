import express from 'express';
import { authenticateToken } from '../../shared/middleware/auth.js';
import { createIpRateLimiter } from '../../shared/middleware/rateLimit.js';
import { chatWithAI } from './aiController.js';

const router = express.Router();

export const aiRateLimiter = createIpRateLimiter({
  limit: 10, message: 'Too many requests. Please try again after a minute.'
});

router.post('/ai/chat', authenticateToken, aiRateLimiter, chatWithAI);

export default router;
