-- Banks on their own API: who receives what, in which order, and that a bank speaks only for itself.
-- Changes nothing (rolled back). Run it on a database built from supabase/, never needed on live:
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/banks_own_copies.test.sql
\set ON_ERROR_STOP 1
BEGIN;
SELECT vault.create_secret(md5(random()::text), 'borrower_anon_key') WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'borrower_anon_key');
CREATE TEMP TABLE t ON COMMIT DROP AS SELECT gen_random_uuid() me, gen_random_uuid() req, gen_random_uuid() old, gen_random_uuid() late,
  gen_random_uuid() i_old, gen_random_uuid() i_blue, gen_random_uuid() i_coral, gen_random_uuid() b_old, gen_random_uuid() b_blue, gen_random_uuid() b_coral;
CREATE FUNCTION pg_temp.is(what text, got anyelement, want anyelement) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF; END $$;
SET LOCAL session_replication_role = replica;
INSERT INTO public.request_message_template (code, sender_type, label, body_template) VALUES
  ('q.insurance', 'client', 'Is insurance required?', 'Is insurance required for this facility?') ON CONFLICT (code) DO NOTHING;
INSERT INTO auth.users (id, email) SELECT me, 'me@copies.test' FROM t;
INSERT INTO public.clients (id, email, full_name, kyc_status) SELECT me, 'me@copies.test', 'Me Client', 'verified'::public.kyc_status FROM t;
SET LOCAL session_replication_role = origin;
-- Post like the app does, without the checks on income and identity that have their own tests.
CREATE FUNCTION pg_temp.post(p uuid, p_days int DEFAULT 3) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.requests (id, client_id, product_type, amount, preferred_term_months, purpose, status, decision_deadline)
  SELECT p, me, 'personal_loan', 300000, 36, 'x', 'open', now() + make_interval(days => p_days) FROM t;
  SET LOCAL session_replication_role = origin;
  PERFORM integration.publish_request(p);
