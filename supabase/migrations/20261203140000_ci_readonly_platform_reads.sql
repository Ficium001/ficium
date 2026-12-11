-- ci_readonly: the few platform rows the App DB drift check records.
--
-- scripts/app_schema_baseline.py snapshots, besides the Ficium schemas, the platform state that is
-- part of the app: storage bucket settings, cron job definitions and the NAMES of Vault secrets
-- (never their values). Column-level grants, exactly those columns:
--   storage.buckets  id, name, public, file_size_limit, allowed_mime_types  (not storage.objects)
--   cron.job         jobname, schedule, command
--   vault.secrets    name   (not secret; vault.decrypted_secrets stays unreadable)
-- Policies and triggers on auth/storage are read from the catalog, which needs no grant.
-- Supabase default, noted: cron.job_run_details is readable by every role (PUBLIC); run history only.
--
-- compat: grants only.

BEGIN;

GRANT USAGE ON SCHEMA storage, cron, vault TO ci_readonly;
GRANT SELECT (id, name, public, file_size_limit, allowed_mime_types) ON storage.buckets TO ci_readonly;
GRANT SELECT (jobname, schedule, command) ON cron.job TO ci_readonly;
GRANT SELECT (name) ON vault.secrets TO ci_readonly;

SELECT admin.migration_applied('20261203140000_ci_readonly_platform_reads');

COMMIT;
