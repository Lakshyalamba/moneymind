BEGIN;

CREATE TABLE "RateLimitCounter" (
    policy VARCHAR(32) NOT NULL,
    identity CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMPTZ(0) NOT NULL,
    used INTEGER NOT NULL,
    "ownerId" INTEGER,
    CONSTRAINT "RateLimitCounter_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"(id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "RateLimitCounter_pkey" PRIMARY KEY (policy, identity),
    CONSTRAINT rate_limit_counter_shape CHECK (
      used BETWEEN 1 AND 2000 AND identity ~ '^[0-9a-f]{64}$'
    )
);

CREATE INDEX "RateLimitCounter_ownerId_idx" ON "RateLimitCounter" ("ownerId");

CREATE INDEX "RateLimitCounter_expiresAt_policy_identity_idx"
    ON "RateLimitCounter" ("expiresAt", policy, identity);

CREATE INDEX "Transaction_userId_financialDate_id_idx"
    ON "Transaction" ("userId", "financialDate" DESC NULLS LAST, id DESC);

CREATE INDEX "Notification_userId_createdAt_id_idx"
    ON "Notification" ("userId", "createdAt" DESC, id DESC);

COMMIT;
