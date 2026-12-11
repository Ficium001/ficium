-- pg_net registered in schema `public` (Supabase security advisor 0014). Low value, low risk:
-- its functions live in schema `net` either way; this only stops the extension being owned
-- by `public`. pg_net cannot be moved (not relocatable), so it is dropped and re-created in
-- `extensions`, as Supabase documents for this lint. Supabase's event trigger
-- extensions.grant_pg_net_access re-grants the usual access on CREATE EXTENSION.
--
-- Users (2 cron jobs, 5 functions) call net.http_* by name at run time: unaffected. Lost: the
-- response log net._http_response (diagnostics only). Refuses to run if a request is queued.
--
-- compat: no app-facing object changes; the phone apps never call pg_net.

BEGIN;

DO $$
BEGIN
  IF (SELECT extnamespace::regnamespace::text FROM pg_extension WHERE extname = 'pg_net') IS DISTINCT FROM 'public' THEN
    RAISE NOTICE 'pg_net is not in public: nothing to do';
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM net.http_request_queue) THEN
    RAISE EXCEPTION 'pg_net has queued requests: run again in a minute';
  END IF;
  DROP EXTENSION pg_net;
  CREATE EXTENSION pg_net WITH SCHEMA extensions;
  IF to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') IS NULL THEN
    RAISE EXCEPTION 'net.http_post is missing after re-creating pg_net';
  END IF;
  IF NOT has_function_privilege('postgres', 'net.http_post(text, jsonb, jsonb, jsonb, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'postgres lost EXECUTE on net.http_post';
  END IF;
END $$;

SELECT admin.migration_applied('20261211101000_pg_net_out_of_public');

COMMIT;
