CREATE TABLE "TellerCashSession" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "tellerId" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "openingAmount" DECIMAL(15,2) NOT NULL,
    "expectedAmount" DECIMAL(15,2) NOT NULL,
    "countedAmount" DECIMAL(15,2),
    "variance" DECIMAL(15,2),
    CONSTRAINT "TellerCashSession_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TellerCashSession_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TellerCashSession_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "CooperativeUnit"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TellerCashSession_tellerId_fkey" FOREIGN KEY ("tellerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "TellerCashSession_tenantId_tellerId_unitId_openedAt_idx"
  ON "TellerCashSession" ("tenantId", "tellerId", "unitId", "openedAt");
CREATE UNIQUE INDEX "TellerCashSession_one_open"
  ON "TellerCashSession" ("tenantId", "tellerId", "unitId") WHERE "closedAt" IS NULL;

ALTER TABLE "SavingTransaction" ADD COLUMN "tellerCashSessionId" TEXT,
  ADD CONSTRAINT "SavingTransaction_tellerCashSessionId_fkey" FOREIGN KEY ("tellerCashSessionId") REFERENCES "TellerCashSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LoanPayment" ADD COLUMN "tellerCashSessionId" TEXT,
  ADD CONSTRAINT "LoanPayment_tellerCashSessionId_fkey" FOREIGN KEY ("tellerCashSessionId") REFERENCES "TellerCashSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "SavingTransaction_tellerCashSessionId_idx" ON "SavingTransaction" ("tellerCashSessionId");
CREATE INDEX "LoanPayment_tellerCashSessionId_idx" ON "LoanPayment" ("tellerCashSessionId");

DO $protect$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "TellerCashSession" FROM PUBLIC, anon, authenticated;
    ALTER TABLE "TellerCashSession" ENABLE ROW LEVEL SECURITY;
  END IF;
END
$protect$;
