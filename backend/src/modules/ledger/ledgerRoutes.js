import { financialMutationQuota } from '../../shared/middleware/rateLimit.js';
import express from 'express';
import { authenticateToken } from '../../shared/middleware/auth.js';
import { requireLedgerContext } from './browserLedgerContext.js';
import { handleRouteError } from '../../shared/errors/handler.js';
import { getAccount, getActivity, getBalance, listAccounts, listTransfers } from './ledgerReads.js';
import { assignTransaction, correctOpening, createAccount, createTransfer, reverseEvent, updateAccount } from './postingService.js';

const router = express.Router();
const endpoint = (handler, status = 200) => [
  authenticateToken, requireLedgerContext, (req, res, next) =>
    req.method === 'GET' ? next() : financialMutationQuota(req, res, next), async (req, res) => {
    try {
      const result = await handler(req.user.userId, req, req.get('Idempotency-Key'));
      return res.status(status).json(result);
    } catch (error) {
      return handleRouteError(res, error, 'Ledger operation');
    }
  }
];

router.get('/accounts', ...endpoint((user, req) => listAccounts(user, req.query)));
router.post('/accounts', ...endpoint((user, req, key) => createAccount(user, req.body, key), 201));
router.get('/accounts/:id', ...endpoint((user, req) => getAccount(user, req.params.id, req.query)));
router.patch('/accounts/:id', ...endpoint((user, req) => updateAccount(user, req.params.id, req.body)));
router.get('/accounts/:id/balance', ...endpoint((user, req) => getBalance(user, req.params.id, req.query)));
router.get('/accounts/:id/activity', ...endpoint((user, req) => getActivity(user, req.params.id, req.query)));
router.post('/accounts/:id/opening-corrections', ...endpoint((user, req, key) => correctOpening(user, req.params.id, req.body, key), 201));
router.get('/transfers', ...endpoint((user, req) => listTransfers(user, req.query)));
router.post('/transfers', ...endpoint((user, req, key) => createTransfer(user, req.body, key), 201));
router.post('/transfers/:id/reverse', ...endpoint((user, req, key) => reverseEvent(user, req.params.id, req.body, key, true), 201));
router.post('/account-postings/:id/reverse', ...endpoint((user, req, key) => reverseEvent(user, req.params.id, req.body, key, false), 201));
router.post('/transactions/:id/assignment', ...endpoint((user, req, key) => assignTransaction(user, req.params.id, req.body, key)));

export default router;
