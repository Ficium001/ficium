-- Loans in the currency a client is paid in: the pay, the rule, and what banks get.
-- Changes nothing (rolled back). Run it on a database built from supabase/, never needed on live:
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/loan_currency.test.sql
\set ON_ERROR_STOP 1
BEGIN;
SELECT vault.create_secret(md5(random()::text), 'borrower_anon_key') WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'borrower_anon_key');
CREATE TEMP TABLE t ON COMMIT DROP AS SELECT gen_random_uuid() AS me;
GRANT SELECT ON t TO authenticated;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, email) SELECT me, 'me@paid.test' FROM t;
INSERT INTO public.clients (id, email, full_name, kyc_status) SELECT me, 'me@paid.test', 'Me Client', 'verified'::public.kyc_status FROM t;
DELETE FROM public.market_fx_rates WHERE true;
INSERT INTO public.market_fx_rates (currency_code, currency_pair, bank_name, buy_rate, sell_rate, fetched_at) VALUES
  ('EUR', 'EUR/MUR', 'A', 49, 51, now()), ('USD', 'USD/MUR', 'A', 45, 47, now()), ('ZAR', 'ZAR/MUR', 'A', 2, 3, now() - interval '30 days');
SET LOCAL session_replication_role = origin;

CREATE FUNCTION pg_temp.is(what text, got anyelement, want anyelement) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF; END $$;
CREATE FUNCTION pg_temp.as_me() RETURNS void LANGUAGE plpgsql AS $$
BEGIN PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', t.me, 'role', 'authenticated')::text, true) FROM t; END $$;
CREATE FUNCTION pg_temp.post(p_ccy text, p_amount numeric, p_product text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.as_me(); SET LOCAL ROLE authenticated;
  INSERT INTO public.requests (client_id, product_type, currency, amount, preferred_term_months, purpose, status)
    SELECT me, p_product::public.product_type, p_ccy, p_amount, 240, 'property type: House | property value: 200000', 'open' FROM t;
  RESET ROLE; RETURN 'posted';
EXCEPTION WHEN invalid_parameter_value THEN RESET ROLE; RETURN SQLERRM; END $$;
CREATE FUNCTION pg_temp.save(p_income numeric, p_ccy text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.as_me(); SET LOCAL ROLE authenticated;
  PERFORM public.save_my_income('employed', p_income, 3, '[]', p_ccy);
  RESET ROLE; RETURN 'ok';
EXCEPTION WHEN invalid_parameter_value THEN RESET ROLE; RETURN SQLERRM; END $$;
CREATE FUNCTION pg_temp.pay() RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws(' ', d.monthly_income, d.income_currency, d.income_amount) FROM public.client_dossier d, t WHERE d.client_id = t.me $$;
CREATE FUNCTION pg_temp.product(p_code text, p jsonb) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE admin.product_catalog SET doc = jsonb_set(doc, '{products}', (SELECT jsonb_agg(CASE WHEN x ->> 'code' = p_code THEN x || p ELSE x END)
    FROM jsonb_array_elements(doc -> 'products') x)) WHERE country = 'MU';
  PERFORM admin._catalog_limits_rebuild();
END $$;

-- The pay, in its own currency and in rupees.
SELECT pg_temp.is('euros', pg_temp.save(4000, 'EUR'), 'ok');
SELECT pg_temp.is('kept both ways', pg_temp.pay(), '200000.00 EUR 4000.00');
SELECT pg_temp.is('money counts rupees', (SELECT s.monthly_income FROM public.client_financial_snapshot s, t WHERE s.client_id = t.me), 200000.00);
SELECT pg_temp.is('the app reads both', public.my_income() - ARRAY['confirmed_at', 'loans', 'years', 'work'],
  '{"income": 200000.00, "current": true, "income_amount": 4000.00, "income_currency": "EUR"}'::jsonb);
SELECT pg_temp.is('no such money', pg_temp.save(4000, 'XXX'), 'Choose the currency you are paid in.');
SELECT pg_temp.is('an old rate will do for pay', pg_temp.save(4000, 'ZAR'), 'ok');
SELECT pg_temp.is('at the last one', pg_temp.pay(), '10000.00 ZAR 4000.00');
-- Confirming again is not somebody writing rupees, even when the rate moved.
SELECT pg_temp.is('euros again', pg_temp.save(4000, 'EUR'), 'ok');
UPDATE public.market_fx_rates SET buy_rate = 54, sell_rate = 56 WHERE currency_code = 'EUR';
UPDATE public.client_dossier SET dependants = 2 FROM t WHERE client_id = t.me;
SELECT pg_temp.is('other edits leave it', pg_temp.pay(), '200000.00 EUR 4000.00');
SELECT pg_temp.is('banks get today''s worth', (SELECT integration.client_row(me) ->> 'monthly_income' FROM t), '220000.00');
SELECT pg_temp.is('confirmed', pg_temp.save(4000, 'EUR'), 'ok');
SELECT pg_temp.is('still euros', pg_temp.pay(), '220000.00 EUR 4000.00');
-- Somebody who writes only monthly_income writes rupees.
UPDATE public.client_dossier SET monthly_income = 60000 FROM t WHERE client_id = t.me;
SELECT pg_temp.is('rupees', pg_temp.pay(), '60000.00 MUR');
SELECT pg_temp.is('an older app', (SELECT public.save_my_income(p_work => 'employed', p_income => 45000, p_years => 3) ->> 'income_currency'), 'MUR');

-- The rule: what you are paid in.
SELECT pg_temp.product('mortgage', '{"currencies": ["MUR", "USD", "EUR"], "currencyRule": "pay"}');
SELECT pg_temp.is('paid in rupees', pg_temp.post('EUR', 100000, 'mortgage'), 'Ask for this in MUR, the currency you are paid in.');
SELECT pg_temp.is('paid in euros', pg_temp.save(4000, 'EUR'), 'ok');
SELECT pg_temp.is('not dollars', pg_temp.post('USD', 100000, 'mortgage'), 'Ask for this in EUR, the currency you are paid in.');
SELECT pg_temp.is('euros', pg_temp.post('EUR', 100000, 'mortgage'), 'posted');
SELECT pg_temp.is('not rupees either', pg_temp.post('MUR', 5000000, 'mortgage'), 'Ask for this in EUR, the currency you are paid in.');
-- Nobody is left with nothing: a pay the product doesn't take, or no rate for it today.
SELECT pg_temp.is('paid in rand', pg_temp.save(100000, 'ZAR'), 'ok');
SELECT pg_temp.is('rupees then', pg_temp.post('MUR', 5000000, 'mortgage'), 'posted');
SELECT pg_temp.is('and nothing else', pg_temp.post('EUR', 100000, 'mortgage'), 'You can only ask for this in MUR.');
SELECT pg_temp.is('euros back', pg_temp.save(4000, 'EUR'), 'ok');
UPDATE public.market_fx_rates SET fetched_at = now() - interval '9 days' WHERE currency_code = 'EUR';
SELECT pg_temp.is('no rate today', pg_temp.post('MUR', 5000000, 'mortgage'), 'posted');
UPDATE public.market_fx_rates SET fetched_at = now() WHERE currency_code = 'EUR';
-- Or rupees too, if the admin site says so.
SELECT pg_temp.product('mortgage', '{"currencyRule": "pay_or_mur"}');
SELECT pg_temp.is('rupees too', pg_temp.post('MUR', 5000000, 'mortgage'), 'posted');
SELECT pg_temp.is('still not dollars', pg_temp.post('USD', 100000, 'mortgage'), 'Ask for this in EUR, the currency you are paid in.');

-- What banks get. 100,000 over 240 months at the example rate, against 4,000 a month: the rate cancels out.
CREATE FUNCTION pg_temp.sent(p_ccy text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT integration.build_request_published(r.id) -> 'phase1' FROM public.requests r, t WHERE r.client_id = t.me AND r.currency = p_ccy $$;
SELECT pg_temp.is('the pay', (SELECT jsonb_object_agg(k, v) FROM jsonb_each(pg_temp.sent('EUR')) x(k, v) WHERE k IN ('gross_monthly_income', 'income_currency', 'income_amount')),
  '{"gross_monthly_income": 220000, "income_currency": "EUR", "income_amount": 4000.00}'::jsonb);
SELECT pg_temp.is('the price is in the loan''s currency too', pg_temp.sent('EUR') ->> 'ltv_pct', '50');
SELECT pg_temp.is('share of pay', (pg_temp.sent('EUR') ->> 'dsr_post_pct')::numeric,
  round(100 * (100000 * r / (1 - power(1 + r, -240))) / 4000, 1)) FROM (SELECT integration.example_rate('mortgage', 'MU') / 12 AS r) x;

-- The admin site can let everybody in.
SELECT pg_temp.product('mortgage', '{"currencyRule": "any"}');
SELECT pg_temp.is('anyone', pg_temp.post('USD', 100000, 'mortgage'), 'posted');
ROLLBACK;
