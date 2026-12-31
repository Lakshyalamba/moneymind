BEGIN;

-- CreateEnum
CREATE TYPE "ImportFormat" AS ENUM ('csv', 'json');

-- CreateEnum
CREATE TYPE "ImportState" AS ENUM ('STAGED', 'CONFIRMED', 'CANCELLED');

-- CreateTable
CREATE TABLE "ImportBatch" (
    "id" UUID NOT NULL,
    "userId" INTEGER NOT NULL,
    "format" "ImportFormat" NOT NULL,
    "contentDigest" CHAR(64) NOT NULL,
    "parserVersion" INTEGER NOT NULL,
    "normalizationVersion" INTEGER NOT NULL,
    "state" "ImportState" NOT NULL DEFAULT 'STAGED',
    "currentRevision" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ImportBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportRow" (
    "batchId" UUID NOT NULL,
    "userId" INTEGER NOT NULL,
    "id" UUID NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "evidence" JSONB NOT NULL,

    CONSTRAINT "ImportRow_pkey" PRIMARY KEY ("batchId","userId","id")
);

-- CreateTable
CREATE TABLE "ImportRevision" (
    "batchId" UUID NOT NULL,
    "userId" INTEGER NOT NULL,
    "number" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "digest" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportRevision_pkey" PRIMARY KEY ("batchId","userId","number")
);

-- CreateTable
CREATE TABLE "ImportReceipt" (
    "batchId" UUID NOT NULL,
    "userId" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportReceipt_pkey" PRIMARY KEY ("batchId")
);

-- CreateTable
CREATE TABLE "ImportedRecord" (
    "batchId" UUID NOT NULL,
    "userId" INTEGER NOT NULL,
    "rowId" UUID NOT NULL,
    "transactionId" INTEGER NOT NULL,
    "accountId" UUID NOT NULL,
    "currency" "TransactionCurrency" NOT NULL,
    "sourceIdentity" CHAR(64),

    CONSTRAINT "ImportedRecord_pkey" PRIMARY KEY ("batchId","userId","rowId")
);

