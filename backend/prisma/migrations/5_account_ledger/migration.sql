BEGIN;

-- CreateEnum
CREATE TYPE "FinancialAccountType" AS ENUM ('CHECKING', 'SAVINGS', 'CASH', 'DIGITAL_WALLET', 'OTHER');

-- CreateEnum
CREATE TYPE "LedgerEventKind" AS ENUM ('OPENING', 'OPENING_INCREASE', 'OPENING_DECREASE', 'INCOME', 'EXPENSE', 'INCOME_REVERSAL', 'EXPENSE_REVERSAL', 'TRANSFER', 'TRANSFER_REVERSAL', 'ACCOUNT_ARCHIVED', 'ACCOUNT_REACTIVATED');

-- CreateTable
CREATE TABLE "FinancialAccount" (
    "id" UUID NOT NULL,
    "userId" INTEGER NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "type" "FinancialAccountType" NOT NULL,
    "currency" "TransactionCurrency" NOT NULL,
    "openingDate" DATE NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinancialAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerEvent" (
    "id" UUID NOT NULL,
    "userId" INTEGER NOT NULL,
    "currency" "TransactionCurrency" NOT NULL,
    "kind" "LedgerEventKind" NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "financialDate" DATE NOT NULL,
    "accountId" UUID NOT NULL,
    "destinationId" UUID,
    "transactionId" INTEGER,
    "reversesId" UUID,
    "reason" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerRequest" (
    "userId" INTEGER NOT NULL,
    "operation" VARCHAR(40) NOT NULL,
    "key" VARCHAR(128) NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "response" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerRequest_pkey" PRIMARY KEY ("userId","operation","key")
);

