-- A database built from the files starts with the rows the app needs (supabase/reference/reference.sql).
-- For a new database, not for live, where admins choose the values. Changes nothing (rolled back).
\set ON_ERROR_STOP 1
BEGIN;
DO $$
DECLARE s jsonb;
BEGIN
  ASSERT (SELECT count(*) FROM public.request_message_template WHERE is_active AND sender_type = 'client') = 8, 'client questions';
  ASSERT (SELECT count(*) FROM public.request_message_template WHERE is_active AND sender_type = 'institution') = 11, 'bank answers';
  ASSERT (SELECT array_agg(platform ORDER BY platform) FROM public.app_release_policy) = ARRAY['android', 'ios'], 'both apps';
  ASSERT (SELECT count(*) FROM admin.platform_config WHERE key LIKE 'platform.%') = 6, 'platform settings';
  ASSERT (SELECT count(*) FROM admin.product_limits) > 0 AND (SELECT count(*) FROM admin.product_catalog) = 1, 'products';

  SELECT to_jsonb(k) INTO STRICT s FROM public.kyc_settings k;
  ASSERT NOT EXISTS (SELECT 1 FROM jsonb_each(s) e WHERE e.key NOT LIKE 'req_%' AND e.value = 'false'), 'a new environment starts with every identity check on';
  BEGIN
    DELETE FROM public.kyc_settings; ASSERT false, 'the guard on identity checks is off';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
