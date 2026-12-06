BEGIN;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO siskop_runtime, siskop_backup;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO siskop_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO siskop_runtime;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO siskop_runtime;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO siskop_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO siskop_backup;
REVOKE ALL ON public._prisma_migrations FROM siskop_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE siskop_owner IN SCHEMA public GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO siskop_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE siskop_owner IN SCHEMA public GRANT SELECT ON TABLES TO siskop_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE siskop_owner IN SCHEMA public GRANT USAGE,SELECT ON SEQUENCES TO siskop_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE siskop_owner IN SCHEMA public GRANT SELECT ON SEQUENCES TO siskop_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE siskop_owner IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE siskop_owner IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO siskop_runtime;
DO $policies$
DECLARE t record;
BEGIN
 FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public' LOOP
   EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t.tablename);
   IF t.tablename <> '_prisma_migrations' THEN
     EXECUTE format('DROP POLICY IF EXISTS siskop_backend_access ON public.%I',t.tablename);
     EXECUTE format('CREATE POLICY siskop_backend_access ON public.%I TO siskop_runtime USING (true) WITH CHECK (true)',t.tablename);
   END IF;
   EXECUTE format('DROP POLICY IF EXISTS siskop_backup_read ON public.%I',t.tablename);
   EXECUTE format('CREATE POLICY siskop_backup_read ON public.%I FOR SELECT TO siskop_backup USING (true)',t.tablename);
 END LOOP;
END
$policies$;
COMMIT;
