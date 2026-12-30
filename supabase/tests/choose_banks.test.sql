-- A client chooses which banks see a request: their list, one request, a joint one, and what each bank API is sent.
-- Changes nothing (rolled back). Run it on a database built from supabase/, never needed on live:
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/choose_banks.test.sql
\set ON_ERROR_STOP 1
BEGIN;
SELECT vault.create_secret(md5(random()::text), 'borrower_anon_key') WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'borrower_anon_key');
CREATE TEMP TABLE t ON COMMIT DROP AS SELECT gen_random_uuid() AS me, gen_random_uuid() AS partner;
CREATE TEMP TABLE bank ON COMMIT DROP AS SELECT n, ('00000000-0000-4000-8000-00000000b00' || n)::uuid AS id FROM generate_series(1, 6) n;
CREATE TEMP TABLE req (name text PRIMARY KEY, id uuid) ON COMMIT DROP;
GRANT SELECT ON t, bank TO authenticated; GRANT ALL ON req TO authenticated;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, email) SELECT me, 'me@banks.test' FROM t UNION ALL SELECT partner, 'partner@banks.test' FROM t;
INSERT INTO public.clients (id, email, full_name, kyc_status, date_of_birth) SELECT me, 'me@banks.test', 'Asha Test', 'verified'::public.kyc_status, current_date - interval '36 years 1 day' FROM t
  UNION ALL SELECT partner, 'partner@banks.test', 'Dev Test', 'verified', current_date - interval '34 years 1 day' FROM t;
SET LOCAL session_replication_role = origin;
INSERT INTO public.client_dossier (client_id, employment_status, monthly_income, income_amount, income_currency, income_confirmed_at)
  SELECT x, 'employed', 85000, 85000, 'MUR', now() FROM t, unnest(ARRAY[me, partner]) x
  ON CONFLICT (client_id) DO UPDATE SET employment_status = 'employed', monthly_income = 85000, income_amount = 85000, income_currency = 'MUR', income_confirmed_at = now();

CREATE FUNCTION pg_temp.is(what text, got anyelement, want anyelement) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF; END $$;
CREATE FUNCTION pg_temp.b(VARIADIC p int[]) RETURNS uuid[] LANGUAGE sql AS $$ SELECT coalesce(array_agg(id ORDER BY id), '{}') FROM bank WHERE n = ANY (p) $$;
-- As a client's own session does it. Returns what went wrong, or ok.
CREATE FUNCTION pg_temp.as_(p_who uuid, q text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_who, 'role', 'authenticated')::text, true);
  BEGIN SET LOCAL ROLE authenticated; EXECUTE q INTO r; EXCEPTION WHEN OTHERS THEN RESET ROLE; RETURN 'refused: ' || SQLERRM; END;
  RESET ROLE; RETURN coalesce(r, 'ok');
