import express from 'express';
import { authenticateToken } from '../../shared/middleware/auth.js';
import * as transactionsController from './transactionsController.js';

const router = express.Router();

router.get('/transactions', authenticateToken, transactionsController.listTransactions);
router.get('/transactions/summary', authenticateToken, transactionsController.summary);
router.post('/transactions/:id/reconcile', authenticateToken, transactionsController.reconcileCurrency);
router.get('/transactions/export', authenticateToken, transactionsController.exportTransactions);
router.post('/transactions/import/preview', authenticateToken, transactionsController.previewImport);
router.post('/transactions/import/confirm', authenticateToken, transactionsController.confirmImport);
router.post('/transactions', authenticateToken, transactionsController.createTransaction);
router.put('/transactions/:id', authenticateToken, transactionsController.updateTransaction);
router.delete('/transactions/:id', authenticateToken, transactionsController.deleteTransaction);

export default router;
