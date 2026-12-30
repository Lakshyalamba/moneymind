import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { totalsByCurrency } from '../../shared/finance/money.js';
import { dispatchEvent } from '../webhooks/webhookService.js';
import { executeLedgerRequest, ledgerDb, lockAccounts, recordTransaction, writeLedger } from '../ledger/postingService.js';
import { identifier, key, object, pageOf, pagination, text } from '../ledger/ledgerContract.js';
import { transactionData } from '../transactions/transactionContract.js';
import { blocksSelection, duplicateEvidence, evidenceDigest } from './duplicates.js';
import { configuration, correction, normalize, reconcile } from './normalize.js';
import { digest, importError, limits, readSource } from './source.js';

const operation = 'import.confirm';
const activeDays = 7;
const maxRevisions = 40;
const failure = (message, code) => importError(message, undefined, code, 409);
const notFound = () => importError('Import batch was not found', undefined, 'IMPORT_NOT_FOUND', 404);
const stale = () => failure('The preview changed. Load the current revision', 'IMPORT_STALE_REVISION');

function batchView({ id, format, state, currentRevision, createdAt, expiresAt }) {
  return {
    id, format, revision: currentRevision, createdAt, expiresAt,
    state: state === 'STAGED' && expiresAt <= new Date() ? 'EXPIRED' : state
  };
}

async function batchOf(db, userId, value) {
  const id = identifier(value);
  const batch = await db.importBatch.findUnique({ where: { id_userId: { id, userId } } });
  if (!batch) throw notFound();
  return batch;
}

async function lockBatch(tx, userId, id) {
  const [batch] = await tx.$queryRaw`
    SELECT * FROM "ImportBatch" WHERE "id" = ${id}::uuid AND "userId" = ${userId} FOR UPDATE
  `;
  if (!batch) throw notFound();
  return batch;
}

function open(batch) {
  const { state } = batchView(batch);
  if (state !== 'STAGED') throw failure('The import batch is ' + state.toLowerCase(), 'IMPORT_' + state);
}

function binding(input) {
  if (!Number.isInteger(input.revision) || input.revision < 1 || input.revision > maxRevisions ||
      typeof input.digest !== 'string' || !/^[a-f0-9]{64}$/.test(input.digest)) throw importError('Supply the preview revision and digest');
  return { revision: input.revision, digest: input.digest };
}

async function revisionOf(db, batch, required) {
  if (required && batch.currentRevision !== required.revision) throw stale();
  const revision = await db.importRevision.findUniqueOrThrow({
    where: { batchId_userId_number: { batchId: batch.id, userId: batch.userId, number: batch.currentRevision } }
  });
  if (required && revision.digest !== required.digest) throw stale();
  return revision;
}

const totals = rows => totalsByCurrency(rows.map(({ data }) => ({
  amount: data.amount, currency: data.currency, kind: data.type, count: 1
})));

function previewView(batch, revision) {
  const { config, rows, reconciliation, repeatedFile, selectedTotals, extraction } = revision.snapshot;
  const selected = rows.filter(row => row.decision.action === 'SELECT');
  return {
    ...batchView(batch), digest: revision.digest, config, repeatedFile, reconciliation, selectedTotals,
    ...(extraction && { extraction }),
    summary: {
      records: rows.length,
      invalid: rows.filter(row => row.errors.length).length,
      candidates: rows.filter(row => row.candidates.length).length,
      previouslyImported: rows.filter(row => row.candidates.some(candidate => candidate.classification === 'PREVIOUSLY_IMPORTED')).length,
      excluded: rows.filter(row => row.decision.action === 'EXCLUDE').length,
      selected: selected.length,
      ready: selected.length > 0 && rows.every(row => row.decision.action !== 'PENDING')
    }
  };
}

async function accountMap(tx, userId, ids, lock = false) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  if (lock) return lockAccounts(tx, userId, unique);
  const accounts = await tx.financialAccount.findMany({ where: { id: { in: unique }, userId } });
  if (accounts.length !== unique.length) {
    throw importError('An account was not found', 'accountId', 'IMPORT_ACCOUNT_NOT_FOUND', 404);
  }
  return new Map(accounts.map(account => [account.id, account]));
}

