-- AlterTable
ALTER TABLE "WebhookSubscription" ADD COLUMN     "encryptedSecret" TEXT,
ALTER COLUMN "secret" DROP NOT NULL;
