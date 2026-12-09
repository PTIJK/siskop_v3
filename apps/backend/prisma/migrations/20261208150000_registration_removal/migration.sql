-- NXCP-256. When an approved tenant is removed for non-payment, so its personal data can expire.
-- Rollback: ALTER TABLE "RegistrationApplication" DROP COLUMN "tenantRemovedAt";
ALTER TABLE "RegistrationApplication" ADD COLUMN "tenantRemovedAt" TIMESTAMP(3);
