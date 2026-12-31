import { FinancialError } from '../finance/financialError.js';
import { Prisma } from '@prisma/client';

export const isDatabaseUnavailableError = (error) => (
  error instanceof Prisma.PrismaClientInitializationError ||
  error?.name === 'PrismaClientInitializationError' ||
  error?.message?.includes("Can't reach database server")
);

export const handleRouteError = (res, error, context = 'Request') => {
  if (error instanceof FinancialError) {
    return res.status(error.status).json({ error: error.message, code: error.code, field: error.field, reporting: error.reporting });
  }
  if (isDatabaseUnavailableError(error)) {
    console.error(`[moneymind-error] ${context}: database unavailable`);
    return res.status(503).json({
      error: 'Database unavailable. Start PostgreSQL and try again.'
    });
  }
  console.error(`[moneymind-error] ${context}: unexpected failure`);
  return res.status(500).json({ error: 'Internal server error' });
};
