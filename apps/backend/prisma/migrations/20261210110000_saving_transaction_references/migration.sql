BEGIN;

CREATE SEQUENCE "SavingTransaction_reference_seq" AS bigint NO CYCLE;
ALTER TABLE "SavingTransaction" ADD COLUMN "reference" TEXT, ADD COLUMN "balanceAfter" DECIMAL(15,2);
CREATE UNIQUE INDEX "SavingTransaction_reference_key" ON "SavingTransaction"("reference");

CREATE FUNCTION assign_saving_transaction_reference() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  cooperative_code text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."reference" IS DISTINCT FROM OLD."reference" THEN
      RAISE EXCEPTION 'Transaction reference is immutable';
    END IF;
    RETURN NEW;
  END IF;
  SELECT "code" INTO cooperative_code FROM public."CooperativeNumberRegistry" WHERE "tenantId" = NEW."tenantId";
  NEW."reference" := 'SV-' || to_char(timezone('Asia/Jakarta', NEW."createdAt" AT TIME ZONE 'UTC'), 'YYYYMMDD')
    || '-' || COALESCE(cooperative_code, NEW."tenantId") || '-' || nextval('public."SavingTransaction_reference_seq"');
  RETURN NEW;
END;
$$;
CREATE TRIGGER "SavingTransaction_reference"
BEFORE INSERT OR UPDATE OF "reference" ON "SavingTransaction"
FOR EACH ROW EXECUTE FUNCTION assign_saving_transaction_reference();

ALTER TABLE "AuditLog" ADD COLUMN "reference" TEXT;
CREATE INDEX "AuditLog_tenantId_reference_idx" ON "AuditLog"("tenantId", "reference");

CREATE FUNCTION prevent_audit_log_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Audit log entries are append-only';
END;
$$;
CREATE TRIGGER "AuditLog_append_only"
BEFORE UPDATE ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_update();

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'siskop_runtime') THEN
    GRANT USAGE, SELECT ON SEQUENCE "SavingTransaction_reference_seq" TO siskop_runtime;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'siskop_backup') THEN
    GRANT SELECT ON SEQUENCE "SavingTransaction_reference_seq" TO siskop_backup;
  END IF;
END;
$$;
COMMIT;
