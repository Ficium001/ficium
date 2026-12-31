-- A joint request: who it waits for, what banks get, and who can leave.
-- Changes nothing (rolled back). Run it on a database built from supabase/, never needed on live:
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/joint_to_banks.test.sql
\set ON_ERROR_STOP 1
BEGIN;
SELECT vault.create_secret(md5(random()::text), 'borrower_anon_key') WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'borrower_anon_key');
CREATE TEMP TABLE t ON COMMIT DROP AS SELECT gen_random_uuid() AS me, gen_random_uuid() AS partner, gen_random_uuid() AS stranger;
CREATE TEMP TABLE req (name text PRIMARY KEY, id uuid) ON COMMIT DROP;
GRANT SELECT ON t TO authenticated, service_role; GRANT ALL ON req TO authenticated, service_role;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, email) SELECT me, 'me@joint.test' FROM t UNION ALL SELECT partner, 'partner@joint.test' FROM t UNION ALL SELECT stranger, 'other@joint.test' FROM t;
INSERT INTO public.clients (id, email, full_name, kyc_status, date_of_birth) SELECT me, 'me@joint.test', 'Asha Test', 'verified'::public.kyc_status, current_date - interval '36 years 1 day' FROM t
  UNION ALL SELECT partner, 'partner@joint.test', 'Dev Test', 'pending', current_date - interval '34 years 1 day' FROM t
  UNION ALL SELECT stranger, 'other@joint.test', 'Other Test', 'verified', current_date - interval '34 years 1 day' FROM t;
SET LOCAL session_replication_role = origin;
INSERT INTO public.client_dossier (client_id, employment_status, monthly_income, income_amount, income_currency, income_confirmed_at)
  SELECT me, 'employed', 85000, 85000, 'MUR', now() FROM t ON CONFLICT (client_id) DO UPDATE SET employment_status = 'employed', monthly_income = 85000, income_amount = 85000, income_currency = 'MUR', income_confirmed_at = now();
INSERT INTO public.client_loan_details (client_id, loan_type, outstanding_amount, monthly_repayment, bank_name, remaining_months) SELECT me, 'vehicle', 400000, 12000, 'Blue Bay Bank', 40 FROM t;
INSERT INTO public.client_financial_snapshot (client_id) SELECT me FROM t ON CONFLICT DO NOTHING;

