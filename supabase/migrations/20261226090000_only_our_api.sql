-- The database's public address answers our own API only.
--
-- A Supabase database can be called by any browser: the app's public key and a borrower's session are enough, and row
-- level security decides what comes back. The borrower app no longer does that; it calls our API (api/_v1), which asks
-- the database as the borrower. So nobody else needs this door:
--
--   private.our_api_key    one random key per database, made the first time our server asks for it
--   public.our_api_key()   gives the key to our server, which proves itself with the service key it already has
--   public.only_our_api()  PostgREST runs this before every request: without the key, the answer is 403
--
-- Row level security stays exactly as it is, behind this. The service key works without the key. Signing in and file
-- links don't come through here. A new key: DELETE FROM private.our_api_key. Our servers pick it up by themselves.
-- To open the door again: ALTER ROLE authenticator RESET pgrst.db_pre_request; NOTIFY pgrst, 'reload config';
--
-- Apply it once the app that uses /api/v1 is live, never before.
-- Fresh databases: scripts/app_schema_baseline.py carries the setting on the role; the key makes itself.
--
-- compat: no phone app was ever released (Dec 2026), and browsers have the new app at their next page load.

BEGIN;

CREATE TABLE private.our_api_key (
  one      boolean     PRIMARY KEY DEFAULT true CHECK (one),
  key      text        NOT NULL DEFAULT gen_random_uuid()::text || gen_random_uuid()::text,
  made_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.our_api_key ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.our_api_key FROM PUBLIC, anon, authenticated, service_role;
-- The daily schema dump locks every table; row level security shows its login no rows.
GRANT USAGE ON SCHEMA private TO ci_readonly;
GRANT SELECT ON private.our_api_key TO ci_readonly;

CREATE FUNCTION public.our_api_key() RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO private.our_api_key DEFAULT VALUES ON CONFLICT (one) DO NOTHING;
  SELECT key FROM private.our_api_key;
$$;
REVOKE ALL ON FUNCTION public.our_api_key() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.our_api_key() TO service_role;

CREATE FUNCTION public.only_our_api() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF current_setting('role', true) = 'service_role' THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM private.our_api_key
             WHERE key = nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-ficium-key') THEN RETURN; END IF;
  RAISE SQLSTATE 'PT403' USING MESSAGE = 'This address answers Ficium''s own API only.';
END $$;
REVOKE ALL ON FUNCTION public.only_our_api() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.only_our_api() TO anon, authenticated, service_role;

ALTER ROLE authenticator SET pgrst.db_pre_request = 'public.only_our_api';
NOTIFY pgrst, 'reload config';

-- The other way in: live updates of these tables, straight to the browser. The app asks our API instead.
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT format('%I.%I', schemaname, tablename) FROM pg_publication_tables WHERE pubname = 'supabase_realtime' LOOP
    EXECUTE 'ALTER PUBLICATION supabase_realtime DROP TABLE ' || t;
  END LOOP;
END $$;

SELECT admin.migration_applied('20261226090000_only_our_api');

COMMIT;
