-- NXCP-252. Platform ledger of self-service registrations; it outlives the tenant.
-- Rollback: DROP TABLE "RegistrationApplication"; DROP TYPE "RegistrationApplicationStatus";
-- No existing table or column is altered.
CREATE TYPE "RegistrationApplicationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "RegistrationApplication" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT,
  "status" "RegistrationApplicationStatus" NOT NULL DEFAULT 'PENDING',
  "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decidedAt" TIMESTAMP(3),
  "tenantName" TEXT NOT NULL,
  "registrationNo" TEXT NOT NULL,
  "cooperativeNik" TEXT,
  "cooperativeKind" TEXT,
  "operationType" "TenantType" NOT NULL,
  "province" TEXT,
  "city" TEXT,
  "packageCode" TEXT NOT NULL,
  "packageName" TEXT NOT NULL,
  CONSTRAINT "RegistrationApplication_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RegistrationApplication_tenantId_key" ON "RegistrationApplication"("tenantId");
CREATE INDEX "RegistrationApplication_status_submittedAt_idx" ON "RegistrationApplication"("status", "submittedAt");
CREATE INDEX "RegistrationApplication_submittedAt_idx" ON "RegistrationApplication"("submittedAt");

ALTER TABLE "RegistrationApplication" ADD CONSTRAINT "RegistrationApplication_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Existing self-registrations. Only a trial still awaiting approval is PENDING; every
-- other one already has access or an open invoice, so it counts as APPROVED. Tenants
-- created by the platform get no row. Nothing here changes who can sign in.
INSERT INTO "RegistrationApplication" (
  "id", "tenantId", "status", "submittedAt", "decidedAt", "tenantName", "registrationNo",
  "cooperativeNik", "operationType", "province", "city", "packageCode", "packageName"
)
SELECT
  'backfill_' || t."id",
  t."id",
  (CASE WHEN t."trialRequestedAt" IS NOT NULL AND t."trialApprovedAt" IS NULL
        THEN 'PENDING' ELSE 'APPROVED' END)::"RegistrationApplicationStatus",
  COALESCE(t."trialRequestedAt", t."createdAt"),
  t."trialApprovedAt",
  t."name",
  t."registrationNo",
  COALESCE(t."odsCooperativeNik", t."jatimCooperativeNik"),
  t."type",
  t."province",
  t."city",
  COALESCE(s."snapshot"->>'packageCode', p."code", ''),
  COALESCE(s."snapshot"->>'packageName', p."name")
FROM "Tenant" t
JOIN "TenantSubscription" s ON s."tenantId" = t."id" AND s."createdVia" = 'REGISTRATION'
JOIN "SubscriptionPackage" p ON p."id" = s."packageId";

REVOKE ALL ON TABLE "RegistrationApplication" FROM PUBLIC;
ALTER TABLE "RegistrationApplication" ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON "RegistrationApplication" FROM anon;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON "RegistrationApplication" FROM authenticated;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='siskop_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "RegistrationApplication" TO siskop_runtime;
    CREATE POLICY siskop_backend_access ON "RegistrationApplication" FOR ALL TO siskop_runtime USING (true) WITH CHECK (true);
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='siskop_backup') THEN
    GRANT SELECT ON "RegistrationApplication" TO siskop_backup;
    CREATE POLICY siskop_backup_read ON "RegistrationApplication" FOR SELECT TO siskop_backup USING (true);
  END IF;
END $$;
