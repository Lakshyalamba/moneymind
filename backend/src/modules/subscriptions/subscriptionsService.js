import { conflict } from '../ledger/ledgerContract.js';
import { ledgerDb } from '../ledger/postingService.js';
import { transactionId } from '../transactions/transactionContract.js';

// Retained for legacy service consumers. Evidence can only be adopted into a verified schedule.
async function prohibitLegacyChanges(value, userId) {
  const row = await ledgerDb.recurringTransaction.findFirst({
    where: { id: transactionId(value), userId }, select: { id: true }
  });
  if (!row) return null;
  throw conflict('Original recurring records are preserved. Resolve the record into a new schedule.', 'LEGACY_RECURRING_READ_ONLY');
}
export const updateRecurring = prohibitLegacyChanges;
export const deleteRecurring = prohibitLegacyChanges;
