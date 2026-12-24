-- The read-only CI login sees only what the checks use (same design as Portal DB db/119).
--
-- 20261203100000 let ci_readonly read every table past row level security: clients, identity
-- checks, documents, chats, loans, notifications, all behind one password kept in GitHub.
--
-- Now it is an ordinary role: row level security applies, so a table shows it no rows unless a
-- policy says so, and new tables start private.
--   Table SELECT stays: pg_dump --schema-only needs it to lock what it dumps. Without a policy it
--   returns nothing.
--   Policies: two tables with no personal data, the migration ledger and hourly API counts.
--   Views admin.check_*: the other checks, with just the columns they read. They run with their
--   owner's rights on purpose and are granted to ci_readonly alone. Scheduled jobs and storage
--   buckets have row rules of their own, so without a view those checks would pass on nothing.
-- Used by scripts/app_schema_baseline.py here, and reconcile.py and canary.py in
-- ficium-portal-api. A new check adds its own view or policy.
--
-- Known gap, unchanged: schema net belongs to Supabase and is open to every login.
--
-- compat: only the CI login changes; nothing an installed app uses.

BEGIN;

CREATE VIEW admin.check_request AS
  SELECT id, status::text AS status, accepted_bid_id FROM public.requests;
CREATE VIEW admin.check_deal_progress AS
  SELECT request_id FROM integration.deal_progress;
CREATE VIEW admin.check_outbox AS
  SELECT created_at, delivered_at, attempts, last_error FROM integration.outbox;
CREATE VIEW admin.check_emit_error AS
  SELECT at FROM integration.emit_error;
CREATE VIEW admin.check_cron_job AS
  SELECT jobname, schedule, command FROM cron.job;
CREATE VIEW admin.check_cron_run AS
  SELECT j.jobname, j.active, d.status, d.start_time, d.return_message
    FROM cron.job_run_details d JOIN cron.job j ON j.jobid = d.jobid;
CREATE VIEW admin.check_bucket AS
  SELECT id, name, public, file_size_limit, allowed_mime_types FROM storage.buckets;

DO $$
DECLARE v text;
BEGIN
  FOREACH v IN ARRAY ARRAY['check_request', 'check_deal_progress', 'check_outbox', 'check_emit_error',
                           'check_cron_job', 'check_cron_run', 'check_bucket'] LOOP
    EXECUTE format('REVOKE ALL ON admin.%I FROM PUBLIC, anon, authenticated, service_role', v);
    EXECUTE format('GRANT SELECT ON admin.%I TO ci_readonly', v);
    EXECUTE format('COMMENT ON VIEW admin.%I IS %L', v,
      'For the read-only CI checks. Runs with its owner''s rights: add no personal detail, grant to no one else.');
  END LOOP;
END $$;

CREATE POLICY schema_migration_ci ON admin.schema_migration FOR SELECT TO ci_readonly USING (true);
CREATE POLICY api_traffic_hour_ci ON admin.api_traffic_hour FOR SELECT TO ci_readonly USING (true);

-- Request figures, computed with the owner's rights; no check reads them.
REVOKE SELECT ON public.v_request_patterns FROM ci_readonly;

ALTER ROLE ci_readonly NOBYPASSRLS;
COMMENT ON ROLE ci_readonly IS
  'Read-only login for CI checks (schema-baseline, reconcile, canary). Row level security applies: it sees only admin.check_* and the tables with a policy for it. Password set by hand in the Supabase SQL editor, held in Doppler github-ci.';

DO $$
BEGIN
  IF (SELECT rolbypassrls OR rolsuper FROM pg_roles WHERE rolname = 'ci_readonly') THEN
    RAISE EXCEPTION 'ci_readonly still reads past row level security';
  END IF;
END $$;

SELECT admin.migration_applied('20261223110000_ci_login_reads_less');

COMMIT;
