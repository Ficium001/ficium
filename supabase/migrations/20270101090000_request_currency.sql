-- A request can be in another currency than rupees.
--
-- Clients keep money in dollars, euros and pounds, and ask for deposits in them. Every request was in rupees: its amount
-- was sent to banks as MUR whatever the client had answered to "In which currency?".
--
--  * requests.currency, MUR unless the client chooses another. Which ones a product takes is set in the admin site
--    (catalogue, "currencies"); a product that says nothing takes rupees only.
--  * requests.home_rate: rupees for one unit, the day it was posted. Written here, never by whoever posts. Limits are in
--    rupees and compare with amount * home_rate; so does the share of pay that banks read.
--  * The rate is the middle of what banks quoted last. Older than 7 days, or none: only rupees can be chosen.
--  * Banks get the currency, and the rate when it isn't rupees (contract 1.16). The bank side must know them first
--    (ficium-portal-api, db/138).
--
-- compat: only adds. An app that sends no currency posts in rupees, as before.
BEGIN;

ALTER TABLE public.requests
  ADD COLUMN currency text NOT NULL DEFAULT 'MUR' CHECK (currency ~ '^[A-Z]{3}$'),
  ADD COLUMN home_rate numeric NOT NULL DEFAULT 1 CHECK (home_rate > 0);
COMMENT ON COLUMN public.requests.currency IS 'What amount is in, and the offers on it.';
COMMENT ON COLUMN public.requests.home_rate IS 'Rupees for one unit of currency the day it was posted. For limits only, never an exchange offer. 1 for MUR.';

ALTER TABLE admin.product_limits ADD COLUMN currencies text[] NOT NULL DEFAULT '{MUR}';

/** Rupees for one unit of each currency we can work with today, e.g. {"USD": 46.2}. */
CREATE FUNCTION admin.home_rates() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(jsonb_object_agg(x.code, x.rate), '{}'::jsonb) FROM (
    SELECT f.currency_code AS code, round(avg((f.buy_rate + f.sell_rate) / 2), 4) AS rate
      FROM public.market_fx_rates f
     WHERE f.currency_pair = f.currency_code || '/MUR' AND f.buy_rate > 0 AND f.sell_rate > 0
       AND f.fetched_at > now() - interval '7 days'
       AND f.fetched_at = (SELECT max(l.fetched_at) FROM public.market_fx_rates l WHERE l.currency_pair = f.currency_pair)
     GROUP BY f.currency_code) x
$$;
REVOKE ALL ON FUNCTION admin.home_rates() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.product_catalog() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT doc || jsonb_build_object('fx', admin.home_rates()) FROM admin.product_catalog WHERE id = 'global'
$$;

CREATE OR REPLACE FUNCTION admin._catalog_limits_rebuild() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  DELETE FROM admin.product_limits WHERE true;   -- Supabase's API refuses a DELETE without a WHERE
  INSERT INTO admin.product_limits (code, product_type, active, min_amount, max_amount, min_term, max_term, currencies)
  SELECT p->>'code', (p->>'productType')::public.product_type, (p->>'active')::boolean,
         (p->>'minAmount')::numeric, (p->>'maxAmount')::numeric, (p->>'minTerm')::integer, (p->>'maxTerm')::integer,
         CASE WHEN jsonb_typeof(p->'currencies') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p->'currencies')) ELSE '{MUR}' END
    FROM admin.product_catalog c, jsonb_array_elements(c.doc->'products') p
   WHERE c.id = 'global';
END $$;

