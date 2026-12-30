-- Which country a request is for, and which banks get it.
-- Changes nothing (rolled back). Run it on a database built from supabase/, never needed on live:
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/request_country.test.sql
\set ON_ERROR_STOP 1
BEGIN;
SELECT vault.create_secret(md5(random()::text), 'borrower_anon_key') WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'borrower_anon_key');
CREATE TEMP TABLE t ON COMMIT DROP AS SELECT gen_random_uuid() here, gen_random_uuid() abroad;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, email) SELECT here, 'here@country.test' FROM t UNION ALL SELECT abroad, 'abroad@country.test' FROM t;
INSERT INTO public.clients (id, email, full_name, country, kyc_status)
  SELECT here, 'here@country.test', 'Here', 'Mauritius', 'verified'::public.kyc_status FROM t
  UNION ALL SELECT abroad, 'abroad@country.test', 'Abroad', 'France', 'verified' FROM t;
SET LOCAL session_replication_role = origin;

CREATE FUNCTION pg_temp.is(what text, got anyelement, want anyelement) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF; END $$;
CREATE FUNCTION pg_temp.post(p_client uuid, p_country text) RETURNS text LANGUAGE plpgsql AS $$   -- the country, or why not
DECLARE v text; v_id uuid;
BEGIN
  INSERT INTO public.requests (client_id, product_type, country, amount, preferred_term_months, purpose, status, decision_deadline)
  VALUES (p_client, 'fixed_deposit', p_country, 500000, 12, 'x', 'open', now() + interval '3 days') RETURNING id, country INTO v_id, v;
  PERFORM set_config('t.last', v_id::text, true);
  RETURN v;
EXCEPTION WHEN invalid_parameter_value THEN RETURN SQLERRM; END $$;
CREATE FUNCTION pg_temp.sent() RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(DISTINCT d.bank, ',' ORDER BY d.bank) FROM integration.delivery d WHERE d.aggregate_id = current_setting('t.last') $$;

SELECT pg_temp.is('said', pg_temp.post(here, 'MU'), 'MU') FROM t;
SELECT pg_temp.is('not open', pg_temp.post(here, 'KE'), 'Ficium is not open in this country yet.') FROM t;
SELECT pg_temp.is('their home', pg_temp.post(here, NULL), 'MU') FROM t;
SELECT pg_temp.is('abroad, one country open', pg_temp.post(abroad, NULL), 'MU') FROM t;
SELECT pg_temp.is('banks are told', integration.build_request_published(current_setting('t.last')::uuid) ->> 'country', 'MU');

INSERT INTO admin.market (country, name, currency, dial_code, mobile_lengths, ordinary_salary) VALUES ('RE', 'Test country', 'MUR', '262', '{9}', 50000);
SELECT pg_temp.is('being set up', pg_temp.post(here, 'RE'), 'Ficium is not open in this country yet.') FROM t;
INSERT INTO admin.product_catalog (country, doc, version) SELECT 'RE', doc, 1 FROM admin.product_catalog WHERE country = 'MU';
SELECT admin._catalog_limits_rebuild();
UPDATE admin.market SET status = 'live' WHERE country = 'RE';
SELECT pg_temp.is('two open: home, wherever they live now', pg_temp.post(abroad, NULL), 'MU') FROM t;

SELECT public.integration_add_bank_api('blue', 'MU');
SELECT public.integration_add_bank_api('coral', 'RE');
SELECT public.integration_add_bank_api('green');
SELECT pg_temp.is('mauritius', pg_temp.post(here, 'MU') || '>' || pg_temp.sent(), 'MU>blue,green,shared') FROM t;
SELECT pg_temp.is('the other', pg_temp.post(abroad, 'RE') || '>' || pg_temp.sent(), 'RE>coral,green,shared') FROM t;
SELECT pg_temp.is('asking again adds nothing', public.integration_add_bank_api('coral', 'RE'), 0);
SELECT public.integration_add_bank_api('late', 'RE');
SELECT pg_temp.is('a new bank gets its own country only', (SELECT string_agg(DISTINCT r.country, ',') FROM integration.delivery d JOIN public.requests r ON r.id::text = d.aggregate_id WHERE d.bank = 'late'), 'RE');
SELECT 'request country: all ok' AS result;
ROLLBACK;
