BEGIN;

CREATE FUNCTION enforce_numbering_registry_owner() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'MemberNumberRegistry' THEN
    IF NOT EXISTS (
      SELECT 1 FROM "AccountIdentifierReservation"
      WHERE value = NEW.number AND kind = 'V1'
        AND "tenantIdSnapshot" = NEW."tenantIdSnapshot" AND "memberIdSnapshot" = NEW."memberIdSnapshot"
    ) OR NOT EXISTS (
      SELECT 1 FROM "CooperativeNumberRegistry"
      WHERE code = NEW."cooperativeCode" AND "tenantId" = NEW."tenantIdSnapshot"
        AND "lastMemberSeq" >= NEW.sequence
    ) THEN RAISE EXCEPTION 'NUMBERING_WRONG_OWNER'; END IF;
  ELSIF NOT EXISTS (
    SELECT 1 FROM "AccountIdentifierReservation"
    WHERE value = NEW.value AND kind = 'LEGACY'
      AND "tenantIdSnapshot" = NEW."tenantIdSnapshot" AND "memberIdSnapshot" = NEW."memberIdSnapshot"
  ) THEN RAISE EXCEPTION 'NUMBERING_WRONG_OWNER'; END IF;
  IF NEW."memberPk" IS DISTINCT FROM NEW."memberIdSnapshot" THEN
    RAISE EXCEPTION 'NUMBERING_WRONG_OWNER';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "MemberNumberRegistry_owner" BEFORE INSERT ON "MemberNumberRegistry"
FOR EACH ROW EXECUTE FUNCTION enforce_numbering_registry_owner();
CREATE TRIGGER "MemberAccountAlias_owner" BEFORE INSERT ON "MemberAccountAlias"
FOR EACH ROW EXECUTE FUNCTION enforce_numbering_registry_owner();

-- The allocator can run in a BEFORE INSERT trigger on Member. Check the
-- reciprocal link after the statement or transaction has written that Member.
CREATE FUNCTION enforce_numbering_member_link() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'MemberNumberRegistry' THEN
    IF EXISTS (
      SELECT 1 FROM "MemberNumberRegistry" r
      WHERE r.number = NEW.number AND r."memberPk" IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "Member" m WHERE m.id = r."memberPk"
          AND m."tenantId" = r."tenantIdSnapshot" AND m."canonicalAccountNumber" = r.number
      )
    ) THEN RAISE EXCEPTION 'NUMBERING_WRONG_OWNER'; END IF;
  ELSIF EXISTS (
    SELECT 1 FROM "MemberAccountAlias" a
    WHERE a.value = NEW.value AND a."memberPk" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "Member" m WHERE m.id = a."memberPk" AND m."tenantId" = a."tenantIdSnapshot"
    )
  ) THEN RAISE EXCEPTION 'NUMBERING_WRONG_OWNER'; END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER "MemberNumberRegistry_member_link" AFTER INSERT ON "MemberNumberRegistry"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_numbering_member_link();
CREATE CONSTRAINT TRIGGER "MemberAccountAlias_member_link" AFTER INSERT ON "MemberAccountAlias"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_numbering_member_link();
-- A reservation is backed by the matching immutable identity at commit.
CREATE FUNCTION enforce_numbering_reservation_link() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (NEW.kind = 'V1' AND NOT EXISTS (
    SELECT 1 FROM "MemberNumberRegistry" r WHERE r.number = NEW.value
      AND r."tenantIdSnapshot" = NEW."tenantIdSnapshot" AND r."memberIdSnapshot" = NEW."memberIdSnapshot"
  )) OR (NEW.kind = 'LEGACY' AND NOT EXISTS (
    SELECT 1 FROM "MemberAccountAlias" a WHERE a.value = NEW.value
      AND a."tenantIdSnapshot" = NEW."tenantIdSnapshot" AND a."memberIdSnapshot" = NEW."memberIdSnapshot"
  )) THEN RAISE EXCEPTION 'NUMBERING_WRONG_OWNER'; END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER "AccountIdentifierReservation_identity_link"
AFTER INSERT ON "AccountIdentifierReservation" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_numbering_reservation_link();

CREATE FUNCTION prevent_live_numbering_detach() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'CooperativeNumberRegistry' THEN
    IF NEW."tenantId" IS NULL AND EXISTS (SELECT 1 FROM "Tenant" WHERE id = OLD."tenantId")
      THEN RAISE EXCEPTION 'NUMBERING_WRONG_OWNER'; END IF;
  ELSIF NEW."memberPk" IS NULL AND EXISTS (SELECT 1 FROM "Member" WHERE id = OLD."memberPk")
    THEN RAISE EXCEPTION 'NUMBERING_WRONG_OWNER';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "CooperativeNumberRegistry_live_link" BEFORE UPDATE OF "tenantId" ON "CooperativeNumberRegistry"
FOR EACH ROW EXECUTE FUNCTION prevent_live_numbering_detach();
CREATE TRIGGER "MemberNumberRegistry_live_link" BEFORE UPDATE OF "memberPk" ON "MemberNumberRegistry"
FOR EACH ROW EXECUTE FUNCTION prevent_live_numbering_detach();
CREATE TRIGGER "MemberAccountAlias_live_link" BEFORE UPDATE OF "memberPk" ON "MemberAccountAlias"
FOR EACH ROW EXECUTE FUNCTION prevent_live_numbering_detach();

REVOKE EXECUTE ON FUNCTION enforce_numbering_reservation_link(), prevent_live_numbering_detach() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION enforce_numbering_registry_owner(), enforce_numbering_member_link() FROM PUBLIC;
COMMIT;
