-- Chat on the App DB: who can be written to, who is told, and what the client sees.
-- Changes nothing (rolled back). Run it on a database built from supabase/, never needed on live:
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/chat.test.sql
\set ON_ERROR_STOP 1
BEGIN;

CREATE TEMP TABLE t ON COMMIT DROP AS SELECT
  gen_random_uuid() AS me, gen_random_uuid() AS other, gen_random_uuid() AS req,
  gen_random_uuid() AS a, gen_random_uuid() AS b, gen_random_uuid() AS c, gen_random_uuid() AS bid_a;
GRANT SELECT ON t TO authenticated;

SET LOCAL session_replication_role = replica;  -- fixtures only: no triggers, no foreign keys
INSERT INTO public.request_message_template (code, sender_type, label, body_template) VALUES
  ('q.insurance', 'client', 'Is insurance required?', 'Is insurance required for this facility?'),
  ('a.insurance_no', 'institution', 'Insurance not required', 'Insurance is not required for this facility.')
  ON CONFLICT (code) DO NOTHING;
INSERT INTO auth.users (id, email) SELECT me, 'me@chat.test' FROM t;
INSERT INTO public.clients (id, email) SELECT me, 'me@chat.test' FROM t UNION ALL SELECT other, 'other@chat.test' FROM t;
INSERT INTO public.requests (id, client_id, product_type, amount, status) SELECT req, me, 'mortgage', 1500000, 'open' FROM t;
INSERT INTO integration.bid_shadow (bid_id, request_id, status, payload, last_event_id, last_sequence)
SELECT x.bid, t.req, x.status, jsonb_build_object('institution_id', x.bank, 'institution_name', x.name, 'rate', x.rate, 'institution_disclosure', x.mode), 'e', 1
  FROM t, LATERAL (VALUES (t.bid_a, t.a, 'Harbour Bank', 0.05, 'named', 'submitted'),
                          (gen_random_uuid(), t.b, 'Anonymous institution', 0.045, 'anonymous', 'under_review'),
                          (gen_random_uuid(), t.c, 'Reef Bank', 0.04, 'named', 'withdrawn')) x(bid, bank, name, rate, mode, status);
SET LOCAL session_replication_role = origin;

