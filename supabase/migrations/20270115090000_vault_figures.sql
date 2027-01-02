-- The figures read from a borrower's document reach their financial profile (2 Jan 2027).
--
-- api/_lib/handlers/vault-extract.ts wrote them one table at a time and looked at no answer, so some never arrived and the
-- document still said it was done. Now they are saved here in one go: all of them and the document's status, or nothing.
--
--  * What the borrower confirmed stays: their income, and now their debts too. They saw those figures as the ones banks get.
--  * "verified" is set only when the profile holds the figure the document gives.
--  * A second statement of the same loan updates that loan; one from another lender is another loan.
BEGIN;

/** p_read: amounts in the client's home currency, dates as YYYY-MM-DD, as vault-extract.ts cleans them. A key not read is left out. */
CREATE FUNCTION public.save_vault_figures(p_document uuid, p_read jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  -- The best proof of an income first.
  sources constant text[] := ARRAY['payslip', 'employment_letter', 'tax_return', 'bank_statement'];
  me uuid; kind text; v_confirmed boolean; v_count int; v_loan uuid; v_property uuid; v_total numeric;
  v_income numeric := (p_read ->> 'income')::numeric;
  v_owed numeric := (p_read ->> 'outstanding')::numeric;
  v_type text := coalesce(p_read ->> 'loan_type', 'other');
  v_lender text := p_read ->> 'lender';
  v_address text := p_read ->> 'address';
  v_value numeric := (p_read ->> 'market_value')::numeric;
BEGIN
  SELECT client_id, doc_type::text INTO me, kind FROM public.client_vault_document WHERE id = p_document AND deleted_at IS NULL;
  IF me IS NULL THEN RAISE EXCEPTION 'no such document' USING ERRCODE = 'P0002'; END IF;
  -- Two documents of one client are saved one after the other. The same lock as save_my_income().
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('income:' || me, 0));
  v_confirmed := EXISTS (SELECT 1 FROM public.client_dossier WHERE client_id = me AND income_confirmed_at IS NOT NULL);

  IF kind = ANY (sources) AND v_income > 0 THEN
    IF NOT EXISTS (SELECT 1 FROM public.client_financial_snapshot WHERE client_id = me AND income_verified
                      AND array_position(sources, income_verified_source) < array_position(sources, kind)) THEN
      -- Pay in another currency keeps its own amount; the snapshot's income follows the dossier's (trg_snapshot_derive).
      UPDATE public.client_dossier SET monthly_income = v_income, updated_at = now()
       WHERE client_id = me AND income_confirmed_at IS NULL AND income_amount IS NULL;
      IF EXISTS (SELECT 1 FROM public.client_dossier WHERE client_id = me AND abs(monthly_income - v_income) < 1) THEN
        INSERT INTO public.client_financial_snapshot (client_id) VALUES (me) ON CONFLICT (client_id) DO NOTHING;
        UPDATE public.client_financial_snapshot
           SET income_verified = true, income_verified_at = now(), income_verified_source = kind WHERE client_id = me;
      END IF;
    END IF;

  ELSIF kind IN ('loan_statement', 'credit_card_statement') AND v_owed > 0 THEN
    IF NOT v_confirmed THEN
      SELECT count(*), (array_agg(id))[1] INTO v_count, v_loan FROM public.client_loan_details
       WHERE client_id = me AND loan_type = v_type
         AND (v_lender IS NULL OR bank_name IS NULL OR lower(btrim(bank_name)) = lower(btrim(v_lender)));
      IF v_count = 1 THEN
        UPDATE public.client_loan_details
           SET outstanding_amount = v_owed, monthly_repayment = coalesce((p_read ->> 'monthly')::numeric, monthly_repayment),
               bank_name = coalesce(bank_name, v_lender), remaining_months = coalesce((p_read ->> 'months')::int, remaining_months)
         WHERE id = v_loan;
      ELSIF v_count = 0 THEN
        INSERT INTO public.client_loan_details (client_id, loan_type, outstanding_amount, monthly_repayment, bank_name, remaining_months)
        VALUES (me, v_type, v_owed, (p_read ->> 'monthly')::numeric, v_lender, (p_read ->> 'months')::int);
      END IF;   -- several it could be: the borrower's own list stays
    END IF;
    IF EXISTS (SELECT 1 FROM public.client_loan_details WHERE client_id = me AND loan_type = v_type AND abs(outstanding_amount - v_owed) < 1) THEN
      INSERT INTO public.client_financial_snapshot (client_id) VALUES (me) ON CONFLICT (client_id) DO NOTHING;
      UPDATE public.client_financial_snapshot SET liabilities_verified = true, liabilities_verified_at = now() WHERE client_id = me;
    END IF;

  ELSIF kind IN ('title_deed', 'valuation_report') THEN
    SELECT id INTO v_property FROM public.client_vault_property
     WHERE client_id = me AND (deed_document_id = p_document OR valuation_doc_id = p_document OR lower(btrim(address)) = lower(btrim(v_address)))
     ORDER BY address = v_address DESC NULLS LAST, created_at LIMIT 1;
    IF v_property IS NULL THEN
      INSERT INTO public.client_vault_property (client_id, address) VALUES (me, v_address) RETURNING id INTO v_property;
    END IF;
    UPDATE public.client_vault_property
       SET land_area_sqm = coalesce((p_read ->> 'land_area_sqm')::numeric, land_area_sqm),
           property_type = coalesce(p_read ->> 'property_type', property_type), updated_at = now()
     WHERE id = v_property;
    IF kind = 'title_deed' THEN
      UPDATE public.client_vault_property
         SET deed_document_id = p_document, registered_owner = p_read ->> 'owner', deed_date = (p_read ->> 'deed_date')::date,
             deed_ref = p_read ->> 'deed_ref', is_mortgaged = coalesce((p_read ->> 'is_mortgaged')::boolean, false),
             mortgage_lender = p_read ->> 'mortgage_lender'
       WHERE id = v_property;
    ELSIF v_value > 0 THEN
      UPDATE public.client_vault_property
         SET valuation_doc_id = p_document, market_value = v_value, valuation_date = (p_read ->> 'valuation_date')::date,
             valuer_name = p_read ->> 'valuer', verified = true
       WHERE id = v_property;
      SELECT sum(market_value) INTO v_total FROM public.client_vault_property WHERE client_id = me AND verified;
      INSERT INTO public.client_financial_snapshot (client_id) VALUES (me) ON CONFLICT (client_id) DO NOTHING;
      UPDATE public.client_financial_snapshot
         SET property_value = v_total, property_verified = true, property_verified_at = now() WHERE client_id = me;
    END IF;
  END IF;

  UPDATE public.client_vault_document SET extract_status = 'attested', attested_at = now(), updated_at = now() WHERE id = p_document;
END $$;
REVOKE ALL ON FUNCTION public.save_vault_figures(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_vault_figures(uuid, jsonb) TO service_role;

-- Every reading of a document goes in its access log. The server adds lines; it cannot read or change them.
GRANT INSERT ON public.client_vault_access_log TO service_role;

SELECT admin.migration_applied('20270115090000_vault_figures');
COMMIT;
