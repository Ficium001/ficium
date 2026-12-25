-- Banks need an income to make a real offer, and must know who vouches for it (contract 1.15.0).
--
--  * A loan, card or overdraft request needs what the borrower earns, confirmed in the last 3 months. The
--    database refuses it otherwise, whatever the app does. Requests already there are not touched.
--  * "income_verified" was copied from the identity check: banks read "income checked" on incomes nobody had
--    looked at. It is now false, and income_basis says who vouches: told, or payslip_provided.
--  * "With this loan" left interest out. It now counts it, at an example rate the admin sets per product.
--  * income_preview() shows the borrower exactly what banks get: it runs the same function.
-- compat: the dropped constraint only stopped a second loan of the same kind; nothing upserts on it, and no phone app was released.
BEGIN;

ALTER TABLE public.client_dossier ADD COLUMN income_confirmed_at timestamptz;
COMMENT ON COLUMN public.client_dossier.income_confirmed_at IS 'When the borrower last said their work, income and repayments are right.';

-- One loan of each kind was the limit, so a borrower with two personal loans could not save their profile.
ALTER TABLE public.client_loan_details DROP CONSTRAINT uq_loan_client_type;
CREATE INDEX client_loan_details_client_idx ON public.client_loan_details (client_id);

/** A borrower can say what they repay in total without listing each loan. That total is one line like this. */
CREATE FUNCTION integration.is_total_line(l public.client_loan_details) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS
$$ SELECT l.loan_type = 'other' AND coalesce(l.outstanding_amount, 0) = 0 AND coalesce(l.bank_name, '') = '' $$;