-- CreateIndex
CREATE INDEX "ImportBatch_userId_createdAt_id_idx" ON "ImportBatch"("userId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "ImportBatch_userId_contentDigest_idx" ON "ImportBatch"("userId", "contentDigest");

-- CreateIndex
CREATE INDEX "ImportBatch_state_expiresAt_idx" ON "ImportBatch"("state", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "ImportBatch_id_userId_key" ON "ImportBatch"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ImportRow_batchId_ordinal_key" ON "ImportRow"("batchId", "ordinal");

-- CreateIndex
CREATE UNIQUE INDEX "ImportReceipt_batchId_userId_key" ON "ImportReceipt"("batchId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ImportReceipt_batchId_userId_revision_key" ON "ImportReceipt"("batchId", "userId", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "ImportedRecord_transactionId_key" ON "ImportedRecord"("transactionId");

-- CreateIndex
CREATE UNIQUE INDEX "ImportedRecord_transactionId_userId_key" ON "ImportedRecord"("transactionId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ImportedRecord_userId_accountId_sourceIdentity_key" ON "ImportedRecord"("userId", "accountId", "sourceIdentity");

-- AddForeignKey
ALTER TABLE "ImportBatch" ADD CONSTRAINT "ImportBatch_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportRow" ADD CONSTRAINT "ImportRow_batchId_userId_fkey" FOREIGN KEY ("batchId", "userId") REFERENCES "ImportBatch"("id", "userId") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ImportRevision" ADD CONSTRAINT "ImportRevision_batchId_userId_fkey" FOREIGN KEY ("batchId", "userId") REFERENCES "ImportBatch"("id", "userId") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ImportReceipt" ADD CONSTRAINT "ImportReceipt_batchId_userId_fkey" FOREIGN KEY ("batchId", "userId") REFERENCES "ImportBatch"("id", "userId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ImportReceipt" ADD CONSTRAINT "ImportReceipt_batchId_userId_revision_fkey" FOREIGN KEY ("batchId", "userId", "revision") REFERENCES "ImportRevision"("batchId", "userId", "number") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ImportedRecord" ADD CONSTRAINT "ImportedRecord_batchId_userId_rowId_fkey" FOREIGN KEY ("batchId", "userId", "rowId") REFERENCES "ImportRow"("batchId", "userId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ImportedRecord" ADD CONSTRAINT "ImportedRecord_batchId_userId_fkey" FOREIGN KEY ("batchId", "userId") REFERENCES "ImportReceipt"("batchId", "userId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ImportedRecord" ADD CONSTRAINT "ImportedRecord_transactionId_userId_fkey" FOREIGN KEY ("transactionId", "userId") REFERENCES "Transaction"("id", "userId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ImportedRecord" ADD CONSTRAINT "ImportedRecord_accountId_userId_currency_fkey" FOREIGN KEY ("accountId", "userId", "currency") REFERENCES "FinancialAccount"("id", "userId", "currency") ON DELETE RESTRICT ON UPDATE RESTRICT;


ALTER TABLE "ImportBatch" ADD CONSTRAINT "import_batch_bounds" CHECK (
  "contentDigest" ~ '^[a-f0-9]{64}$' AND "parserVersion" > 0 AND "normalizationVersion" > 0
  AND "currentRevision" >= 1 AND "currentRevision" <= 40 AND "expiresAt" > "createdAt"
);
ALTER TABLE "ImportRow" ADD CONSTRAINT "import_row_shape" CHECK (
  "ordinal" >= 1 AND "ordinal" <= 100 AND jsonb_typeof("evidence") = 'object'
);
ALTER TABLE "ImportRevision" ADD CONSTRAINT "import_revision_shape" CHECK (
  "number" >= 1 AND "number" <= 40 AND "digest" ~ '^[a-f0-9]{64}$' AND jsonb_typeof("snapshot") = 'object'
);
ALTER TABLE "ImportedRecord" ADD CONSTRAINT "import_source_identity_shape" CHECK (
  "sourceIdentity" IS NULL OR "sourceIdentity" ~ '^[a-f0-9]{64}$'
);

CREATE FUNCTION enforce_import_batch_lifecycle() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."state" = 'CANCELLED' OR (OLD."state" = 'STAGED' AND OLD."expiresAt" <= (statement_timestamp() AT TIME ZONE 'UTC')) THEN
      RETURN OLD;
    END IF;
  ELSIF OLD."state" = 'STAGED' AND OLD."expiresAt" > (statement_timestamp() AT TIME ZONE 'UTC')
    AND (to_jsonb(NEW) - ARRAY['currentRevision','state']) = (to_jsonb(OLD) - ARRAY['currentRevision','state'])
    AND ((NEW."state" = 'STAGED' AND NEW."currentRevision" = OLD."currentRevision" + 1)
      OR (NEW."state" IN ('CONFIRMED','CANCELLED') AND NEW."currentRevision" = OLD."currentRevision")) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Invalid import lifecycle transition' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER import_batch_lifecycle BEFORE UPDATE OR DELETE ON "ImportBatch"
FOR EACH ROW EXECUTE FUNCTION enforce_import_batch_lifecycle();

CREATE FUNCTION enforce_import_outcome() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  batch "ImportBatch"%ROWTYPE;
  receipt_revision integer;
  receipt_postings jsonb;
  approved_count integer;
  posted_count integer;
BEGIN
  SELECT * INTO batch FROM "ImportBatch" WHERE "id" = CASE WHEN TG_TABLE_NAME = 'ImportBatch'
    THEN (to_jsonb(NEW)->>'id')::uuid ELSE (to_jsonb(NEW)->>'batchId')::uuid END;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM "ImportRevision" WHERE "batchId" = batch."id"
      AND "userId" = batch."userId" AND "number" = batch."currentRevision") THEN
    RAISE EXCEPTION 'Import head revision is missing' USING ERRCODE = '23514';
  END IF;
  SELECT "revision", result->'postings' INTO receipt_revision, receipt_postings
    FROM "ImportReceipt" WHERE "batchId" = batch."id";
  IF batch."state" = 'CONFIRMED' THEN
    SELECT count(*) INTO posted_count FROM "ImportedRecord" WHERE "batchId" = batch."id";
    SELECT count(*) INTO approved_count FROM "ImportRevision" revision,
      jsonb_array_elements(revision.snapshot->'rows') AS item
    WHERE revision."batchId" = batch."id" AND revision.number = batch."currentRevision"
      AND item->'decision'->>'action' = 'SELECT';
    IF receipt_revision IS DISTINCT FROM batch."currentRevision" OR posted_count = 0
      OR posted_count <> approved_count OR jsonb_array_length(receipt_postings) IS DISTINCT FROM posted_count THEN
      RAISE EXCEPTION 'Confirmed import outcome is missing' USING ERRCODE = '23514';
    END IF;
  ELSIF receipt_revision IS NOT NULL THEN
    RAISE EXCEPTION 'Import receipt requires confirmation' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER import_batch_outcome AFTER INSERT OR UPDATE ON "ImportBatch"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_import_outcome();
CREATE CONSTRAINT TRIGGER import_receipt_outcome AFTER INSERT ON "ImportReceipt"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_import_outcome();

CREATE FUNCTION enforce_import_posting() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "LedgerEvent" event JOIN "ImportReceipt" receipt
      ON receipt."batchId" = NEW."batchId" AND receipt."userId" = NEW."userId"
    JOIN "ImportRevision" revision ON revision."batchId" = receipt."batchId"
      AND revision."userId" = receipt."userId" AND revision.number = receipt.revision
    WHERE event."transactionId" = NEW."transactionId" AND event."userId" = NEW."userId"
      AND event."accountId" = NEW."accountId" AND event.currency = NEW.currency
      AND revision.snapshot->'rows' @> jsonb_build_array(jsonb_build_object(
        'id', NEW."rowId", 'decision', jsonb_build_object('action', 'SELECT'),
        'data', jsonb_build_object('accountId', NEW."accountId", 'currency', NEW.currency,
          'date', to_char(event."financialDate", 'YYYY-MM-DD'),
          'type', lower(event.kind::text),
          'amount', CASE WHEN NEW.currency = 'JPY' THEN trunc(event.amount)::text ELSE event.amount::text END)))
      AND receipt.result->'postings' @> jsonb_build_array(jsonb_build_object(
        'rowId', NEW."rowId", 'transactionId', NEW."transactionId", 'postingId', event.id))
  ) THEN
    RAISE EXCEPTION 'Imported record requires a matching journal and receipt' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER import_record_posting BEFORE INSERT ON "ImportedRecord"
FOR EACH ROW EXECUTE FUNCTION enforce_import_posting();

COMMIT;
