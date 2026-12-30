-- Loans in another currency, for a client paid in one.
--
-- Somebody paid in euros who borrows in euros repays the same share of their pay whatever the rupee does. Somebody paid in
-- rupees does not. The admin site says which currencies each product takes ("currencies") and what a client can choose
-- among them ("currencyRule"):
--    pay         the currency they are paid in, nothing else
--    pay_or_mur  that one, or rupees
--    any         every one of them (also when nothing is said: savings and investments)
-- Paid in a currency the product doesn't take, or that has no recent rate: rupees, so that nobody is left with nothing.
--
--  * client_dossier.income_currency and income_amount: the pay as the client says it. monthly_income stays in rupees,
--    worked out from them, so Money, the scores and every share of pay keep one currency.
--  * Whoever writes only monthly_income (a payslip read from the vault, an older app) writes rupees: the currency goes back
--    to MUR rather than say euros about a figure that isn't.
--  * Banks get the currency of the pay, and the pay in it when it isn't rupees (contract 1.17). The bank side must know them
--    first (ficium-portal-api, db/139).
--
-- compat: only adds. An older app says nothing about a currency and stays in rupees.
BEGIN;

ALTER TABLE public.client_dossier
  ADD COLUMN income_currency text NOT NULL DEFAULT 'MUR' CHECK (income_currency ~ '^[A-Z]{3}$'),
  ADD COLUMN income_amount numeric(15,2) CHECK (income_amount > 0);
COMMENT ON COLUMN public.client_dossier.monthly_income IS 'In rupees, whatever the client is paid in.';
COMMENT ON COLUMN public.client_dossier.income_currency IS 'What the client is paid in.';
COMMENT ON COLUMN public.client_dossier.income_amount IS 'Monthly pay in income_currency. Null when that is MUR: monthly_income says it.';

ALTER TABLE admin.product_limits ADD COLUMN currency_rule text NOT NULL DEFAULT 'any' CHECK (currency_rule IN ('pay', 'pay_or_mur', 'any'));
COMMENT ON COLUMN admin.product_limits.currency_rule IS 'Which of the currencies a client can choose: pay (the one they are paid in), pay_or_mur, any.';

/** Rupees for one unit, the last we know. For what somebody earns: an old rate is a better guess than none. Limits use home_rates(). */
CREATE FUNCTION admin.last_home_rate(p_currency text) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT CASE WHEN p_currency = 'MUR' THEN 1 ELSE
    (SELECT round(avg((f.buy_rate + f.sell_rate) / 2), 4) FROM public.market_fx_rates f
      WHERE f.currency_pair = p_currency || '/MUR' AND f.buy_rate > 0 AND f.sell_rate > 0
        AND f.fetched_at = (SELECT max(l.fetched_at) FROM public.market_fx_rates l WHERE l.currency_pair = f.currency_pair)) END
$$;

CREATE FUNCTION public.trg_dossier_income_currency() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v numeric;
BEGIN
  IF NEW.income_currency = 'MUR' THEN NEW.income_amount := NULL; RETURN NEW; END IF;
  IF NEW.income_amount IS NULL THEN
    RAISE EXCEPTION 'Enter what you earn each month.' USING ERRCODE = '22023';
  END IF;
  v := round(NEW.income_amount * admin.last_home_rate(NEW.income_currency), 2);
  IF TG_OP = 'UPDATE' AND NEW.monthly_income IS NOT NULL
     AND (NEW.income_currency, NEW.income_amount) IS NOT DISTINCT FROM (OLD.income_currency, OLD.income_amount) THEN
    IF NEW.monthly_income IS DISTINCT FROM OLD.monthly_income AND NEW.monthly_income IS DISTINCT FROM v THEN
      NEW.income_currency := 'MUR'; NEW.income_amount := NULL;   -- somebody wrote rupees
    END IF;
    RETURN NEW;
  END IF;
  IF v IS NULL THEN
    RAISE EXCEPTION 'We have no exchange rate for %. Enter your pay in MUR.', NEW.income_currency USING ERRCODE = '22023';
  END IF;
  NEW.monthly_income := v;
  RETURN NEW;
END $$;
-- Before dossier_derive, which works the scores out from monthly_income (triggers run by name).
CREATE TRIGGER dossier_a_income_currency BEFORE INSERT OR UPDATE ON public.client_dossier
  FOR EACH ROW EXECUTE FUNCTION public.trg_dossier_income_currency();

