BEGIN;

-- CreateEnum
CREATE TYPE "DurableJobKind" AS ENUM ('WEBHOOK_FANOUT', 'WEBHOOK_DELIVERY', 'RECURRENCE', 'IMPORT_CLEANUP');

-- CreateEnum
CREATE TYPE "DurableJobState" AS ENUM ('PENDING', 'RUNNING', 'RETRY', 'SUCCEEDED', 'CANCELLED', 'DEAD');

-- AlterTable
ALTER TABLE "WebhookSubscription" ADD COLUMN     "deliveryChangedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
ADD COLUMN     "deliveryRevision" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "OutboxEvent" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" INTEGER NOT NULL,
    "dedupeKey" VARCHAR(160) NOT NULL,
    "eventType" VARCHAR(30) NOT NULL,
    "payloadVersion" INTEGER NOT NULL DEFAULT 2,
    "transactionId" INTEGER,
    "occurredAt" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "OutboxEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DurableJob" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" INTEGER,
    "eventId" UUID,
    "kind" "DurableJobKind" NOT NULL,
    "payloadVersion" INTEGER NOT NULL DEFAULT 1,
    "payload" JSONB NOT NULL,
    "dedupeKey" VARCHAR(180) NOT NULL,
    "state" "DurableJobState" NOT NULL DEFAULT 'PENDING',
    "scheduledAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "generation" INTEGER NOT NULL DEFAULT 0,
    "leaseOwner" UUID,
    "leaseUntil" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "finishedAt" TIMESTAMPTZ(3),
    "failureCode" VARCHAR(48),
    "resultCount" INTEGER,

    CONSTRAINT "DurableJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OutboxEvent_id_userId_key" ON "OutboxEvent"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "OutboxEvent_userId_dedupeKey_key" ON "OutboxEvent"("userId", "dedupeKey");

-- CreateIndex
CREATE UNIQUE INDEX "DurableJob_dedupeKey_key" ON "DurableJob"("dedupeKey");

-- CreateIndex
CREATE INDEX "DurableJob_userId_createdAt_id_idx" ON "DurableJob"("userId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "DurableJob_eventId_userId_idx" ON "DurableJob"("eventId", "userId");

-- CreateIndex
CREATE INDEX "DurableJob_state_availableAt_id_idx" ON "DurableJob"("state", "availableAt", "id");

-- CreateIndex
CREATE INDEX "DurableJob_state_leaseUntil_id_idx" ON "DurableJob"("state", "leaseUntil", "id");

-- CreateIndex
CREATE INDEX "DurableJob_state_finishedAt_idx" ON "DurableJob"("state", "finishedAt");

-- AddForeignKey
ALTER TABLE "OutboxEvent" ADD CONSTRAINT "OutboxEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DurableJob" ADD CONSTRAINT "DurableJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DurableJob" ADD CONSTRAINT "DurableJob_eventId_userId_fkey" FOREIGN KEY ("eventId", "userId") REFERENCES "OutboxEvent"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "OutboxEvent" ADD CONSTRAINT outbox_event_shape CHECK (
  "payloadVersion" = 2 AND (
    ("eventType"::text IN ('transaction.created','transaction.updated','transaction.deleted') AND "transactionId" IS NOT NULL AND "transactionId" > 0)
    OR ("eventType"::text IN ('budget.exceeded','goal.completed','subscription.upcoming') AND "transactionId" IS NULL)
  )
);

ALTER TABLE "DurableJob" ADD CONSTRAINT durable_job_state CHECK (
  "payloadVersion" = 1 AND "maxAttempts" >= 1 AND "maxAttempts" <= 8
  AND attempts >= 0 AND attempts <= "maxAttempts" AND generation = attempts
  AND ("resultCount" IS NULL OR "resultCount" >= 0)
  AND ("state" = 'RUNNING') = ("leaseUntil" IS NOT NULL)
  AND ("leaseUntil" IS NULL) = ("leaseOwner" IS NULL)
  AND ("state" IN ('SUCCEEDED','CANCELLED','DEAD')) = ("finishedAt" IS NOT NULL)
  AND ("failureCode" IS NULL OR "failureCode" ~ '^[a-z0-9_]{1,48}$')
);

ALTER TABLE "DurableJob" ADD CONSTRAINT durable_job_scope CHECK (
  jsonb_typeof(payload) = 'object' AND pg_column_size(payload) <= 1024 AND (
    (kind IN ('WEBHOOK_FANOUT','WEBHOOK_DELIVERY') AND "eventId" IS NOT NULL AND "userId" IS NOT NULL)
    OR (kind = 'RECURRENCE' AND "eventId" IS NULL AND "userId" IS NOT NULL)
    OR (kind = 'IMPORT_CLEANUP' AND "eventId" IS NULL AND "userId" IS NULL AND payload = '{}'::jsonb)
  )
);

CREATE INDEX durable_schedule_discovery ON "RecurringSchedule" ("nextDue", id) WHERE status = 'ACTIVE';

CREATE FUNCTION advance_webhook_delivery_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.url, NEW.events, NEW."isActive") IS DISTINCT FROM (OLD.url, OLD.events, OLD."isActive")
    OR (NEW."encryptedSecret" IS NULL) <> (OLD."encryptedSecret" IS NULL) THEN
    NEW."deliveryRevision" := OLD."deliveryRevision" + 1;
    NEW."deliveryChangedAt" := clock_timestamp();
  ELSE
    NEW."deliveryRevision" := OLD."deliveryRevision";
    NEW."deliveryChangedAt" := OLD."deliveryChangedAt";
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER webhook_delivery_revision BEFORE UPDATE ON "WebhookSubscription"
FOR EACH ROW EXECUTE FUNCTION advance_webhook_delivery_revision();

COMMIT;
