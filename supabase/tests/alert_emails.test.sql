-- Alerts by email: what is queued, when, what is left out, and what happens after a failure.
-- Changes nothing (rolled back). Run it on a database built from supabase/, never needed on live:
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/alert_emails.test.sql
\set ON_ERROR_STOP 1
BEGIN;
CREATE TEMP TABLE t ON COMMIT DROP AS SELECT gen_random_uuid() AS me, gen_random_uuid() AS other;
GRANT SELECT ON t TO authenticated;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, email) SELECT me, 'me@alert.test' FROM t UNION ALL SELECT other, 'other@alert.test' FROM t;
INSERT INTO public.clients (id, email, full_name, first_name) SELECT me, 'me@alert.test', 'Priya Sample', 'Priya' FROM t UNION ALL SELECT other, NULL, 'No Mail', NULL FROM t;
SET LOCAL session_replication_role = origin;
DELETE FROM integration.alert_email;

CREATE FUNCTION pg_temp.is(what text, got anyelement, want anyelement) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF; END $$;
CREATE FUNCTION pg_temp.tell(p_kind text, p_who uuid DEFAULT NULL) RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.notifications (user_id, kind, title, body, link) SELECT coalesce(p_who, t.me), p_kind, 'Blue Bay Bank said 8.25%', 'secret', '/requests/x' FROM t RETURNING id $$;
CREATE FUNCTION pg_temp.queue(p_id uuid) RETURNS text LANGUAGE sql AS $$ SELECT alert || CASE WHEN due_at <= now() THEN ' now' ELSE ' later' END || ' ' || state FROM integration.alert_email WHERE notification_id = p_id $$;
CREATE FUNCTION pg_temp.choose(p_alert text, p_on boolean) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', t.me, 'role', 'authenticated')::text, true) FROM t;
  SET LOCAL ROLE authenticated; r := public.set_my_alert_choice(p_alert, p_on); RESET ROLE; RETURN r;
END $$;

-- What goes, and when.
SELECT pg_temp.is('first offer', pg_temp.queue(pg_temp.tell('bid_received')), 'new_offer now waiting');
SELECT pg_temp.is('second offer', pg_temp.queue(pg_temp.tell('bid_received')), 'new_offer later waiting');
SELECT pg_temp.is('the answer', pg_temp.queue(pg_temp.tell('bank_answer')), 'bank_answer now waiting');
SELECT pg_temp.is('a message waits', pg_temp.queue(pg_temp.tell('chat_message')), 'message later waiting');
SELECT pg_temp.is('posting a request is no news', pg_temp.queue(pg_temp.tell('request_created')), NULL::text);
SELECT pg_temp.is('the rest are due by tomorrow morning', (SELECT max(due_at) <= now() + interval '24 hours' FROM integration.alert_email), true);

-- No bank, rate or detail ever leaves: the email is built from the settings, not from the notification.
CREATE TEMP TABLE first ON COMMIT DROP AS SELECT public.claim_alert_emails(50) AS j;
SELECT pg_temp.is('two are due', (SELECT jsonb_array_length(j) FROM first), 2);
SELECT pg_temp.is('nothing about the bank', (SELECT j::text ~ 'Blue Bay|8\.25|secret' FROM first), false);
SELECT pg_temp.is('to', (SELECT j -> 0 ->> 'to' || ' ' || (j -> 0 ->> 'name') FROM first), 'me@alert.test Priya');
SELECT pg_temp.is('claimed once', public.claim_alert_emails(50), '[]'::jsonb);

-- One sent, one failed: only the failed one comes back, later. After five it stops.
SELECT public.finish_alert_emails((SELECT jsonb_agg(jsonb_build_object('ids', e -> 'ids', 'ok', e ->> 'alert' = 'bank_answer', 'error', 'HTTP 500')) FROM first, jsonb_array_elements(j) e));
SELECT pg_temp.is('sent', (SELECT state FROM integration.alert_email WHERE alert = 'bank_answer'), 'sent');
SELECT pg_temp.is('again in 2 minutes', (SELECT count(*) FROM integration.alert_email WHERE alert = 'new_offer' AND state = 'waiting' AND attempts = 1 AND due_at = now() + interval '2 minutes'), 1::bigint);
UPDATE integration.alert_email SET due_at = now(), attempts = 4 WHERE attempts = 1 AND state = 'waiting';
SELECT public.finish_alert_emails((SELECT jsonb_agg(jsonb_build_object('ids', e -> 'ids', 'ok', false, 'error', 'HTTP 500')) FROM jsonb_array_elements(public.claim_alert_emails(50)) e));
SELECT pg_temp.is('given up', (SELECT count(*) FROM integration.alert_email WHERE state = 'failed'), 1::bigint);

-- Several offers, one email.
SELECT pg_temp.tell('bid_received');
UPDATE integration.alert_email SET due_at = now() WHERE alert = 'new_offer' AND state = 'waiting';
SELECT pg_temp.is('together', (SELECT string_agg(e ->> 'count', ',') FROM jsonb_array_elements(public.claim_alert_emails(50)) e), '2');

-- Read in the app: no email. No address: none either. Neither blocks the rest.
UPDATE public.notifications SET read_at = now() FROM t WHERE user_id = t.me AND kind = 'chat_message';
UPDATE integration.alert_email SET due_at = now() WHERE alert = 'message';
SELECT pg_temp.tell('kyc_decision', (SELECT other FROM t));
SELECT pg_temp.is('nothing to send', public.claim_alert_emails(50), '[]'::jsonb);
SELECT pg_temp.is('why', (SELECT string_agg(alert || ' ' || state || coalesce(' ' || error, ''), ', ' ORDER BY alert) FROM integration.alert_email WHERE state = 'skipped'), 'id_check skipped no email address, message skipped');

-- The client's choice, and the admin's. The bank's answer has no choice.
SELECT pg_temp.is('chosen', pg_temp.choose('message', false) ->> 'message', 'false');
SELECT pg_temp.is('off', pg_temp.queue(pg_temp.tell('chat_message')), NULL::text);
DO $$ BEGIN PERFORM pg_temp.choose('bank_answer', false); RAISE EXCEPTION 'the answer could be switched off'; EXCEPTION WHEN check_violation THEN RESET ROLE; END $$;
SELECT admin._sync_config('{"key": "alerts.money.on", "value": false}');
SELECT pg_temp.is('off for everyone', pg_temp.queue(pg_temp.tell('money_question')), NULL::text);
SELECT pg_temp.is('and not offered as a choice', public.my_alert_choices() ? 'money', false);

-- Not for the app to call.
SELECT pg_temp.is('server only', has_function_privilege('authenticated', 'public.claim_alert_emails(int)', 'execute') OR has_function_privilege('anon', 'public.finish_alert_emails(jsonb)', 'execute'), false);
SELECT 'alert_emails: all good' AS result;
ROLLBACK;