CREATE OR REPLACE FUNCTION admin.check_request_catalog() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE lo numeric; hi numeric; tlo integer; thi integer; n integer; asked numeric;
BEGIN
  -- The rate is ours to write, whatever came in.
  NEW.home_rate := CASE WHEN NEW.currency = 'MUR' THEN 1 ELSE (admin.home_rates() ->> NEW.currency)::numeric END;
  SELECT count(*) INTO n FROM admin.product_limits WHERE product_type = NEW.product_type;
  IF n = 0 THEN   -- not a catalogue product (e.g. a basket): rupees only
    IF NEW.currency <> 'MUR' THEN RAISE EXCEPTION 'This request can only be in MUR.' USING ERRCODE = '22023'; END IF;
    RETURN NEW;
  END IF;
  SELECT min(min_amount), max(max_amount), min(min_term), max(max_term) INTO lo, hi, tlo, thi
    FROM admin.product_limits WHERE product_type = NEW.product_type AND active;
  IF lo IS NULL THEN
    RAISE EXCEPTION 'This product is not offered right now.' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM admin.product_limits l WHERE l.product_type = NEW.product_type AND l.active AND NEW.currency = ANY (l.currencies)) THEN
    RAISE EXCEPTION 'This product is not offered in %.', NEW.currency USING ERRCODE = '22023';
  END IF;
  IF NEW.home_rate IS NULL THEN
    RAISE EXCEPTION 'We have no recent exchange rate for %. Choose another currency or try again later.', NEW.currency USING ERRCODE = '22023';
  END IF;
  asked := NEW.amount * NEW.home_rate;
  IF asked IS NULL OR asked < lo OR asked > hi THEN
    RAISE EXCEPTION 'The amount must be between MUR % and MUR %.',
      to_char(lo, 'FM999,999,999,990'), to_char(hi, 'FM999,999,999,990') ||
      CASE WHEN NEW.currency = 'MUR' THEN '' ELSE format(' (%s %s is about MUR %s)', NEW.currency,
        to_char(NEW.amount, 'FM999,999,999,990'), to_char(asked, 'FM999,999,999,990')) END USING ERRCODE = '22023';
  END IF;
  IF NEW.preferred_term_months IS NOT NULL AND (NEW.preferred_term_months < tlo OR NEW.preferred_term_months > thi) THEN
    RAISE EXCEPTION 'The term must be between % and % months.', tlo, thi USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $$;

-- The rest of these functions is as it was: one edit each, and a surprise stops the migration.
DO $mig$
DECLARE
  e record; d text;
BEGIN
  FOR e IN SELECT * FROM (VALUES
    ('integration.request_row(uuid)', 'r.product_type::text AS product_type, r.amount, r.preferred_term_months',
     'r.product_type::text AS product_type, r.amount, r.currency, r.home_rate, r.preferred_term_months'),
    -- Pay is in rupees, so the repayment held against it must be too.
    ('integration.phase1_from_row(jsonb)', 'rate := (p ->> ''example_rate'')::double precision;',
     'rate := (p ->> ''example_rate'')::double precision;
      amount := amount * coalesce((p ->> ''home_rate'')::double precision, 1);'),
    ('integration.build_request_published(uuid)', '''currency'', ''MUR'',',
     '''currency'', row_ -> ''currency'',
    ''home_currency'', CASE WHEN row_ ->> ''currency'' <> ''MUR'' THEN to_jsonb(''MUR''::text) END,
    ''home_rate'', CASE WHEN row_ ->> ''currency'' <> ''MUR'' THEN row_ -> ''home_rate'' END,'),
    ('public.relist_request(uuid,uuid)', 'INSERT INTO public.requests (client_id, product_type, amount,', 'INSERT INTO public.requests (client_id, product_type, currency, amount,'),
    ('public.relist_request(uuid,uuid)', 'VALUES (r.client_id, r.product_type, r.amount,', 'VALUES (r.client_id, r.product_type, r.currency, r.amount,'),
    ('public.notify_expiring_requests()', 'r.decision_deadline, r.amount', 'r.decision_deadline, r.amount, r.currency'),
    ('public.notify_expiring_requests()', '''amount'', v_row.amount,', '''amount'', v_row.amount, ''currency'', v_row.currency,')
  ) v(fn, was, becomes) LOOP
    d := pg_get_functiondef(e.fn::regprocedure);
    IF (length(d) - length(replace(d, e.was, ''))) / length(e.was) <> 1 THEN RAISE EXCEPTION 'not as expected: %: %', e.fn, e.was; END IF;
    EXECUTE replace(d, e.was, e.becomes);
  END LOOP;
END $mig$;

-- The catalogue may already name currencies: whichever of the two arrives last, the limits know them.
SELECT admin._catalog_limits_rebuild();

SELECT admin.migration_applied('20270101090000_request_currency');
COMMIT;
