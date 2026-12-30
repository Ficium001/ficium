-- Only a verified client can post a request, by any route. Changes nothing (rolled back).
\set ON_ERROR_STOP 1
BEGIN;
CREATE TEMP TABLE t ON COMMIT DROP AS SELECT gen_random_uuid() AS me, gen_random_uuid() AS other;
GRANT SELECT ON t TO authenticated;
INSERT INTO auth.users (id, email) SELECT me, 'me@post.test' FROM t UNION ALL SELECT other, 'other@post.test' FROM t;
INSERT INTO public.client_dossier (client_id, employment_status, monthly_income, income_confirmed_at) SELECT x, 'employed', 45000, now() FROM t, unnest(ARRAY[me, other]) x;

CREATE FUNCTION pg_temp.status(s text) RETURNS void LANGUAGE sql AS $$
  UPDATE public.clients SET kyc_status = s::public.kyc_status WHERE id = (SELECT me FROM t);
$$;
-- Runs one statement as the signed-in client: 'ok', or the error message.
CREATE FUNCTION pg_temp.as_client(q text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text := 'ok';
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', (SELECT me FROM t), 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN EXECUTE q; EXCEPTION WHEN insufficient_privilege THEN r := SQLERRM; END;
  RESET ROLE;
  RETURN r;
END $$;

DO $$
DECLARE v t%ROWTYPE; s text; rid uuid; refused constant text := 'Verify your identity before you post a request.';
  one constant text := $q$INSERT INTO public.requests (client_id, product_type, amount, preferred_term_months, status) VALUES (auth.uid(), 'mortgage', 1500000, 240, 'open')$q$;
  many constant text := $q$SELECT public.create_multi_product_request(200000, 'Save', 'brief', 24, NULL, now() + interval '7 days', 'institution_decides', '[{"product_type":"unit_trust"},{"product_type":"equities"}]')$q$;
BEGIN
  SELECT * INTO v FROM t;
  FOREACH s IN ARRAY ARRAY['pending', 'pending_review', 'under_review', 'rejected'] LOOP
    PERFORM pg_temp.status(s);
    ASSERT pg_temp.as_client(one) = refused, s;
    ASSERT pg_temp.as_client(many) = refused, s || ' multi-product';
  END LOOP;
  ASSERT NOT EXISTS (SELECT 1 FROM public.requests WHERE client_id = v.me);

  PERFORM pg_temp.status('verified');
  ASSERT pg_temp.as_client(one) = 'ok';
  ASSERT pg_temp.as_client(many) = 'ok';
  -- For yourself only, even when the other person is verified.
  UPDATE public.clients SET kyc_status = 'verified' WHERE id = v.other;
  ASSERT pg_temp.as_client(replace(one, 'auth.uid()', quote_literal(v.other))) LIKE '%row-level security%';

  -- No longer verified: an open request can still end, but not be listed again until the new check passes.
  SELECT id INTO rid FROM public.requests WHERE client_id = v.me AND product_type = 'mortgage';
  PERFORM pg_temp.status('pending');
  UPDATE public.requests SET decision_deadline = now() WHERE id = rid;
  UPDATE public.requests SET status = 'expired' WHERE id = rid;
  BEGIN
    PERFORM public.relist_request(v.me, rid); ASSERT false, 'listed again without verification';
  EXCEPTION WHEN insufficient_privilege THEN ASSERT SQLERRM = refused, SQLERRM; END;
  PERFORM pg_temp.status('verified');
  ASSERT public.relist_request(v.me, rid) ->> 'status' = 'open';
END $$;
ROLLBACK;
