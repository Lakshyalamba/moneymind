import express from 'express';
import { authenticateToken } from '../../shared/middleware/auth.js';
import { rateLimit } from '../../shared/middleware/rateLimit.js';
import { handleRouteError } from '../../shared/errors/handler.js';
import { requireLedgerContext } from '../ledger/browserLedgerContext.js';
import { identifier, missing, object } from '../ledger/ledgerContract.js';
import { ledgerDb } from '../ledger/postingService.js';

const router = express.Router();
const processingStatusRateLimiter = rateLimit('job-status-ip', 60, { message: 'Too many processing status requests. Try again shortly.'
});

const ownerStatusQuota = rateLimit('job-status-owner', 60, { owner: true });

router.get('/processing/jobs', processingStatusRateLimiter, authenticateToken, requireLedgerContext, ownerStatusQuota, async (req, res) => {
  const userId = req.user.userId;
  res.set('Cache-Control', 'no-store');
  try {
    object(req.query, ['scheduleId']);
    const where = { userId };
    if (req.query.scheduleId !== undefined) {
      const id = identifier(req.query.scheduleId, 'scheduleId');
      const schedule = await ledgerDb.recurringSchedule.findUnique({
        where: { id_userId: { id, userId } }, select: { id: true }
      });
      if (!schedule) throw missing('Schedule');
      where.kind = 'RECURRENCE';
      where.payload = { path: ['scheduleId'], equals: id };
    }
    const rows = await ledgerDb.durableJob.findMany({
      where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 25,
      select: {
        id: true, kind: true, state: true, createdAt: true, finishedAt: true,
        availableAt: true, attempts: true, resultCount: true, failureCode: true
      }
    });
    return res.json({ items: rows.map(({ failureCode, availableAt, ...row }) => ({
      ...row, ...(row.state === 'RETRY' && { retryAt: availableAt }),
      ...(failureCode === 'account_archived' && { reason: 'account_archived' })
    })) });
  } catch (error) {
    return handleRouteError(res, error, 'Processing status');
  }
});

export default router;
