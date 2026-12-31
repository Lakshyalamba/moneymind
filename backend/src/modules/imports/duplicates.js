import { Prisma } from '@prisma/client';
import { digest } from './source.js';

const compareText = value => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

function classification(data, candidate) {
  return compareText(data.note) && compareText(data.note) === compareText(candidate.note ?? '')
    ? 'STRONG' : 'POSSIBLE';
}

export const blocksSelection = candidates => candidates.some(candidate => candidate.classification === 'PREVIOUSLY_IMPORTED' ||
  candidate.classification === 'REFERENCE_CONFLICT');
export const evidenceDigest = row => digest(JSON.stringify([row.data && Object.entries(row.data).sort(), row.sourceIdentity,
  row.candidates.map(candidate => [candidate.classification, candidate.rowId, candidate.transactionId, candidate.origin, candidate.reversed, candidate.sharedReference])]));

export async function duplicateEvidence(tx, userId, rows) {
  const valid = rows.filter(row => row.data);
  if (!valid.length) return;
  const terms = Prisma.join(valid.map(({ id, data, sourceIdentity }) =>
    Prisma.sql`(${id}::uuid, ${data.accountId}::uuid, ${data.currency}::"TransactionCurrency",
      ${data.date}::date, ${data.amount}::numeric, ${data.type}::"TransactionKind", ${sourceIdentity}::text)`));
  const matches = await tx.$queryRaw`
    WITH input("rowId", "accountId", currency, day, amount, kind, identity) AS (VALUES ${terms})
    SELECT i."rowId", match.*
    FROM input i JOIN LATERAL (
      SELECT t.id, t.note, FALSE AS reliable, FALSE AS conflict, FALSE AS reversed,
        CASE WHEN imported."transactionId" IS NOT NULL THEN 'IMPORT'
             WHEN recurring."transactionId" IS NOT NULL THEN 'RECURRING' ELSE 'MANUAL' END AS origin
      FROM "LedgerEvent" event JOIN "Transaction" t ON t.id = event."transactionId" AND t."userId" = event."userId"
      LEFT JOIN "ImportedRecord" imported ON imported."transactionId" = t.id AND imported."userId" = t."userId"
      LEFT JOIN "RecurringOccurrence" recurring ON recurring."transactionId" = t.id AND recurring."userId" = t."userId"
      WHERE event."userId" = ${userId} AND event."accountId" = i."accountId"
        AND event."financialDate" = i.day AND event.currency = i.currency AND event.amount = i.amount
        AND t.kind = i.kind AND (i.identity IS NULL OR imported."sourceIdentity" IS DISTINCT FROM i.identity)
        AND NOT EXISTS (SELECT 1 FROM "LedgerEvent" reversal WHERE reversal."reversesId" = event.id)
      ORDER BY t.id DESC LIMIT 6
    ) match ON TRUE
    UNION ALL
    SELECT i."rowId", t.id, t.note, TRUE AS reliable,
      (t."financialDate", t.amount, t.kind, t.currency) IS DISTINCT FROM (i.day, i.amount, i.kind, i.currency) AS conflict,
      EXISTS (SELECT 1 FROM "LedgerEvent" reversal JOIN "LedgerEvent" original ON original.id = reversal."reversesId"
        WHERE original."transactionId" = t.id) AS reversed, 'IMPORT' AS origin
    FROM input i JOIN "ImportedRecord" imported ON imported."userId" = ${userId}
      AND imported."accountId" = i."accountId" AND imported."sourceIdentity" = i.identity
    JOIN "Transaction" t ON t.id = imported."transactionId" AND t."userId" = imported."userId"
    ORDER BY 1, 4 DESC, 2 DESC
  `;
  const indexed = new Map(valid.map(row => [row.id, row]));
  for (const match of matches) {
    const row = indexed.get(match.rowId);
    row.candidates.push({
      classification: match.reliable ? (match.conflict ? 'REFERENCE_CONFLICT' : 'PREVIOUSLY_IMPORTED') : classification(row.data, match),
      transactionId: match.id, origin: match.origin, reversed: match.reversed
    });
  }
  for (const row of valid) {
    for (const candidate of valid) {
      if (candidate.id === row.id || candidate.data.accountId !== row.data.accountId) continue;
      const equivalent = ['date', 'amount', 'type', 'currency'].every(field => row.data[field] === candidate.data[field]);
      const sameReference = row.sourceIdentity && row.sourceIdentity === candidate.sourceIdentity;
      if (!sameReference && !equivalent) continue;
      row.candidates.push({
        classification: sameReference ? (equivalent ? 'STRONG' : 'REFERENCE_CONFLICT') : classification(row.data, candidate.data),
        rowId: candidate.id, origin: 'BATCH', ...(sameReference && { sharedReference: true })
      });
    }
  }
}