-- ── Which products ──────────────────────────────────────────────────────────
CREATE FUNCTION integration.instalment_types() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = '' AS
$$ SELECT ARRAY['personal_loan', 'mortgage', 'leasing', 'sme_loan', 'business_loan'] $$;
CREATE FUNCTION public.needs_income(p_product_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = '' AS
$$ SELECT p_product_type = ANY (integration.instalment_types() || ARRAY['credit_card', 'overdraft']) $$;

/** The example rate for a product, from the catalogue (admin site, Setup, Products); 9% until one is set. */
CREATE FUNCTION integration.example_rate(p_product_type text) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((SELECT (p ->> 'exampleRatePct')::numeric FROM admin.product_catalog c, jsonb_array_elements(c.doc -> 'products') p
                    WHERE c.id = 'global' AND p ->> 'productType' = p_product_type AND p ->> 'exampleRatePct' IS NOT NULL
                    ORDER BY (p ->> 'active')::boolean DESC LIMIT 1), 9) / 100
$$;

-- ── What banks get ──────────────────────────────────────────────────────────
/** Everything about a borrower that a request's figures are worked out from. */
CREATE FUNCTION integration.client_row(p_client uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = 'pg_catalog', 'public', 'integration' AS $$
  SELECT to_jsonb(q) FROM (
    SELECT c.kyc_status::text AS kyc_status, EXTRACT(YEAR FROM AGE(c.date_of_birth))::int AS client_age,
           cd.employment_status, cd.monthly_income, cd.income_confirmed_at, cd.total_net_worth, cd.has_existing_loans,
           cd.health_score, cd.risk_score, cd.affordability_score, ed.employment_type, ed.years_of_employment,
           s.monthly_loan_payments, s.monthly_income AS snap_income, s.net_worth AS snap_net_worth, s.mortgage_balance,
           s.personal_loan_balance, s.credit_card_balance, s.vehicle_loan_balance,
           EXISTS (SELECT 1 FROM public.client_vault_document d WHERE d.client_id = p_client AND d.doc_type = 'payslip'
                      AND d.deleted_at IS NULL AND d.created_at > now() - interval '3 months') AS has_payslip,
           (SELECT json_agg(json_build_object('type', l.loan_type, 'outstanding', l.outstanding_amount, 'monthly', l.monthly_repayment,
                                              'bank', l.bank_name, 'months_left', l.remaining_months) ORDER BY l.outstanding_amount DESC NULLS LAST)
              FROM public.client_loan_details l WHERE l.client_id = p_client AND NOT integration.is_total_line(l)) AS loan_breakdown
      FROM (SELECT 1) one
      LEFT JOIN public.clients c ON c.id = p_client
      LEFT JOIN public.client_dossier cd ON cd.client_id = p_client
      LEFT JOIN public.employment_details ed ON ed.user_id = p_client
      LEFT JOIN public.client_financial_snapshot s ON s.client_id = p_client) q
$$;

CREATE OR REPLACE FUNCTION integration.request_row(p_request_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = 'pg_catalog', 'public', 'integration' AS $$
  SELECT to_jsonb(q) || integration.client_row(q.client_id) FROM (
    SELECT r.id, r.client_id, r.product_type::text AS product_type, r.amount, r.preferred_term_months, r.purpose,
           r.product_answers, r.max_rate, r.decision_deadline, r.status::text AS status, r.created_at, r.allocation_mode,
           (SELECT json_agg(json_build_object('product_type', ra.product_type::text, 'amount', ra.amount, 'sort_order', ra.sort_order) ORDER BY ra.sort_order)
              FROM public.request_allocations ra WHERE ra.request_id = r.id) AS allocations,
           integration.example_rate(r.product_type::text) AS example_rate
      FROM public.requests r WHERE r.id = p_request_id) q
$$;

CREATE OR REPLACE FUNCTION integration.phase1_from_row(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'integration'
AS $function$
DECLARE
  rawpt text := p ->> 'product_type';
  pt text := lower(coalesce(p ->> 'product_type', ''));
  amount double precision := ((p ->> 'amount')::numeric)::double precision;
  term int := nullif(p ->> 'preferred_term_months', '')::int;
  parsed jsonb := '{}'::jsonb;
  income double precision; networth double precision; px double precision; existing double precision;
  col_type text; col_sub text; prop text; asset_val double precision; ltv double precision;
  dsr_cur double precision; dsr_post double precision; lb numeric; loan_balance double precision;
  band text; tier text; rs int; age int; yrs numeric; ph jsonb; pa jsonb; inv jsonb := '{}'::jsonb;
  verified boolean := coalesce((p ->> 'kyc_status') = 'verified', false);
  confirmed boolean := (p ->> 'income_confirmed_at') IS NOT NULL;
  rate double precision; monthly double precision;
BEGIN
  IF coalesce(p ->> 'purpose', '') <> '' THEN
    SELECT coalesce(jsonb_object_agg(z.k, z.v), '{}'::jsonb) INTO parsed FROM (
      SELECT DISTINCT ON (s.k) s.k, s.v FROM (
        SELECT t.ord,
               lower(replace(regexp_replace(split_part(t.sp, ':', 1), '^\s+|\s+$', '', 'g'), ' ', '_')) AS k,
               regexp_replace(substr(t.sp, strpos(t.sp, ':') + 1), '^\s+|\s+$', '', 'g') AS v
          FROM (SELECT regexp_replace(x.part, '^\s+|\s+$', '', 'g') AS sp, x.ord
                  FROM regexp_split_to_table(p ->> 'purpose', '\|') WITH ORDINALITY AS x(part, ord)) t
         WHERE strpos(t.sp, ':') > 0
      ) s ORDER BY s.k, s.ord DESC) z;
  END IF;

  income    := coalesce(nullif((p ->> 'monthly_income')::numeric, 0), nullif((p ->> 'snap_income')::numeric, 0))::double precision;
  networth  := coalesce(nullif((p ->> 'snap_net_worth')::numeric, 0), nullif((p ->> 'total_net_worth')::numeric, 0))::double precision;
  px        := nullif((p ->> 'monthly_loan_payments')::numeric, 0)::double precision;

  IF pt IN ('mortgage', 'home_loan') THEN
    prop := lower(coalesce(parsed ->> 'property_type', ''));
    col_sub := parsed ->> 'property_type';
    col_type := CASE WHEN position('land' IN prop) > 0 THEN 'land' ELSE 'residential_property' END;
  ELSIF pt IN ('auto', 'vehicle', 'car_loan') THEN
    col_type := 'vehicle';
    col_sub := coalesce(nullif(parsed ->> 'vehicle_make', ''), parsed ->> 'vehicle_type');
  ELSIF pt IN ('business', 'business_loan') THEN
    col_type := 'business_asset'; col_sub := NULL;
  ELSE
    col_type := 'none'; col_sub := NULL;
  END IF;

  IF col_type <> 'none' THEN
    asset_val := integration._py_float(coalesce(nullif(parsed ->> 'property_value', ''), nullif(parsed ->> 'vehicle_value', ''), '0'));
    IF asset_val IS NOT NULL AND asset_val > 0 THEN
      ltv := integration.py_round1((amount / asset_val) * 100);
    END IF;
  END IF;

  IF income IS NOT NULL THEN
    existing := px;
    IF existing IS NULL THEN
      existing := integration._py_float(coalesce(nullif(parsed ->> 'monthly_debt', ''), '0'));
    END IF;
    existing := coalesce(existing, 0);
    dsr_cur := integration.py_round1((existing / income) * 100);
    -- With this loan: what it would cost each month at the example rate Ficium set. Only for a loan repaid in
    -- instalments; what a card or an overdraft costs each month depends on how it is used.
    IF term > 0 AND pt = ANY (integration.instalment_types()) THEN
      rate := (p ->> 'example_rate')::double precision;
      monthly := CASE WHEN rate > 0 THEN amount * (rate / 12) / (1 - power(1 + rate / 12, -term))
                      ELSE amount / term::double precision END;
      dsr_post := integration.py_round1(((existing + monthly) / income) * 100);
    END IF;
  END IF;

  lb := coalesce((p ->> 'mortgage_balance')::numeric, 0) + coalesce((p ->> 'personal_loan_balance')::numeric, 0)
      + coalesce((p ->> 'credit_card_balance')::numeric, 0) + coalesce((p ->> 'vehicle_loan_balance')::numeric, 0);
  loan_balance := nullif(lb, 0)::double precision;

  band := CASE WHEN networth IS NULL THEN NULL WHEN networth < 0 THEN 'negative' WHEN networth < 500000 THEN '< 500k'
               WHEN networth < 1000000 THEN '500k-1M' WHEN networth < 5000000 THEN '1M-5M' ELSE '> 5M' END;
  rs := nullif(p ->> 'risk_score', '')::int;
  tier := CASE WHEN rs IS NULL THEN NULL WHEN rs < 20 THEN 'A' WHEN rs < 40 THEN 'B' WHEN rs < 60 THEN 'C' ELSE 'D' END;
  age := nullif(p ->> 'client_age', '')::int;  IF age = 0 THEN age := NULL; END IF;
  yrs := nullif((p ->> 'years_of_employment')::numeric, 0);

  ph := jsonb_build_object(
    'loan_purpose', parsed -> 'purpose', 'collateral_type', to_jsonb(col_type), 'collateral_sub', to_jsonb(col_sub),
    'ltv_pct', to_jsonb(ltv), 'kyc_verified', to_jsonb(verified),
    'employment_status', p -> 'employment_status', 'employment_type', p -> 'employment_type',
    'years_employed', to_jsonb(yrs::double precision), 'gross_monthly_income', to_jsonb(income),
    -- The identity check says nothing about the income. Nobody at Ficium checks incomes yet.
    'income_verified', to_jsonb(CASE WHEN income IS NOT NULL THEN false END),
    'income_basis', to_jsonb(CASE WHEN income IS NULL THEN NULL WHEN (p ->> 'has_payslip')::boolean THEN 'payslip_provided' ELSE 'told' END), 'dsr_current_pct', to_jsonb(dsr_cur), 'dsr_post_pct', to_jsonb(dsr_post),
    'dsr_example_rate', to_jsonb(CASE WHEN dsr_post IS NOT NULL THEN rate END),
    'net_worth_band', to_jsonb(band), 'has_existing_loans', p -> 'has_existing_loans',
    -- Said to be nothing is not the same as not said.
    'existing_monthly_repayment', to_jsonb(CASE WHEN confirmed THEN coalesce(px, 0) ELSE px END), 'existing_loan_balance', to_jsonb(loan_balance),
    'loan_breakdown', p -> 'loan_breakdown', 'health_score', p -> 'health_score', 'risk_score', p -> 'risk_score',
    'affordability_score', p -> 'affordability_score', 'risk_tier', to_jsonb(tier), 'age', to_jsonb(age));

  pa := p -> 'product_answers';
  IF NOT (rawpt = ANY (ARRAY['sme_loan','personal_loan','mortgage','credit_card','business_loan','leasing','overdraft']))
     AND pa IS NOT NULL AND jsonb_typeof(pa) = 'object' AND pa <> '{}'::jsonb THEN
    inv := integration._strip_top_nulls(jsonb_build_object(
      'risk_appetite', pa -> 'risk_appetite', 'investment_horizon', pa -> 'investment_horizon',
      'liquidity_pref', CASE WHEN integration._py_truthy(pa -> 'liquidity') THEN pa -> 'liquidity'
                             WHEN integration._py_truthy(pa -> 'withdrawal') THEN pa -> 'withdrawal'
                             ELSE pa -> 'flexibility' END,
      'investment_style', pa -> 'investment_style',
      'target_amount', to_jsonb(integration._pa_num(pa -> 'target_amount')),
      'monthly_contribution', to_jsonb(integration._pa_num(pa -> 'monthly_contribution')),
      'investment_objective', pa -> 'objective', 'investment_product_answers', pa));
  END IF;

  RETURN integration._strip_top_nulls(ph || inv);
END $function$;

-- ── The borrower's side ─────────────────────────────────────────────────────
/** What the borrower has told us, and whether we need to ask. */
CREATE FUNCTION public.my_income() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'work', d.employment_status, 'income', nullif(d.monthly_income, 0), 'years', e.years_of_employment,
    'repayments', coalesce((SELECT sum(l.monthly_repayment) FROM public.client_loan_details l WHERE l.client_id = me.id), 0),
    -- From loans listed one by one in the profile: changed there, not here.
    'listed', coalesce((SELECT sum(l.monthly_repayment) FROM public.client_loan_details l
                         WHERE l.client_id = me.id AND NOT integration.is_total_line(l)), 0),
    'confirmed_at', d.income_confirmed_at,
    'current', coalesce(d.monthly_income > 0 AND d.employment_status IS NOT NULL
                        AND d.income_confirmed_at > now() - interval '3 months', false))
  FROM (SELECT auth.uid() AS id) me
  LEFT JOIN public.client_dossier d ON d.client_id = me.id
  LEFT JOIN public.employment_details e ON e.user_id = me.id
$$;

/** The borrower says these are right, now. Everything worked out from them follows by itself. */
CREATE FUNCTION public.save_my_income(p_work text, p_income numeric, p_years numeric, p_repayments numeric) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE me uuid := auth.uid(); listed numeric;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000'; END IF;
  IF p_work IS NULL OR p_work NOT IN ('employed', 'self_employed', 'business_owner', 'freelance', 'retired', 'student', 'unemployed') THEN
    RAISE EXCEPTION 'Choose how you earn.' USING ERRCODE = '22023';
  END IF;
  IF p_income IS NULL OR p_income NOT BETWEEN 1 AND 100000000 THEN
    RAISE EXCEPTION 'Enter what you earn each month.' USING ERRCODE = '22023';
  END IF;
  IF p_years IS NOT NULL AND p_years NOT BETWEEN 0 AND 70 THEN
    RAISE EXCEPTION 'Check how many years you entered.' USING ERRCODE = '22023';
  END IF;
  IF p_repayments IS NULL OR p_repayments NOT BETWEEN 0 AND 100000000 THEN
    RAISE EXCEPTION 'Enter what you repay each month, or 0.' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('income:' || me, 0));
  SELECT coalesce(sum(l.monthly_repayment), 0) INTO listed FROM public.client_loan_details l
   WHERE l.client_id = me AND NOT integration.is_total_line(l);
  IF p_repayments < listed THEN
    RAISE EXCEPTION 'The loans in your profile already add up to MUR % a month. Change them there first.',
      to_char(listed, 'FM999,999,999,990') USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.client_dossier AS d (client_id, employment_status, monthly_income, income_confirmed_at)
  VALUES (me, p_work, p_income, now())
  ON CONFLICT (client_id) DO UPDATE SET employment_status = EXCLUDED.employment_status, monthly_income = EXCLUDED.monthly_income,
                                        income_confirmed_at = now(), updated_at = now();
  INSERT INTO public.employment_details AS e (user_id, years_of_employment) VALUES (me, p_years)
  ON CONFLICT (user_id) DO UPDATE SET years_of_employment = EXCLUDED.years_of_employment;
  -- The figures sent to banks read the total from here, so the row must exist.
  INSERT INTO public.client_financial_snapshot (client_id) VALUES (me) ON CONFLICT (client_id) DO NOTHING;
  -- Repayments beyond the listed loans are one line with an amount a month and nothing else known.
  DELETE FROM public.client_loan_details l WHERE l.client_id = me AND integration.is_total_line(l);
  IF p_repayments > listed THEN
    INSERT INTO public.client_loan_details (client_id, loan_type, monthly_repayment) VALUES (me, 'other', p_repayments - listed);
  END IF;
  RETURN public.my_income();
END $$;

/** What banks would read about this borrower with this request: the figures they really get. */
CREATE FUNCTION public.income_preview(p_product_type text, p_amount numeric, p_term_months int) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT integration.phase1_from_row(integration.client_row(auth.uid()) || jsonb_build_object(
    'product_type', p_product_type, 'amount', p_amount, 'preferred_term_months', p_term_months,
    'example_rate', integration.example_rate(p_product_type))) - ARRAY['loan_purpose', 'collateral_type', 'collateral_sub', 'ltv_pct']
  WHERE auth.uid() IS NOT NULL
$$;

-- ── The rule ────────────────────────────────────────────────────────────────
CREATE FUNCTION public.guard_request_income() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.client_dossier d WHERE d.client_id = NEW.client_id AND d.monthly_income > 0
                    AND d.employment_status IS NOT NULL AND d.income_confirmed_at > now() - interval '3 months') THEN
    RAISE EXCEPTION 'Tell us what you earn before you post this request.' USING ERRCODE = '42501', HINT = 'income_required';
  END IF;
  RETURN NEW;
END $$;
-- After the identity check (triggers run by name): that one comes first for a borrower who has done neither.
CREATE TRIGGER requests_income_new BEFORE INSERT ON public.requests
  FOR EACH ROW WHEN (NEW.status IN ('open', 'awaiting_consent') AND public.needs_income(NEW.product_type::text))
  EXECUTE FUNCTION public.guard_request_income();

REVOKE ALL ON FUNCTION integration.client_row(uuid), integration.is_total_line(public.client_loan_details), integration.example_rate(text), integration.instalment_types(),
  public.guard_request_income(), public.my_income(), public.save_my_income(text, numeric, numeric, numeric),
  public.income_preview(text, numeric, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.my_income(), public.save_my_income(text, numeric, numeric, numeric),
  public.income_preview(text, numeric, int) TO authenticated;

SELECT admin.migration_applied('20261228090000_income_first');
COMMIT;