CREATE FUNCTION pg_temp.is(what text, got anyelement, want anyelement) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF; END $$;
CREATE FUNCTION pg_temp.why(q text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE q; RETURN 'ok'; EXCEPTION WHEN OTHERS THEN RETURN SQLERRM; END $$;
-- As the client's own session does it.
CREATE FUNCTION pg_temp.post(p_name text, p_status public.request_status) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', (SELECT me FROM t), 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.requests (client_id, product_type, amount, purpose, preferred_term_months, decision_deadline, status, anonymized_brief)
  SELECT me, 'mortgage', 5000000, 'Purpose: home', 240, now() + interval '7 days', p_status, 'x' FROM t RETURNING id INTO v;
  RESET ROLE;
  INSERT INTO req VALUES (p_name, v);
END $$;
CREATE FUNCTION pg_temp.id(p text) RETURNS uuid LANGUAGE sql AS 'SELECT id FROM req WHERE name = p';
CREATE FUNCTION pg_temp.invite(p_name text, p_token text) RETURNS void LANGUAGE sql AS $$
  SELECT public.create_request_invitation(pg_temp.id(p_name), (SELECT me FROM t), 'partner@joint.test', p_token::bytea) $$;
CREATE FUNCTION pg_temp.accept(p_token text, p_who uuid, p_terms text DEFAULT 'joint-1') RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.why(format('SELECT public.accept_request_invitation(%L::bytea, %L, %L)', p_token, p_who, p_terms)) $$;
CREATE FUNCTION pg_temp.sent(p_name text) RETURNS bigint LANGUAGE sql AS $$ SELECT count(*) FROM integration.outbox WHERE aggregate_id = pg_temp.id(p_name)::text $$;
CREATE FUNCTION pg_temp.data(p_name text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT envelope -> 'data' FROM integration.outbox WHERE aggregate_id = pg_temp.id(p_name)::text AND type = 'request.published' ORDER BY sequence DESC LIMIT 1 $$;
CREATE FUNCTION pg_temp.told(p_who uuid) RETURNS text LANGUAGE sql AS $$ SELECT kind FROM public.notifications WHERE user_id = p_who AND kind LIKE 'joint%' ORDER BY ctid DESC LIMIT 1 $$;

-- The server can read what it shows.
SET LOCAL ROLE service_role;
SELECT count(*) FROM public.request_invitation; SELECT count(*) FROM public.request_participant; SELECT count(*) FROM public.couple_link;
RESET ROLE;

-- It waits: no bank hears of it.
SELECT pg_temp.post('home', 'awaiting_consent');
SELECT pg_temp.is('not sent', pg_temp.sent('home'), 0::bigint);
UPDATE public.requests SET amount = 6000000, created_at = now() - interval '2 days', decision_deadline = now() + interval '5 days' WHERE id = pg_temp.id('home');
SELECT pg_temp.is('still not sent', pg_temp.sent('home'), 0::bigint);
SELECT pg_temp.invite('home', 'a');
SELECT pg_temp.is('the one who asked', pg_temp.accept('a', (SELECT me FROM t)), 'cannot_invite_self');
SELECT pg_temp.is('no agreement', pg_temp.accept('a', (SELECT partner FROM t), NULL), 'agreement_required');
SELECT pg_temp.is('no ID', pg_temp.accept('a', (SELECT partner FROM t)), 'kyc_required');
UPDATE public.clients SET kyc_status = 'verified' FROM t WHERE id = t.partner;
SELECT pg_temp.is('no income', pg_temp.accept('a', (SELECT partner FROM t)), 'income_required');
INSERT INTO public.client_dossier (client_id, employment_status, monthly_income, income_amount, income_currency, income_confirmed_at, has_existing_loans)
  SELECT partner, 'employed', 65000, 65000, 'MUR', now(), false FROM t ON CONFLICT (client_id) DO UPDATE SET employment_status = 'employed', monthly_income = 65000, income_amount = 65000, income_currency = 'MUR', income_confirmed_at = now(), has_existing_loans = false;
SELECT pg_temp.is('agreed', pg_temp.accept('a', (SELECT partner FROM t)), 'ok');

-- Now it goes, for two, with the whole time the client gave.
SELECT pg_temp.is('sent once', pg_temp.sent('home'), 1::bigint);
SELECT pg_temp.is('open', (SELECT status::text FROM public.requests WHERE id = pg_temp.id('home')), 'open');
SELECT pg_temp.is('seven days again', (SELECT decision_deadline FROM public.requests WHERE id = pg_temp.id('home')), now() + interval '7 days');
SELECT pg_temp.is('told', pg_temp.told((SELECT me FROM t)), 'joint_invitation_accepted');
SELECT pg_temp.is('my own pay', pg_temp.data('home') -> 'phase1' ->> 'gross_monthly_income', '85000');
SELECT pg_temp.is('the partner', pg_temp.data('home') -> 'co_applicants' -> 0 -> 'profile' ->> 'gross_monthly_income', '65000');
SELECT pg_temp.is('role', pg_temp.data('home') -> 'co_applicants' -> 0 ->> 'role', 'co_applicant');
SELECT pg_temp.is('nobody named', pg_temp.data('home')::text ~ 'Dev|Asha|joint.test', false);
SELECT pg_temp.is('together', pg_temp.data('home') -> 'joint' ->> 'gross_monthly_income', '150000');
SELECT pg_temp.is('repaid', pg_temp.data('home') -> 'joint' ->> 'existing_monthly_repayment', '12000');
SELECT pg_temp.is('share today', pg_temp.data('home') -> 'joint' ->> 'dsr_current_pct', '8');
-- The same sum as the bank would do: (12,000 + the instalment) / 150,000.
SELECT pg_temp.is('share with it', round((pg_temp.data('home') -> 'joint' ->> 'dsr_post_pct')::numeric * 150000 / 85000), round((pg_temp.data('home') -> 'phase1' ->> 'dsr_post_pct')::numeric));

-- The bank whose offer is accepted gets both. A retry gives exactly the same.
CREATE TEMP TABLE prep ON COMMIT DROP AS SELECT public.integration_prepare_acceptance(t.me, pg_temp.id('home'), gen_random_uuid()) AS p, gen_random_uuid() AS bank FROM t;
SELECT pg_temp.is('partner''s name', p -> 'co_applicants' -> 0 -> 'released_identity' ->> 'full_name', 'Dev Test') FROM prep;
SELECT pg_temp.is('no leaving now', pg_temp.why(format('SELECT public.leave_joint_request(%L, %L)', pg_temp.id('home'), (SELECT partner FROM t))), 'offer_accepted');
SELECT pg_temp.is('retry', (public.integration_prepare_acceptance(t.me, pg_temp.id('home'), i.bid_id) - 'retry'), prep.p - 'retry') FROM t, prep, integration.identity_release i WHERE i.consent_ref = prep.p ->> 'consent_ref';
SELECT public.integration_complete_acceptance(p ->> 'consent_ref', 'accepted', bank) FROM prep;
SELECT pg_temp.is('the partner knows', pg_temp.told((SELECT partner FROM t)), 'joint_offer_accepted');
SELECT pg_temp.is('too late', pg_temp.why(format('SELECT public.leave_joint_request(%L, %L)', pg_temp.id('home'), (SELECT partner FROM t))), 'offer_accepted');

-- No answer needed: the client goes ahead alone, as one person.
SELECT pg_temp.post('alone', 'awaiting_consent'); SELECT pg_temp.invite('alone', 'b');
SELECT pg_temp.is('not theirs', pg_temp.why(format('SELECT public.go_ahead_alone(%L, %L)', pg_temp.id('alone'), (SELECT stranger FROM t))), 'request_not_found');
SELECT public.go_ahead_alone(pg_temp.id('alone'), me) FROM t;
SELECT pg_temp.is('one person', pg_temp.data('alone') ?| ARRAY['co_applicants', 'joint'], false);
SELECT pg_temp.is('invitation gone', pg_temp.accept('b', (SELECT partner FROM t)), 'invitation_not_pending');

-- An installed app posts it open. The partner's yes still reaches the banks.
SELECT pg_temp.post('old app', 'open'); SELECT pg_temp.invite('old app', 'c');
SELECT pg_temp.is('one at first', pg_temp.data('old app') ? 'co_applicants', false);
SELECT pg_temp.is('agreed late', pg_temp.accept('c', (SELECT partner FROM t)), 'ok');
SELECT pg_temp.is('two now', pg_temp.data('old app') ? 'co_applicants', true);
-- And leaving closes it, for the banks too.
SELECT public.leave_joint_request(pg_temp.id('old app'), partner) FROM t;
SELECT pg_temp.is('closed', (SELECT envelope -> 'data' ->> 'status' FROM integration.outbox WHERE aggregate_id = pg_temp.id('old app')::text ORDER BY sequence DESC LIMIT 1), 'closed');
SELECT pg_temp.is('they know', pg_temp.told((SELECT me FROM t)), 'joint_partner_left');
SELECT pg_temp.is('only once', pg_temp.why(format('SELECT public.leave_joint_request(%L, %L)', pg_temp.id('old app'), (SELECT partner FROM t))), 'request_not_found');

-- Refused, run out, cancelled, given up on: the banks never hear of it.
SELECT pg_temp.post('no', 'awaiting_consent'); SELECT pg_temp.invite('no', 'd');
SELECT public.decline_request_invitation('d'::bytea);
SELECT pg_temp.is('said no', pg_temp.told((SELECT me FROM t)), 'joint_invitation_declined');
SELECT pg_temp.invite('no', 'e'); UPDATE public.request_invitation SET expires_at = now() - interval '1 minute' WHERE token_hash = 'e'::bytea;
SELECT pg_temp.is('run out', public.expire_request_invitations(), 1);
SELECT pg_temp.is('told so', pg_temp.told((SELECT me FROM t)), 'joint_invitation_expired');
UPDATE public.requests SET created_at = now() - interval '31 days' WHERE id = pg_temp.id('no');
SELECT public.expire_request_invitations();
SELECT pg_temp.is('given up', (SELECT status::text FROM public.requests WHERE id = pg_temp.id('no')), 'closed');
SELECT pg_temp.post('cancel', 'awaiting_consent'); SELECT pg_temp.invite('cancel', 'f');
SELECT pg_temp.is('cancelled', public.cancel_request(pg_temp.id('cancel')) ->> 'ok', 'true');
SELECT pg_temp.is('and its invitation', pg_temp.accept('f', (SELECT partner FROM t)), 'invitation_not_pending');
SELECT pg_temp.is('never sent', pg_temp.sent('no') + pg_temp.sent('cancel'), 0::bigint);

-- A partner who closes their account leaves the request first.
SELECT pg_temp.post('bye', 'awaiting_consent'); SELECT pg_temp.invite('bye', 'g'); SELECT pg_temp.is('in', pg_temp.accept('g', (SELECT partner FROM t)), 'ok');
SELECT pg_temp.is('account closed', public.close_account(partner, 7) ->> 'status', 'closed') FROM t;
SELECT pg_temp.is('request too', (SELECT status::text FROM public.requests WHERE id = pg_temp.id('bye')), 'closed');

SELECT pg_temp.is('nothing failed to send', (SELECT count(*) FROM integration.emit_error e JOIN req ON req.id = e.request_id), 0::bigint);
-- The server names the two people, and reads nothing else about them.
SELECT pg_temp.is('what the server reads about a client', (SELECT string_agg(attname::text, ' ' ORDER BY attname) FROM pg_attribute WHERE attrelid = 'public.clients'::regclass AND attnum > 0 AND NOT attisdropped
  AND has_column_privilege('service_role', attrelid, attnum, 'SELECT')), 'email first_name full_name id');
SELECT 'joint_to_banks: all good' AS result;
ROLLBACK;
