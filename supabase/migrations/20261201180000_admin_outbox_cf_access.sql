-- Admin outbox cron through Cloudflare Access.
--
-- After the cutover the admin API sits behind Cloudflare Access (admin-app<suffix>.ficium.net).
-- The cron now also sends an Access service token that is valid for /api/outbox-dispatch only
-- (ficium-infra terraform/cloudflare/modules/environment/machine_access.tf). The origin still
-- checks CRON_SECRET: two independent locks.
--
-- Vault, per environment (values from `terraform output machine_tokens`, set in the SQL editor):
--   admin_outbox_cf_access_id      Access service token client id
--   admin_outbox_cf_access_secret  Access service token client secret
--   admin_outbox_dispatch_url      switched at cutover to https://admin-app<suffix>.ficium.net/api/outbox-dispatch
--
-- Without the two Access entries the call is unchanged, so the Vercel URL keeps working until
-- cutover. A non-https URL is refused: the bearer secret never travels in clear text.

BEGIN;

CREATE OR REPLACE FUNCTION admin.trigger_outbox_dispatch() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_url text; v_secret text; v_cf_id text; v_cf_secret text; v_headers jsonb;
BEGIN
  SELECT decrypted_secret INTO v_url       FROM vault.decrypted_secrets WHERE name = 'admin_outbox_dispatch_url';
  SELECT decrypted_secret INTO v_secret    FROM vault.decrypted_secrets WHERE name = 'admin_outbox_cron_secret';
  SELECT decrypted_secret INTO v_cf_id     FROM vault.decrypted_secrets WHERE name = 'admin_outbox_cf_access_id';
  SELECT decrypted_secret INTO v_cf_secret FROM vault.decrypted_secrets WHERE name = 'admin_outbox_cf_access_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN RETURN; END IF;
  IF v_url !~ '^https://' THEN
    RAISE WARNING 'admin outbox dispatch: refusing non-https URL';
    RETURN;
  END IF;

  v_headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret);
  IF v_cf_id IS NOT NULL AND v_cf_secret IS NOT NULL THEN
    v_headers := v_headers || jsonb_build_object('CF-Access-Client-Id', v_cf_id,
                                                 'CF-Access-Client-Secret', v_cf_secret);
  END IF;

  PERFORM net.http_get(url := v_url, headers := v_headers, timeout_milliseconds := 30000);
END $$;
REVOKE ALL ON FUNCTION admin.trigger_outbox_dispatch() FROM PUBLIC, anon, authenticated;

SELECT admin.migration_applied('20261201180000_admin_outbox_cf_access');

COMMIT;
