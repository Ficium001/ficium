-- Sign-up by mobile: details and agreement belong to whoever proved the number. Changes nothing (rolled back).
\set ON_ERROR_STOP 1
BEGIN;
CREATE TEMP TABLE t ON COMMIT DROP AS SELECT gen_random_uuid() AS me, gen_random_uuid() AS other;
GRANT SELECT ON t TO authenticated;
-- Someone else started with my number, on an old version that sent details with the code.
INSERT INTO auth.users (id, raw_user_meta_data) SELECT me, '{"full_name":"Wrong Person","first_name":"Wrong","last_name":"Person","date_of_birth":"1970-01-01"}'::jsonb FROM t;
-- What the app does now: no details with the code.
INSERT INTO auth.users (id) SELECT other FROM t;

DO $$
DECLARE v t%ROWTYPE; c public.clients%ROWTYPE; at1 timestamptz; s text; denied int := 0;
BEGIN
  SELECT * INTO v FROM t;
  SELECT * INTO c FROM public.clients WHERE id = v.other;
  ASSERT c.full_name = '' AND c.first_name IS NULL AND c.date_of_birth IS NULL, 'an unproved number carries no details';

  PERFORM set_config('request.jwt.claims', '', true);
  ASSERT public.save_signup_details('A', 'B', '1990-01-01', NULL, 'MU') ->> 'error' = 'not_signed_in';

  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v.me, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  ASSERT public.save_signup_details('  Anne  Marie ', 'Doe', (current_date - interval '18 years')::date, 'F', 'MU') ->> 'ok' = 'true';
  SELECT * INTO c FROM public.clients WHERE id = v.me;
  ASSERT (c.first_name, c.last_name, c.full_name, c.gender, c.country) = ('Anne Marie', 'Doe', 'Anne Marie Doe', 'F', 'MU'), 'mine replace theirs';
  ASSERT c.date_of_birth = (current_date - interval '18 years')::date;
  ASSERT public.save_signup_details('Anna', 'Doe', '1990-01-01', NULL, 'MU') ->> 'ok' = 'true', 'a typo can be corrected';
  ASSERT public.save_signup_details('A', 'B', (current_date - interval '18 years' + interval '1 day')::date, NULL, 'MU') ->> 'error' = 'under_age';
  ASSERT public.save_signup_details(' ', 'B', '1990-01-01', NULL, 'MU') ->> 'error' = 'invalid';
  ASSERT public.save_signup_details('A', 'B', '1990-01-01', 'X', 'MU') ->> 'error' = 'invalid';
  ASSERT public.save_signup_details('A', 'B', '1990-01-01', NULL, 'Mauritius') ->> 'error' = 'invalid';

  -- Agreement: server time, first one stands, nobody edits it, only mine to see.
  at1 := public.accept_terms('1.0', '1.0');
  ASSERT at1 = now() AND public.accept_terms('1.0', '1.0') = at1;
  FOREACH s IN ARRAY ARRAY['UPDATE public.legal_acceptance SET accepted_at = now()', 'DELETE FROM public.legal_acceptance',
                           'INSERT INTO public.legal_acceptance (client_id, terms_version, privacy_version) SELECT me, ''9'', ''9'' FROM t'] LOOP
    BEGIN EXECUTE s; EXCEPTION WHEN insufficient_privilege THEN denied := denied + 1; END;
  END LOOP;
  ASSERT denied = 3, 'a client can change the record of their agreement';
  ASSERT (SELECT count(*) FROM public.legal_acceptance) = 1;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v.other, 'role', 'authenticated')::text, true);
  ASSERT (SELECT count(*) FROM public.legal_acceptance) = 0;
  RESET ROLE;

  -- Once the ID check has started, sign-up details are closed.
  FOREACH s IN ARRAY ARRAY['pending_review', 'verified'] LOOP
    UPDATE public.clients SET kyc_status = s::public.kyc_status WHERE id = v.me;
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v.me, 'role', 'authenticated')::text, true);
    ASSERT public.save_signup_details('New', 'Name', '1990-01-01', NULL, 'MU') ->> 'error' = 'locked', s;
  END LOOP;
  ASSERT NOT has_function_privilege('anon', 'public.accept_terms(text,text)', 'EXECUTE')
     AND NOT has_function_privilege('anon', 'public.save_signup_details(text,text,date,text,text)', 'EXECUTE');
END $$;
ROLLBACK;