-- ── The client's side ───────────────────────────────────────────────────────
/** The income and debts from the client's profile, and whether they need confirming. "income" is in rupees. There is no second copy. */
CREATE OR REPLACE FUNCTION public.my_income() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'work', d.employment_status, 'income', nullif(d.monthly_income, 0),
    'income_currency', coalesce(d.income_currency, 'MUR'), 'income_amount', coalesce(d.income_amount, nullif(d.monthly_income, 0)),
    'years', CASE WHEN d.employment_status IN ('self_employed', 'business_owner') THEN coalesce(e.years_in_business, e.years_of_employment)
                  ELSE e.years_of_employment END,
    'loans', coalesce((SELECT jsonb_agg(jsonb_build_object('loan_type', l.loan_type, 'bank_name', l.bank_name, 'outstanding_amount', l.outstanding_amount,
                                          'monthly_repayment', l.monthly_repayment, 'remaining_months', l.remaining_months)
                                        ORDER BY l.outstanding_amount DESC NULLS LAST, l.id)
                         FROM public.client_loan_details l WHERE l.client_id = me.id), '[]'),
    'confirmed_at', d.income_confirmed_at,
    'current', coalesce(d.monthly_income > 0 AND d.employment_status IS NOT NULL
                        AND d.income_confirmed_at > now() - interval '3 months', false))
  FROM (SELECT auth.uid() AS id) me
  LEFT JOIN public.client_dossier d ON d.client_id = me.id
  LEFT JOIN public.employment_details e ON e.user_id = me.id
$$;

DROP FUNCTION public.save_my_income(text, numeric, numeric, jsonb);
/** The client says their income and debts are right, now. p_income is in p_currency. p_loans null: the debts are as they were. */
CREATE FUNCTION public.save_my_income(p_work text, p_income numeric, p_years numeric, p_loans jsonb DEFAULT NULL, p_currency text DEFAULT 'MUR') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE me uuid := auth.uid(); v_business boolean := p_work IN ('self_employed', 'business_owner'); v_home boolean := p_currency = 'MUR';
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000'; END IF;
  IF p_work IS NULL OR p_work NOT IN ('employed', 'self_employed', 'business_owner', 'freelance', 'retired', 'student', 'unemployed') THEN
    RAISE EXCEPTION 'Choose how you earn.' USING ERRCODE = '22023';
  END IF;
  IF p_income IS NULL OR p_income NOT BETWEEN 1 AND 100000000 THEN
    RAISE EXCEPTION 'Enter what you earn each month.' USING ERRCODE = '22023';
  END IF;
  IF p_currency IS NULL OR admin.last_home_rate(p_currency) IS NULL THEN
    RAISE EXCEPTION 'Choose the currency you are paid in.' USING ERRCODE = '22023';
  END IF;
  IF p_years IS NOT NULL AND p_years NOT BETWEEN 0 AND 80 THEN
    RAISE EXCEPTION 'Check how many years you entered.' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('income:' || me, 0));

  INSERT INTO public.client_dossier AS d (client_id, employment_status, monthly_income, income_currency, income_amount, income_confirmed_at)
  VALUES (me, p_work, CASE WHEN v_home THEN p_income END, p_currency, CASE WHEN NOT v_home THEN p_income END, now())
  ON CONFLICT (client_id) DO UPDATE SET employment_status = EXCLUDED.employment_status, monthly_income = EXCLUDED.monthly_income,
                                        income_currency = EXCLUDED.income_currency, income_amount = EXCLUDED.income_amount,
                                        income_confirmed_at = now(), updated_at = now();
  INSERT INTO public.employment_details AS e (user_id, years_of_employment, years_in_business)
  VALUES (me, CASE WHEN NOT v_business THEN p_years END, CASE WHEN v_business THEN p_years END)
  ON CONFLICT (user_id) DO UPDATE SET years_of_employment = CASE WHEN v_business THEN e.years_of_employment ELSE p_years END,
                                      years_in_business   = CASE WHEN v_business THEN p_years ELSE e.years_in_business END;
  -- The figures sent to banks read the totals from here, so the row must exist.
  INSERT INTO public.client_financial_snapshot (client_id) VALUES (me) ON CONFLICT (client_id) DO NOTHING;
  IF p_loans IS NOT NULL THEN
    PERFORM public.replace_client_loans(p_loans);
    UPDATE public.client_dossier SET has_existing_loans = jsonb_array_length(p_loans) > 0 WHERE client_id = me;
  END IF;
  RETURN public.my_income();
END $$;

