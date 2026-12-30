-- After an acceptance: the bank's yes and no, the offers on hold, and what the borrower may say.
-- Changes nothing (rolled back). Run it on a database built from supabase/, never needed on live:
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/after_accept.test.sql
\set ON_ERROR_STOP 1
BEGIN;
SELECT vault.create_secret(md5(random()::text), 'borrower_anon_key') WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'borrower_anon_key');
CREATE TEMP TABLE t ON COMMIT DROP AS SELECT gen_random_uuid() AS me, gen_random_uuid() AS other, gen_random_uuid() AS req,
  gen_random_uuid() AS a, gen_random_uuid() AS b, gen_random_uuid() AS bid_a, gen_random_uuid() AS bid_b;
GRANT SELECT ON t TO authenticated;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, email) SELECT me, 'me@after.test' FROM t UNION ALL SELECT other, 'other@after.test' FROM t;
INSERT INTO public.clients (id, email, full_name, kyc_status) SELECT me, 'me@after.test', 'Me Client', 'verified'::public.kyc_status FROM t UNION ALL SELECT other, 'other@after.test', 'Other', 'verified'::public.kyc_status FROM t;
INSERT INTO public.requests (id, client_id, product_type, amount, preferred_term_months, purpose, status, decision_deadline)
SELECT req, me, 'personal_loan', 300000, 36, 'x', 'open', now() + interval '3 days' FROM t;
INSERT INTO integration.bid_shadow (bid_id, request_id, status, payload, last_event_id, last_sequence)
SELECT x.bid, t.req, 'submitted', jsonb_build_object('institution_id', x.bank, 'institution_name', x.name, 'rate', x.rate, 'amount_offered', 300000,
       'term_months', 36, 'expires_at', now() + interval '10 days'), 'e', 1
  FROM t, LATERAL (VALUES (t.bid_a, t.a, 'Blue Bay Bank', 0.0825), (t.bid_b, t.b, 'Coral Bank', 0.0875)) x(bid, bank, name, rate);
SET LOCAL session_replication_role = origin;

CREATE FUNCTION pg_temp.is(what text, got anyelement, want anyelement) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF; END $$;
CREATE FUNCTION pg_temp.accept(p_bid uuid, p_bank uuid, p_due timestamptz DEFAULT now() + interval '7 days') RETURNS void LANGUAGE sql AS $$
  SELECT public.integration_complete_acceptance(public.integration_prepare_acceptance(t.me, t.req, p_bid) ->> 'consent_ref', 'accepted', p_bank, p_due, 3) FROM t $$;
