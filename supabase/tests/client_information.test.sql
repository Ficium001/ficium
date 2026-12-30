-- Client information: what providers get, when, and that neither side can widen it.
-- Changes nothing (rolled back):  psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/client_information.test.sql
\set ON_ERROR_STOP 1
BEGIN;
CREATE TEMP TABLE t ON COMMIT DROP AS SELECT gen_random_uuid() AS me, gen_random_uuid() AS nameless, gen_random_uuid() AS bank, gen_random_uuid() AS bid;
GRANT SELECT ON t TO authenticated;
SELECT vault.create_secret('test-only-key-0123456789abcdef', 'borrower_anon_key')
 WHERE NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'borrower_anon_key' AND decrypted_secret <> '');
SET LOCAL session_replication_role = replica;  -- fixtures only
INSERT INTO auth.users (id, email) SELECT me, 'me@name.test' FROM t UNION ALL SELECT nameless, 'no@name.test' FROM t;
INSERT INTO public.clients (id, email, full_name, phone) SELECT me, 'me@name.test', ' Sam Sample ', '+230 5000 0000' FROM t
  UNION ALL SELECT nameless, 'no@name.test', '', NULL FROM t;
UPDATE public.clients SET kyc_status = 'verified' WHERE id IN (SELECT me FROM t UNION ALL SELECT nameless FROM t);  -- only they can post
INSERT INTO public.client_dossier (client_id, employment_status, monthly_income, income_confirmed_at) SELECT x, 'employed', 45000, now() FROM t, unnest(ARRAY[me, nameless]) x;
SET LOCAL session_replication_role = origin;

