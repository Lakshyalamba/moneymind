-- CreateEnum
CREATE TYPE "GoogleOAuthPurpose" AS ENUM ('SIGN_IN', 'LINK');

-- CreateTable
CREATE TABLE "GoogleOAuthTransaction" (
    "stateDigest" CHAR(64) NOT NULL,
    "browserDigest" CHAR(64) NOT NULL,
    "purpose" "GoogleOAuthPurpose" NOT NULL,
    "sessionId" UUID,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),

    CONSTRAINT "GoogleOAuthTransaction_pkey" PRIMARY KEY ("stateDigest")
);

-- CreateIndex
CREATE INDEX "GoogleOAuthTransaction_sessionId_idx" ON "GoogleOAuthTransaction"("sessionId");

-- CreateIndex
CREATE INDEX "GoogleOAuthTransaction_expiresAt_idx" ON "GoogleOAuthTransaction"("expiresAt");

-- AddForeignKey
ALTER TABLE "GoogleOAuthTransaction" ADD CONSTRAINT "GoogleOAuthTransaction_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "AuthSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
