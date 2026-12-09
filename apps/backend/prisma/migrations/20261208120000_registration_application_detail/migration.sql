-- NXCP-254. The rest of the registration form, the registry check and the decision.
-- Rollback: ALTER TABLE "RegistrationApplication" DROP COLUMN for each column added below.
ALTER TABLE "RegistrationApplication"
  ADD COLUMN "address" TEXT,
  ADD COLUMN "firstUnitType" TEXT,
  ADD COLUMN "referralCode" TEXT,
  ADD COLUMN "billingCycle" "BillingCycle",
  ADD COLUMN "featureKeys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "addons" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "supportPlanCode" TEXT,
  ADD COLUMN "quotedAmountPerCycle" DECIMAL(15,2),
  ADD COLUMN "adminName" TEXT,
  ADD COLUMN "adminEmail" TEXT,
  ADD COLUMN "adminNikSealed" TEXT,
  ADD COLUMN "registryStatus" TEXT,
  ADD COLUMN "registrySource" TEXT,
  ADD COLUMN "registryName" TEXT,
  ADD COLUMN "registryNo" TEXT,
  ADD COLUMN "decidedById" TEXT,
  ADD COLUMN "rejectionReason" TEXT,
  ADD COLUMN "rejectionNote" TEXT;

-- backfill:start
UPDATE "RegistrationApplication" a SET
  "address" = t."address",
  "billingCycle" = s."billingCycle",
  "featureKeys" = COALESCE(s."selectedFeatureKeys", ARRAY[]::TEXT[]),
  "addons" = s."addons",
  "supportPlanCode" = (SELECT p."code" FROM "SupportPlan" p WHERE p."id" = s."supportPlanId"),
  "quotedAmountPerCycle" = s."amountPerCycle",
  "registryStatus" = CASE WHEN t."odsVerifiedAt" IS NOT NULL OR t."jatimVerifiedAt" IS NOT NULL THEN 'MATCH' END,
  "registrySource" = CASE WHEN t."jatimVerifiedAt" IS NOT NULL THEN 'JATIM' WHEN t."odsVerifiedAt" IS NOT NULL THEN 'ODS' END
FROM "Tenant" t
JOIN "TenantSubscription" s ON s."tenantId" = t."id"
WHERE a."tenantId" = t."id";

UPDATE "RegistrationApplication" a SET "adminName" = u."name", "adminEmail" = u."email"
FROM (
  SELECT DISTINCT ON ("tenantId") "tenantId", "name", "email" FROM "User"
  WHERE "isPlatformAdmin" = false ORDER BY "tenantId", "createdAt"
) u
WHERE a."tenantId" = u."tenantId";

UPDATE "RegistrationApplication" a SET "firstUnitType" = c."type"
FROM (SELECT DISTINCT ON ("tenantId") "tenantId", "type" FROM "CooperativeUnit" ORDER BY "tenantId", "createdAt") c
WHERE a."tenantId" = c."tenantId";

UPDATE "RegistrationApplication" a SET "referralCode" = r."codeUsed"
FROM "TenantReferral" r
WHERE a."tenantId" = r."tenantId" AND r."source" = 'REGISTRATION';
-- backfill:end
