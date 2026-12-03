-- ci_readonly: the database login for read-only CI checks.
--
-- Until now the CI jobs that read the App DB (ficium schema-baseline, ficium-portal-api reconcile
-- and canary) connected with the full `postgres` credential, so a leaked GitHub secret could rewrite
-- production data. They only read. This role can read every Ficium-owned table and write nothing
-- (phase 1b, ficium-infra docs/SECRETS_REGISTRY.md "github-ci"). Same design as Portal DB db/079.
--
--   LOGIN, no password   Created unusable; the owner sets it in the Supabase SQL editor, so it
--                        never passes through git or chat.
--   BYPASSRLS            reconcile counts rows for every client; under RLS it would see zero.
--                        Nothing is granted to write.
--   read only            default_transaction_read_only = on, as a second lock.
--   limits               5 connections, 120 s per statement.
--   default privileges   tables postgres creates later in these schemas are readable
--                        automatically: adding a table never needs a CI grant.
--
-- Not for the integration test suites, which write test rows: they use APP_DB_TEST_DSN.
--
-- Known gap (Supabase platform default, not fixable from our role): schema `net`
-- and its table net.http_request_queue are usable and writable by PUBLIC (owned
-- by supabase_admin). Like every login, this role could queue an outbound HTTP
-- request through pg_net. Closed when pg_net is removed (phase 5: jobs move to a
-- worker). Still far narrower than the postgres credential CI used before.
--
-- compat: adds a role and grants only; nothing an installed app uses changes.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ci_readonly') THEN
    CREATE ROLE ci_readonly LOGIN BYPASSRLS NOINHERIT CONNECTION LIMIT 5;
  END IF;
END
$$;

ALTER ROLE ci_readonly SET default_transaction_read_only = on;
ALTER ROLE ci_readonly SET statement_timeout = '120s';

COMMENT ON ROLE ci_readonly IS
  'Read-only login for CI checks (schema-baseline, reconcile, canary). Password set by hand in the Supabase SQL editor, held in Doppler github-ci. Writes nothing.';

-- The Ficium-owned schemas (the same list scripts/app_schema_baseline.py dumps).
DO $$
DECLARE
  s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['admin', 'fico', 'finance', 'integration', 'public', 'vault_extract']
  LOOP
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = s);
    EXECUTE format('GRANT USAGE ON SCHEMA %I TO ci_readonly', s);
    EXECUTE format('GRANT SELECT ON ALL TABLES IN SCHEMA %I TO ci_readonly', s);
    EXECUTE format('GRANT SELECT ON ALL SEQUENCES IN SCHEMA %I TO ci_readonly', s);
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA %I GRANT SELECT ON TABLES TO ci_readonly', s);
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA %I GRANT SELECT ON SEQUENCES TO ci_readonly', s);
  END LOOP;
END
$$;

SELECT admin.migration_applied('20261203100000_ci_readonly_role');

COMMIT;
