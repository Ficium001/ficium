-- Money totals stay in rupees, whatever currency the client chose to look at.
--
-- "Show amounts in" (Money, Accounts) is how a client wants accounts and investments shown. The database also added
-- them up in it: with USD chosen, cash and investments went into the totals in dollars, next to property and debts in
-- rupees. Every screen calls that sum rupees, and the health and risk scores are worked out from it.
--
--  * The totals, and the history of net worth, are always in rupees.
--  * The choice does what it says and no more.
--
-- compat: same functions and columns, and the same numbers for whoever looks in rupees.
BEGIN;

CREATE OR REPLACE FUNCTION public.trg_snapshot_derive() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'finance', 'pg_temp'
    AS $$
DECLARE
  v_inc numeric;
BEGIN
  SELECT coalesce(monthly_income, 0) + coalesce(additional_income, 0) INTO v_inc
    FROM public.client_dossier WHERE client_id = NEW.client_id;
  IF FOUND THEN NEW.monthly_income := v_inc; END IF;

  SELECT coalesce(sum(outstanding_amount) FILTER (WHERE loan_type = 'mortgage'), 0),
         coalesce(sum(outstanding_amount) FILTER (WHERE loan_type = 'personal'), 0),
         coalesce(sum(outstanding_amount) FILTER (WHERE loan_type = 'credit_card'), 0),
         coalesce(sum(outstanding_amount) FILTER (WHERE loan_type = 'vehicle'), 0),
         coalesce(sum(outstanding_amount) FILTER (WHERE loan_type NOT IN ('mortgage','personal','credit_card','vehicle')), 0),
         coalesce(sum(monthly_repayment), 0)
    INTO NEW.mortgage_balance, NEW.personal_loan_balance, NEW.credit_card_balance,
         NEW.vehicle_loan_balance, NEW.other_liabilities, NEW.monthly_loan_payments
    FROM public.client_loan_details WHERE client_id = NEW.client_id;

  IF EXISTS (SELECT 1 FROM finance.accounts WHERE user_id = NEW.client_id) THEN
    SELECT coalesce(sum(finance.convert_amount(balance, currency, 'MUR'))
                    FILTER (WHERE account_type IN ('savings', 'current')), 0),
           coalesce(sum(finance.convert_amount(balance, currency, 'MUR'))
                    FILTER (WHERE account_type = 'fixed_deposit'), 0)
      INTO NEW.cash_savings, NEW.fixed_deposits
      FROM finance.accounts WHERE user_id = NEW.client_id;
  END IF;

  IF EXISTS (SELECT 1 FROM finance.holdings WHERE user_id = NEW.client_id) THEN
    SELECT coalesce(sum(finance.convert_amount(h.quantity * coalesce(p.price, 0),
                                               coalesce(p.currency, h.currency), 'MUR')), 0)
      INTO NEW.investments_value
      FROM finance.holdings h
      LEFT JOIN finance.holding_prices p
        ON p.symbol = h.symbol AND p.exchange = coalesce(h.exchange, '')
     WHERE h.user_id = NEW.client_id;
  END IF;

  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION finance.recompute_snapshot(p_user_id uuid) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'public', 'finance', 'pg_temp'
    AS $$
DECLARE
  s public.client_financial_snapshot%ROWTYPE;
BEGIN
  INSERT INTO public.client_financial_snapshot (client_id)
  VALUES (p_user_id)
  ON CONFLICT (client_id) DO UPDATE SET updated_at = now()
  RETURNING * INTO s;

  INSERT INTO finance.net_worth_history
    (user_id, snapshot_date, cash_savings, fixed_deposits, investments_value,
     total_assets, total_liabilities, net_worth, currency)
  VALUES
    (p_user_id, current_date, s.cash_savings, s.fixed_deposits, s.investments_value,
     s.total_assets, s.total_liabilities, s.net_worth, 'MUR')
  ON CONFLICT (user_id, snapshot_date) DO UPDATE
    SET cash_savings      = excluded.cash_savings,
        fixed_deposits    = excluded.fixed_deposits,
        investments_value = excluded.investments_value,
        total_assets      = excluded.total_assets,
        total_liabilities = excluded.total_liabilities,
        net_worth         = excluded.net_worth,
        currency          = excluded.currency,
        captured_at       = now();
END $$;

COMMENT ON COLUMN public.client_financial_snapshot.currency IS
  'How the client wants accounts and investments shown. The amounts in this table are always in MUR.';

-- Works out again whoever had chosen another currency.
UPDATE public.client_financial_snapshot SET updated_at = now() WHERE currency <> 'MUR';

-- A database rebuilt from these files gave our API's role rights on this table; the live one does not, and it needs none:
-- only functions read it. The daily comparison of the two (schema-baseline) has failed since.
REVOKE ALL ON public.alert_choice FROM service_role;

SELECT admin.migration_applied('20261231150000_money_totals_in_rupees');
COMMIT;
