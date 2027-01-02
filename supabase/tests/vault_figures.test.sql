-- Figures read from a borrower's documents: what reaches the profile, what the borrower confirmed, and who may do it.
-- Changes nothing (rolled back). Run it on a database built from supabase/, never needed on live:
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/vault_figures.test.sql
\set ON_ERROR_STOP 1
BEGIN;
CREATE TEMP TABLE t ON COMMIT DROP AS SELECT gen_random_uuid() AS me, gen_random_uuid() AS sure, gen_random_uuid() AS fresh;
GRANT SELECT ON t TO service_role;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, email) SELECT unnest(ARRAY[me, sure, fresh]), gen_random_uuid() || '@vault.test' FROM t;
INSERT INTO public.clients (id, email, full_name) SELECT u.id, u.email, 'Some Client' FROM auth.users u, t WHERE u.id IN (me, sure, fresh);
SET LOCAL session_replication_role = origin;
INSERT INTO public.client_dossier (client_id, employment_status, monthly_income) SELECT me, 'employed', 30000 FROM t;
INSERT INTO public.client_dossier (client_id, employment_status, monthly_income, income_confirmed_at) SELECT sure, 'employed', 30000, now() FROM t;
INSERT INTO public.client_loan_details (client_id, loan_type, outstanding_amount, monthly_repayment, bank_name) SELECT sure, 'personal', 100000, 5000, 'One' FROM t;

CREATE FUNCTION pg_temp.is(what text, got anyelement, want anyelement) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF; END $$;
/** A document of a client, read by the server: as the server's own role. */
CREATE FUNCTION pg_temp.reads(p_client uuid, p_type text, p_read jsonb) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE d uuid;
BEGIN
  INSERT INTO public.client_vault_document (client_id, doc_type, storage_path, file_name)
  VALUES (p_client, p_type::public.vault_doc_type, 'x/y.pdf', 'y.pdf') RETURNING id INTO d;
  SET LOCAL ROLE service_role;
  PERFORM public.save_vault_figures(d, p_read);
  INSERT INTO public.client_vault_access_log (document_id, client_id, action) VALUES (d, p_client, 'extract');
  RESET ROLE;
  PERFORM pg_temp.is(p_type || ' is done', (SELECT extract_status::text FROM public.client_vault_document WHERE id = d), 'attested');
  RETURN d;
END $$;
CREATE FUNCTION pg_temp.snap(p_client uuid) RETURNS public.client_financial_snapshot LANGUAGE sql AS
$$ SELECT s FROM public.client_financial_snapshot s WHERE client_id = p_client $$;

-- ── Income ──────────────────────────────────────────────────────────────────
SELECT pg_temp.reads(me, 'tax_return', '{"income": 40000}') FROM t;
SELECT pg_temp.is('the income arrives', (pg_temp.snap(me)).monthly_income, 40000.00) FROM t;
SELECT pg_temp.is('and where it is from', (pg_temp.snap(me)).income_verified_source, 'tax_return') FROM t;
SELECT pg_temp.reads(me, 'payslip', '{"income": 52000}') FROM t;
SELECT pg_temp.reads(me, 'employment_letter', '{"income": 41000}') FROM t;
SELECT pg_temp.is('a payslip comes before a letter', (pg_temp.snap(me)).monthly_income, 52000.00) FROM t;
SELECT pg_temp.is('still the payslip', (pg_temp.snap(me)).income_verified_source, 'payslip') FROM t;
SELECT pg_temp.reads(sure, 'payslip', '{"income": 90000}') FROM t;
SELECT pg_temp.is('a confirmed income stays', (SELECT monthly_income FROM public.client_dossier WHERE client_id = sure), 30000::numeric) FROM t;
SELECT pg_temp.is('and is not called verified', coalesce((pg_temp.snap(sure)).income_verified, false), false) FROM t;
SELECT pg_temp.reads(sure, 'payslip', '{"income": 30000}') FROM t;
SELECT pg_temp.is('the same figure is', (pg_temp.snap(sure)).income_verified, true) FROM t;
SELECT pg_temp.reads(fresh, 'payslip', '{"income": 20000}') FROM t;
SELECT pg_temp.is('no profile yet: none is made up', (SELECT count(*) FROM public.client_dossier WHERE client_id = fresh), 0::bigint) FROM t;

