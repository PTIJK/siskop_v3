ALTER TABLE "User" ALTER COLUMN "tenantId" DROP NOT NULL;
ALTER TABLE "User" ALTER COLUMN "roleId" DROP NOT NULL;
ALTER TABLE "User" ADD CONSTRAINT "User_platform_or_workspace_access"
  CHECK (("tenantId" IS NOT NULL AND "roleId" IS NOT NULL)
    OR ("isPlatformAdmin" AND "tenantId" IS NULL AND "roleId" IS NULL));

CREATE UNIQUE INDEX "User_platform_email_unique"
  ON "User" (lower("email")) WHERE "isPlatformAdmin" AND "tenantId" IS NULL;

ALTER TABLE "AuditLog" ALTER COLUMN "tenantId" DROP NOT NULL;