-- ── The rule ────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION admin._catalog_limits_rebuild() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  DELETE FROM admin.product_limits WHERE true;   -- Supabase's API refuses a DELETE without a WHERE
  INSERT INTO admin.product_limits (code, product_type, active, min_amount, max_amount, min_term, max_term, currencies, currency_rule)
  SELECT p->>'code', (p->>'productType')::public.product_type, (p->>'active')::boolean,
         (p->>'minAmount')::numeric, (p->>'maxAmount')::numeric, (p->>'minTerm')::integer, (p->>'maxTerm')::integer,
         CASE WHEN jsonb_typeof(p->'currencies') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p->'currencies')) ELSE '{MUR}' END,
         coalesce(p->>'currencyRule', 'any')
    FROM admin.product_catalog c, jsonb_array_elements(c.doc->'products') p
   WHERE c.id = 'global';
END $$;

-- The rest of these is as it was: one edit each, and a surprise stops the migration.
DO $mig$
DECLARE
  e record; d text;
BEGIN
  FOR e IN SELECT * FROM (VALUES
    ('admin.check_request_catalog()', 'asked numeric;', 'asked numeric; v_pay text;'),
    ('admin.check_request_catalog()', '  IF NEW.home_rate IS NULL THEN
',
     '  -- Several products can share a type: one that takes this client in this currency is enough.
  SELECT coalesce(max(c.income_currency), ''MUR'') INTO v_pay FROM public.client_dossier c WHERE c.client_id = NEW.client_id;
  IF NOT EXISTS (SELECT 1 FROM admin.product_limits l WHERE l.product_type = NEW.product_type AND l.active AND NEW.currency = ANY (l.currencies)
       AND (l.currency_rule = ''any'' OR NEW.currency = v_pay
         OR (NEW.currency = ''MUR'' AND (l.currency_rule = ''pay_or_mur'' OR v_pay <> ALL (l.currencies) OR NOT admin.home_rates() ? v_pay)))) THEN
    IF EXISTS (SELECT 1 FROM admin.product_limits l WHERE l.product_type = NEW.product_type AND l.active AND v_pay = ANY (l.currencies)) THEN
      RAISE EXCEPTION ''Ask for this in %, the currency you are paid in.'', v_pay USING ERRCODE = ''22023'';
    END IF;
    RAISE EXCEPTION ''You can only ask for this in MUR.'' USING ERRCODE = ''22023'';
  END IF;
  IF NEW.home_rate IS NULL THEN
'),
    -- Pay in another currency is worth what it is worth today, not on the day it was typed.
    ('integration.client_row(uuid)', 'cd.employment_status, cd.monthly_income, cd.income_confirmed_at,',
     'cd.employment_status, coalesce(round(cd.income_amount * admin.last_home_rate(cd.income_currency), 2), cd.monthly_income) AS monthly_income,
           cd.income_currency, cd.income_amount, cd.income_confirmed_at,'),
    ('integration.phase1_from_row(jsonb)', '''gross_monthly_income'', to_jsonb(income),',
     '''gross_monthly_income'', to_jsonb(income),
    ''income_currency'', CASE WHEN income IS NOT NULL THEN p -> ''income_currency'' END,
    ''income_amount'', CASE WHEN income IS NOT NULL THEN p -> ''income_amount'' END,')
  ) v(fn, was, becomes) LOOP
    d := pg_get_functiondef(e.fn::regprocedure);
    IF (length(d) - length(replace(d, e.was, ''))) / length(e.was) <> 1 THEN RAISE EXCEPTION 'not as expected: %: %', e.fn, e.was; END IF;
    EXECUTE replace(d, e.was, e.becomes);
  END LOOP;

  d := pg_get_viewdef('public.client_profile_view'::regclass);
  IF (length(d) - length(replace(d, 's.business_assets', ''))) / length('s.business_assets') <> 1 THEN RAISE EXCEPTION 'client_profile_view is not as expected'; END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.client_profile_view WITH (security_invoker = on) AS '
       || replace(d, 's.business_assets', 's.business_assets, d.income_currency, d.income_amount');
END $mig$;

REVOKE ALL ON FUNCTION admin.last_home_rate(text), public.trg_dossier_income_currency(),
  public.save_my_income(text, numeric, numeric, jsonb, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_my_income(text, numeric, numeric, jsonb, text) TO authenticated;

-- The catalogue may already carry the rule: whichever of the two arrives last, the limits know it.
SELECT admin._catalog_limits_rebuild();

SELECT admin.migration_applied('20270102090000_loan_currency');
COMMIT;