END $$;
CREATE FUNCTION pg_temp.sent(p uuid) RETURNS text LANGUAGE sql AS $$   -- receivers of each event about p, oldest first
  SELECT string_agg(x.line, ' | ' ORDER BY x.seq) FROM (SELECT o.sequence seq, o.type || coalesce('/' || (o.envelope #>> '{data,reason}'), '') || '>' || coalesce(string_agg(d.bank, ',' ORDER BY d.bank), '') line
    FROM integration.outbox o LEFT JOIN integration.delivery d ON d.event_id = o.id WHERE o.aggregate_id = p::text GROUP BY o.id) x $$;
CREATE TEMP TABLE n (bank text, agg text, seq int, PRIMARY KEY (bank, agg)) ON COMMIT DROP;
CREATE FUNCTION pg_temp.say(p_bank text, p_type text, p_agg uuid, p_data jsonb) RETURNS text LANGUAGE plpgsql AS $$   -- each API counts from 1
DECLARE s int;
BEGIN
  INSERT INTO n VALUES (p_bank, p_agg, 1) ON CONFLICT (bank, agg) DO UPDATE SET seq = n.seq + 1 RETURNING seq INTO s;
  RETURN public.integration_apply(p_bank, jsonb_build_object('id', 'evt_' || replace(gen_random_uuid()::text, '-', ''), 'type', p_type, 'source', 'institution', 'aggregate_id', p_agg, 'sequence', s, 'data', p_data));
EXCEPTION WHEN insufficient_privilege THEN RETURN left(SQLERRM, 13);
END $$;
CREATE FUNCTION pg_temp.bid(p_bank text, p_bid uuid, p_inst uuid, p_req uuid, p_rate numeric, p_name text) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.say(p_bank, 'bid.placed', p_bid, jsonb_build_object('bid_id', p_bid, 'request_id', p_req, 'institution_id', p_inst, 'institution_name', p_name, 'status', 'submitted',
    'rate', p_rate, 'amount_offered', 300000, 'term_months', 36, 'submitted_at', now(), 'expires_at', now() + interval '10 days')) $$;
CREATE FUNCTION pg_temp.take(p_bank text) RETURNS text LANGUAGE sql AS $$   -- types claimed, in order
  SELECT string_agg(c.envelope ->> 'type', ',' ORDER BY (c.envelope ->> 'sequence')::int) FROM public.integration_claim_batch(100, 60, p_bank) c, t WHERE c.envelope ->> 'aggregate_id' IN (t.req::text, t.old::text, t.late::text) $$;
CREATE FUNCTION pg_temp.told(p uuid, p_kind text) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(x.title, ' ; ' ORDER BY x.created_at) FROM public.notifications x WHERE x.kind::text = p_kind AND x.metadata ->> 'request_id' = p::text $$;

-- One shared API, as today.
SELECT pg_temp.post(old) FROM t;
SELECT pg_temp.is('shared only', pg_temp.sent(old), 'request.published>shared') FROM t;
SELECT pg_temp.bid('shared', b_old, i_old, old, 0.08, 'Old Bank') FROM t;
SELECT pg_temp.is('closed: said at once', pg_temp.say('shared', 'request.window_closed', old, jsonb_build_object('request_id', old, 'outcome', 'offers', 'offer_count', 1)), 'apply') FROM t;
SELECT pg_temp.is('closed', pg_temp.told(old, 'bidding_closed'), 'Bidding closed: 1 offer to compare') FROM t;
SELECT pg_temp.is('the call as the version before makes it', (SELECT count(*) FROM public.integration_claim_batch(p_limit => 100, p_lease_seconds => 60) c WHERE c.envelope ->> 'aggregate_id' = old::text), 1::bigint) FROM t;
SELECT public.integration_mark_delivered(p_id => o.id) FROM integration.outbox o, t WHERE o.aggregate_id = t.old::text;
SELECT pg_temp.is('outbox says so', (SELECT o.status FROM integration.outbox o WHERE o.aggregate_id = old::text), 'delivered') FROM t;

-- Two banks join: each gets the open request, once.
SELECT pg_temp.is('blue gets what is open', public.integration_add_bank_api('blue') >= 1, true);
SELECT pg_temp.is('again: nothing', public.integration_add_bank_api('blue'), 0);
SELECT public.integration_add_bank_api('coral');
SELECT pg_temp.is('one event, three receivers', pg_temp.sent(old), 'request.published>blue,coral,shared') FROM t;
SELECT pg_temp.is('waiting for the new ones', (SELECT o.status FROM integration.outbox o WHERE o.aggregate_id = old::text), 'pending') FROM t;
SELECT pg_temp.post(req) FROM t;
SELECT pg_temp.is('a new one goes to all', pg_temp.sent(req), 'request.published>blue,coral,shared') FROM t;

-- Each has its own queue: blue is down, coral is not.
SELECT integration.publish_status(req, 'open') FROM t;
SELECT pg_temp.is('blue: the first of each', pg_temp.take('blue'), 'request.published,request.published');
SELECT public.integration_mark_failed(o.id, 'down', 'blue') FROM integration.outbox o, t WHERE o.aggregate_id = t.req::text AND o.type = 'request.published';
SELECT pg_temp.is('blue waits', pg_temp.take('blue'), NULL::text);
SELECT pg_temp.is('coral does not', pg_temp.take('coral'), 'request.published,request.published');
SELECT public.integration_mark_delivered(o.id, 'coral') FROM integration.outbox o, t WHERE o.aggregate_id = t.req::text AND o.type = 'request.published';
SELECT pg_temp.is('coral: the next', pg_temp.take('coral'), 'request.status_changed');
SELECT public.integration_defer(o.id, 'coral') FROM integration.outbox o, t WHERE o.aggregate_id = t.req::text AND o.type = 'request.status_changed';
SELECT pg_temp.is('held costs no attempt', d.attempts, 0) FROM integration.delivery d JOIN integration.outbox o ON o.id = d.event_id, t WHERE o.aggregate_id = t.req::text AND o.type = 'request.status_changed' AND d.bank = 'coral';

-- A bank speaks for itself.
SELECT pg_temp.is('blue bids', pg_temp.bid('blue', b_blue, i_blue, req, 0.07, 'Blue Bay Bank'), 'apply') FROM t;
SELECT pg_temp.is('coral bids', pg_temp.bid('coral', b_coral, i_coral, req, 0.09, 'Coral Bank'), 'apply') FROM t;
SELECT pg_temp.is('not as another bank',      pg_temp.bid('coral', gen_random_uuid(), i_blue, req, 0.01, 'Blue Bay Bank'), 'NOT_THIS_BANK') FROM t;
SELECT pg_temp.is('not another bank''s bid',  pg_temp.bid('coral', b_blue, i_coral, req, 0.20, 'Coral Bank'), 'NOT_THIS_BANK') FROM t;
SELECT pg_temp.is('nor by its number alone',  pg_temp.say('coral', 'bid.withdrawn', b_blue, jsonb_build_object('bid_id', b_blue, 'request_id', req, 'reason', 'withdrawn')), 'NOT_THIS_BANK') FROM t;
SELECT pg_temp.is('nor the shared API',       pg_temp.bid('shared', b_blue, i_blue, req, 0.20, 'Blue Bay Bank'), 'NOT_THIS_BANK') FROM t;
SELECT pg_temp.is('nor for one of theirs',    pg_temp.bid('blue', gen_random_uuid(), i_old, req, 0.01, 'Old Bank'), 'NOT_THIS_BANK') FROM t;
SELECT pg_temp.is('nor somebody unknown',     pg_temp.bid('green', gen_random_uuid(), gen_random_uuid(), req, 0.01, 'Green'), 'NOT_THIS_BANK') FROM t;
SELECT pg_temp.is('two offers', jsonb_array_length(public.integration_bids_for(me, ARRAY[req]) -> req::text), 2) FROM t;
SELECT pg_temp.is('which API to call', public.integration_bank_of_bid(b_blue), jsonb_build_object('bank', 'blue', 'institution_id', i_blue)) FROM t;

-- Both decline one request, both as their first word on it.
SELECT pg_temp.is('blue declines',  pg_temp.say('blue',  'request.declined', old, jsonb_build_object('request_id', old, 'declined_at', now())), 'apply') FROM t;
SELECT pg_temp.is('coral declines', pg_temp.say('coral', 'request.declined', old, jsonb_build_object('request_id', old, 'declined_at', now())), 'apply') FROM t;

-- A message goes to its bank only.
SELECT public.integration_send_borrower_message(me, req, i_blue, 'q.insurance', '{}', 'Is insurance required for this facility?') FROM t;
SELECT pg_temp.is('to blue alone', right(pg_temp.sent(req), 17), 'chat.message>blue') FROM t;

-- Bidding closed: one word, with the sum.
SELECT pg_temp.say('shared', 'request.window_closed', req, jsonb_build_object('request_id', req, 'outcome', 'no_offers', 'offer_count', 0)) FROM t;
SELECT pg_temp.say('blue', 'request.window_closed', req, jsonb_build_object('request_id', req, 'outcome', 'offers', 'offer_count', 1)) FROM t;
SELECT pg_temp.is('coral has not said', coalesce(pg_temp.told(req, 'bidding_closed'), pg_temp.told(req, 'bid_expired')), NULL::text) FROM t;
SELECT pg_temp.say('coral', 'request.window_closed', req, jsonb_build_object('request_id', req, 'outcome', 'offers', 'offer_count', 1)) FROM t;
SELECT pg_temp.is('the sum', pg_temp.told(req, 'bidding_closed'), 'Bidding closed: 2 offers to compare') FROM t;
SELECT pg_temp.say('coral', 'request.window_closed', req, jsonb_build_object('request_id', req, 'outcome', 'offers', 'offer_count', 1)) FROM t;
SELECT pg_temp.is('once', pg_temp.told(req, 'bidding_closed'), 'Bidding closed: 2 offers to compare') FROM t;
SELECT pg_temp.post(late) FROM t;
SELECT pg_temp.say('blue', 'request.window_closed', late, jsonb_build_object('request_id', late, 'outcome', 'no_offers', 'offer_count', 0)) FROM t;
UPDATE integration.window_report w SET reported_at = now() - interval '61 minutes' FROM t WHERE w.request_id = t.late;
SELECT integration.settle_windows();   -- what trigger_dispatch() does first, every minute
SELECT pg_temp.is('a silent bank does not hold it up', pg_temp.told(late, 'bid_expired'), 'Your request closed with no offers') FROM t;

-- Market figures: of all banks, whoever sends them.
SELECT pg_temp.say('coral', 'market.intelligence', gen_random_uuid(), '{"as_of": "2026-12-30", "rates": [{"product_code": "personal_loan", "avg_rate": 0.09}]}');
SELECT pg_temp.is('over every bank', (SELECT (r ->> 'min_rate') || '-' || (r ->> 'max_rate') FROM integration.market_snapshot m, jsonb_array_elements(m.payload -> 'rates') r WHERE r ->> 'product_code' = 'personal_loan'), '0.070000-0.090000');

-- Accepted: the winner's yes ends it for the others, and only for those who had the request.
SELECT public.integration_complete_acceptance(public.integration_prepare_acceptance(me, req, b_blue) ->> 'consent_ref', 'accepted', i_blue, now() + interval '7 days', 3) FROM t;
SELECT pg_temp.is('coral cannot answer for blue', pg_temp.say('coral', 'acceptance.answered', b_blue, jsonb_build_object('bid_id', b_blue, 'request_id', req, 'answer', 'declined', 'reason', 'other', 'answered_at', now())), 'NOT_THIS_BANK') FROM t;
SELECT pg_temp.is('blue says yes', pg_temp.say('blue', 'acceptance.answered', b_blue, jsonb_build_object('bid_id', b_blue, 'request_id', req, 'answer', 'confirmed', 'answered_at', now())), 'apply') FROM t;
SELECT pg_temp.is('told to all', pg_temp.sent(req) LIKE '%| request.status_changed>blue,coral,shared | request.status_changed/settled>blue,coral,shared', true) FROM t;

-- Nobody signed in can touch any of it.
SELECT pg_temp.is('closed to clients', has_function_privilege('authenticated', 'public.integration_apply(text, jsonb, text)', 'execute')
  OR has_function_privilege('anon', 'public.integration_add_bank_api(text, text)', 'execute') OR has_table_privilege('authenticated', 'integration.delivery', 'select')
  OR has_function_privilege('authenticated', 'public.integration_claim_batch(integer, integer, text)', 'execute'), false);
SELECT 'banks on their own copies: all ok' AS result;
ROLLBACK;