END $$;
CREATE FUNCTION pg_temp.me(q text) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.as_((SELECT me FROM t), q) $$;
CREATE FUNCTION pg_temp.post(p_name text, p_out uuid[], p_status text DEFAULT 'open') RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.me(format('WITH x AS (INSERT INTO public.requests (client_id, product_type, amount, purpose, preferred_term_months, decision_deadline, status, anonymized_brief, excluded_institutions)
    SELECT me, ''mortgage'', 5000000, ''Purpose: home'', 240, now() + interval ''7 days'', %L, ''x'', %L FROM t RETURNING id) INSERT INTO req SELECT %L, id FROM x RETURNING ''ok''', p_status, p_out, p_name)) $$;
CREATE FUNCTION pg_temp.id(p text) RETURNS uuid LANGUAGE sql AS 'SELECT id FROM req WHERE name = p';
CREATE FUNCTION pg_temp.data(p_name text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT envelope -> 'data' FROM integration.outbox WHERE aggregate_id = pg_temp.id(p_name)::text AND type = 'request.published' ORDER BY sequence DESC LIMIT 1 $$;
CREATE FUNCTION pg_temp.sent(p_name text) RETURNS uuid[] LANGUAGE sql AS $$ SELECT ARRAY(SELECT jsonb_array_elements_text(pg_temp.data(p_name) -> 'excluded_institutions')::uuid ORDER BY 1) $$;
CREATE SEQUENCE pg_temp.said;
CREATE FUNCTION pg_temp.say(p_bank text, VARIADIC p int[]) RETURNS text LANGUAGE sql AS $$
  SELECT public.integration_apply(p_bank, jsonb_build_object('id', 'evt_choosebanks' || nextval('pg_temp.said'), 'type', 'market.institutions', 'version', 1, 'source', 'institution',
    'occurred_at', now(), 'aggregate_id', 'institutions', 'sequence', 900000 + currval('pg_temp.said'), 'data', jsonb_build_object('institutions',
      (SELECT coalesce(jsonb_agg(jsonb_build_object('institution_id', id, 'name', 'Bank ' || n, 'country', 'MU', 'product_types', CASE WHEN n = 5 THEN '["leasing"]' ELSE '["mortgage", "mixed_portfolio"]' END::jsonb)), '[]') FROM bank WHERE n = ANY (p))))) $$;
DELETE FROM integration.institution_directory;

-- Off: nothing to choose, and nobody can be left out.
SELECT pg_temp.is('banks arrive', pg_temp.say('shared', 1, 2, 3, 4, 5), 'apply');
SELECT pg_temp.is('off: no banks shown', pg_temp.me('SELECT public.bank_choices(''mortgage'')')::jsonb, '{"on": false, "min_left": 1, "banks": []}'::jsonb);
SELECT pg_temp.is('off: list', pg_temp.me(format('SELECT public.save_my_bank_exclusions(%L)', pg_temp.b(1))), 'refused: You can''t leave out banks at the moment.');
SELECT pg_temp.is('off: request', pg_temp.post('no', pg_temp.b(1)), 'refused: You can''t leave out banks at the moment.');
SELECT pg_temp.is('off: as always', pg_temp.post('plain', NULL), 'ok');
SELECT pg_temp.is('nobody left out is not mentioned', pg_temp.data('plain') ? 'excluded_institutions', false);

UPDATE admin.platform_config SET value = 'true' WHERE key = 'banks.choice_on';
SELECT pg_temp.is('the page before posting', pg_temp.me('SELECT string_agg(x ->> ''name'', '','') FROM jsonb_array_elements(public.bank_choices(''mortgage'') -> ''banks'') x'), 'Bank 1,Bank 2,Bank 3,Bank 4');
SELECT pg_temp.is('the profile', pg_temp.me('SELECT jsonb_array_length(public.bank_choices() -> ''banks'')'), '5');
SELECT pg_temp.is('signed out', jsonb_array_length(public.bank_choices() -> 'banks'), 0) FROM set_config('request.jwt.claims', '', true);

-- One request. To start with, one bank is enough.
SELECT pg_temp.is('all but one', (pg_temp.post('three', pg_temp.b(1, 2, 3)), pg_temp.sent('three'))::text, ('ok', pg_temp.b(1, 2, 3))::text);
SELECT pg_temp.is('nobody left', pg_temp.post('no', pg_temp.b(1, 2, 3, 4)), 'refused: At least one bank must be able to see your request. Let one back in.');
UPDATE admin.platform_config SET value = '3' WHERE key = 'banks.min_left';
SELECT pg_temp.is('one left out', pg_temp.post('one', pg_temp.b(2)), 'ok');
SELECT pg_temp.is('and the bank side is told', pg_temp.sent('one'), pg_temp.b(2));
SELECT pg_temp.is('too few left', pg_temp.post('no', pg_temp.b(1, 2)), 'refused: At least 3 banks must be able to see your request. Let one back in.');
SELECT pg_temp.is('unknown bank', pg_temp.post('no', ARRAY[gen_random_uuid()]), 'refused: One of the banks you left out is no longer on Ficium. Check the list and try again.');
UPDATE admin.platform_config SET value = '4' WHERE key = 'banks.min_left';
SELECT pg_temp.is('nothing to choose yet', pg_temp.post('no', pg_temp.b(1)), 'refused: Too few banks offer this yet to leave one out. Let them all see it, or wait.');
UPDATE admin.platform_config SET value = '3' WHERE key = 'banks.min_left';

-- Their list: also for an app that says nothing, and for what a bank may offer later.
SELECT pg_temp.me(format('SELECT public.save_my_bank_exclusions(%L)', pg_temp.b(1, 5)));
SELECT pg_temp.is('not said: the list', (pg_temp.post('list', NULL), pg_temp.sent('list'))::text, ('ok', pg_temp.b(1, 5))::text);
SELECT pg_temp.is('this one time, bank 1 may; bank 5 was not on the page', (pg_temp.post('once', '{}'), pg_temp.sent('once'))::text, ('ok', pg_temp.b(5))::text);
SELECT pg_temp.is('several products', pg_temp.me('SELECT public.create_multi_product_request(p_amount => 100000, p_purpose => ''x'', p_anonymized_brief => ''x'', p_preferred_term_months => 12, p_max_rate => NULL, p_decision_deadline => now() + interval ''3 days'',
  p_allocation_mode => ''institution_decides'', p_allocations => ''[{"product_type":"equities"},{"product_type":"unit_trust"}]'') IS NOT NULL'), 'true');
SELECT pg_temp.is('several products: the list too', (SELECT excluded_institutions FROM public.requests WHERE product_type = 'mixed_portfolio' AND client_id = (SELECT me FROM t)), pg_temp.b(1, 5));
UPDATE admin.platform_config SET value = 'false' WHERE key = 'banks.choice_on';
SELECT pg_temp.is('off, posted', (pg_temp.post('off', NULL), pg_temp.sent('off'))::text, ('ok', pg_temp.b(1, 5))::text);
SELECT pg_temp.is('off, and they can take a bank off it', pg_temp.me(format('SELECT jsonb_array_length(public.save_my_bank_exclusions(%L) -> ''banks'') > 0', pg_temp.b(1))), 'true');
UPDATE admin.platform_config SET value = 'true' WHERE key = 'banks.choice_on';

-- Afterwards: in, never out. Only their own.
SELECT pg_temp.is('whom I left out', pg_temp.me(format('SELECT public.request_banks(%L)', pg_temp.id('one')))::jsonb, format('{"can_let_in": true, "left_out": [{"id": "%s", "name": "Bank 2"}]}', (pg_temp.b(2))[1])::jsonb);
SELECT pg_temp.is('not somebody else''s', pg_temp.as_((SELECT partner FROM t), format('SELECT public.request_banks(%L)', pg_temp.id('one'))), 'ok');
SELECT pg_temp.is('nor to change', pg_temp.as_((SELECT partner FROM t), format('SELECT public.let_bank_see_request(%L, %L)', pg_temp.id('one'), (pg_temp.b(2))[1])), 'refused: We couldn''t find this request.');
SELECT pg_temp.me(format('SELECT public.let_bank_see_request(%L, %L)', pg_temp.id('one'), (pg_temp.b(2))[1]));
SELECT pg_temp.is('let in', pg_temp.data('one') ? 'excluded_institutions', false);
SELECT pg_temp.is('nobody writes the column', left(pg_temp.me(format('UPDATE public.requests SET excluded_institutions = ''{}'' WHERE id = %L RETURNING ''done''', pg_temp.id('list'))), 26), 'refused: permission denied');

