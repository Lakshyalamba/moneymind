import { Prisma } from '@prisma/client';
import { FinancialError } from './financialError.js';

export function readLegacyINR(prisma, userId, read) {
  return prisma.$transaction(async db => {
    const incompatible = await db.transaction.findFirst({
      where: { userId, OR: [{ currency: null }, { currency: { not: 'INR' } }] },
      select: { id: true }
    });
    if (incompatible) throw new FinancialError(
      'This INR-only estimate is unavailable while transactions are unreconciled or include another currency.',
      { status: 409, code: 'FINANCIAL_REPORT_UNSUPPORTED' }
    );
    return read(db);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}
