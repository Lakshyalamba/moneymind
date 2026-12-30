import { financialMutationQuota } from '../../shared/middleware/rateLimit.js';
import express from 'express';
import { authenticateToken } from '../../shared/middleware/auth.js';
import { requireLedgerContext } from '../ledger/browserLedgerContext.js';
import { listLegacy, listSchedules, occurrenceHistory, scheduleDetail, subscriptionTotals, upcoming } from '../recurrence/reads.js';
import { createSchedule, changeStatus, editSchedule, resolveLegacy } from '../recurrence/scheduleService.js';
import { processDue } from '../recurrence/processor.js';
import { recurringEndpoint } from './subscriptionsController.js';

const router = express.Router();
const route = (action, status) => [authenticateToken, requireLedgerContext, (req, res, next) =>
  req.method === 'GET' ? next() : financialMutationQuota(req, res, next), recurringEndpoint(action, status)];

router.get('/recurring', ...route((user, req) => listSchedules(user, req.query)));
router.get('/recurring/legacy', ...route((user, req) => listLegacy(user, req.query)));
router.get('/recurring/upcoming', ...route((user, req) => upcoming(user, req.query)));
router.get('/recurring/subscription-totals', ...route((user, req) => subscriptionTotals(user, req.query)));
router.post('/recurring/legacy/:id/resolve', ...route((user, req, key) => resolveLegacy(user, req.params.id, req.body, key), 201));
router.post('/recurring/process', ...route((user, req, key) => processDue(user, req.body, key)));
router.post('/recurring', ...route((user, req, key) => createSchedule(user, req.body, key), 201));
router.get('/recurring/:id', ...route((user, req) => scheduleDetail(user, req.params.id, req.query)));
router.get('/recurring/:id/occurrences', ...route((user, req) => occurrenceHistory(user, req.params.id, req.query)));
router.put('/recurring/:id', ...route((user, req, key) => editSchedule(user, req.params.id, req.body, key)));
for (const action of ['pause', 'resume', 'end']) {
  router.post('/recurring/:id/' + action, ...route((user, req, key) => changeStatus(user, req.params.id, action, req.body, key)));
}

export default router;
