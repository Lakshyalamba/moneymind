BEGIN;

-- CreateEnum
CREATE TYPE "RecurrenceFrequency" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "ScheduleStatus" AS ENUM ('ACTIVE', 'PAUSED', 'ENDED');

-- CreateTable
CREATE TABLE "RecurringSchedule" (
    "id" UUID NOT NULL,
    "userId" INTEGER NOT NULL,
    "legacyId" INTEGER,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(1000) NOT NULL,
    "category" VARCHAR(100) NOT NULL,
    "provider" VARCHAR(100),
    "subscription" BOOLEAN NOT NULL DEFAULT false,
    "accountId" UUID NOT NULL,
    "currency" "TransactionCurrency" NOT NULL,
    "kind" "TransactionKind" NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "frequency" "RecurrenceFrequency" NOT NULL,
    "startDate" DATE NOT NULL,
    "anchorDate" DATE NOT NULL,
    "endDate" DATE,
    "nextDue" DATE,
    "nextIndex" INTEGER NOT NULL DEFAULT 0,
    "status" "ScheduleStatus" NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "endedAt" TIMESTAMP(3),
    "endReason" VARCHAR(500),
    "unprocessedFrom" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecurringSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecurringOccurrence" (
    "scheduleId" UUID NOT NULL,
    "userId" INTEGER NOT NULL,
    "dueDate" DATE NOT NULL,
    "currency" "TransactionCurrency" NOT NULL,
    "transactionId" INTEGER,
    "postingId" UUID,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "RecurringOccurrence_pkey" PRIMARY KEY ("scheduleId","dueDate")
);

-- CreateIndex
CREATE UNIQUE INDEX "RecurringSchedule_legacyId_key" ON "RecurringSchedule"("legacyId");

-- CreateIndex
CREATE INDEX "RecurringSchedule_userId_status_nextDue_id_idx" ON "RecurringSchedule"("userId", "status", "nextDue", "id");

-- CreateIndex
CREATE INDEX "RecurringSchedule_userId_subscription_status_idx" ON "RecurringSchedule"("userId", "subscription", "status");

