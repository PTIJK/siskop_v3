ALTER TABLE "AccountIdentity"
  ADD COLUMN "localEmail" TEXT,
  ADD COLUMN "localPasswordHash" TEXT,
  ADD COLUMN "localEmailVerifiedAt" TIMESTAMP(3),
  ADD COLUMN "localPasswordChangedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "AccountIdentity_localEmail_key" ON "AccountIdentity"("localEmail");
