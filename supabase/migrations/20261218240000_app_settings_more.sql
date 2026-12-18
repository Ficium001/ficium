-- Five more app settings move to the admin site (KJ, 18 Dec 2026). Same path as
-- 20261218190000_app_settings: admin DB config.setting -> config.setting_changed
-- -> admin._sync_config -> admin.platform_config.
--
--   app.invitation_ttl_days                   joint-request invitation link life (was 7, in code)
--   app.fia_model / app.fia_max_tokens        Fia's model and reply length (were in code)
--   compliance.account_closure_retention_years records kept after closure (was an env var;
--                                             closure was OFF when it was unset). Never below 7
--                                             (FIAMLA): the bounds and close_account() both say so.
--   kyc.upload_max_mb / app.vault_upload_max_mb
--                                             upload limits. These ARE the storage buckets' own
--                                             limits: a change here sets storage.buckets.
--                                             The vault bucket allowed 50 MB while the screen
--                                             said 10; it is now 10, as promised.
--   app.market_summary_refresh_minutes        how long an AI market summary is reused (was 15)
--
-- A setting may now carry a fixed list of allowed values (choices), checked here too.

BEGIN;

ALTER TABLE admin.platform_config ADD COLUMN choices jsonb
  CHECK (choices IS NULL OR (jsonb_typeof(choices) = 'array' AND jsonb_array_length(choices) > 0));

INSERT INTO admin.platform_config (key, value, value_type, min_value, max_value, choices, description) VALUES
  ('app.invitation_ttl_days',             '7',    'integer', 1, 30,   NULL, 'Days a joint-request invitation link stays valid'),
  ('app.fia_model',                       '"claude-sonnet-4-6"', 'string', NULL, NULL,
     '["claude-sonnet-4-6","claude-sonnet-5-5","claude-haiku-5-5","claude-opus-5-5"]', 'The Claude model behind Fia'),
  ('app.fia_max_tokens',                  '800',  'integer', 200, 2000, NULL, 'Longest Fia reply, in tokens'),
  ('compliance.account_closure_retention_years', '7', 'integer', 7, 50, NULL, 'Years regulated records are kept after an account is closed'),
  ('kyc.upload_max_mb',                   '5',    'integer', 1, 20,   NULL, 'Largest identity document upload'),
  ('app.vault_upload_max_mb',             '10',   'integer', 1, 50,   NULL, 'Largest document vault upload'),
  ('app.market_summary_refresh_minutes',  '15',   'integer', 5, 240,  NULL, 'Minutes an AI market summary is reused before a new one is made');

UPDATE storage.buckets SET file_size_limit = 10 * 1024 * 1024 WHERE id = 'documents';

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
  IF s.choices IS NOT NULL AND NOT (s.choices @> jsonb_build_array(v)) THEN
    RAISE EXCEPTION 'setting % must be one of its allowed values', s.key USING ERRCODE = '22023';
  END IF;
  UPDATE admin.platform_config SET value = v, updated_at = now() WHERE key = s.key;

  -- Upload limits are the storage buckets' own limits.
  IF s.key = 'kyc.upload_max_mb' THEN
    UPDATE storage.buckets SET file_size_limit = (v::text::bigint) * 1024 * 1024 WHERE id = 'kyc-documents';
  ELSIF s.key = 'app.vault_upload_max_mb' THEN
    UPDATE storage.buckets SET file_size_limit = (v::text::bigint) * 1024 * 1024 WHERE id = 'documents';
  END IF;
END $$;
REVOKE ALL ON FUNCTION admin._sync_config(jsonb) FROM PUBLIC, anon, authenticated;

-- The two upload limits are shown on screen.
CREATE OR REPLACE FUNCTION public.app_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(jsonb_object_agg(key, value), '{}')
  FROM admin.platform_config
  WHERE key IN ('app.fia_enabled', 'app.fia_free_messages', 'security.app_idle_lock_minutes',
                'security.app_background_grace_seconds', 'security.password_min_length', 'kyc.countries',
                'kyc.upload_max_mb', 'app.vault_upload_max_mb')
$$;

CREATE OR REPLACE FUNCTION public.app_settings_server() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(jsonb_object_agg(key, value), '{}')
  FROM admin.platform_config
  WHERE key LIKE 'app.%' OR key LIKE 'security.%' OR key LIKE 'kyc.%' OR key LIKE 'compliance.%'
$$;

SELECT admin.migration_applied('20261218240000_app_settings_more');

COMMIT;
