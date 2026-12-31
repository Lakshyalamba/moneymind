import { rateLimit } from '../../shared/middleware/rateLimit.js';
import express from 'express';
import { authenticateToken } from '../../shared/middleware/auth.js';
import * as webhookController from './webhookController.js';

const router = express.Router();
const ownerQuota = rateLimit('webhook-owner', 30, { owner: true });

router.get('/webhooks', authenticateToken, ownerQuota, webhookController.listWebhooks);
router.post('/webhooks', authenticateToken, ownerQuota, webhookController.createWebhook);
router.post('/webhooks/:id/rotate', authenticateToken, ownerQuota, webhookController.rotateWebhook);
router.put('/webhooks/:id', authenticateToken, ownerQuota, webhookController.updateWebhook);
router.delete('/webhooks/:id', authenticateToken, ownerQuota, webhookController.deleteWebhook);

export default router;
