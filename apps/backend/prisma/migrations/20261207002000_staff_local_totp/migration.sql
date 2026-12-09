ALTER TABLE "AccountIdentity"
  ADD COLUMN "localTotpSecret" TEXT,
  ADD COLUMN "localTotpLastStep" INTEGER;
