-- ci_readonly, the login behind the GitHub checks: it can lock every table for the schema dump,
-- and it sees no client, document or message. Changes nothing (rolled back).
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/ci_login.test.sql
\set ON_ERROR_STOP 1
BEGIN;

SET LOCAL session_replication_role = replica;  -- fixtures only: no triggers, no foreign keys
INSERT INTO public.clients (id, email) VALUES ('00000000-0000-4000-8000-0000000000c1', 'me@ci.test');
INSERT INTO public.requests (id, client_id, product_type, amount, status)
  VALUES ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000c1', 'mortgage', 1500000, 'open');
SET LOCAL session_replication_role = origin;

DO $$
DECLARE
  -- Everything the login may see. Adding to these lists is a decision: no personal detail.
  open_tables constant text[] := ARRAY['admin.schema_migration', 'admin.api_traffic_hour',
    'public.market_data', 'public.market_deposit_rates', 'public.market_fx_rates', 'public.market_lending_rates',
    'public.market_news', 'public.market_stories', 'public.request_message_template'];  -- public to every visitor
  open_views constant text[] := ARRAY['admin.check_bucket', 'admin.check_cron_job', 'admin.check_cron_run',
    'admin.check_deal_progress', 'admin.check_emit_error', 'admin.check_outbox', 'admin.check_request'];
  ours constant text[] := ARRAY['admin', 'fico', 'finance', 'integration', 'private', 'public', 'security', 'vault_extract'];
  wrong text; n bigint; r record;
BEGIN
  ASSERT NOT (SELECT rolbypassrls OR rolsuper FROM pg_roles WHERE rolname = 'ci_readonly'), 'an ordinary role';
  ASSERT NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member = 'ci_readonly'::regrole), 'a member of nothing';

  SELECT string_agg(c.oid::regclass::text, ', ') INTO wrong FROM pg_class c
   WHERE c.relkind IN ('r', 'p') AND NOT c.relrowsecurity AND c.relnamespace::regnamespace::text = ANY (ours);
  ASSERT wrong IS NULL, 'row level security is off: ' || wrong;

  SELECT string_agg(DISTINCT x.t, ', ') INTO wrong FROM (
    SELECT format('%I.%I', c.relnamespace::regnamespace, c.relname) t FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
     WHERE c.relnamespace::regnamespace::text = ANY (ours) AND p.polcmd IN ('r', '*')
       AND (0 = ANY (p.polroles) OR 'ci_readonly'::regrole = ANY (p.polroles))) x
   WHERE x.t <> ALL (open_tables);
  ASSERT wrong IS NULL, 'a policy opens to the CI login: ' || wrong;

  SELECT string_agg(x.t, ', ') INTO wrong FROM (
    SELECT format('%I.%I', c.relnamespace::regnamespace, c.relname) t FROM pg_class c
     WHERE c.relkind IN ('v', 'm') AND c.relnamespace::regnamespace::text = ANY (ours)
       AND has_table_privilege('ci_readonly', c.oid, 'SELECT')
       AND NOT coalesce(c.reloptions && ARRAY['security_invoker=on', 'security_invoker=true'], false)) x
   WHERE x.t <> ALL (open_views);
  ASSERT wrong IS NULL, 'a view that skips the rules is open to the CI login: ' || wrong;

  SELECT string_agg(c.relname || ' to ' || u, ', ') INTO wrong
    FROM pg_class c, unnest(ARRAY['anon', 'authenticated', 'service_role']) u
   WHERE c.relnamespace = 'admin'::regnamespace AND c.relname LIKE 'check\_%' AND has_table_privilege(u, c.oid, 'SELECT');
  ASSERT wrong IS NULL, 'check views are for the CI login only: ' || wrong;

  -- For real, as the login: lock every table, and read each one.
  PERFORM set_config('role', 'ci_readonly', true);
  FOR r IN SELECT format('%I.%I', c.relnamespace::regnamespace, c.relname) t FROM pg_class c
            WHERE c.relkind IN ('r', 'p') AND c.relnamespace::regnamespace::text = ANY (ours)
              AND has_schema_privilege(c.relnamespace, 'USAGE') LOOP
    EXECUTE format('LOCK TABLE %s IN ACCESS SHARE MODE', r.t);
    CONTINUE WHEN r.t = ANY (open_tables);
    EXECUTE format('SELECT count(*) FROM %s', r.t) INTO n;
    ASSERT n = 0, r.t || ' shows rows to the CI login';
  END LOOP;

  ASSERT (SELECT status FROM admin.check_request WHERE id = '00000000-0000-4000-8000-0000000000c2') = 'open';
  ASSERT (SELECT count(*) FROM admin.schema_migration) > 0, 'the ledger is readable';
  ASSERT (SELECT count(*) FROM admin.check_cron_job) > 0, 'scheduled jobs are seen, not hidden by their row rules';
  ASSERT (SELECT count(*) FROM admin.check_bucket) > 0, 'buckets are seen, not hidden by their row rules';
  PERFORM count(*) FROM admin.check_cron_run;
  PERFORM count(*) FROM admin.check_outbox;
  PERFORM count(*) FROM admin.check_emit_error;
  PERFORM count(*) FROM admin.check_deal_progress;
  PERFORM set_config('role', 'none', true);
END $$;

ROLLBACK;