async function normalizeRows(tx, userId, original, config, changes, lock = false) {
  const accounts = await accountMap(tx, userId, [config.accountId, ...original.map(row => changes.get(row.id)?.correction.accountId)], lock);
  const rows = original.map(row => {
    const revised = changes.get(row.id)?.correction ?? {};
    return {
      id: row.id, ordinal: row.ordinal, correction: revised, correctionReason: changes.get(row.id)?.correctionReason ?? null, candidates: [],
      correctedFinancialValues: Object.keys(revised).some(field => ['date', 'currency', 'amount', 'type'].includes(field)),
      ...normalize(row.evidence.source ?? row.evidence, config, revised, accounts)
    };
  });
  await duplicateEvidence(tx, userId, rows);
  return { rows, accounts };
}

function decide(row, change, previous) {
  const pending = { action: 'PENDING', reason: null };
  const decision = change?.decision ?? previous?.decision ?? pending;
  if (decision.action !== 'SELECT') return decision;
  if (previous && evidenceDigest(previous) !== evidenceDigest(row)) return pending;
  if (row.errors.length || blocksSelection(row.candidates)) {
    throw failure('Invalid or previously imported records cannot be selected', 'IMPORT_ROW_BLOCKED');
  }
  if (row.candidates.length && !decision.reason) throw importError('Explain why this candidate is a distinct transaction', 'reason');
  return decision;
}

async function writeRevision(tx, batch, number, original, config, changes, previous = [], extraction) {
  const { rows } = await normalizeRows(tx, batch.userId, original, config, changes);
  const prior = new Map(previous.map(row => [row.id, row]));
  rows.forEach(row => {
    row.decision = decide(row, changes.get(row.id), prior.get(row.id));
  });
  const selected = rows.filter(row => row.decision.action === 'SELECT');
  requireUniqueReferences(selected);
  const repeatedFile = Boolean(await tx.importBatch.findFirst({ where: {
    userId: batch.userId, contentDigest: batch.contentDigest, id: { not: batch.id }, state: { not: 'CANCELLED' }
  }, select: { id: true } }));
  const snapshot = {
    config, rows, repeatedFile, reconciliation: reconcile(rows, config),
    ...(extraction && { extraction }),
    selectedTotals: totals(selected)
  };
  const revisionDigest = digest(JSON.stringify([batch.id, batch.contentDigest, number, snapshot]));
  return tx.importRevision.create({ data: {
    batchId: batch.id, userId: batch.userId, number, snapshot, digest: revisionDigest, createdAt: new Date()
  } });
}

export async function stageImport(userId, input, db = ledgerDb) {
  object(input, ['format', 'file', 'config']);
  const config = configuration(input.config);
  const { rows, contentDigest } = readSource(input.format, input.file);
  return stageRows(userId, { format: input.format, rows, contentDigest, config }, db);
}

export function stageExtracted(userId, { extraction, rows, config }, db = ledgerDb) {
  return stageRows(userId, { format: 'json', rows, contentDigest: extraction.sourceDigest, config, extraction }, db);
}

function stageRows(userId, { format, rows, contentDigest, config, extraction }, db) {
  const createdAt = new Date();
  const original = rows.map((evidence, index) => ({ id: randomUUID(), ordinal: index + 1, evidence }));
  return writeLedger(db, async tx => {
    const batch = await tx.importBatch.create({ data: {
      id: randomUUID(), userId, format, contentDigest,
      parserVersion: extraction ? 2 : 1, normalizationVersion: 1, currentRevision: 1,
      createdAt, expiresAt: new Date(createdAt.getTime() + activeDays * 86400000)
    } });
    await tx.importRow.createMany({ data: original.map(row => ({ ...row, batchId: batch.id, userId })) });
    const revision = await writeRevision(tx, batch, 1, original, config, new Map(), [], extraction);
    return previewView(batch, revision);
  });
}

