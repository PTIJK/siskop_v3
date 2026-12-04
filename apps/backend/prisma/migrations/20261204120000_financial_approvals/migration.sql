CREATE TABLE "FinancialApproval" (
  "id" TEXT PRIMARY KEY,
  "scope" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "targetId" TEXT NOT NULL,
  "summary" JSONB NOT NULL,
  "payload" JSONB NOT NULL,
  "requestedBy" TEXT NOT NULL,
  "requesterName" TEXT NOT NULL,
  "approvedBy" TEXT,
  "approvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CHECK ("approvedBy" IS NULL OR "approvedBy" <> "requestedBy")
);

CREATE INDEX "FinancialApproval_scope_kind_approvedAt_expiresAt_idx"
  ON "FinancialApproval" ("scope", "kind", "approvedAt", "expiresAt");

CREATE TABLE "FinancialVerification" (
  "firebaseUid" TEXT NOT NULL,
  "authTime" INTEGER NOT NULL,
  PRIMARY KEY ("firebaseUid", "authTime")
);
CREATE INDEX "FinancialVerification_authTime_idx" ON "FinancialVerification" ("authTime");