CREATE FUNCTION pg_temp.post(p_client uuid, p_fields text[], p_early boolean DEFAULT false, p_early_fields text[] DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE id_ uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.requests (id, client_id, product_type, amount, preferred_term_months, status, shared_on_posting, details_shared_at, named_bidder_consent, named_bidder_fields)
  VALUES (id_, p_client, 'mortgage', 1500000, 240, 'open', p_fields, 'epoch', p_early, p_early_fields);
  RETURN id_;
END $$;
-- The details on the LAST request.published sent for a request.
CREATE FUNCTION pg_temp.sent(p_request uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT o.envelope -> 'data' -> 'client_details' FROM integration.outbox o
   WHERE o.envelope ->> 'type' = 'request.published' AND o.envelope ->> 'aggregate_id' = p_request::text
   ORDER BY (o.envelope ->> 'sequence')::bigint DESC LIMIT 1;
$$;
CREATE FUNCTION pg_temp.allow(p_field text, p_stage text) RETURNS void LANGUAGE sql AS $$
  SELECT admin._sync_config(jsonb_build_object('key', 'client_info.' || p_field, 'value', p_stage));
$$;
CREATE FUNCTION pg_temp.disclosed(p_request uuid, p_bank uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT disclosed_identity FROM integration.identity_disclosure WHERE request_id = p_request AND institution_id = p_bank;
$$;

DO $$
DECLARE v t%ROWTYPE; every text[] := ARRAY['full_name','phone','email','address','date_of_birth','document_number'];
        r uuid; shown uuid; early uuid; me jsonb;
BEGIN
  SELECT * INTO v FROM t;
  me := '{"full_name":"Sam Sample","phone":"+230 5000 0000","email":"me@name.test"}';

  -- Default: nothing on posting, whatever is sent; sharing early gives everything the client has.
  ASSERT (public.app_settings() ->> 'client_info.phone') = 'bid';
  r := pg_temp.post(v.me, every, true);
  ASSERT (SELECT count(*) FROM integration.outbox WHERE envelope ->> 'aggregate_id' = r::text) = 1, 'the request itself is published';
  ASSERT pg_temp.sent(r) IS NULL;
  ASSERT (SELECT shared_on_posting IS NULL AND details_shared_at IS NULL FROM public.requests WHERE id = r);
  ASSERT integration.disclose_to_named_bidder(r, v.bank, v.bid) = 'disclosed';
  ASSERT pg_temp.disclosed(r, v.bank) = me, pg_temp.disclosed(r, v.bank)::text;

  -- A value outside the three stages never arrives.
  BEGIN
    PERFORM pg_temp.allow('phone', 'always'); ASSERT false, 'accepted a stage that does not exist';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- The admins move two items to posting, and close one until acceptance.
  early := pg_temp.post(v.me, NULL, true, ARRAY['phone','email']);
  PERFORM pg_temp.allow('full_name', 'posted'); PERFORM pg_temp.allow('phone', 'posted'); PERFORM pg_temp.allow('email', 'accepted');
  shown := pg_temp.post(v.me, every);
  ASSERT pg_temp.sent(shown) = me - 'email', 'allowed items only';
  ASSERT (SELECT details_shared_at FROM public.requests WHERE id = shown) = now(), 'the time is the server''s';
  ASSERT pg_temp.sent(pg_temp.post(v.me, ARRAY['full_name'])) = '{"full_name":"Sam Sample"}', 'only what the client was shown';
  r := pg_temp.post(v.me, NULL);
  ASSERT pg_temp.sent(r) IS NULL, 'no agreement (an older app): anonymous';
  ASSERT pg_temp.sent(pg_temp.post(v.nameless, every)) IS NULL, 'nothing to share';
  ASSERT integration.disclose_to_named_bidder(early, v.bank, v.bid) = 'disclosed';
  ASSERT pg_temp.disclosed(early, v.bank) = '{"phone":"+230 5000 0000"}', 'e-mail was closed before it was sent, the name was never named';

  -- The function path: owner only, published again.
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v.nameless, 'role', 'authenticated')::text, true);
  ASSERT public.share_details_on_request(r, every) IS NULL, 'not your request';
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v.me, 'role', 'authenticated')::text, true);
  ASSERT public.share_details_on_request(r, ARRAY['phone']) = ARRAY['phone'];
  ASSERT pg_temp.sent(r) = '{"phone":"+230 5000 0000"}';
  ASSERT public.share_details_on_request(r, every) = ARRAY['phone'], 'agreed once: it does not grow';

  -- Sharing early, switched on later, by the old call and by the new one.
  ASSERT (public.set_named_bidder_consent(r, true) ->> 'ok')::boolean;
  ASSERT (SELECT NOT 'email' = ANY (named_bidder_fields) AND 'address' = ANY (named_bidder_fields) FROM public.requests WHERE id = r);
  PERFORM public.set_named_bidder_consent(r, false); PERFORM public.set_named_bidder_consent(r, true, ARRAY['address','email']);
  ASSERT (SELECT named_bidder_fields FROM public.requests WHERE id = r) = ARRAY['address'];

  -- The chat overview says it.
  ASSERT public.integration_chat_threads_for(v.me, shown) -> 'shared_on_posting' = '["full_name","phone"]';

  -- Everything closed again: new requests are anonymous, nothing more leaves, the past stays.
  PERFORM pg_temp.allow(f, 'accepted') FROM unnest(every) f;
  ASSERT pg_temp.sent(pg_temp.post(v.me, every, true)) IS NULL;
  ASSERT integration.disclose_to_named_bidder(r, v.bank, v.bid) = 'nothing_to_share';
  UPDATE public.requests SET shared_on_posting = NULL WHERE id = shown;
  ASSERT (SELECT shared_on_posting FROM public.requests WHERE id = shown) = ARRAY['full_name','phone'];

  ASSERT NOT has_function_privilege('anon', 'public.share_details_on_request(uuid, text[])', 'EXECUTE');
  ASSERT NOT has_function_privilege('authenticated', 'integration.client_fields(text)', 'EXECUTE');
  ASSERT NOT has_table_privilege('authenticated', 'public.requests', 'UPDATE');
END $$;
\echo 'client information: all checks passed'
ROLLBACK;
