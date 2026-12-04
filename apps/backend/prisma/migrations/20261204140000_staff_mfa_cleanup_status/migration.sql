ALTER TABLE "PlatformSecuritySetting"
ADD COLUMN "ordinaryTotpCleanupPending" BOOLEAN NOT NULL DEFAULT false;
