\set ON_ERROR_STOP on
DO $$
DECLARE
  table_name text;
  occupied boolean;
BEGIN
  IF current_database() <> 'moneymind_portfolio' OR current_user <> 'release_owner'
     OR session_user <> current_user
     OR NOT EXISTS (SELECT FROM pg_database
                    WHERE datname = current_database() AND pg_get_userbyid(datdba) = current_user)
     OR (SELECT count(*) FROM public."_prisma_migrations"
         WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) <> 10 THEN
    RAISE EXCEPTION 'Portfolio seed target refused';
  END IF;
  LOCK TABLE public."User" IN SHARE ROW EXCLUSIVE MODE;
  FOR table_name IN
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I)', table_name) INTO occupied;
    IF occupied THEN RAISE EXCEPTION 'Portfolio seed requires empty application tables'; END IF;
  END LOOP;
END $$;
