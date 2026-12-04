ALTER TABLE "PlatformSecuritySetting"
ADD COLUMN "ordinaryTotpCleanupPending" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "ordinaryTotpCleanupCursor" TEXT,
ADD COLUMN "ordinaryTotpCleanupRetryNeeded" BOOLEAN NOT NULL DEFAULT false;
