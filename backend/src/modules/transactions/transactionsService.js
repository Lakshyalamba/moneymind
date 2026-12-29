import { serializeAmount } from '../../shared/finance/money.js';
import { Prisma, PrismaClient } from '@prisma/client';
import categorizationEngine, { GLOBAL_CATEGORIES } from './categorization/CategorizationEngine.js';
import adapterRegistry from './adapters/AdapterRegistry.js';
import { dispatchEvent } from '../webhooks/webhookService.js';

import { FinancialError } from '../../shared/finance/financialError.js';
import { excludeVoidedTransactions, postingFields, serializeTransaction, transactionData, transactionId } from './transactionContract.js';
import { postTransaction } from '../ledger/postingService.js';
import { confirmLegacyCurrency, summarizeTransactions } from './transactionReports.js';

const prisma = new PrismaClient();

export const transactionSummary = (userId, query) => summarizeTransactions(prisma, userId, query);
export const reconcileCurrency = (id, userId, body) => confirmLegacyCurrency(prisma, id, userId, body);

export { GLOBAL_CATEGORIES };

export const getMerchantKeyword = (note) => {
  if (!note) return null;
  const clean = note.trim().split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9]/g, '');
  return clean.length > 2 ? clean : null;
};

export const runLayeredCategorization = async (userId, note) => {
  const result = await categorizationEngine.categorize(userId, note);
  return result.category;
};

export const learnPersonalizedRule = async (userId, note, category) => {
  const keyword = getMerchantKeyword(note);
  if (!keyword || !GLOBAL_CATEGORIES.includes(category)) return;

  try {
    await prisma.categoryRule.upsert({
      where: {
        userId_pattern: {
          userId,
          pattern: keyword
        }
      },
      update: { category },
      create: { userId, pattern: keyword, category }
    });
  } catch (err) {
    console.error('Error learning user rule:', err.message);
  }
};

export const detectSpendingAnomaly = async (userId, category, amount, currency, excludeId) => {
  try {
    const history = await prisma.transaction.findMany({
      where: { userId, ...excludeVoidedTransactions, category, currency, kind: 'expense', id: excludeId ? { not: excludeId } : undefined },
      take: 30,
      orderBy: { financialDate: 'desc' }
    });

    if (history.length < 3) {
      return { isAnomaly: false, anomalyReason: null };
    }

    // This heuristic is an approximate signal within one denomination, never a reported balance.
    const amounts = history.map(t => t.amount.toNumber());
    const count = amounts.length;
    const mean = amounts.reduce((sum, val) => sum + val, 0) / count;
    const variance = amounts.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) / count;
    const stdDev = Math.sqrt(variance);

    const z = stdDev > 0 ? (amount - mean) / stdDev : 0;
    const threshold = 2.5;

    if (z >= threshold) {
      const multiplier = (amount / mean).toFixed(1);
      return {
        isAnomaly: true,
        anomalyReason: `Unusual spending compared with your historical spending. This transaction is approximately ${multiplier}x your usual spending for this category.`
      };
    }
  } catch (err) {
    console.error('Error calculating anomaly:', err.message);
  }

  return { isAnomaly: false, anomalyReason: null };
};

