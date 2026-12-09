BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL transaction_timeout = '15s';

-- Deploy runs before API handoff. Only an operator can authorize this expansion
-- for the Contabo migration login, after draining and disconnecting the API.
DO $maintenance$
BEGIN
  IF session_user = 'siskop_migration' AND (
    current_setting('siskop.numbering_maintenance', true) IS DISTINCT FROM 'on'
    OR EXISTS (SELECT 1 FROM pg_stat_activity
               WHERE datname = current_database() AND usename = 'siskop_runtime')
  ) THEN
    RAISE EXCEPTION 'NUMBERING_MAINTENANCE_REQUIRED';
  END IF;
END $maintenance$;

-- Acquire Member first. A long Member reader must never hold up all Tenant reads.
LOCK TABLE "Member", "Tenant" IN ACCESS EXCLUSIVE MODE NOWAIT;
ALTER TABLE "Tenant" ADD COLUMN "numberingAllocatorEnabled" boolean NOT NULL DEFAULT false,
  ADD COLUMN "canonicalAccountDisplay" boolean NOT NULL DEFAULT false;
ALTER TABLE "Member" ADD COLUMN "canonicalAccountNumber" text UNIQUE,
  ALTER COLUMN "accountNumber" SET DEFAULT '';
CREATE TABLE "CooperativeCodeCounter" (
  id integer PRIMARY KEY CHECK (id = 1), "lastCode" integer NOT NULL CHECK ("lastCode" BETWEEN 0 AND 999)
);
INSERT INTO "CooperativeCodeCounter" VALUES (1, 0);
CREATE TABLE "CooperativeNumberRegistry" (
  code text PRIMARY KEY CHECK (code ~ '^[0-9]{3}$' AND code <> '000'),
  "tenantId" text UNIQUE REFERENCES "Tenant"(id) ON DELETE SET NULL,
  "originalTenantId" text UNIQUE NOT NULL,
  "lastMemberSeq" integer NOT NULL DEFAULT 0 CHECK ("lastMemberSeq" BETWEEN 0 AND 9999999),
  "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ("tenantId" IS NULL OR "tenantId" = "originalTenantId")
);
CREATE TABLE "AccountIdentifierReservation" (
  value text PRIMARY KEY, "tenantIdSnapshot" text NOT NULL,
  "memberIdSnapshot" text NOT NULL, kind text NOT NULL CHECK (kind IN ('LEGACY','V1'))
);
CREATE TABLE "MemberNumberRegistry" (
  number text PRIMARY KEY REFERENCES "AccountIdentifierReservation"(value),
  "cooperativeCode" text NOT NULL REFERENCES "CooperativeNumberRegistry"(code),
  sequence integer NOT NULL CHECK (sequence BETWEEN 1 AND 9999999),
  "tenantIdSnapshot" text NOT NULL, "memberIdSnapshot" text UNIQUE NOT NULL,
  "memberPk" text UNIQUE REFERENCES "Member"(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("cooperativeCode", sequence),
  CHECK (number = "cooperativeCode" || lpad(sequence::text, 7, '0'))
);
CREATE TABLE "MemberAccountAlias" (
  value text PRIMARY KEY REFERENCES "AccountIdentifierReservation"(value),
  "tenantIdSnapshot" text NOT NULL, "memberIdSnapshot" text NOT NULL,
  "memberPk" text REFERENCES "Member"(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, source text NOT NULL
);
CREATE INDEX "MemberAccountAlias_memberPk_idx" ON "MemberAccountAlias"("memberPk");
CREATE INDEX "Member_numbering_backfill_idx" ON "Member"("tenantId","createdAt",id) WHERE "canonicalAccountNumber" IS NULL;
CREATE TABLE "TenantMemberIdCounter" (
  "tenantId" text NOT NULL REFERENCES "Tenant"(id) ON DELETE CASCADE,
  prefix text NOT NULL, "lastSeq" integer NOT NULL CHECK ("lastSeq" >= 0),
  PRIMARY KEY ("tenantId", prefix)
);
CREATE TABLE "MemberCreationRequest" (
  "tenantId" text NOT NULL REFERENCES "Tenant"(id) ON DELETE CASCADE,
  key text NOT NULL, "payloadHash" text NOT NULL, "memberPk" text NOT NULL,
  PRIMARY KEY ("tenantId", key)
);
CREATE TABLE "NumberingRun" (
  id text PRIMARY KEY, "tenantIdSnapshot" text NOT NULL,
  mode text NOT NULL, "planHash" text NOT NULL, actor text NOT NULL,
  state text NOT NULL, "processed" integer NOT NULL DEFAULT 0,
  "startedAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "finishedAt" timestamp(3)
);
CREATE TABLE "NumberingRunItem" (
  "runId" text REFERENCES "NumberingRun"(id), "memberPk" text,
  "previousNumber" text NOT NULL, "canonicalNumber" text NOT NULL,
  PRIMARY KEY ("runId", "memberPk")
);

INSERT INTO "AccountIdentifierReservation" SELECT "accountNumber", "tenantId", id, 'LEGACY' FROM "Member";
INSERT INTO "MemberAccountAlias"(value,"tenantIdSnapshot","memberIdSnapshot","memberPk",source)
SELECT "accountNumber","tenantId",id,id,'expansion' FROM "Member";

CREATE FUNCTION enroll_cooperative_numbering(target text) RETURNS text
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE code_value text; next_code integer;
BEGIN
  PERFORM 1 FROM "Tenant" WHERE id = target FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NUMBERING_TENANT_UNKNOWN'; END IF;
  SELECT code INTO code_value FROM "CooperativeNumberRegistry" WHERE "tenantId" = target;
  IF FOUND THEN RETURN code_value; END IF;
  UPDATE "CooperativeCodeCounter" SET "lastCode" = "lastCode" + 1
    WHERE id = 1 AND "lastCode" < 999 RETURNING "lastCode" INTO next_code;
  IF NOT FOUND THEN RAISE EXCEPTION 'NUMBERING_CODE_EXHAUSTED'; END IF;
  code_value := lpad(next_code::text, 3, '0');
  INSERT INTO "CooperativeNumberRegistry"(code,"tenantId","originalTenantId") VALUES (code_value,target,target);
  RETURN code_value;
END $$;

CREATE FUNCTION allocate_number_for_member(target text, member_pk text) RETURNS text
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE code_value text; candidate text; counter integer;
BEGIN
  FOR attempt IN 1..10000 LOOP
    UPDATE "CooperativeNumberRegistry" SET "lastMemberSeq" = "lastMemberSeq" + 1
      WHERE "tenantId" = target AND "lastMemberSeq" < 9999999
      RETURNING code, "lastMemberSeq" INTO code_value,counter;
    IF NOT FOUND THEN
      IF EXISTS (SELECT 1 FROM "CooperativeNumberRegistry" WHERE "tenantId" = target) THEN
        RAISE EXCEPTION 'NUMBERING_SEQUENCE_EXHAUSTED';
      END IF;
      RAISE EXCEPTION 'NUMBERING_NOT_PROVISIONED';
    END IF;
    candidate := code_value || lpad(counter::text, 7, '0');
    INSERT INTO "AccountIdentifierReservation" VALUES (candidate,target,member_pk,'V1') ON CONFLICT DO NOTHING;
    IF FOUND THEN
      INSERT INTO "MemberNumberRegistry"(number,"cooperativeCode",sequence,"tenantIdSnapshot","memberIdSnapshot","memberPk")
        VALUES (candidate,code_value,counter,target,member_pk,member_pk);
      RETURN candidate;
    END IF;
  END LOOP;
  RAISE EXCEPTION 'NUMBERING_COLLISION_LIMIT';
END $$;

CREATE SEQUENCE legacy_member_account_seq MINVALUE 1000000000 MAXVALUE 9999999999 NO CYCLE;

CREATE FUNCTION protect_member_account_number() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE enabled boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT "numberingAllocatorEnabled" INTO enabled FROM "Tenant" WHERE id = NEW."tenantId";
    IF NEW."canonicalAccountNumber" IS NOT NULL THEN RAISE EXCEPTION 'NUMBERING_READ_ONLY'; END IF;
    IF NEW."accountNumber" = '' AND enabled THEN
      NEW."canonicalAccountNumber" := allocate_number_for_member(NEW."tenantId",NEW.id);
      NEW."accountNumber" := NEW."canonicalAccountNumber";
      RETURN NEW;
    END IF;
    IF enabled THEN RAISE EXCEPTION 'NUMBERING_ALLOCATOR_REQUIRED'; END IF;
    IF NEW."accountNumber" = '' THEN
      LOOP
        NEW."accountNumber" := 'ACC-' || nextval('legacy_member_account_seq')::text;
        INSERT INTO "AccountIdentifierReservation" VALUES (NEW."accountNumber",NEW."tenantId",NEW.id,'LEGACY') ON CONFLICT DO NOTHING;
        EXIT WHEN FOUND;
      END LOOP;
    ELSE
      INSERT INTO "AccountIdentifierReservation" VALUES (NEW."accountNumber",NEW."tenantId",NEW.id,'LEGACY');
    END IF;
    INSERT INTO "MemberAccountAlias"(value,"tenantIdSnapshot","memberIdSnapshot","memberPk",source)
      VALUES (NEW."accountNumber",NEW."tenantId",NEW.id,NEW.id,'legacy-writer');
    RETURN NEW;
  END IF;
  IF NEW."tenantId" <> OLD."tenantId" OR NEW.id <> OLD.id OR NEW."memberId" <> OLD."memberId"
    OR (OLD."canonicalAccountNumber" IS NOT NULL AND NEW."canonicalAccountNumber" IS DISTINCT FROM OLD."canonicalAccountNumber")
    THEN RAISE EXCEPTION 'NUMBERING_READ_ONLY'; END IF;
  IF NEW."canonicalAccountNumber" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "MemberNumberRegistry" WHERE number = NEW."canonicalAccountNumber"
      AND "tenantIdSnapshot" = NEW."tenantId" AND "memberPk" = NEW.id
  ) THEN RAISE EXCEPTION 'NUMBERING_WRONG_OWNER'; END IF;
  IF NEW."accountNumber" IS DISTINCT FROM OLD."accountNumber" AND NOT (
    NEW."accountNumber" IS NOT DISTINCT FROM NEW."canonicalAccountNumber" OR EXISTS (
      SELECT 1 FROM "MemberAccountAlias" WHERE value = NEW."accountNumber"
        AND "tenantIdSnapshot" = NEW."tenantId" AND "memberPk" = NEW.id
    )
  ) THEN RAISE EXCEPTION 'NUMBERING_READ_ONLY'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Member_account_identity_guard" BEFORE INSERT OR UPDATE OF id, "tenantId", "memberId", "accountNumber", "canonicalAccountNumber"
ON "Member" FOR EACH ROW EXECUTE FUNCTION protect_member_account_number();

-- Tenant/member links can be nulled by FK deletion. Snapshot ownership and values are permanent.
CREATE FUNCTION protect_numbering_tombstone() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'NUMBERING_TOMBSTONE'; END IF;
  IF TG_TABLE_NAME = 'CooperativeNumberRegistry' THEN
    IF NEW.code IS DISTINCT FROM OLD.code OR NEW."originalTenantId" IS DISTINCT FROM OLD."originalTenantId"
       OR NEW."lastMemberSeq" < OLD."lastMemberSeq"
       OR (NEW."tenantId" IS NOT NULL AND NEW."tenantId" IS DISTINCT FROM OLD."tenantId")
       THEN RAISE EXCEPTION 'NUMBERING_READ_ONLY'; END IF;
  ELSIF TG_TABLE_NAME = 'CooperativeCodeCounter' THEN
    IF NEW."lastCode" < OLD."lastCode" THEN RAISE EXCEPTION 'NUMBERING_READ_ONLY'; END IF;
  ELSIF TG_TABLE_NAME IN ('MemberNumberRegistry','MemberAccountAlias') THEN
    IF (to_jsonb(NEW) - 'memberPk') IS DISTINCT FROM (to_jsonb(OLD) - 'memberPk')
       OR (NEW."memberPk" IS NOT NULL AND NEW."memberPk" IS DISTINCT FROM OLD."memberPk")
       THEN RAISE EXCEPTION 'NUMBERING_READ_ONLY'; END IF;
  ELSE
    RAISE EXCEPTION 'NUMBERING_READ_ONLY';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "CooperativeNumberRegistry_tombstone" BEFORE UPDATE OR DELETE ON "CooperativeNumberRegistry"
FOR EACH ROW EXECUTE FUNCTION protect_numbering_tombstone();
CREATE TRIGGER "CooperativeCodeCounter_tombstone" BEFORE UPDATE OR DELETE ON "CooperativeCodeCounter"
FOR EACH ROW EXECUTE FUNCTION protect_numbering_tombstone();
CREATE TRIGGER "AccountIdentifierReservation_tombstone" BEFORE UPDATE OR DELETE ON "AccountIdentifierReservation"
FOR EACH ROW EXECUTE FUNCTION protect_numbering_tombstone();
CREATE TRIGGER "MemberNumberRegistry_tombstone" BEFORE UPDATE OR DELETE ON "MemberNumberRegistry"
FOR EACH ROW EXECUTE FUNCTION protect_numbering_tombstone();
CREATE TRIGGER "MemberAccountAlias_tombstone" BEFORE UPDATE OR DELETE ON "MemberAccountAlias"
FOR EACH ROW EXECUTE FUNCTION protect_numbering_tombstone();

DO $protect$
DECLARE tbl text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    FOREACH tbl IN ARRAY ARRAY['CooperativeCodeCounter','CooperativeNumberRegistry','AccountIdentifierReservation','MemberNumberRegistry','MemberAccountAlias','TenantMemberIdCounter','MemberCreationRequest','NumberingRun','NumberingRunItem'] LOOP
      EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC, anon, authenticated',tbl);
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',tbl);
    END LOOP;
  END IF;
END $protect$;
REVOKE EXECUTE ON FUNCTION enroll_cooperative_numbering(text), allocate_number_for_member(text,text), protect_member_account_number(), protect_numbering_tombstone() FROM PUBLIC;
COMMIT;