CREATE SEQUENCE pg_temp.seq;
CREATE FUNCTION pg_temp.answer(p_bid uuid, p_answer text, p_reason text DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
  SELECT public.integration_apply_acceptance_answered_event(jsonb_build_object('id', 'evt_' || replace(gen_random_uuid()::text, '-', ''), 'type', 'acceptance.answered',
    'source', 'institution', 'aggregate_id', p_bid, 'sequence', nextval('pg_temp.seq'), 'data', jsonb_strip_nulls(jsonb_build_object('bid_id', p_bid, 'request_id', t.req,
    'answer', p_answer, 'reason', p_reason, 'answered_at', now())))) FROM t $$;
CREATE FUNCTION pg_temp.deal(p_bid uuid, p_status text) RETURNS text LANGUAGE sql AS $$
  SELECT public.integration_apply_deal_progress_event(jsonb_build_object('id', 'evt_' || replace(gen_random_uuid()::text, '-', ''), 'type', 'deal.progress_updated',
    'source', 'institution', 'aggregate_id', p_bid, 'sequence', nextval('pg_temp.seq'), 'data', jsonb_build_object('pipeline_id', p_bid, 'bid_id', p_bid,
    'request_id', t.req, 'status', p_status, 'deal', '{}'::jsonb, 'stages', '[]'::jsonb))) FROM t $$;
CREATE FUNCTION pg_temp.says(p_outcome text, p_amount numeric DEFAULT NULL, p_who uuid DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text := 'ok';
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', coalesce(p_who, t.me), 'role', 'authenticated')::text, true) FROM t;
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.after_accept(t.req, p_outcome, p_amount) FROM t; EXCEPTION WHEN raise_exception THEN r := SQLERRM; END;
  RESET ROLE; RETURN r;
END $$;
CREATE FUNCTION pg_temp.seen(p_who uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', coalesce(p_who, t.me), 'role', 'authenticated')::text, true) FROM t;
  SET LOCAL ROLE authenticated; SELECT public.my_acceptance(t.req) INTO r FROM t; RESET ROLE; RETURN r;
END $$;
CREATE FUNCTION pg_temp.status() RETURNS text LANGUAGE sql AS $$ SELECT r.status::text || ' ' || coalesce(r.accepted_bid_id = t.bid_a, false)::text FROM public.requests r, t WHERE r.id = t.req $$;
CREATE FUNCTION pg_temp.offers() RETURNS int LANGUAGE sql AS $$ SELECT jsonb_array_length(public.integration_bids_for(t.me, ARRAY[t.req]) -> t.req::text) FROM t $$;
CREATE FUNCTION pg_temp.told(p_kind text) RETURNS text LANGUAGE sql AS $$ SELECT string_agg(n.title || ' | ' || n.body, ' ; ' ORDER BY n.created_at) FROM public.notifications n, t WHERE n.user_id = t.me AND n.kind = p_kind $$;

SELECT pg_temp.is('nothing accepted', pg_temp.says('withdrawn'), 'There is no accepted offer to change on this request.');
SELECT pg_temp.accept(bid_a, a) FROM t;
SELECT pg_temp.is('accepted', pg_temp.status(), 'accepted true');
SELECT pg_temp.is('the other offer waits', pg_temp.offers(), 1);
SELECT pg_temp.is('what the screen shows', (pg_temp.seen() ->> 'institution_name') || (pg_temp.seen() ->> 'contact_days'), 'Blue Bay Bank3');
SELECT pg_temp.is('not to somebody else', pg_temp.seen(other), NULL::jsonb) FROM t;
SELECT pg_temp.is('nor for them to change', pg_temp.says('withdrawn', NULL, other), 'There is no accepted offer to change on this request.') FROM t;
SELECT pg_temp.is('no money before a yes', pg_temp.says('money_arrived'), 'The bank hasn''t answered yet.');

-- No. The deal's own "declined" can come before the answer or after it.
SELECT pg_temp.is('deal first', pg_temp.deal(bid_a, 'declined'), 'apply') FROM t;
SELECT pg_temp.is('waits for the answer', pg_temp.status(), 'accepted true');
SELECT pg_temp.is('no', pg_temp.answer(bid_a, 'declined', 'repayments_too_high'), 'apply') FROM t;
SELECT pg_temp.is('open again', pg_temp.status(), 'open false');
SELECT pg_temp.is('told why', pg_temp.told('bank_answer'), 'Blue Bay Bank can''t go ahead | Its reason: repayments too high for the income. You still have an offer.');
SELECT pg_temp.is('only the other is offered', pg_temp.offers(), 1);
SELECT pg_temp.is('still explained', pg_temp.seen() ->> 'answer', 'declined');
SELECT pg_temp.is('late word from the deal', pg_temp.deal(bid_a, 'declined'), 'apply') FROM t;
SELECT pg_temp.is('changes nothing', pg_temp.status(), 'open false');

-- The next one, and a change of mind before it answers.
SELECT pg_temp.accept(bid_b, b) FROM t;
SELECT pg_temp.is('chat goes to the new one', private.request_chat_is_open(req, b) AND NOT private.request_chat_is_open(req, a), true) FROM t;
SELECT pg_temp.is('change of mind', pg_temp.says('withdrawn'), 'ok');
SELECT pg_temp.is('no offer left, window open', pg_temp.status() || pg_temp.offers(), 'open false0');
SELECT pg_temp.is('the bank''s yes came too late', pg_temp.answer(bid_b, 'confirmed'), 'apply') FROM t;
SELECT pg_temp.is('and changes nothing', pg_temp.status(), 'open false');
SELECT pg_temp.is('the bank hears it', (SELECT o.envelope #>> '{data,outcome}' FROM integration.outbox o WHERE o.type = 'acceptance.client_update' AND o.aggregate_id = req::text), 'withdrawn') FROM t;

-- Yes, late, then the money.
UPDATE integration.bid_shadow s SET status = 'submitted' FROM t WHERE s.bid_id = t.bid_a;
DELETE FROM public.bid_acceptances x USING t WHERE x.request_id = t.req;
SELECT pg_temp.accept(bid_a, a, now() - interval '1 hour') FROM t;
SELECT pg_temp.is('told once that it is late', public.follow_acceptances() || '/' || public.follow_acceptances(), '1/0');
SELECT pg_temp.is('yes', pg_temp.answer(bid_a, 'confirmed'), 'apply') FROM t;
SELECT pg_temp.is('too late to withdraw', left(pg_temp.says('withdrawn'), 30), 'The bank has already said yes.');
SELECT pg_temp.is('no question yet', public.follow_acceptances(), 0);
UPDATE public.bid_acceptances x SET answered_at = now() - interval '11 days' FROM t WHERE x.bid_id = t.bid_a;
SELECT pg_temp.is('asked once', public.follow_acceptances() || '/' || public.follow_acceptances(), '1/0');
SELECT pg_temp.is('a different amount says which', pg_temp.says('money_different'), 'Tell us how much you received.');
SELECT pg_temp.is('money', pg_temp.says('money_not_yet') || pg_temp.says('money_different', 280000) || pg_temp.says('money_arrived'), 'okokok');
SELECT pg_temp.is('kept', (pg_temp.seen() ->> 'money') || (pg_temp.seen() ->> 'ask_money'), 'arrivedfalse');
SELECT pg_temp.is('did not sign', pg_temp.says('not_signed') || pg_temp.status(), 'okopen false');

-- Nobody writes an acceptance by hand.
DO $$ BEGIN
  SET LOCAL ROLE authenticated;
  BEGIN INSERT INTO public.bid_acceptances (bid_id, request_id, client_id, institution_id) SELECT bid_b, req, me, b FROM t; RAISE 'written';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
END $$;
ROLLBACK;
\echo after_accept: ok