-- CreateIndex
CREATE INDEX "FinancialAccount_userId_archivedAt_id_idx" ON "FinancialAccount"("userId", "archivedAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialAccount_id_userId_currency_key" ON "FinancialAccount"("id", "userId", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerEvent_transactionId_key" ON "LedgerEvent"("transactionId");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerEvent_reversesId_key" ON "LedgerEvent"("reversesId");

-- CreateIndex
CREATE INDEX "LedgerEvent_userId_accountId_financialDate_id_idx" ON "LedgerEvent"("userId", "accountId", "financialDate", "id");

-- CreateIndex
CREATE INDEX "LedgerEvent_userId_destinationId_financialDate_id_idx" ON "LedgerEvent"("userId", "destinationId", "financialDate", "id");

-- CreateIndex
CREATE INDEX "LedgerEvent_userId_kind_financialDate_id_idx" ON "LedgerEvent"("userId", "kind", "financialDate", "id");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerEvent_id_userId_currency_key" ON "LedgerEvent"("id", "userId", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerEvent_transactionId_userId_key" ON "LedgerEvent"("transactionId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerEvent_reversesId_userId_currency_key" ON "LedgerEvent"("reversesId", "userId", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "Transaction_id_userId_key" ON "Transaction"("id", "userId");

-- AddForeignKey
ALTER TABLE "FinancialAccount" ADD CONSTRAINT "FinancialAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerEvent" ADD CONSTRAINT "LedgerEvent_accountId_userId_currency_fkey" FOREIGN KEY ("accountId", "userId", "currency") REFERENCES "FinancialAccount"("id", "userId", "currency") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LedgerEvent" ADD CONSTRAINT "LedgerEvent_destinationId_userId_currency_fkey" FOREIGN KEY ("destinationId", "userId", "currency") REFERENCES "FinancialAccount"("id", "userId", "currency") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LedgerEvent" ADD CONSTRAINT "LedgerEvent_transactionId_userId_fkey" FOREIGN KEY ("transactionId", "userId") REFERENCES "Transaction"("id", "userId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LedgerEvent" ADD CONSTRAINT "LedgerEvent_reversesId_userId_currency_fkey" FOREIGN KEY ("reversesId", "userId", "currency") REFERENCES "LedgerEvent"("id", "userId", "currency") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LedgerRequest" ADD CONSTRAINT "LedgerRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A transfer is a single immutable fact. This view projects its indivisible debit and credit.
ALTER TABLE "FinancialAccount" ADD CONSTRAINT "FinancialAccount_metadata_check"
  CHECK (btrim("name") <> '' AND ("archivedAt" IS NULL OR "archivedAt" >= "createdAt"));
ALTER TABLE "LedgerEvent" ADD CONSTRAINT "LedgerEvent_shape_check" CHECK (
  "amount" <> 'NaN'::numeric AND
  (("kind" IN ('ACCOUNT_ARCHIVED','ACCOUNT_REACTIVATED') AND "amount" = 0) OR
    ("kind" NOT IN ('ACCOUNT_ARCHIVED','ACCOUNT_REACTIVATED') AND
      ("amount" > 0 OR ("kind" = 'OPENING' AND "amount" = 0)))) AND
  ("currency" <> 'JPY' OR "amount" = trunc("amount")) AND
  (("kind" IN ('TRANSFER', 'TRANSFER_REVERSAL')) = ("destinationId" IS NOT NULL)) AND
  ("destinationId" IS NULL OR "accountId" <> "destinationId") AND
  (("kind" IN ('INCOME', 'EXPENSE')) = ("transactionId" IS NOT NULL)) AND
  (("kind" IN ('INCOME_REVERSAL', 'EXPENSE_REVERSAL', 'TRANSFER_REVERSAL')) = ("reversesId" IS NOT NULL)) AND
  ("kind" NOT IN ('INCOME_REVERSAL','EXPENSE_REVERSAL','TRANSFER_REVERSAL','OPENING_INCREASE','OPENING_DECREASE')
    OR ("reason" IS NOT NULL AND btrim("reason") <> ''))
);
CREATE UNIQUE INDEX "LedgerEvent_one_opening_per_account"
  ON "LedgerEvent" ("accountId") WHERE "kind" = 'OPENING';

CREATE VIEW "AccountMovement" AS
  SELECT "id", "userId", "accountId", "currency", "financialDate", "kind",
    CASE WHEN "kind" IN ('EXPENSE','INCOME_REVERSAL','OPENING_DECREASE','TRANSFER','TRANSFER_REVERSAL')
      THEN -"amount" ELSE "amount" END AS "delta"
    FROM "LedgerEvent" WHERE "kind" NOT IN ('ACCOUNT_ARCHIVED', 'ACCOUNT_REACTIVATED')
  UNION ALL
  SELECT "id", "userId", "destinationId", "currency", "financialDate", "kind", "amount"
    FROM "LedgerEvent" WHERE "destinationId" IS NOT NULL;

CREATE FUNCTION "validate_ledger_event"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  source_date date;
  destination_date date;
  original "LedgerEvent"%ROWTYPE;
  evidence "Transaction"%ROWTYPE;
BEGIN
  SELECT "openingDate" INTO source_date FROM "FinancialAccount" WHERE "id" = NEW."accountId";
  IF NEW."destinationId" IS NOT NULL THEN
    SELECT "openingDate" INTO destination_date FROM "FinancialAccount" WHERE "id" = NEW."destinationId";
  END IF;
  IF NEW."financialDate" < source_date OR NEW."financialDate" < destination_date
    OR (NEW."kind" IN ('OPENING','OPENING_INCREASE','OPENING_DECREASE') AND NEW."financialDate" <> source_date) THEN
    RAISE EXCEPTION 'Ledger event predates its account or has the wrong opening date' USING ERRCODE = '23514';
  END IF;
  IF NEW."transactionId" IS NOT NULL THEN
    SELECT * INTO evidence FROM "Transaction" WHERE "id" = NEW."transactionId" FOR UPDATE;
    IF NOT FOUND OR evidence."userId" <> NEW."userId" OR evidence."currency" IS DISTINCT FROM NEW."currency"
      OR upper(evidence."kind"::text) IS DISTINCT FROM NEW."kind"::text
      OR evidence."financialDate" IS DISTINCT FROM NEW."financialDate" OR evidence."amount" <> NEW."amount" THEN
      RAISE EXCEPTION 'Ledger posting must match its canonical transaction' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW."reversesId" IS NOT NULL THEN
    SELECT * INTO original FROM "LedgerEvent" WHERE "id" = NEW."reversesId";
    IF NOT FOUND OR NEW."amount" <> original."amount" OR NOT (
      (NEW."kind" = 'TRANSFER_REVERSAL' AND original."kind" = 'TRANSFER'
        AND NEW."accountId" = original."destinationId" AND NEW."destinationId" = original."accountId"
        AND NEW."financialDate" >= original."financialDate") OR
      (((NEW."kind" = 'INCOME_REVERSAL' AND original."kind" = 'INCOME') OR
        (NEW."kind" = 'EXPENSE_REVERSAL' AND original."kind" = 'EXPENSE'))
        AND NEW."accountId" = original."accountId" AND NEW."financialDate" = original."financialDate")
    ) THEN
      RAISE EXCEPTION 'Ledger reversal must exactly offset its original event' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "validate_ledger_event" BEFORE INSERT ON "LedgerEvent"
  FOR EACH ROW EXECUTE FUNCTION "validate_ledger_event"();

CREATE FUNCTION "preserve_ledger_evidence"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Ledger events are append-only' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "preserve_ledger_evidence" BEFORE UPDATE OR DELETE ON "LedgerEvent"
  FOR EACH ROW EXECUTE FUNCTION "preserve_ledger_evidence"();

CREATE FUNCTION "protect_posted_transaction"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "LedgerEvent" WHERE "transactionId" = OLD."id") THEN
    RAISE EXCEPTION 'Posted transactions require a ledger correction' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "protect_posted_transaction" BEFORE UPDATE ON "Transaction"
  FOR EACH ROW EXECUTE FUNCTION "protect_posted_transaction"();

CREATE FUNCTION "protect_account_identity"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."id", NEW."userId", NEW."currency", NEW."openingDate", NEW."createdAt")
    IS DISTINCT FROM ROW(OLD."id", OLD."userId", OLD."currency", OLD."openingDate", OLD."createdAt") THEN
    RAISE EXCEPTION 'Account denomination and opening date are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "protect_account_identity" BEFORE UPDATE ON "FinancialAccount"
  FOR EACH ROW EXECUTE FUNCTION "protect_account_identity"();

COMMIT;