export const fetchTransactions = async (userId, queryParams) => {
  const { search = '', filter = 'all', sortBy = 'date', sortOrder = 'desc', page = '1', limit = '7', review, unassigned } = queryParams;
  const pageNumber = transactionId(page);
  const pageSize = transactionId(limit);
  if (pageSize > 100 || pageNumber > 10_000 || typeof search !== 'string' || search.length > 200 ||
      !['all', 'income', 'expense'].includes(filter) || !['date', 'amount', 'createdAt'].includes(sortBy) ||
      !['asc', 'desc'].includes(sortOrder) || (review !== undefined && review !== 'true') || (unassigned !== undefined && unassigned !== 'true')) {
    throw new FinancialError('Invalid transaction list filters');
  }
  const where = {
    userId, ...(unassigned && { accountPosting: { is: null } }), ...(review && { currency: null }), ...(filter !== 'all' && { kind: filter }),
    ...(search && { OR: [
      { category: { contains: search, mode: 'insensitive' } },
      { note: { contains: search, mode: 'insensitive' } }
    ] })
  };
  const [totalCount, transactions] = await prisma.$transaction([
    prisma.transaction.count({ where }),
    prisma.transaction.findMany({
      where, include: { accountPosting: postingFields }, orderBy: [{ [sortBy]: sortOrder }, { id: sortOrder }],
      skip: (pageNumber - 1) * pageSize, take: pageSize
    })
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  return { transactions: transactions.map(serializeTransaction), totalCount,
    totalPages: Math.ceil(totalCount / pageSize), currentPage: pageNumber };
};

export const findTransactionById = async (id, userId) => {
  const row = await prisma.transaction.findUnique({ where: { id: transactionId(id), userId }, include: { accountPosting: postingFields } });
  return row ? serializeTransaction(row) : null;
};

export const createTransaction = async (userId, input, requestKey) => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new FinancialError('Use a transaction object');
  const { accountId, ...details } = input;
  const data = transactionData(details);
  const fingerprint = [serializeAmount(data.amount, data.currency), data.currency, data.type, data.date, data.category, data.note];
  if (!details.category || data.category === 'Other') data.category = await runLayeredCategorization(userId, data.note);
  // Category rules can outlive their original inputs. Validate the final category too.
  data.category = transactionData({ ...details, category: data.category }).category;
  const anomaly = data.type === 'expense'
    ? await detectSpendingAnomaly(userId, data.category, data.amount.toNumber(), data.currency)
    : {};
  const { result, replayed } = await postTransaction(prisma, userId, accountId, requestKey, fingerprint, { ...data, ...anomaly });
  if (!replayed) {
    if (details.category && details.category !== 'Other' && data.note) {
      await learnPersonalizedRule(userId, data.note, data.category);
    }
    void dispatchEvent(userId, 'transaction.created', { id: result.id });
  }
  return result;
};

async function editable(tx, where) {
  await tx.$queryRaw`SELECT "id" FROM "Transaction" WHERE "id" = ${where.id} AND "userId" = ${where.userId} FOR UPDATE`;
  const row = await tx.transaction.findUnique({ where, include: { accountPosting: postingFields } });
  if (!row) return null;
  if (row.accountPosting) throw new FinancialError('Reverse the account posting before recording a correction', {
    code: 'POSTED_TRANSACTION_READ_ONLY', status: 409
  });
  protectLegacy(row);
  return row;
}

function protectLegacy(row) {
  if (row.legacy) throw new FinancialError('Original legacy transaction records are preserved',
    { code: 'LEGACY_TRANSACTION_READ_ONLY', status: 409 });
}

export const updateTransaction = async (id, userId, input) => {
  const where = { id: transactionId(id), userId };
  const existing = await prisma.transaction.findUnique({ where });
  if (!existing) return null;
  protectLegacy(existing);
  const data = transactionData(input, existing);
  const changed = !existing.amount.eq(data.amount) || data.type !== existing.type || data.category !== existing.category;
  const anomaly = changed ? data.type === 'expense'
    ? await detectSpendingAnomaly(userId, data.category, data.amount.toNumber(), data.currency, existing.id)
    : { isAnomaly: false, anomalyReason: null } : {};
  const row = await prisma.$transaction(async tx => {
    if (!await editable(tx, where)) return null;
    const result = await tx.transaction.updateMany({
      where: { ...where, updatedAt: existing.updatedAt }, data: { ...data, ...anomaly }
    });
    if (!result.count) throw new FinancialError('The transaction changed; reload and retry',
      { code: 'TRANSACTION_CONFLICT', status: 409 });
    return tx.transaction.findUnique({ where });
  });
  if (!row) return null;
  if (input.category && input.category !== 'Other' && data.note) {
    await learnPersonalizedRule(userId, data.note, data.category);
  }
  void dispatchEvent(userId, 'transaction.updated', { id: row.id });
  return serializeTransaction(row);
};

export const deleteTransaction = async (id, userId) => {
  const where = { id: transactionId(id), userId };
  const row = await prisma.$transaction(async tx => {
    const current = await editable(tx, where);
    if (!current) return null;
    await tx.transaction.delete({ where });
    return current;
  });
  if (!row) return null;
  void dispatchEvent(userId, 'transaction.deleted', { id: row.id });
  return row;
};

export const exportTransactionsData = async (userId, format) => {
  const exporter = adapterRegistry.getExporter(format);
  if (!exporter) {
    throw new FinancialError('Use csv or json export', { field: 'format' });
  }

  const transactions = await prisma.transaction.findMany({
    where: { userId },
    include: { accountPosting: postingFields },
    orderBy: { date: 'desc' }
  });

  return exporter.export(transactions.map(serializeTransaction));
};

export const previewImportData = async (_userId, format, fileContent) => {
  const importer = adapterRegistry.getImporter(format);
  if (!importer || typeof fileContent !== 'string' || Buffer.byteLength(fileContent) > 5 * 1024 * 1024 || !fileContent.trim()) {
    throw new FinancialError('Use a nonempty CSV or JSON file');
  }
  let parsed;
  try { parsed = importer.parse(fileContent); }
  catch { throw new FinancialError('The file does not match the supported import format'); }
  const transactions = [];
  const errors = [];
  parsed.forEach((row, index) => {
    try {
      const { currency, date, type, category, note, amount } = transactionData(row);
      transactions.push({ currency, date, type, category, note, amount: serializeAmount(amount, currency) });
    } catch (error) {
      if (!(error instanceof FinancialError)) throw error;
      errors.push({ row: index + 1, field: error.field, error: error.message });
    }
  });
  return { totalRows: parsed.length, validRows: transactions.length, transactions, errors };
};

export const confirmImportTransactions = async () => {
  throw new FinancialError('Bulk posting is unavailable until verified import and idempotency are supported',
    { code: 'IMPORT_POSTING_UNAVAILABLE', status: 409 });
};
