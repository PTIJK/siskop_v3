BEGIN;

-- Existing conflicts require an explicit account assignment before rollout.
-- Unique index creation rejects conflicts without deleting or reassigning users.
CREATE UNIQUE INDEX "User_cooperative_staff_email_key"
ON "User" (lower(btrim("email"))) WHERE NOT "isPlatformAdmin";

CREATE UNIQUE INDEX "User_identityId_key" ON "User" ("identityId");
DROP INDEX "User_identityId_tenantId_key";

COMMIT;
