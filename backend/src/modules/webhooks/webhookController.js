import * as webhookService from './webhookService.js';
import { WebhookError } from './destination.js';

function safeFailure(res, error) {
  if (error instanceof WebhookError) return res.status(error.status).json({ error: error.code });
  console.error('webhook_subscription_operation_failed');
  return res.status(500).json({ error: 'Webhook operation unavailable' });
}

export const listWebhooks = async (req, res) => {
  try {
    res.json(await webhookService.listSubscriptions(req.user.userId));
  } catch (error) {
    return safeFailure(res, error);
  }
};

export const createWebhook = async (req, res) => {
  try {
    const created = await webhookService.createSubscription(req.user.userId, req.body ?? {});
    res.set('Cache-Control', 'no-store').status(201).json(created);
  } catch (error) {
    return safeFailure(res, error);
  }
};

export const updateWebhook = async (req, res) => {
  try {
    const updated = await webhookService.updateSubscription(req.params.id, req.user.userId, req.body ?? {});
    if (!updated) return res.status(404).json({ error: 'Webhook subscription not found' });
    res.json(updated);
  } catch (error) {
    return safeFailure(res, error);
  }
};

export const rotateWebhook = async (req, res) => {
  try {
    const rotated = await webhookService.rotateSubscription(req.params.id, req.user.userId);
    if (!rotated) return res.status(404).json({ error: 'Webhook subscription not found' });
    res.set('Cache-Control', 'no-store').json(rotated);
  } catch (error) {
    return safeFailure(res, error);
  }
};

export const deleteWebhook = async (req, res) => {
  try {
    const deleted = await webhookService.deleteSubscription(req.params.id, req.user.userId);
    if (!deleted) return res.status(404).json({ error: 'Webhook subscription not found' });
    res.json({ message: 'Webhook subscription deleted successfully' });
  } catch (error) {
    return safeFailure(res, error);
  }
};