-- CreateIndex
CREATE UNIQUE INDEX "RecurringSchedule_id_userId_key" ON "RecurringSchedule"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "RecurringSchedule_legacyId_userId_key" ON "RecurringSchedule"("legacyId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "RecurringOccurrence_transactionId_key" ON "RecurringOccurrence"("transactionId");

-- CreateIndex
CREATE UNIQUE INDEX "RecurringOccurrence_postingId_key" ON "RecurringOccurrence"("postingId");

-- CreateIndex
CREATE INDEX "RecurringOccurrence_userId_dueDate_idx" ON "RecurringOccurrence"("userId", "dueDate");

-- CreateIndex
CREATE UNIQUE INDEX "RecurringOccurrence_transactionId_userId_key" ON "RecurringOccurrence"("transactionId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "RecurringOccurrence_postingId_userId_currency_key" ON "RecurringOccurrence"("postingId", "userId", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "RecurringTransaction_id_userId_key" ON "RecurringTransaction"("id", "userId");

-- AddForeignKey
ALTER TABLE "RecurringSchedule" ADD CONSTRAINT "RecurringSchedule_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecurringSchedule" ADD CONSTRAINT "RecurringSchedule_legacyId_userId_fkey" FOREIGN KEY ("legacyId", "userId") REFERENCES "RecurringTransaction"("id", "userId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "RecurringSchedule" ADD CONSTRAINT "RecurringSchedule_accountId_userId_currency_fkey" FOREIGN KEY ("accountId", "userId", "currency") REFERENCES "FinancialAccount"("id", "userId", "currency") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "RecurringOccurrence" ADD CONSTRAINT "RecurringOccurrence_scheduleId_userId_fkey" FOREIGN KEY ("scheduleId", "userId") REFERENCES "RecurringSchedule"("id", "userId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "RecurringOccurrence" ADD CONSTRAINT "RecurringOccurrence_transactionId_userId_fkey" FOREIGN KEY ("transactionId", "userId") REFERENCES "Transaction"("id", "userId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "RecurringOccurrence" ADD CONSTRAINT "RecurringOccurrence_postingId_userId_currency_fkey" FOREIGN KEY ("postingId", "userId", "currency") REFERENCES "LedgerEvent"("id", "userId", "currency") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "RecurringSchedule" ADD CONSTRAINT "RecurringSchedule_shape_check" CHECK (
  "amount" <> 'NaN'::numeric AND "amount" > 0 AND ("currency" <> 'JPY' OR "amount" = trunc("amount"))
  AND btrim("name") <> '' AND btrim("category") <> ''
  AND (NOT "subscription" OR "kind" = 'expense')
  AND "startDate" >= DATE '0001-01-01' AND "anchorDate" BETWEEN "startDate" AND DATE '9999-12-31'
  AND ("endDate" IS NULL OR "endDate" >= "anchorDate")
  AND "nextIndex" >= 0 AND "version" > 0
  AND (
    ("status" = 'ENDED' AND "nextDue" IS NULL AND "endedAt" IS NOT NULL
      AND "endReason" IS NOT NULL AND btrim("endReason") <> '')
    OR
    ("status" <> 'ENDED' AND "nextDue" IS NOT NULL AND "nextDue" >= "anchorDate"
      AND ("endDate" IS NULL OR "nextDue" <= "endDate")
      AND "endedAt" IS NULL AND "endReason" IS NULL AND "unprocessedFrom" IS NULL)
  )
);

ALTER TABLE "RecurringOccurrence" ADD CONSTRAINT "RecurringOccurrence_links_check" CHECK (
  ("processedAt" IS NULL AND "postingId" IS NULL AND "transactionId" IS NULL)
  OR ("processedAt" IS NOT NULL AND "postingId" IS NOT NULL AND "transactionId" IS NOT NULL)
);

CREATE FUNCTION "guard_recurring_occurrence"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Occurrence evidence is immutable' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD."processedAt" IS NOT NULL OR ROW(OLD."scheduleId",OLD."dueDate",OLD."userId",OLD."currency")
      IS DISTINCT FROM ROW(NEW."scheduleId",NEW."dueDate",NEW."userId",NEW."currency") THEN
      RAISE EXCEPTION 'Occurrence evidence is immutable' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "guard_recurring_occurrence" BEFORE UPDATE OR DELETE ON "RecurringOccurrence"
  FOR EACH ROW EXECUTE FUNCTION "guard_recurring_occurrence"();

-- The reservation must be completed before commit. Both links must resolve to the same dated posting.
CREATE FUNCTION "require_completed_occurrence"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "RecurringOccurrence" o
    JOIN "LedgerEvent" p ON p."id" = o."postingId" AND p."userId" = o."userId"
      AND p."currency" = o."currency" AND p."transactionId" = o."transactionId" AND p."financialDate" = o."dueDate"
    JOIN "RecurringSchedule" s ON s."id" = o."scheduleId" AND s."userId" = o."userId"
      AND s."currency" = o."currency" AND s."accountId" = p."accountId" AND p."kind"::text = upper(s."kind"::text)
    WHERE o."scheduleId" = NEW."scheduleId" AND o."dueDate" = NEW."dueDate" AND o."processedAt" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Occurrence must have a matching committed posting' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "require_completed_occurrence" AFTER INSERT OR UPDATE ON "RecurringOccurrence"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "require_completed_occurrence"();

CREATE FUNCTION "protect_recurring_identity"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(OLD."id",OLD."userId",OLD."currency",OLD."kind",OLD."legacyId",OLD."subscription",OLD."startDate",OLD."createdAt")
    IS DISTINCT FROM ROW(NEW."id",NEW."userId",NEW."currency",NEW."kind",NEW."legacyId",NEW."subscription",NEW."startDate",NEW."createdAt")
    OR OLD."status" = 'ENDED' THEN
    RAISE EXCEPTION 'Schedule identity and ended schedules are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "protect_recurring_identity" BEFORE UPDATE ON "RecurringSchedule"
  FOR EACH ROW EXECUTE FUNCTION "protect_recurring_identity"();

COMMIT;
