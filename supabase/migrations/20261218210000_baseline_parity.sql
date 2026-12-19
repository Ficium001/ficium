-- Make a fresh build from supabase/ match the live App DB again (schema-baseline
-- check, red since 17 Dec). No behaviour changes:
--
--  * Trigger-only functions get no EXECUTE for anyone. A trigger function can't be
--    called directly anyway; this just stops a fresh build granting it by default.
--  * set_named_bidder_consent is for signed-in borrowers only: no service_role
--    grant (matches live).
--  * ci_readonly reads integration.identity_disclosure like every other table there
--    (live already has it through default privileges).
--
-- The function bodies whose comments were missing on live are re-created on live
-- from their original migrations; nothing about them changes here.

BEGIN;

REVOKE ALL ON FUNCTION public.guard_locked_vault_document() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.kyc_vault_follow_decision()   FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.set_named_bidder_consent(uuid, boolean) FROM service_role;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ci_readonly') THEN
    GRANT SELECT ON integration.identity_disclosure TO ci_readonly;
  END IF;
END $$;

SELECT admin.migration_applied('20261218210000_baseline_parity');

COMMIT;
