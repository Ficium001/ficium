-- Income before a loan request: the rule, what is saved, and what banks get.
-- Changes nothing (rolled back). Run it on a database built from supabase/, never needed on live:
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/income_first.test.sql
\set ON_ERROR_STOP 1
BEGIN;
SELECT vault.create_secret(md5(random()::text), 'borrower_anon_key') WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'borrower_anon_key');
CREATE TEMP TABLE t ON COMMIT DROP AS SELECT gen_random_uuid() AS me;
GRANT SELECT ON t TO authenticated;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, email) SELECT me, 'me@income.test' FROM t;
INSERT INTO public.clients (id, email, full_name, kyc_status, date_of_birth) SELECT me, 'me@income.test', 'Me Client', 'verified'::public.kyc_status, current_date - interval '30 years 1 day' FROM t;
SET LOCAL session_replication_role = origin;

CREATE FUNCTION pg_temp.is(what text, got anyelement, want anyelement) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF; END $$;
CREATE FUNCTION pg_temp.post(p_product text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE h text;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', t.me, 'role', 'authenticated')::text, true) FROM t;
  SET LOCAL ROLE authenticated;
  INSERT INTO public.requests (client_id, product_type, amount, preferred_term_months, purpose, status) SELECT me, p_product::public.product_type, 300000, 36, 'x', 'open' FROM t;
  RESET ROLE;
  RETURN 'posted';
EXCEPTION WHEN insufficient_privilege THEN GET STACKED DIAGNOSTICS h = PG_EXCEPTION_HINT; RESET ROLE; RETURN h; END $$;
CREATE FUNCTION pg_temp.save(p_work text, p_income numeric, p_years numeric, p_repay numeric) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text := 'ok';
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', t.me, 'role', 'authenticated')::text, true) FROM t;
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.save_my_income(p_work, p_income, p_years, p_repay); EXCEPTION WHEN invalid_parameter_value THEN r := SQLERRM; END;
  RESET ROLE; RETURN r;
END $$;
CREATE FUNCTION pg_temp.preview(p_product text DEFAULT 'personal_loan') RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN SET LOCAL ROLE authenticated; SELECT public.income_preview(p_product, 300000, 36) INTO r; RESET ROLE; RETURN r; END $$;

-- Nobody asks a loan without an income; a deposit needs none.
SELECT pg_temp.is('a loan', pg_temp.post('personal_loan'), 'income_required');
SELECT pg_temp.is('a card', pg_temp.post('credit_card'), 'income_required');
SELECT pg_temp.is('a deposit', pg_temp.post('fixed_deposit'), 'posted');

SELECT pg_temp.is('no income', pg_temp.save('employed', 0, 3, 0), 'Enter what you earn each month.');
SELECT pg_temp.is('no work', pg_temp.save('astronaut', 45000, 3, 0), 'Choose how you earn.');
SELECT pg_temp.is('saved', pg_temp.save('employed', 45000, 3, 5000), 'ok');
SELECT pg_temp.is('kept', public.my_income() - 'confirmed_at', '{"work":"employed","income":45000.00,"years":3,"repayments":5000.00,"listed":0,"current":true}'::jsonb);
SELECT pg_temp.is('a loan now', pg_temp.post('personal_loan'), 'posted');

-- What banks get: told, not checked, and interest counted. 300,000 over 36 months at 9% is 9,539.92 a month.
SELECT pg_temp.is('basis', pg_temp.preview() ->> 'income_basis', 'told');
SELECT pg_temp.is('not checked', pg_temp.preview() ->> 'income_verified', 'false');
SELECT pg_temp.is('identity', pg_temp.preview() ->> 'kyc_verified', 'true');
SELECT pg_temp.is('today', pg_temp.preview() ->> 'dsr_current_pct', '11.1');
SELECT pg_temp.is('with this loan', pg_temp.preview() ->> 'dsr_post_pct', '32.3');
SELECT pg_temp.is('at', pg_temp.preview() ->> 'dsr_example_rate', '0.09');
SELECT pg_temp.is('a total is not a listed loan', pg_temp.preview() -> 'loan_breakdown', NULL::jsonb);
SELECT pg_temp.is('a card has no fixed repayment', pg_temp.preview('credit_card') -> 'dsr_post_pct', NULL::jsonb);
-- The preview and the real thing are the same figures.
SELECT pg_temp.is('the same as sent', pg_temp.preview(), (SELECT integration.build_request_published(r.id) -> 'phase1' FROM public.requests r, t WHERE r.client_id = t.me AND r.product_type = 'personal_loan')
  - ARRAY['loan_purpose', 'collateral_type', 'collateral_sub', 'ltv_pct']);

-- The admin's example rate for the product wins.
UPDATE admin.product_catalog SET doc = jsonb_set(doc, '{products}', (SELECT jsonb_agg(CASE WHEN p ->> 'productType' = 'personal_loan' THEN p || '{"exampleRatePct": 12}' ELSE p END) FROM jsonb_array_elements(doc -> 'products') p)) WHERE id = 'global';
SELECT pg_temp.is('admin rate', pg_temp.preview() ->> 'dsr_example_rate', '0.12');

-- Nothing to repay is said, not left out.
SELECT pg_temp.is('none', pg_temp.save('employed', 45000, 3, 0), 'ok');
SELECT pg_temp.is('zero', pg_temp.preview() ->> 'existing_monthly_repayment', '0');

-- Listed loans stay as they are; more can be added on top, less can't. Two of one kind is fine.
INSERT INTO public.client_loan_details (client_id, loan_type, outstanding_amount, monthly_repayment, bank_name) SELECT me, 'personal', 90000, 4000, 'Blue Bay Bank' FROM t UNION ALL SELECT me, 'personal', 50000, 2000, 'Coral Bank' FROM t;
SELECT pg_temp.is('too low', pg_temp.save('employed', 45000, 3, 5000), 'The loans in your profile already add up to MUR 6,000 a month. Change them there first.');
SELECT pg_temp.is('more', pg_temp.save('employed', 45000, 3, 7000), 'ok');
SELECT pg_temp.is('all of it', pg_temp.preview() ->> 'existing_monthly_repayment', '7000');
SELECT pg_temp.is('two listed', jsonb_array_length(pg_temp.preview() -> 'loan_breakdown'), 2);

-- A payslip: provided, still not checked.
INSERT INTO public.client_vault_document (client_id, doc_type, storage_path, file_name) SELECT me, 'payslip', 'p', 'p.pdf' FROM t;
SELECT pg_temp.is('payslip', pg_temp.preview() ->> 'income_basis', 'payslip_provided');
SELECT pg_temp.is('still not checked', pg_temp.preview() ->> 'income_verified', 'false');

-- After three months they are asked again.
UPDATE public.client_dossier SET income_confirmed_at = now() - interval '3 months 1 day' FROM t WHERE client_id = t.me;
SELECT pg_temp.is('old', (public.my_income() ->> 'current')::boolean, false);
SELECT pg_temp.is('asked again', pg_temp.post('leasing'), 'income_required');
SELECT 'income_first: all good' AS result;
ROLLBACK;