-- The same request again, after a bank said no.
UPDATE public.requests SET status = 'deal_declined' WHERE id = pg_temp.id('list');
INSERT INTO req SELECT 'again', (public.relist_request((SELECT me FROM t), pg_temp.id('list')) ->> 'request_id')::uuid;
SELECT pg_temp.is('again: still left out', pg_temp.sent('again'), pg_temp.b(1, 5));

-- Two people: each one's list, and one does not learn of the other's.
SELECT pg_temp.me('SELECT public.save_my_bank_exclusions(''{}'')');
SELECT pg_temp.as_((SELECT partner FROM t), format('SELECT public.save_my_bank_exclusions(%L)', pg_temp.b(3)));
SELECT pg_temp.is('waiting', pg_temp.post('joint', pg_temp.b(4), 'awaiting_consent'), 'ok');
SELECT public.create_request_invitation(pg_temp.id('joint'), (SELECT me FROM t), 'partner@banks.test', 'tok'::bytea);
SELECT public.accept_request_invitation('tok'::bytea, (SELECT partner FROM t), 'joint-1');
SELECT pg_temp.is('both lists', pg_temp.sent('joint'), pg_temp.b(3, 4));
SELECT pg_temp.is('I only see mine', pg_temp.me(format('SELECT public.request_banks(%L) -> ''left_out''', pg_temp.id('joint'))) LIKE '%Bank 3%', false);
SELECT pg_temp.is('and cannot read theirs', left(pg_temp.me('SELECT count(*) FROM integration.partner_exclusion'), 7), 'refused');
SELECT pg_temp.is('nor any list directly', left(pg_temp.me('SELECT count(*) FROM public.bank_exclusion'), 7), 'refused');
UPDATE admin.platform_config SET value = '1' WHERE key = 'banks.min_left';
SELECT pg_temp.post('nobody', pg_temp.b(1, 2, 4), 'awaiting_consent');
SELECT public.create_request_invitation(pg_temp.id('nobody'), (SELECT me FROM t), 'partner@banks.test', 'tok2'::bytea);
DO $$ BEGIN PERFORM public.accept_request_invitation('tok2'::bytea, (SELECT partner FROM t), 'joint-1'); RAISE EXCEPTION 'accepted'; EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.is('no bank would be left', SQLERRM, 'no_bank_left'); END $$;
UPDATE admin.platform_config SET value = '3' WHERE key = 'banks.min_left';

