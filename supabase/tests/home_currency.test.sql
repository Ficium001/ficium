-- Every country in its own money: a client in Kenya next to one in Mauritius, whose figures must be what they were.
-- Changes nothing (rolled back). Run it on a database built from supabase/, never needed on live:
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/home_currency.test.sql
\set ON_ERROR_STOP 1
BEGIN;
SELECT vault.create_secret(md5(random()::text), 'borrower_anon_key') WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'borrower_anon_key');
CREATE TEMP TABLE t ON COMMIT DROP AS SELECT gen_random_uuid() ana, gen_random_uuid() kip, gen_random_uuid() zoe;
GRANT SELECT ON t TO authenticated;
CREATE FUNCTION pg_temp.is(what text, got anyelement, want anyelement) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF; END $$;
CREATE FUNCTION pg_temp.try(q text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE q; RETURN 'ok'; EXCEPTION WHEN invalid_parameter_value OR raise_exception THEN RETURN SQLERRM; END $$;

DELETE FROM public.market_fx_rates WHERE true;
INSERT INTO public.market_fx_rates (currency_code, currency_pair, bank_name, buy_rate, sell_rate, fetched_at) VALUES
  ('USD', 'USD/MUR', 'A', 45, 47, now()), ('EUR', 'EUR/MUR', 'A', 49, 51, now()), ('USD', 'USD/KES', 'K', 128, 130, now()), ('GBP', 'GBP/MUR', 'A', 58, 60, now() - interval '30 days');

-- ── rates
SELECT pg_temp.is('quoted', finance.rate('USD', 'KES'), 129::numeric);
SELECT pg_temp.is('the other way', round(finance.rate('KES', 'USD') * 129, 6), 1.000000);
SELECT pg_temp.is('through dollars', round(finance.rate('KES', 'MUR'), 4), round(46 / 129.0, 4));
SELECT pg_temp.is('unknown', finance.rate('KES', 'XOF'), NULL::numeric);
SELECT pg_temp.is('too old', finance.rate('GBP', 'MUR', interval '7 days'), NULL::numeric);
SELECT pg_temp.is('Mauritius as before', admin.home_rates('MUR') - 'KES', '{"USD": 46.0000, "EUR": 50.0000}'::jsonb);
SELECT pg_temp.is('from Kenya', (admin.home_rates('KES') ->> 'USD')::numeric, 129.0000);
SELECT pg_temp.is('six figures of a small one', finance.written_rate(0.0077519379), 0.00775194);

-- ── a country opens only when complete
SELECT pg_temp.is('from the admin site', admin.sync_apply(gen_random_uuid(), 'market.changed', 'market', 'KE', 1,
  '{"country":"KE","name":"Kenya","currency":"KES","timezone":"Africa/Nairobi","status":"draft","version":1}'), 'applied');
SELECT pg_temp.is('not complete', pg_temp.try($q$UPDATE admin.market SET status = 'live' WHERE country = 'KE'$q$), 'Kenya can''t open yet. Missing: dial code, mobile numbers, ordinary salary, products.');
SELECT pg_temp.is('no such zone', left(pg_temp.try($q$UPDATE admin.market SET timezone = 'Africa/Nowhere' WHERE country = 'KE'$q$), 9), 'time zone');
SELECT pg_temp.is('no client there yet', left(pg_temp.try($q$INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (gen_random_uuid(), 'early@home.test', '{"home_market":"KE"}')$q$), 64),
  'handle_new_user failed: Ficium is not open in this country yet. ');
SELECT pg_temp.is('Kenya''s products', admin.sync_apply(gen_random_uuid(), 'catalog.published', 'catalog', 'KE', 1, jsonb_build_object('country', 'KE', 'version', 1, 'doc',
  (SELECT jsonb_set(doc, '{products}', (SELECT jsonb_agg((p || '{"minAmount": 20000, "maxAmount": 9000000, "currencies": ["KES", "USD"]}'::jsonb) - 'currencyRule') FROM jsonb_array_elements(doc -> 'products') p
     WHERE p ->> 'code' = 'fixed_deposit')) FROM admin.product_catalog WHERE country = 'MU'))), 'applied');
SELECT pg_temp.is('Mauritius keeps its own', (SELECT count(DISTINCT max_amount) > 1 FROM admin.product_limits WHERE country = 'MU'), true);
SELECT pg_temp.is('open', admin.sync_apply(gen_random_uuid(), 'market.changed', 'market', 'KE', 2,
  '{"country":"KE","name":"Kenya","currency":"KES","timezone":"Africa/Nairobi","status":"live","version":2,"dial_code":"254","mobile_lengths":[9],"mobile_starts":["7","1"],"mobile_example":"7XX XXX XXX","id_name":"national ID","ordinary_salary":100000}'), 'applied');
SELECT pg_temp.is('the app is told', (SELECT string_agg(c ->> 'country' || ':' || (c ->> 'currency') || ':' || (c ->> 'dialCode'), ',') FROM jsonb_array_elements(public.open_countries()) c), 'MU:MUR:230,KE:KES:254');

-- ── signing up: said, guessed from the country, or refused; never changed
INSERT INTO auth.users (id, email, raw_user_meta_data) SELECT ana, 'ana@home.test', '{"full_name":"Ana","country":"Mauritius"}'::jsonb FROM t
  UNION ALL SELECT kip, 'kip@home.test', '{"full_name":"Kip","country":"Kenya","home_market":"KE"}' FROM t
  UNION ALL SELECT zoe, 'zoe@home.test', '{"full_name":"Zoe","country":"Kenya"}' FROM t;
SELECT pg_temp.is('homes', (SELECT string_agg(c.home_market, ',' ORDER BY c.full_name) FROM public.clients c, t WHERE c.id IN (ana, kip, zoe)), 'MU,KE,KE');
SELECT pg_temp.is('our server knows', public.client_home(kip) ->> 'timezone', 'Africa/Nairobi') FROM t;
SELECT pg_temp.is('nobody guesses', left(pg_temp.try($q$INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (gen_random_uuid(), 'x@home.test', '{"country":"France"}')$q$), 44),
  'handle_new_user failed: Choose your country.');
SELECT pg_temp.is('for good', pg_temp.try('UPDATE public.clients SET home_market = ''MU'' WHERE id = ' || quote_literal(kip)), 'The country an account was opened in can''t change.') FROM t;
SELECT pg_temp.is('moving house is fine', pg_temp.try('UPDATE public.clients SET country = ''France'' WHERE id = ' || quote_literal(zoe)), 'ok') FROM t;
SELECT pg_temp.is('nor its money', pg_temp.try($q$UPDATE admin.market SET currency = 'USD' WHERE country = 'KE'$q$), 'The currency of Kenya can''t change: it has clients.');

-- ── pay, wealth, scores
CREATE FUNCTION pg_temp.pay(p uuid, p_income numeric, p_currency text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT concat_ws(' ', r ->> 'income', r ->> 'income_currency', r ->> 'income_amount') INTO v FROM public.save_my_income('employed', p_income, 3, '[]', p_currency) r;
  RESET ROLE; RETURN v;
EXCEPTION WHEN invalid_parameter_value THEN RESET ROLE; RETURN SQLERRM; END $$;
CREATE FUNCTION pg_temp.scores(p uuid) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws(',', health_score, risk_score, affordability_score) FROM public.client_dossier WHERE client_id = p $$;
SELECT pg_temp.is('rupees by default', pg_temp.pay(ana, 60000, NULL), '60000.00 MUR 60000.00') FROM t;
SELECT pg_temp.is('shillings by default', pg_temp.pay(kip, 120000, NULL), '120000.00 KES 120000.00') FROM t;
SELECT pg_temp.is('the same share of an ordinary salary, the same scores', pg_temp.scores(kip), pg_temp.scores(ana)) FROM t;
SELECT pg_temp.is('Ana''s, as they were', pg_temp.scores(ana), '66,30,80') FROM t;
SELECT pg_temp.is('paid in dollars in Kenya', pg_temp.pay(kip, 1000, 'USD'), '129000.00 USD 1000.00') FROM t;
SELECT pg_temp.is('paid in rupees in Kenya', left(pg_temp.pay(kip, 10000, 'MUR'), 5), '28043') FROM t;
SELECT pg_temp.is('back to shillings', pg_temp.pay(kip, 120000, 'KES'), '120000.00 KES 120000.00') FROM t;
INSERT INTO finance.accounts (user_id, institution_name, account_type, currency, balance) SELECT kip, 'K', 'savings', 'USD', 100 FROM t;
INSERT INTO finance.accounts (user_id, institution_name, account_type, balance) SELECT kip, 'L', 'savings', 5000 FROM t;
SELECT pg_temp.is('wealth in shillings', (SELECT s.currency || ' ' || s.cash_savings FROM public.client_financial_snapshot s, t WHERE s.client_id = kip), 'KES 17900.00');

-- ── a request
UPDATE public.clients SET kyc_status = 'verified' FROM t WHERE id IN (ana, kip, zoe);
CREATE FUNCTION pg_temp.post(p uuid, p_currency text, p_amount numeric, p_country text DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r public.requests;
BEGIN
  INSERT INTO public.requests (client_id, product_type, country, currency, amount, preferred_term_months, purpose, status, decision_deadline)
  VALUES (p, 'fixed_deposit', p_country, p_currency, p_amount, 12, 'x', 'open', now() + interval '3 days') RETURNING * INTO r;
  PERFORM set_config('t.last', r.id::text, true);
  RETURN concat_ws(' ', r.country, r.currency, r.home_rate);
EXCEPTION WHEN invalid_parameter_value THEN RETURN SQLERRM; END $$;
CREATE FUNCTION pg_temp.told(p text) RETURNS text LANGUAGE sql AS $$ SELECT integration.build_request_published(current_setting('t.last')::uuid) ->> p $$;
SELECT pg_temp.is('in shillings', pg_temp.post(kip, NULL, 500000), 'KE KES 1') FROM t;
SELECT pg_temp.is('banks: shillings are home', concat_ws(' ', pg_temp.told('country'), pg_temp.told('currency'), pg_temp.told('home_currency')), 'KE KES');
SELECT pg_temp.is('in dollars', pg_temp.post(kip, 'USD', 5000), 'KE USD 129.0000') FROM t;
SELECT pg_temp.is('banks: and the rate', concat_ws(' ', pg_temp.told('currency'), pg_temp.told('home_currency'), pg_temp.told('home_rate')), 'USD KES 129.0000');
SELECT pg_temp.is('Kenya''s limits', pg_temp.post(kip, 'KES', 10000000), 'The amount must be between KES 20,000 and KES 9,000,000.') FROM t;
SELECT pg_temp.is('told in both', pg_temp.post(kip, 'USD', 100), 'The amount must be between KES 20,000 and KES 9,000,000 (USD 100 is about KES 12,900).') FROM t;
SELECT pg_temp.is('not in rupees', pg_temp.post(kip, 'MUR', 500000), 'This product is not offered in MUR.') FROM t;
SELECT pg_temp.is('not in another country', pg_temp.post(kip, NULL, 500000, 'MU'), 'You can only ask for this in the country your account is in.') FROM t;
SELECT pg_temp.is('Mauritius as before', pg_temp.post(ana, NULL, 500000), 'MU MUR 1') FROM t;
SELECT pg_temp.is('banks as before', concat_ws(' ', pg_temp.told('country'), pg_temp.told('currency'), pg_temp.told('home_currency')), 'MU MUR');
SELECT pg_temp.is('no joining across countries', pg_temp.try(format('INSERT INTO public.request_participant (request_id, client_id, role, is_initiator) VALUES (%L, %L, ''co_applicant'', false)', current_setting('t.last'), kip)),
  'You can only join a request in the country your account is in.') FROM t;

-- ── the catalogue, per country
SELECT pg_temp.is('Kenya', concat_ws(' ', c ->> 'home', jsonb_array_length(c -> 'products'), c -> 'fx' ->> 'USD'), 'KES 1 129.0000') FROM public.product_catalog('KE') c;
SELECT pg_temp.is('nobody said', public.product_catalog() ->> 'home', 'MUR');
INSERT INTO admin.market (country, name, currency) VALUES ('SN', 'Senegal', 'XOF');
SELECT pg_temp.is('none yet: empty, not another''s', public.product_catalog('SN') -> 'products', '[]'::jsonb);
UPDATE admin.market SET status = 'paused' WHERE country = 'KE';
SELECT pg_temp.is('paused', pg_temp.post(kip, NULL, 500000), 'Ficium is not open in this country yet.') FROM t;
SELECT 'home currency: all ok' AS result;
ROLLBACK;
