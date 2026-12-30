-- A request in another currency: who may choose which, the limits, and what banks get.
-- Changes nothing (rolled back). Run it on a database built from supabase/, never needed on live:
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/request_currency.test.sql
\set ON_ERROR_STOP 1
BEGIN;
SELECT vault.create_secret(md5(random()::text), 'borrower_anon_key') WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'borrower_anon_key');
CREATE TEMP TABLE t ON COMMIT DROP AS SELECT gen_random_uuid() AS me;
GRANT SELECT ON t TO authenticated;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, email) SELECT me, 'me@ccy.test' FROM t;
INSERT INTO public.clients (id, email, full_name, kyc_status) SELECT me, 'me@ccy.test', 'Me Client', 'verified'::public.kyc_status FROM t;
DELETE FROM public.market_fx_rates WHERE true;
INSERT INTO public.market_fx_rates (currency_code, currency_pair, bank_name, buy_rate, sell_rate, fetched_at) VALUES
  ('USD', 'USD/MUR', 'A', 45, 47, now()), ('USD', 'USD/MUR', 'B', 46, 48, now()), ('USD', 'USD/MUR', 'C', 1, 1, now() - interval '3 days'),
  ('GBP', 'GBP/MUR', 'A', 60, 62, now() - interval '8 days');
SET LOCAL session_replication_role = origin;

CREATE FUNCTION pg_temp.is(what text, got anyelement, want anyelement) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF; END $$;
CREATE FUNCTION pg_temp.post(p_ccy text, p_amount numeric, p_product text DEFAULT 'fixed_deposit') RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', t.me, 'role', 'authenticated')::text, true) FROM t;
  SET LOCAL ROLE authenticated;
  -- Somebody making up a rate changes nothing.
  INSERT INTO public.requests (client_id, product_type, currency, home_rate, amount, preferred_term_months, purpose, status)
    SELECT me, p_product::public.product_type, p_ccy, 0.01, p_amount, 12, 'x', 'open' FROM t;
  RESET ROLE; RETURN 'posted';
EXCEPTION WHEN invalid_parameter_value THEN RESET ROLE; RETURN SQLERRM; END $$;

SELECT pg_temp.is('rates: latest, middle, not stale', admin.home_rates('MUR'), '{"USD": 46.5000}'::jsonb);
SELECT pg_temp.is('the app gets them', public.product_catalog() -> 'fx', '{"USD": 46.5000}'::jsonb);

-- Rupees only, until the admin site says otherwise.
SELECT pg_temp.is('rupees', pg_temp.post('MUR', 500000), 'posted');
SELECT pg_temp.is('not offered', pg_temp.post('USD', 10000), 'This product is not offered in USD.');
UPDATE admin.product_catalog SET doc = jsonb_set(doc, '{products}', (SELECT jsonb_agg(CASE WHEN p ->> 'code' = 'fixed_deposit'
  THEN p || '{"currencies": ["MUR", "USD", "GBP"], "minAmount": 10000, "maxAmount": 1000000}' ELSE p END) FROM jsonb_array_elements(doc -> 'products') p)) WHERE country = 'MU';
SELECT admin._catalog_limits_rebuild();
SELECT pg_temp.is('dollars', pg_temp.post('USD', 10000), 'posted');
SELECT pg_temp.is('no fresh rate', pg_temp.post('GBP', 10000), 'We have no recent exchange rate for GBP. Choose another currency or try again later.');
SELECT pg_temp.is('the limit is in rupees', pg_temp.post('USD', 30000),
  'The amount must be between MUR 10,000 and MUR 1,000,000 (USD 30,000 is about MUR 1,395,000).');
SELECT pg_temp.is('and says so in rupees', pg_temp.post('MUR', 5), 'The amount must be between MUR 10,000 and MUR 1,000,000.');
SELECT pg_temp.is('a basket', pg_temp.post('USD', 100, 'mixed_portfolio'), 'This request can only be in MUR.');

-- What banks get.
CREATE FUNCTION pg_temp.sent(p_ccy text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT integration.build_request_published(r.id) FROM public.requests r, t WHERE r.client_id = t.me AND r.currency = p_ccy $$;
SELECT pg_temp.is('sent', (SELECT jsonb_object_agg(k, v) FROM jsonb_each(pg_temp.sent('USD')) x(k, v) WHERE k IN ('amount', 'currency', 'home_currency', 'home_rate')),
  '{"amount": 10000.00, "currency": "USD", "home_currency": "MUR", "home_rate": 46.5000}'::jsonb);
SELECT pg_temp.is('rupees as before', pg_temp.sent('MUR') ?| ARRAY['home_currency', 'home_rate'], false);

-- A loan in dollars is held against pay in rupees.
SELECT pg_temp.is('share of pay',
  (integration.phase1_from_row('{"product_type":"personal_loan","amount":1000,"home_rate":46.5,"preferred_term_months":12,"example_rate":0,"monthly_income":38750}') ->> 'dsr_post_pct'), '10');
ROLLBACK;