CREATE FUNCTION pg_temp.ask(p_bank uuid, p_client uuid DEFAULT NULL, p_free text DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.integration_send_borrower_message(coalesce(p_client, t.me), t.req, p_bank, CASE WHEN p_free IS NULL THEN 'q.insurance' END,
          '{}', coalesce(p_free, 'Is insurance required for this facility?')) FROM t;
  RETURN 'sent';
EXCEPTION WHEN raise_exception THEN RETURN SQLERRM;
END $$;
CREATE SEQUENCE pg_temp.seq;
CREATE FUNCTION pg_temp.bank_says(p_bank uuid, p_event text, p_message uuid DEFAULT gen_random_uuid()) RETURNS text LANGUAGE sql AS $$
  SELECT public.integration_apply_chat_message_event(jsonb_build_object('id', p_event, 'type', 'chat.message', 'source', 'institution',
    'aggregate_id', t.req, 'sequence', nextval('pg_temp.seq'), 'data', jsonb_build_object('message_id', p_message, 'request_id', t.req,
    'institution_id', p_bank, 'sender_side', 'institution', 'template_code', 'a.insurance_no', 'params', '{}'::jsonb,
    'body', 'Insurance is not required for this facility.', 'sent_at', now()))) FROM t;
$$;
CREATE FUNCTION pg_temp.threads() RETURNS TABLE (bank uuid, name text, state text, reason text, knows boolean, unread int) LANGUAGE sql AS $$
  SELECT (x ->> 'institution_id')::uuid, x ->> 'name', x ->> 'state', x ->> 'closed_reason', (x ->> 'knows_client')::boolean, (x ->> 'unread')::int
    FROM t, jsonb_array_elements(public.integration_chat_threads_for(t.me, t.req) -> 'threads') x;
$$;

DO $$
DECLARE v t%ROWTYPE; n record; msg uuid := gen_random_uuid(); doc jsonb;
BEGIN
  SELECT * INTO v FROM t;

  -- Only a bank with a live offer can be written to, and only on one's own request.
  ASSERT pg_temp.ask(v.a) = 'sent';
  ASSERT (SELECT count(*) FROM integration.outbox o WHERE o.envelope ->> 'type' = 'chat.message' AND o.envelope -> 'data' ->> 'request_id' = v.req::text) = 1;
  ASSERT pg_temp.ask(v.c) = 'CHAT_NO_OFFER', 'an offer that ended';
  ASSERT pg_temp.ask(gen_random_uuid()) = 'CHAT_NO_OFFER', 'a bank that made none';
  ASSERT pg_temp.ask(v.a, v.other) = 'CHAT_NOT_YOURS';
  ASSERT pg_temp.ask(v.a, NULL, 'call me') LIKE 'Free-text messages%', 'set questions only before accepting';

  -- One unread alert per conversation, counting up; delivered twice, told once; never the message itself.
  ASSERT pg_temp.bank_says(v.a, 'ev1', msg) = 'apply';
  ASSERT pg_temp.bank_says(v.a, 'ev1', msg) = 'duplicate';
  ASSERT pg_temp.bank_says(v.a, 'ev2', msg) = 'apply';
  SELECT * INTO STRICT n FROM public.notifications WHERE user_id = v.me AND kind = 'chat_message';
  ASSERT (n.title, n.body, n.link) = ('New message from Harbour Bank', 'About your request for MUR 1,500,000.', '/requests/' || v.req || '?tab=chat&bank=' || v.a), n::text;
  ASSERT pg_temp.bank_says(v.a, 'ev3') = 'apply' AND pg_temp.bank_says(v.b, 'ev4') = 'apply';
  ASSERT (SELECT array_agg(x.title ORDER BY x.title) FROM public.notifications x WHERE x.user_id = v.me AND x.kind = 'chat_message')
       = ARRAY['2 new messages from Harbour Bank', 'New message from Anonymous institution'];

  -- The client's list: open ones by rate; a bank whose offer ended only if there were messages.
  ASSERT (SELECT array_agg((x.name, x.state, x.knows, x.unread)::text) FROM pg_temp.threads() x)
       = ARRAY['("Anonymous institution",open,f,1)', '("Harbour Bank",open,f,2)'], (SELECT array_agg(x::text)::text FROM pg_temp.threads() x);
  ASSERT public.integration_chat_threads_for(v.other, v.req) IS NULL, 'someone else''s request';
  doc := public.integration_chat_threads_for(v.me, v.req);
  ASSERT doc ->> 'product_type' = 'mortgage' AND NOT (doc ->> 'identity_shared')::boolean;

  -- A named bank that received the client's details is said to have them.
  INSERT INTO integration.identity_disclosure (request_id, institution_id, bid_id, client_id, consent_ref, fields_disclosed, disclosed_identity, event_id)
  VALUES (v.req, v.a, v.bid_a, v.me, 'disclose_test', '{full_name}', '{}', 'x');
  ASSERT (SELECT array_agg(x.name) FROM pg_temp.threads() x WHERE x.knows) = ARRAY['Harbour Bank'];
  ASSERT (public.integration_chat_threads_for(v.me, v.req) ->> 'identity_shared')::boolean;
END $$;

-- The client reads the conversation in the app (their own session, under RLS).
SELECT set_config('request.jwt.claims', json_build_object('sub', me, 'role', 'authenticated')::text, true) FROM t;
SET LOCAL ROLE authenticated;
UPDATE public.notifications n SET read_at = now() FROM t
 WHERE n.kind = 'chat_message' AND n.read_at IS NULL AND n.metadata ->> 'request_id' = t.req::text AND n.metadata ->> 'institution_id' = t.a::text;
RESET ROLE;

DO $$
DECLARE v t%ROWTYPE;
BEGIN
  SELECT * INTO v FROM t;
  ASSERT (SELECT x.unread FROM pg_temp.threads() x WHERE x.bank = v.a) = 0;
  ASSERT pg_temp.bank_says(v.a, 'ev5') = 'apply';
  ASSERT (SELECT x.unread FROM pg_temp.threads() x WHERE x.bank = v.a) = 1, 'a new alert after the last was read';

  -- The offer ends: the conversation stays readable, closed.
  UPDATE integration.bid_shadow SET status = 'expired' WHERE request_id = v.req AND payload ->> 'institution_id' = v.b::text;
  ASSERT (SELECT (x.state, x.reason)::text FROM pg_temp.threads() x WHERE x.bank = v.b) = '(closed,offer_ended)';
  ASSERT pg_temp.ask(v.b) = 'CHAT_NO_OFFER';
  UPDATE integration.bid_shadow SET status = 'submitted' WHERE request_id = v.req AND payload ->> 'institution_id' = v.b::text;

  -- After accepting, the chosen bank is first and free text opens with it alone.
  INSERT INTO public.bid_acceptances (bid_id, request_id, client_id, institution_id) VALUES (v.bid_a, v.req, v.me, v.a);
  UPDATE public.requests SET accepted_bid_id = v.bid_a, status = 'accepted' WHERE id = v.req;
  ASSERT (SELECT array_agg((x.name, x.state, x.reason, x.knows)::text) FROM pg_temp.threads() x)
       = ARRAY['("Harbour Bank",won,,t)', '("Anonymous institution",closed,other_accepted,f)'], (SELECT array_agg(x::text)::text FROM pg_temp.threads() x);
  ASSERT pg_temp.ask(v.a, NULL, 'When can I come to sign?') = 'sent';
  ASSERT pg_temp.ask(v.b) LIKE 'This conversation is closed%';
END $$;

\echo chat: all checks passed
ROLLBACK;
