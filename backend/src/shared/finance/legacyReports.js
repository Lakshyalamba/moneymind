import { Prisma } from '@prisma/client';
import { excludeVoidedTransactions } from '../../modules/transactions/transactionContract.js';
import { FinancialError } from './financialError.js';

export const completeINRReport = Object.freeze({ currency: 'INR', complete: true, excludedCount: 0 });

export function readLegacyINR(prisma, userId, read) {
  return prisma.$transaction(async db => {
    const [incompatible] = await db.$queryRaw`
      SELECT 1 FROM "Transaction" t WHERE t."userId" = ${userId}
        AND t.currency IS DISTINCT FROM 'INR'::"TransactionCurrency"
        AND NOT EXISTS (SELECT 1 FROM "LedgerEvent" posting
          JOIN "LedgerEvent" reversal ON reversal."reversesId" = posting.id
          WHERE posting."transactionId" = t.id AND posting."userId" = t."userId")
      LIMIT 1
    `;
    if (incompatible) {
      const [unresolvedCount, otherCurrencyCount] = await Promise.all([
        db.transaction.count({ where: { userId, ...excludeVoidedTransactions, currency: null } }),
        db.transaction.count({ where: { userId, ...excludeVoidedTransactions, currency: { notIn: ['INR'] } } })
      ]);
      throw new FinancialError(
        'This INR-only report is unavailable while transactions are unreconciled or include another currency.',
        { status: 409, code: 'FINANCIAL_REPORT_UNSUPPORTED',
          reporting: { currency: 'INR', complete: false, excludedCount: unresolvedCount + otherCurrencyCount,
            unresolvedCount, otherCurrencyCount } }
      );
    }
    return read(db);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}
