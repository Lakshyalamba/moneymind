import { handleRouteError } from '../../shared/errors/handler.js';

export function recurringEndpoint(action, status = 200) {
  return async (req, res) => {
    try {
      return res.status(status).json(await action(req.user.userId, req, req.get('Idempotency-Key')));
    } catch (error) {
      return handleRouteError(res, error, 'Recurring operation');
    }
  };
}
