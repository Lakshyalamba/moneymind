import express from 'express';
import { authenticateToken } from '../../shared/middleware/auth.js';
import { rateLimit } from '../../shared/middleware/rateLimit.js';
import { operationLog } from '../../shared/operations/telemetry.js';
import { handleRouteError } from '../../shared/errors/handler.js';
import { requireLedgerContext } from '../ledger/browserLedgerContext.js';
import * as imports from './importService.js';
import { importError } from './source.js';
import { extractAndStage, formatInfo } from '../statements/extractionService.js';

const router = express.Router();
const batch = '/batches/:id';
const uploadBody = express.json({ limit: '68kb', inflate: false });
const reviewBody = express.json({ limit: '100kb', inflate: false });
const bindingBody = express.json({ limit: '2kb', inflate: false });
const importLimit = rateLimit('import-ip', 90, { message: 'Too many import requests. Try again shortly.' });
const stageIpLimit = rateLimit('import-stage-ip', 12);
const stageLimit = rateLimit('import-stage', 12, { owner: true, message: 'Too many statement uploads. Try again shortly.' });
const extractionLimit = rateLimit('import-extract', 6, { owner: true, message: 'Too many statement extractions. Try again shortly.' });
const extractionIpLimit = rateLimit('import-extract-ip', 6);
const extractionBody = express.json({ limit: 1064960, inflate: false });
const confirmationIpLimit = rateLimit('import-confirm-ip', 30);
const confirmationLimit = rateLimit('import-confirm', 30, { owner: true, message: 'Too many confirmation attempts. Try again shortly.' });

function handler(work, status = 200) {
  return async (req, res) => {
    try {
      const result = await work(req.user.userId, req);
      res.status(status).json(result);
    } catch (error) {
      handleRouteError(res, error, 'Statement import');
    }
  };
}

router.use((_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
}, importLimit, authenticateToken, requireLedgerContext);
router.get('/formats', handler(() => formatInfo()));
router.post('/extract', extractionIpLimit, extractionLimit, extractionBody, handler(async (owner, req) => {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  req.res.once('close', cancel);
  try { return await extractAndStage(owner, req.body, { signal: controller.signal }); }
  catch (error) {
    const categories = {
      PDF_ENGINE_UNAVAILABLE: 'unavailable', PDF_TIMEOUT: 'timeout', PDF_BUSY: 'capacity',
      PDF_CANCELLED: 'cancelled', STATEMENT_CANCELLED: 'cancelled',
      PDF_PAGE_LIMIT: 'limit', PDF_RESOURCE_LIMIT: 'limit', PDF_SIZE_LIMIT: 'limit',
      STATEMENT_SIZE_OR_ENCODING: 'limit', STATEMENT_LIMIT: 'limit',
      PDF_INVALID: 'invalid', STATEMENT_CSV_INVALID: 'invalid', STATEMENT_METADATA_CONFLICT: 'invalid',
      PDF_ACTIVE_CONTENT: 'unsupported', PDF_PASSWORD_REQUIRED: 'unsupported',
      PDF_LAYOUT_UNSUPPORTED: 'unsupported', PDF_SCANNED_UNSUPPORTED: 'unsupported',
      STATEMENT_LAYOUT_UNSUPPORTED: 'unsupported', STATEMENT_ADAPTER_AMBIGUOUS: 'unsupported'
    };
    const category = Object.hasOwn(categories, error?.code) ? categories[error.code] :
      Number.isInteger(error?.status) && error.status < 500 ? 'validation' : 'internal';
    operationLog('statement_extraction_failed', { requestId: req.res.locals.requestId, category });
    throw error;
  } finally { req.res.off('close', cancel); }
}, 201));
router.post('/preview', stageIpLimit, stageLimit, uploadBody, handler((owner, req) => imports.stageImport(owner, req.body), 201));
router.post('/batches', stageIpLimit, stageLimit, uploadBody, handler((owner, req) => imports.stageImport(owner, req.body), 201));
router.get('/batches', handler((owner, req) => imports.listImports(owner, req.query)));
router.get(batch, handler((owner, req) => imports.importDetails(owner, req.params.id)));
router.get(batch + '/rows', handler((owner, req) => imports.importRows(owner, req.params.id, req.query)));
router.post(batch + '/review', reviewBody, handler((owner, req) => imports.reviewImport(owner, req.params.id, req.body)));
router.post(batch + '/confirm', confirmationIpLimit, confirmationLimit, bindingBody, handler((owner, req) => imports.confirmImport(owner, req.params.id, req.body, req.get('Idempotency-Key'))));
router.get(batch + '/receipt', handler((owner, req) => imports.importReceipt(owner, req.params.id)));
router.post(batch + '/cancel', bindingBody, handler((owner, req) => imports.cancelImport(owner, req.params.id, req.body)));
router.delete(batch, handler(async (owner, req) => {
  const result = await imports.purgeImports(owner, req.params.id);
  if (!result.removed) throw importError('No removable staging was found', undefined, 'IMPORT_NOT_REMOVABLE', 404);
  return result;
}));
router.post('/confirm', confirmationIpLimit, confirmationLimit, bindingBody, handler((owner, req) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) throw importError('Supply a batch and approved preview');
  const { batchId, ...binding } = req.body;
  return imports.confirmImport(owner, batchId, binding, req.get('Idempotency-Key'));
}));

export default router;