export async function listImports(userId, query, db = ledgerDb) {
  const { page, limit, skip } = pagination(query);
  const rows = await db.importBatch.findMany({
    where: { userId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip, take: limit + 1
  });
  return pageOf(rows.map(batchView), page, limit);
}

export function importDetails(userId, id, db = ledgerDb) {
  return db.$transaction(async tx => {
    const batch = await batchOf(tx, userId, id);
    return previewView(batch, await revisionOf(tx, batch));
  }, { isolationLevel: 'RepeatableRead' });
}

async function originalRows(db, batch) {
  return db.importRow.findMany({
    where: { batchId: batch.id, userId: batch.userId }, orderBy: { ordinal: 'asc' },
    select: { id: true, ordinal: true, evidence: true }
  });
}

export async function importRows(userId, id, query, db = ledgerDb) {
  const { page, limit, skip } = pagination(query, ['revision']);
  return db.$transaction(async tx => {
    const batch = await batchOf(tx, userId, id);
    if (query.revision !== undefined && query.revision !== String(batch.currentRevision)) throw stale();
    const revision = await revisionOf(tx, batch);
    const original = await tx.importRow.findMany({
      where: { batchId: batch.id, userId }, orderBy: { ordinal: 'asc' }, skip, take: limit + 1,
      select: { evidence: true }
    });
    const rows = revision.snapshot.rows.slice(skip, skip + limit + 1).map((row, index) => {
      const view = { ...row };
      delete view.sourceIdentity;
      const evidence = original[index].evidence;
      return { ...view, evidence: evidence.extraction?.evidence ?? evidence,
        ...(evidence.extraction && { extraction: evidence.extraction }) };
    });
    return { revision: revision.number, digest: revision.digest, ...pageOf(rows, page, limit) };
  }, { isolationLevel: 'RepeatableRead' });
}

function reviewChanges(input, previous) {
  if (!Array.isArray(input) || input.length > limits.records) throw importError('Use a bounded list of row decisions');
  const entries = new Map(previous.map(row => [row.id, { correction: row.correction, correctionReason: row.correctionReason, decision: row.decision }]));
  const seen = new Set();
  for (const change of input) {
    object(change, ['rowId', 'action', 'reason', 'correction']);
    const id = identifier(change.rowId, 'rowId');
    if (!entries.has(id) || seen.has(id)) throw importError('Supply each staged row ID at most once', 'rowId');
    seen.add(id);
    if (!['SELECT', 'EXCLUDE', 'PENDING'].includes(change.action)) throw importError('Choose a review action', 'action');
    const reason = change.reason === undefined || change.reason === '' ? null : text(change.reason, 'reason', 300);
    if (change.correction !== undefined && !reason) throw importError('Explain the correction', 'reason');
    const existing = entries.get(id);
    const revised = change.correction === undefined ? existing.correction : correction(change.correction);
    entries.set(id, { correction: revised, correctionReason: change.correction === undefined ? existing.correctionReason : reason,
      decision: { action: change.action, reason } });
  }
  return entries;
}

export function reviewImport(userId, value, input, db = ledgerDb) {
  const id = identifier(value);
  object(input, ['revision', 'digest', 'config', 'changes']);
  const required = binding(input);
  const config = input.config === undefined ? null : configuration(input.config);
  return writeLedger(db, async tx => {
    const batch = await lockBatch(tx, userId, id);
    open(batch);
    const previous = await revisionOf(tx, batch, required);
    if (previous.number >= maxRevisions) throw failure('This batch reached its revision limit', 'IMPORT_REVISION_LIMIT');
    const changes = reviewChanges(input.changes, previous.snapshot.rows);
    const revision = await writeRevision(tx, batch, previous.number + 1, await originalRows(tx, batch),
      config ?? previous.snapshot.config, changes, previous.snapshot.rows, previous.snapshot.extraction);
    const updated = await tx.importBatch.update({ where: { id }, data: { currentRevision: revision.number } });
    return previewView(updated, revision);
  });
}

function requireUniqueReferences(rows) {
  const identities = new Set();
  for (const row of rows) {
    if (!row.sourceIdentity) continue;
    const scoped = row.data.accountId + ':' + row.sourceIdentity;
    if (identities.has(scoped)) throw failure('Select at most one record per reliable source reference', 'IMPORT_DUPLICATE_REFERENCE');
    identities.add(scoped);
  }
}

export async function confirmImport(userId, value, input, requestKey, db = ledgerDb, dispatch = dispatchEvent) {
  const id = identifier(value);
  object(input, ['revision', 'digest']);
  const required = binding(input);
  const idempotencyKey = key(requestKey);
  const confirmed = await writeLedger(db, tx => executeLedgerRequest(tx, userId, operation, idempotencyKey,
    [id, required.revision, required.digest], async () => {
      const batch = await lockBatch(tx, userId, id);
      open(batch);
      const preview = await revisionOf(tx, batch, required);
      const { config, rows } = preview.snapshot;
      const selected = rows.filter(row => row.decision.action === 'SELECT');
      if (!selected.length || rows.some(row => row.decision.action === 'PENDING')) {
        throw failure('Review every record and select at least one eligible row', 'IMPORT_REVIEW_REQUIRED');
      }
      const original = await originalRows(tx, batch);
      const changes = new Map(rows.map(row => [row.id, { correction: row.correction }]));
      const { rows: currentRows, accounts } = await normalizeRows(tx, userId, original, config, changes, true);
      const current = new Map(currentRows.map(row => [row.id, row]));
      requireUniqueReferences(selected);
      for (const row of selected) {
        const checked = current.get(row.id);
        if (!checked.data || checked.errors.length || blocksSelection(checked.candidates) ||
            evidenceDigest(checked) !== evidenceDigest(row)) {
          throw failure('Financial or duplicate evidence changed. Refresh the review', 'IMPORT_REVIEW_CHANGED');
        }
      }
      const postings = [];
      for (const row of selected) {
        const { accountId, ...data } = row.data;
        const posted = await recordTransaction(tx, userId, accounts.get(accountId), transactionData(data));
        postings.push({ rowId: row.id, transactionId: posted.id, postingId: posted.postingId, currency: data.currency,
          accountId, sourceIdentity: row.sourceIdentity });
      }
      const result = {
        id, revision: required.revision, digest: preview.digest, confirmedAt: new Date().toISOString(),
        totals: totals(selected), reconciliation: preview.snapshot.reconciliation,
        postings: postings.map(({ currency: _currency, accountId: _account, sourceIdentity: _identity, ...record }) => record)
      };
      await tx.importReceipt.create({ data: { batchId: id, userId, revision: required.revision, result, createdAt: new Date(result.confirmedAt) } });
      await tx.importedRecord.createMany({ data: postings.map(({ postingId: _posting, ...record }) => ({ ...record, userId, batchId: id })) });
      const finalized = await tx.$executeRaw`
        UPDATE "ImportBatch" SET "state" = 'CONFIRMED'
        WHERE "id" = ${id}::uuid AND "userId" = ${userId} AND "state" = 'STAGED'
          AND "expiresAt" > (statement_timestamp() AT TIME ZONE 'UTC')
      `;
      if (!finalized) throw failure('The import batch is expired', 'IMPORT_EXPIRED');
      return result;
    }), { timeout: 20000 });
  if (!confirmed.replayed) {
    void dispatchPostings(userId, confirmed.result.postings, dispatch);
  }
  return confirmed;
}

async function dispatchPostings(userId, postings, dispatch) {
  for (const { transactionId } of postings) {
    await dispatch(userId, 'transaction.created', { id: transactionId });
  }
}

export async function importReceipt(userId, id, db = ledgerDb) {
  const batch = await batchOf(db, userId, id);
  const receipt = await db.importReceipt.findUnique({ where: { batchId_userId: { batchId: batch.id, userId } } });
  if (!receipt) throw notFound();
  return receipt.result;
}

export function cancelImport(userId, value, input, db = ledgerDb) {
  const id = identifier(value);
  object(input, ['revision', 'digest']);
  const required = binding(input);
  return writeLedger(db, async tx => {
    const batch = await lockBatch(tx, userId, id);
    open(batch);
    await revisionOf(tx, batch, required);
    return batchView(await tx.importBatch.update({ where: { id }, data: { state: 'CANCELLED' } }));
  });
}

export async function purgeImports(userId, value, db = ledgerDb) {
  const batch = value === undefined ? Prisma.empty : Prisma.sql`AND "id" = ${identifier(value)}::uuid`;
  const owner = userId === undefined ? Prisma.empty : Prisma.sql`AND "userId" = ${userId}`;
  if (value !== undefined && userId === undefined) throw importError('Owner is required');
  const removed = await db.$executeRaw`
    DELETE FROM "ImportBatch" WHERE "id" IN (
      SELECT "id" FROM "ImportBatch" WHERE ("state" = 'CANCELLED' OR ("state" = 'STAGED' AND "expiresAt" <= (statement_timestamp() AT TIME ZONE 'UTC')))
      ${batch} ${owner} ORDER BY "expiresAt", "id" LIMIT 20 FOR UPDATE SKIP LOCKED
    )
  `;
  return { removed };
}