-- Banks with their own API. Bank 6 is new, and nobody knows yet that "reef" is bank 6.
SELECT public.integration_add_bank_api('reef', 'MU');
CREATE FUNCTION pg_temp.has(p_bank text, p_name text) RETURNS boolean LANGUAGE sql AS $$
  SELECT EXISTS (SELECT 1 FROM integration.delivery d WHERE d.bank = p_bank AND d.aggregate_id = pg_temp.id(p_name)::text) $$;
SELECT pg_temp.is('one everybody may see', pg_temp.has('reef', 'one'), true);
SELECT pg_temp.is('unknown bank: nothing somebody is kept from', pg_temp.has('reef', 'off'), false);
SELECT pg_temp.is('it says who it is', pg_temp.say('reef', 6), 'apply');
SELECT pg_temp.is('and catches up', pg_temp.has('reef', 'off'), true);
SELECT pg_temp.is('one API cannot list another''s bank', (pg_temp.say('reef', 6, 1), (SELECT bank FROM integration.institution_directory WHERE institution_id = (pg_temp.b(1))[1]))::text, '(apply,shared)');
SELECT pg_temp.is('left out: posted', pg_temp.post('reefless', pg_temp.b(2, 6)), 'ok');
SELECT pg_temp.is('left out: sent nothing', (pg_temp.has('shared', 'reefless'), pg_temp.has('reef', 'reefless'))::text, '(t,f)');
SELECT pg_temp.is('another left out', pg_temp.post('others', pg_temp.b(2)), 'ok');
SELECT pg_temp.is('its own API hears nothing of the others', (SELECT bool_or(envelope::text LIKE '%excluded%') FROM public.integration_claim_batch(100, 60, 'reef')), false);
SELECT pg_temp.is('the shared one enforces it', (SELECT count(*) > 0 FROM public.integration_claim_batch(100, 60, 'shared') c WHERE c.envelope -> 'data' ->> 'request_id' = pg_temp.id('others')::text AND c.envelope -> 'data' ? 'excluded_institutions'), true);
SELECT pg_temp.me(format('SELECT public.let_bank_see_request(%L, %L)', pg_temp.id('reefless'), (pg_temp.b(6))[1]));
SELECT pg_temp.is('let in: sent', pg_temp.has('reef', 'reefless'), true);

-- A bank that goes is gone from the list to choose from. What the admin site sees: totals.
SELECT pg_temp.say('shared', 1, 2, 3, 5);
SELECT pg_temp.is('gone', (SELECT count(*) FROM integration.institution_directory), 5::bigint);
SELECT pg_temp.is('totals', (SELECT (s -> 'left_out' ->> 'clients') || '/' || (s -> 'left_out' -> 'banks' -> 0 ->> 'name') FROM public.admin_marketplace_stats(7) s) IS NOT NULL, true);
SELECT pg_temp.is('without anybody in them', (public.admin_marketplace_stats(7) -> 'left_out')::text ~ (SELECT me::text FROM t), false);
SELECT pg_temp.is('no error on the way', (SELECT count(*) FROM integration.emit_error e JOIN req ON req.id = e.request_id), 0::bigint);
ROLLBACK;
