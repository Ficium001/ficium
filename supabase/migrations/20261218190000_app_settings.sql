-- App settings set in the app admin site (KJ, 18 Dec 2026: "all the parameters
-- that affect the app are present in the admin app").
--
-- The admin DB already owns config.setting and syncs each change here through
-- 'config.setting_changed' -> admin._sync_config -> admin.platform_config.
-- That path existed, but nothing read admin.platform_config, so every setting
-- was dead. This migration:
--
--   1. adds the settings the app and API now read (same values as the code
--      had, so nothing changes until an admin changes it);
--   2. validates each synced value against the same type and bounds the admin
--      DB enforces (defence in depth: a bad event can't set a 0-minute lock);
--   3. removes five bank-side settings nothing ever read (bids, webhooks,
--      marketplace visibility): the bank portal has its own rules;
--   4. gives the app two read paths: app_settings() for the few values the
--      borrower app needs on screen (anyone may read: they are visible in the
--      UI anyway) and app_settings_server() for the API (service role only).
--
-- Security-sensitive values (lock timers, password length, KYC thresholds,
-- scan limits) can only be loosened with a second admin's approval in the
-- admin DB; this side only applies what arrives.

BEGIN;

-- ---------------------------------------------------------------- 1. values
ALTER TABLE admin.platform_config
  ADD COLUMN value_type text NOT NULL DEFAULT 'string'
    CHECK (value_type IN ('boolean', 'integer', 'string', 'string_list')),
  ADD COLUMN min_value numeric,
  ADD COLUMN max_value numeric;

UPDATE admin.platform_config SET value_type = CASE jsonb_typeof(value)
  WHEN 'boolean' THEN 'boolean' WHEN 'number' THEN 'integer' ELSE 'string' END;

DELETE FROM admin.platform_config
 WHERE key IN ('bid.default_window_minutes', 'bid.max_per_request', 'marketplace.open_to_all',
               'webhook.max_retries', 'webhook.backoff_base_ms');

INSERT INTO admin.platform_config (key, value, value_type, min_value, max_value, description) VALUES
  ('app.fia_enabled',                    'true',  'boolean', NULL, NULL, 'Fia, the AI adviser, is available to borrowers'),
  ('app.fia_free_messages',              '3',     'integer', 0,    100,  'Fia messages a borrower gets before the free allowance is used'),
  ('app.ai_chat_daily_limit',            '60',    'integer', 0,    1000, 'Fia chat messages per borrower per day'),
  ('app.ai_market_daily_limit',          '120',   'integer', 0,    2000, 'AI market summaries per borrower per day'),
  ('security.app_idle_lock_minutes',     '15',    'integer', 1,    60,   'Phone app locks after this many minutes without use'),
  ('security.app_background_grace_seconds','60',  'integer', 0,    600,  'Phone app locks when reopened after this long in the background'),
  ('security.password_min_length',       '10',    'integer', 8,    64,   'Minimum password length at signup and password change'),
  ('kyc.review_risk_score',              '30',    'integer', 10,   90,   'A KYC risk score at or above this goes to manual review'),
  ('kyc.spoof_reject_score',             '40',    'integer', 20,   100,  'A selfie spoof score at or above this rejects the KYC'),
  ('kyc.id_confidence_min',              '70',    'integer', 50,   95,   'Minimum confidence that the upload is an identity document'),
  ('kyc.scan_limit_anon_per_hour',       '10',    'integer', 1,    100,  'NIC scans per hour per network before sign-in'),
  ('kyc.scan_limit_user_per_hour',       '30',    'integer', 1,    200,  'NIC scans per hour per signed-in borrower'),
  ('kyc.signup_photo_retention_hours',   '72',    'integer', 1,    168,  'How long an unclaimed signup NIC photo is kept'),
  ('kyc.countries',
   '["Mauritius","Réunion","Madagascar","Seychelles","Comoros","India","South Africa","France","United Kingdom","United States","Canada","China","Other"]',
   'string_list', NULL, NULL, 'Countries offered for nationality and residence on the KYC form');

-- ---------------------------------------------------------------- 2. sync
CREATE OR REPLACE FUNCTION admin._sync_config(p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE s admin.platform_config; v jsonb := p->'value'; n numeric;
BEGIN
  SELECT * INTO s FROM admin.platform_config WHERE key = p->>'key' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown platform setting %', p->>'key' USING ERRCODE = '22023'; END IF;
  CASE s.value_type
    WHEN 'boolean' THEN
      IF jsonb_typeof(v) <> 'boolean' THEN RAISE EXCEPTION 'setting % must be true or false', s.key USING ERRCODE = '22023'; END IF;
    WHEN 'integer' THEN
      IF jsonb_typeof(v) <> 'number' THEN RAISE EXCEPTION 'setting % must be a number', s.key USING ERRCODE = '22023'; END IF;
      n := v::text::numeric;
      IF n % 1 <> 0 OR (s.min_value IS NOT NULL AND n < s.min_value) OR (s.max_value IS NOT NULL AND n > s.max_value) THEN
        RAISE EXCEPTION 'setting % out of range', s.key USING ERRCODE = '22023';
      END IF;
    WHEN 'string_list' THEN
      IF jsonb_typeof(v) <> 'array' OR jsonb_array_length(v) = 0 OR jsonb_array_length(v) > 300
         OR EXISTS (SELECT 1 FROM jsonb_array_elements(v) e WHERE jsonb_typeof(e) <> 'string' OR length(e #>> '{}') NOT BETWEEN 1 AND 80) THEN
        RAISE EXCEPTION 'setting % must be a list of 1-300 short names', s.key USING ERRCODE = '22023';
      END IF;
    ELSE
      IF jsonb_typeof(v) <> 'string' OR length(v #>> '{}') > 500 THEN RAISE EXCEPTION 'setting % must be text', s.key USING ERRCODE = '22023'; END IF;
  END CASE;
  UPDATE admin.platform_config SET value = v, updated_at = now() WHERE key = s.key;
END $$;
REVOKE ALL ON FUNCTION admin._sync_config(jsonb) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- 3. reads
-- On screen in the borrower app. Nothing here is secret.
CREATE FUNCTION public.app_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(jsonb_object_agg(key, value), '{}')
  FROM admin.platform_config
  WHERE key IN ('app.fia_enabled', 'app.fia_free_messages', 'security.app_idle_lock_minutes',
                'security.app_background_grace_seconds', 'security.password_min_length', 'kyc.countries')
$$;
REVOKE ALL ON FUNCTION public.app_settings() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_settings() TO anon, authenticated, service_role;

-- Everything the API uses.
CREATE FUNCTION public.app_settings_server() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(jsonb_object_agg(key, value), '{}')
  FROM admin.platform_config
  WHERE key LIKE 'app.%' OR key LIKE 'security.%' OR key LIKE 'kyc.%'
$$;
REVOKE ALL ON FUNCTION public.app_settings_server() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_settings_server() TO service_role;

SELECT admin.migration_applied('20261218190000_app_settings');

COMMIT;
