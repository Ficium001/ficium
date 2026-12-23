-- A client cannot change the identity that was checked. Changes nothing (rolled back).
\set ON_ERROR_STOP 1
BEGIN;
CREATE TEMP TABLE t ON COMMIT DROP AS SELECT gen_random_uuid() AS me, gen_random_uuid() AS other;
GRANT SELECT ON t TO authenticated;
INSERT INTO auth.users (id, email, raw_user_meta_data) SELECT me, 'me@lock.test', '{"full_name":"Real Name","first_name":"Real","last_name":"Name"}'::jsonb FROM t;
INSERT INTO auth.users (id, email) SELECT other, 'other@lock.test' FROM t;

CREATE FUNCTION pg_temp.status(s text) RETURNS void LANGUAGE sql AS $$
  UPDATE public.clients SET kyc_status = s::public.kyc_status WHERE id = (SELECT me FROM t);
$$;
-- Runs one statement as the signed-in client: 'ok', or the error message.
CREATE FUNCTION pg_temp.as_client(q text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text := 'ok'; n int;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', (SELECT me FROM t), 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE q; GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 1 THEN r := n || ' rows'; END IF;
  EXCEPTION WHEN insufficient_privilege THEN r := SQLERRM; END;
  RESET ROLE;
  RETURN r;
END $$;

DO $$
DECLARE v t%ROWTYPE; s text; col text; res jsonb; rid uuid := gen_random_uuid();
BEGIN
  SELECT * INTO v FROM t;

  -- Before the check a client can correct their name, and always their address.
  ASSERT pg_temp.as_client($q$UPDATE public.clients SET first_name = 'Reel', full_name = 'Reel Name' WHERE id = auth.uid()$q$) = 'ok';
  ASSERT pg_temp.as_client($q$UPDATE public.clients SET first_name = 'Real', full_name = 'Real Name' WHERE id = auth.uid()$q$) = 'ok';

  FOREACH s IN ARRAY ARRAY['pending_review', 'under_review', 'verified'] LOOP
    PERFORM pg_temp.status(s);
    FOREACH col IN ARRAY ARRAY['first_name', 'last_name', 'full_name'] LOOP
      ASSERT pg_temp.as_client(format($q$UPDATE public.clients SET %I = 'Someone' WHERE id = auth.uid()$q$, col)) = 'identity_locked', s || ' ' || col;
    END LOOP;
    -- What installed apps send from the address form, and from the name form with the name unchanged.
    ASSERT pg_temp.as_client($q$UPDATE public.clients SET address_line_1 = '1 Road', city = 'Curepipe', country = 'Mauritius' WHERE id = auth.uid()$q$) = 'ok';
    ASSERT pg_temp.as_client($q$UPDATE public.clients SET first_name = 'Real', last_name = 'Name', full_name = 'Real Name', country = 'France' WHERE id = auth.uid()$q$) = 'ok';
  END LOOP;

  -- Never by the client, whatever the status: exactly six columns are theirs.
  ASSERT (SELECT array_agg(attname::text ORDER BY attname) FROM pg_attribute
           WHERE attrelid = 'public.clients'::regclass AND attnum > 0 AND NOT attisdropped
             AND has_column_privilege('authenticated', attrelid, attnum, 'UPDATE'))
         = ARRAY['address_line_1', 'city', 'country', 'first_name', 'full_name', 'last_name'];
  PERFORM pg_temp.status('pending');
  ASSERT pg_temp.as_client($q$UPDATE public.clients SET email = 'other@lock.test' WHERE id = auth.uid()$q$) LIKE 'permission denied%';
  ASSERT pg_temp.as_client($q$UPDATE public.clients SET date_of_birth = '1980-01-01' WHERE id = auth.uid()$q$) LIKE 'permission denied%';

  -- The server still can: a new check writes the date of birth, sign-in the email.
  PERFORM pg_temp.status('verified');
  PERFORM public.kyc_record_outcome(v.me, 'verified', '{}', '{"date_of_birth":"1990-02-03"}');
  ASSERT (SELECT date_of_birth FROM public.clients WHERE id = v.me) = '1990-02-03';

  -- Changing it: refused while a request is live, whether their own or one they joined; then a new check is needed.
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v.me, 'role', 'authenticated')::text, true);
  SET LOCAL session_replication_role = replica;  -- fixture only
  INSERT INTO public.requests (id, client_id, product_type, amount, preferred_term_months, status) VALUES (rid, v.me, 'mortgage', 1500000, 240, 'open');
  SET LOCAL session_replication_role = origin;
  ASSERT public.reopen_identity() ->> 'error' = 'request_live';
  SET LOCAL session_replication_role = replica;
  UPDATE public.requests SET client_id = v.other WHERE id = rid;
  INSERT INTO public.request_participant (request_id, client_id, role, liability_type, consent_state) SELECT rid, v.me, (enum_range(NULL::public.participant_role))[2], (enum_range(NULL::public.liability_type))[1], 'consented';
  SET LOCAL session_replication_role = origin;
  ASSERT public.reopen_identity() ->> 'error' = 'request_live', 'joined request';
  SET LOCAL session_replication_role = replica;
  UPDATE public.requests SET status = 'closed' WHERE id = rid;
  SET LOCAL session_replication_role = origin;
  ASSERT (public.reopen_identity() ->> 'ok')::boolean;
  ASSERT (SELECT kyc_status FROM public.clients WHERE id = v.me) = 'pending', 'no longer verified';
  ASSERT EXISTS (SELECT 1 FROM public.audit_events WHERE client_id = v.me AND action_category = 'kyc.status_change' AND state_after ->> 'kyc_status' = 'pending'), 'on record';
  ASSERT pg_temp.as_client($q$UPDATE public.clients SET last_name = 'Married', full_name = 'Real Married' WHERE id = auth.uid()$q$) = 'ok';
  ASSERT public.reopen_identity() ->> 'error' = 'not_verified';
  PERFORM set_config('request.jwt.claims', '', true);
  ASSERT public.reopen_identity() ->> 'error' = 'not_signed_in';
  ASSERT NOT has_function_privilege('anon', 'public.reopen_identity()', 'EXECUTE');
END $$;
ROLLBACK;