-- ── Debts ───────────────────────────────────────────────────────────────────
SELECT pg_temp.reads(me, 'loan_statement', '{"outstanding": 200000, "monthly": 8000, "loan_type": "personal", "lender": "One", "months": 30}') FROM t;
SELECT pg_temp.is('the debt arrives', (pg_temp.snap(me)).personal_loan_balance, 200000.00) FROM t;
SELECT pg_temp.is('with what is repaid', (pg_temp.snap(me)).monthly_loan_payments, 8000.00) FROM t;
SELECT pg_temp.reads(me, 'loan_statement', '{"outstanding": 190000, "loan_type": "personal", "lender": "ONE "}') FROM t;
SELECT pg_temp.is('the next statement is the same loan', (pg_temp.snap(me)).personal_loan_balance, 190000.00) FROM t;
SELECT pg_temp.is('what it does not say stays', (pg_temp.snap(me)).monthly_loan_payments, 8000.00) FROM t;
SELECT pg_temp.reads(me, 'loan_statement', '{"outstanding": 10000, "loan_type": "personal", "lender": "Two"}') FROM t;
SELECT pg_temp.is('another lender is another loan', (pg_temp.snap(me)).personal_loan_balance, 200000.00) FROM t;
SELECT pg_temp.is('verified', (pg_temp.snap(me)).liabilities_verified, true) FROM t;
SELECT pg_temp.reads(sure, 'loan_statement', '{"outstanding": 70000, "loan_type": "personal", "lender": "One"}') FROM t;
SELECT pg_temp.is('confirmed debts stay', (pg_temp.snap(sure)).personal_loan_balance, 100000.00) FROM t;
SELECT pg_temp.is('and are not called verified', (pg_temp.snap(sure)).liabilities_verified, false) FROM t;

-- ── Property ────────────────────────────────────────────────────────────────
SELECT pg_temp.reads(fresh, 'title_deed', '{"address": "1 Royal Road", "owner": "Some Client", "land_area_sqm": 300}') FROM t;
SELECT pg_temp.is('a deed gives no value', (SELECT count(*) FROM public.client_financial_snapshot WHERE client_id = fresh), 0::bigint) FROM t;
SELECT pg_temp.reads(fresh, 'valuation_report', '{"address": "1 royal road ", "market_value": 3000000, "valuation_date": "2026-12-01"}') FROM t;
SELECT pg_temp.is('one property, not two', (SELECT count(*) FROM public.client_vault_property WHERE client_id = fresh), 1::bigint) FROM t;
SELECT pg_temp.is('the deed is still on it', (SELECT registered_owner FROM public.client_vault_property WHERE client_id = fresh), 'Some Client') FROM t;
SELECT pg_temp.is('the value arrives, with no snapshot before', (pg_temp.snap(fresh)).property_value, 3000000.00) FROM t;
SELECT pg_temp.reads(fresh, 'valuation_report', '{"market_value": 1000000}') FROM t;
SELECT pg_temp.is('values add up', (pg_temp.snap(fresh)).property_value, 4000000.00) FROM t;
SELECT pg_temp.reads(me, 'valuation_report', '{"address": "2 Royal Road"}') FROM t;
SELECT pg_temp.is('no value read, nothing verified', coalesce((pg_temp.snap(me)).property_verified, false), false) FROM t;

-- ── All or nothing, and by whom ─────────────────────────────────────────────
DO $$
DECLARE d uuid;
BEGIN
  INSERT INTO public.client_vault_document (client_id, doc_type, storage_path, file_name)
  SELECT me, 'valuation_report', 'x/z.pdf', 'z.pdf' FROM t RETURNING id INTO d;
  BEGIN
    PERFORM public.save_vault_figures(d, '{"address": "3 Royal Road", "market_value": 5, "valuation_date": "2026-13-45"}');
    RAISE EXCEPTION 'a wrong date was taken';
  EXCEPTION WHEN datetime_field_overflow THEN NULL;
  END;
  PERFORM pg_temp.is('not done', (SELECT extract_status::text <> 'attested' FROM public.client_vault_document WHERE id = d), true);
  PERFORM pg_temp.is('no half a property', (SELECT count(*) FROM public.client_vault_property WHERE address = '3 Royal Road'), 0::bigint);
  BEGIN
    PERFORM public.save_vault_figures(gen_random_uuid(), '{}');
    RAISE EXCEPTION 'an unknown document was taken';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
END $$;
SELECT pg_temp.is('only the server', (SELECT string_agg(r, ' ') FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r
  WHERE has_function_privilege(r, 'public.save_vault_figures(uuid,jsonb)', 'EXECUTE')), 'service_role');
SELECT pg_temp.is('the server adds to the log, no more', (SELECT string_agg(p, ' ') FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p
  WHERE has_table_privilege('service_role', 'public.client_vault_access_log', p)), 'INSERT');
SELECT pg_temp.is('and has no more on the snapshot', (SELECT count(*) FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p
  WHERE has_table_privilege('service_role', 'public.client_financial_snapshot', p)), 0::bigint);
ROLLBACK;
\echo vault_figures: ok
