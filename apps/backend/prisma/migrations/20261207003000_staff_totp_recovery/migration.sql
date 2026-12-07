ALTER TABLE "AccountIdentity"
  ADD COLUMN "localTotpRecoveryHashes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
