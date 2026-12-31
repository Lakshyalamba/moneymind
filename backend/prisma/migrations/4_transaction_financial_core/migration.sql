BEGIN;
CREATE TYPE "TransactionCurrency" AS ENUM ('INR', 'USD', 'EUR', 'JPY');
CREATE TYPE "TransactionKind" AS ENUM ('income', 'expense');

ALTER TABLE "Transaction"
  ADD COLUMN "currency" "TransactionCurrency",
  ADD COLUMN "kind" "TransactionKind",
  ADD COLUMN "financialDate" DATE,
  ADD COLUMN "legacy" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "Transaction" ALTER COLUMN "legacy" SET DEFAULT false;

ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_financial_contract" CHECK (
  ("legacy" AND "currency" IS NULL AND "kind" IS NULL AND "financialDate" IS NULL)
  OR (
    "currency" IS NOT NULL AND "kind" IS NOT NULL AND "financialDate" IS NOT NULL
    AND "amount" > 0 AND "amount" <= 99999999.99
    AND ("currency" <> 'JPY' OR "amount" = trunc("amount"))
    AND "financialDate" BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'
    AND "date" = to_char("financialDate", 'YYYY-MM-DD')
    AND lower(btrim("type")) = "kind"::text
    AND length(btrim("category")) BETWEEN 1 AND 100
    AND ("note" IS NULL OR length("note") <= 1000)
  )
);
CREATE INDEX "Transaction_userId_financialDate_idx" ON "Transaction" ("userId", "financialDate");
COMMIT;
