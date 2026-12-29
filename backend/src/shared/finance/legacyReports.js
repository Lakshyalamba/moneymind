import { Prisma } from '@prisma/client';
import { excludeVoidedTransactions } from '../../modules/transactions/transactionContract.js';
import { FinancialError } from './financialError.js';

export const completeINRReport = Object.freeze({ currency: 'INR', complete: true, excludedCount: 0 });

export function readLegacyINR(prisma, userId, read) {
  return prisma.$transaction(async db => {
    const incompatible = await db.transaction.findFirst({
      where: { userId, ...excludeVoidedTransactions, OR: [{ currency: null }, { currency: { not: 'INR' } }] },
      select: { id: true }
    });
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
