-- Every country in its own money.
--
-- The rupee was the only home currency: limits, pay, wealth, scores, exchange rates and messages all said MUR, so
-- admin.market could hold no other. Now a country has its rules in one row, and everything reads them there.
--
--  * admin.market: currency, time zone, mobile numbers, what an ID card is called, and an ordinary monthly salary.
--    draft (being set up), live, or paused (no new clients or requests). It goes live only when complete.
--  * clients.home_market: the country a client signed up in. It fixes the money their figures are kept in, so it never
--    changes. clients.country is where they live, which can: figures must not change meaning with an address.
--  * One product catalogue per country, its limits in that country's money. Nothing of another country's shows through.
--  * Rates between any two currencies: quoted, the other way round, or through one both have.
--  * Scores compare a client with an ordinary salary at home. Mauritius: 50,000, which leaves its scores as they were.
--
-- Mauritius: same figures, same words, same scores (supabase/tests/home_currency.test.sql compares them).
-- compat: installed apps work as before. The functions dropped here are called by the database itself, and
-- product_catalog() by our API, which calls the new one the same way.
BEGIN;

-- ── 1. A country's rules ────────────────────────────────────────────────────
ALTER TABLE admin.market DROP CONSTRAINT market_currency_check;
ALTER TABLE admin.market
  ADD CONSTRAINT market_currency_check CHECK (currency ~ '^[A-Z]{3}$'),
  ADD COLUMN status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'paused')),
  ADD COLUMN timezone text NOT NULL DEFAULT 'UTC',
  ADD COLUMN dial_code text CHECK (dial_code ~ '^[1-9][0-9]{0,3}$'),
  ADD COLUMN mobile_lengths integer[] CHECK (cardinality(mobile_lengths) > 0 AND 4 <= ALL (mobile_lengths) AND 14 >= ALL (mobile_lengths)),
  ADD COLUMN mobile_starts text[] NOT NULL DEFAULT '{}' CHECK (array_to_string(mobile_starts, '') ~ '^[0-9]*$'),
  ADD COLUMN mobile_example text,
  ADD COLUMN id_name text NOT NULL DEFAULT 'national ID card',
  ADD COLUMN ordinary_salary numeric CHECK (ordinary_salary > 0),
  ADD COLUMN version bigint NOT NULL DEFAULT 0;
COMMENT ON COLUMN admin.market.mobile_lengths IS 'How many digits a mobile number has, without the country code or a leading 0.';
COMMENT ON COLUMN admin.market.mobile_starts IS 'What those digits start with. Empty: anything.';
COMMENT ON COLUMN admin.market.ordinary_salary IS 'An ordinary full-time monthly salary, in the country''s currency. Scores compare incomes with it.';
UPDATE admin.market SET status = 'live', timezone = 'Indian/Mauritius', dial_code = '230', mobile_lengths = '{8}', mobile_starts = '{5}',
                        mobile_example = '5XXX XXXX', id_name = 'NIC', ordinary_salary = 50000 WHERE country = 'MU';

-- ── 2. The catalogue of each country ────────────────────────────────────────
ALTER TABLE admin.product_catalog DROP CONSTRAINT product_catalog_id_check;
ALTER TABLE admin.product_catalog RENAME COLUMN id TO country;
UPDATE admin.product_catalog SET country = 'MU' WHERE country = 'global';
ALTER TABLE admin.product_catalog ADD CONSTRAINT product_catalog_country_fkey FOREIGN KEY (country) REFERENCES admin.market (country);
ALTER TABLE admin.product_limits ADD COLUMN country text REFERENCES admin.market (country);
UPDATE admin.product_limits SET country = 'MU';
ALTER TABLE admin.product_limits ALTER COLUMN country SET NOT NULL, ALTER COLUMN currencies DROP DEFAULT,
  DROP CONSTRAINT product_limits_pkey, ADD PRIMARY KEY (country, code);

CREATE OR REPLACE FUNCTION admin._catalog_limits_rebuild() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  DELETE FROM admin.product_limits WHERE true;   -- Supabase's API refuses a DELETE without a WHERE
  INSERT INTO admin.product_limits (country, code, product_type, active, min_amount, max_amount, min_term, max_term, currencies, currency_rule)
  SELECT c.country, p->>'code', (p->>'productType')::public.product_type, (p->>'active')::boolean,
         (p->>'minAmount')::numeric, (p->>'maxAmount')::numeric, (p->>'minTerm')::integer, (p->>'maxTerm')::integer,
         CASE WHEN jsonb_typeof(p->'currencies') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p->'currencies')) ELSE ARRAY[m.currency] END,
         coalesce(p->>'currencyRule', 'any')
    FROM admin.product_catalog c JOIN admin.market m USING (country), jsonb_array_elements(c.doc->'products') p;
END $$;

/** From the admin site. Without a country: Mauritius, as before countries. */
CREATE OR REPLACE FUNCTION admin._sync_catalog(p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE d jsonb := p->'doc';
BEGIN
  IF d IS NULL OR jsonb_typeof(d) <> 'object' OR (d->>'version') IS DISTINCT FROM '1'
     OR jsonb_typeof(d->'products') <> 'array' OR jsonb_typeof(d->'quiz') <> 'object'
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(d->'products') x WHERE (x->>'active')::boolean) THEN
    RAISE EXCEPTION 'invalid product catalogue' USING ERRCODE = '22023';
  END IF;
  INSERT INTO admin.product_catalog AS c (country, doc, version, updated_at)
  VALUES (coalesce(p->>'country', 'MU'), d, (p->>'version')::bigint, now())
  ON CONFLICT (country) DO UPDATE SET doc = EXCLUDED.doc, version = EXCLUDED.version, updated_at = now();
  PERFORM admin._catalog_limits_rebuild();   -- a bad type or limit fails here and rolls back
END $$;

/** A country goes live only with everything a client meets on the way, and its money never changes under them. */
CREATE FUNCTION admin.guard_market() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE missing text;
BEGIN
  PERFORM now() AT TIME ZONE NEW.timezone;   -- a zone that doesn't exist stops here
  IF TG_OP = 'UPDATE' AND NEW.currency <> OLD.currency AND EXISTS (SELECT 1 FROM public.clients c WHERE c.home_market = NEW.country) THEN
    RAISE EXCEPTION 'The currency of % can''t change: it has clients.', NEW.name USING ERRCODE = '22023';
  END IF;
  IF NEW.status = 'live' THEN
    missing := concat_ws(', ', CASE WHEN NEW.dial_code IS NULL THEN 'dial code' END, CASE WHEN NEW.mobile_lengths IS NULL THEN 'mobile numbers' END,
      CASE WHEN NEW.ordinary_salary IS NULL THEN 'ordinary salary' END,
      CASE WHEN NOT EXISTS (SELECT 1 FROM admin.product_limits l WHERE l.country = NEW.country AND l.active) THEN 'products' END);
    -- Mauritius is there before its products on a database being made.
    IF missing <> '' AND TG_OP = 'UPDATE' THEN RAISE EXCEPTION '% can''t open yet. Missing: %.', NEW.name, missing USING ERRCODE = '22023'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION admin.guard_market() FROM PUBLIC, anon, authenticated;

/** From the admin site: the rules of one country, whole. */
CREATE FUNCTION admin._sync_market(p jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
  INSERT INTO admin.market AS m (country, name, currency, status, timezone, dial_code, mobile_lengths, mobile_starts, mobile_example, id_name, ordinary_salary, version)
  SELECT x.country, x.name, x.currency, 'draft', x.timezone, x.dial_code, x.mobile_lengths, coalesce(x.mobile_starts, '{}'), x.mobile_example,
         coalesce(nullif(btrim(x.id_name), ''), 'national ID card'), x.ordinary_salary, x.version
    FROM jsonb_to_record(p) x(country text, name text, currency text, timezone text, dial_code text, mobile_lengths integer[], mobile_starts text[],
                              mobile_example text, id_name text, ordinary_salary numeric, version bigint)
  ON CONFLICT (country) DO UPDATE SET name = EXCLUDED.name, currency = EXCLUDED.currency, timezone = EXCLUDED.timezone, dial_code = EXCLUDED.dial_code,
    mobile_lengths = EXCLUDED.mobile_lengths, mobile_starts = EXCLUDED.mobile_starts, mobile_example = EXCLUDED.mobile_example, id_name = EXCLUDED.id_name,
    ordinary_salary = EXCLUDED.ordinary_salary, version = EXCLUDED.version;
  UPDATE admin.market SET status = p->>'status' WHERE country = p->>'country' AND status <> p->>'status';
$$;
REVOKE ALL ON FUNCTION admin._sync_market(jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- ── 3. A client's home ──────────────────────────────────────────────────────
ALTER TABLE public.clients ADD COLUMN home_market text NOT NULL DEFAULT 'MU' REFERENCES admin.market (country);
ALTER TABLE public.clients ALTER COLUMN home_market DROP DEFAULT;
COMMENT ON COLUMN public.clients.home_market IS 'Country the client signed up in. Their figures are in its currency, so it never changes.';

CREATE FUNCTION admin.client_home() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.home_market IS DISTINCT FROM OLD.home_market THEN
      RAISE EXCEPTION 'The country an account was opened in can''t change.' USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.home_market IS NULL THEN   -- an app that doesn't say: the country they gave, else the only one there is
    SELECT m.country INTO NEW.home_market FROM admin.market m
     WHERE m.status = 'live' AND (NEW.country IN (m.country, m.name) OR (SELECT count(*) FROM admin.market l WHERE l.status = 'live') = 1)
     ORDER BY (NEW.country IN (m.country, m.name)) IS TRUE DESC LIMIT 1;
    IF NEW.home_market IS NULL AND (SELECT count(*) FROM admin.market) = 1 THEN SELECT m.country INTO NEW.home_market FROM admin.market m; END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM admin.market m WHERE m.country = NEW.home_market AND (m.status = 'live' OR (SELECT count(*) FROM admin.market) = 1)) THEN
    RAISE EXCEPTION 'Ficium is not open in this country yet.' USING ERRCODE = '22023';
  END IF;
  IF NEW.home_market IS NULL THEN RAISE EXCEPTION 'Choose your country.' USING ERRCODE = '22023'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION admin.client_home() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER a_client_home BEFORE INSERT OR UPDATE OF home_market ON public.clients FOR EACH ROW EXECUTE FUNCTION admin.client_home();
ALTER TABLE public.clients ENABLE ALWAYS TRIGGER a_client_home;
CREATE TRIGGER guard_market BEFORE INSERT OR UPDATE ON admin.market FOR EACH ROW EXECUTE FUNCTION admin.guard_market();

/** In finance, not admin: functions that run as the client call these. */
CREATE FUNCTION finance.home_currency(p_client uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT m.currency FROM public.clients c JOIN admin.market m ON m.country = c.home_market WHERE c.id = p_client
$$;
CREATE FUNCTION finance.home_timezone(p_client uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce((SELECT m.timezone FROM public.clients c JOIN admin.market m ON m.country = c.home_market WHERE c.id = p_client), 'UTC')
$$;

/** What one rupee is to the scores, in this client's money: they are written for an ordinary salary of 50,000. */
CREATE FUNCTION finance.score_unit(p_client uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce((SELECT m.ordinary_salary / 50000 FROM public.clients c JOIN admin.market m ON m.country = c.home_market WHERE c.id = p_client), 1)
$$;
REVOKE ALL ON FUNCTION finance.score_unit(uuid) FROM PUBLIC, anon, authenticated;

-- ── 4. Rates between any two currencies ─────────────────────────────────────
/** What one p_from is worth in p_to, from the newest quotes; none older than p_within. Null: we don't know. */
CREATE FUNCTION finance.rate(p_from text, p_to text, p_within interval DEFAULT NULL) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  WITH q AS (   -- one figure per pair: the middle of what each bank quoted last
    SELECT f.currency_code AS a, split_part(f.currency_pair, '/', 2) AS b, avg((f.buy_rate + f.sell_rate) / 2) AS r
      FROM public.market_fx_rates f
     WHERE f.buy_rate > 0 AND f.sell_rate > 0 AND f.currency_pair = f.currency_code || '/' || split_part(f.currency_pair, '/', 2)
       AND f.fetched_at = (SELECT max(l.fetched_at) FROM public.market_fx_rates l WHERE l.currency_pair = f.currency_pair)
       AND (p_within IS NULL OR f.fetched_at > now() - p_within)
     GROUP BY 1, 2),
  leg AS (SELECT a, b, r FROM q UNION ALL SELECT b, a, 1 / r FROM q WHERE NOT EXISTS (SELECT 1 FROM q x WHERE x.a = q.b AND x.b = q.a))
  SELECT CASE WHEN p_from = p_to THEN 1 ELSE coalesce(
    (SELECT r FROM leg WHERE a = p_from AND b = p_to),
    (SELECT x.r * y.r FROM leg x JOIN leg y ON y.a = x.b WHERE x.a = p_from AND y.b = p_to ORDER BY x.b LIMIT 1)) END
$$;
/** As we write it on a request: 4 decimals, or 6 figures where one is worth little of the other. */
CREATE FUNCTION finance.written_rate(p numeric) RETURNS numeric LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT round(p, CASE WHEN p >= 1 THEN 4 WHEN p > 0 THEN least(5 - floor(log(p))::int, 12) END)
$$;
REVOKE ALL ON FUNCTION finance.home_currency(uuid), finance.home_timezone(uuid), finance.rate(text, text, interval), finance.written_rate(numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION finance.home_currency(uuid), finance.home_timezone(uuid), finance.rate(text, text, interval), finance.written_rate(numeric) TO authenticated, service_role;

DROP FUNCTION admin.home_rates();
CREATE FUNCTION admin.home_rates(p_home text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(jsonb_object_agg(x.code, x.rate) FILTER (WHERE x.rate IS NOT NULL), '{}'::jsonb) FROM (
    SELECT c.code, finance.written_rate(finance.rate(c.code, p_home, interval '7 days')) AS rate
      FROM (SELECT currency_code AS code FROM public.market_fx_rates UNION SELECT split_part(currency_pair, '/', 2) FROM public.market_fx_rates) c
     WHERE c.code <> p_home AND c.code ~ '^[A-Z]{3}$') x
$$;
DROP FUNCTION admin.last_home_rate(text);
CREATE FUNCTION admin.last_home_rate(p_currency text, p_home text) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$ SELECT finance.written_rate(finance.rate(p_currency, p_home)) $$;
REVOKE ALL ON FUNCTION admin.home_rates(text), admin.last_home_rate(text, text) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION finance.convert_amount(p_amount numeric, p_from_ccy text, p_to_ccy text) RETURNS numeric
LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT p_amount * coalesce(finance.rate(p_from_ccy, p_to_ccy), 1)   -- no rate: as it is, rather than somebody's savings gone
$$;

-- ── 5. Whose money, when nobody says ────────────────────────────────────────
/** Fills an empty currency with the client's own. Arguments: the column to fill, the column that says whose row it is. */
CREATE FUNCTION finance.fill_home_currency() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF to_jsonb(NEW) ->> TG_ARGV[0] IS NULL THEN
    NEW := jsonb_populate_record(NEW, jsonb_build_object(TG_ARGV[0], finance.home_currency((to_jsonb(NEW) ->> TG_ARGV[1])::uuid)));
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION finance.fill_home_currency() FROM PUBLIC, anon, authenticated;
ALTER TABLE public.client_dossier ALTER COLUMN income_currency DROP DEFAULT;
ALTER TABLE public.client_financial_snapshot ALTER COLUMN currency DROP DEFAULT;
ALTER TABLE public.client_vault_property ALTER COLUMN valuation_currency DROP DEFAULT;
ALTER TABLE finance.accounts ALTER COLUMN currency DROP DEFAULT;
ALTER TABLE finance.net_worth_history ALTER COLUMN currency DROP DEFAULT;
ALTER TABLE public.requests ALTER COLUMN currency DROP DEFAULT;
CREATE TRIGGER a_home_currency BEFORE INSERT OR UPDATE ON public.client_dossier FOR EACH ROW EXECUTE FUNCTION finance.fill_home_currency('income_currency', 'client_id');
CREATE TRIGGER a_home_currency BEFORE INSERT ON public.client_financial_snapshot FOR EACH ROW EXECUTE FUNCTION finance.fill_home_currency('currency', 'client_id');
CREATE TRIGGER a_home_currency BEFORE INSERT ON public.client_vault_property FOR EACH ROW EXECUTE FUNCTION finance.fill_home_currency('valuation_currency', 'client_id');
CREATE TRIGGER a_home_currency BEFORE INSERT ON finance.accounts FOR EACH ROW EXECUTE FUNCTION finance.fill_home_currency('currency', 'user_id');
CREATE TRIGGER a_home_currency BEFORE INSERT ON finance.net_worth_history FOR EACH ROW EXECUTE FUNCTION finance.fill_home_currency('currency', 'user_id');
-- Also with triggers off: these columns take no empty value.
ALTER TABLE public.client_dossier ENABLE ALWAYS TRIGGER a_home_currency;
ALTER TABLE public.client_financial_snapshot ENABLE ALWAYS TRIGGER a_home_currency;
ALTER TABLE finance.accounts ENABLE ALWAYS TRIGGER a_home_currency;
ALTER TABLE finance.net_worth_history ENABLE ALWAYS TRIGGER a_home_currency;

/** Where a request is for: said, or the client's home. In that country's money when nobody says. */
CREATE OR REPLACE FUNCTION admin.request_country() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_home text; v_currency text; v_status text;
BEGIN
  SELECT c.home_market INTO v_home FROM public.clients c WHERE c.id = NEW.client_id;
  NEW.country := coalesce(NEW.country, v_home);
  IF NEW.country IS NULL THEN RAISE EXCEPTION 'Choose the country you want this in.' USING ERRCODE = '22023'; END IF;
  SELECT m.currency, m.status INTO v_currency, v_status FROM admin.market m WHERE m.country = NEW.country;
  IF v_status IS DISTINCT FROM 'live' THEN RAISE EXCEPTION 'Ficium is not open in this country yet.' USING ERRCODE = '22023'; END IF;
  -- Their pay and loans are in their home's money, and are compared with the request's.
  IF v_currency IS DISTINCT FROM (SELECT m.currency FROM admin.market m WHERE m.country = v_home) THEN
    RAISE EXCEPTION 'You can only ask for this in the country your account is in.' USING ERRCODE = '22023';
  END IF;
  NEW.currency := coalesce(NEW.currency, v_currency);
  RETURN NEW;
END $$;

/** The figures of people who ask together are added up. */
CREATE FUNCTION admin.guard_joint_home() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF finance.home_currency(NEW.client_id) IS DISTINCT FROM (SELECT finance.home_currency(r.client_id) FROM public.requests r WHERE r.id = NEW.request_id) THEN
    RAISE EXCEPTION 'You can only join a request in the country your account is in.' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION admin.guard_joint_home() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_joint_home BEFORE INSERT ON public.request_participant FOR EACH ROW EXECUTE FUNCTION admin.guard_joint_home();

-- ── 6. What the app asks ────────────────────────────────────────────────────
CREATE FUNCTION admin.market_card(m admin.market) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT jsonb_build_object('country', m.country, 'name', m.name, 'currency', m.currency, 'timezone', m.timezone, 'dialCode', m.dial_code,
    'mobileLengths', to_jsonb(m.mobile_lengths), 'mobileStarts', to_jsonb(m.mobile_starts), 'mobileExample', m.mobile_example, 'idName', m.id_name)
$$;
/** The countries somebody can sign up in. On a country's own site before it opens: that one, so it can be tried. */
CREATE FUNCTION public.open_countries() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(jsonb_agg(admin.market_card(m) ORDER BY (m.country = 'MU') DESC, m.name), '[]'::jsonb)
    FROM admin.market m WHERE m.status = 'live' OR (SELECT count(*) FROM admin.market) = 1
$$;
/** The signed-in client's own, open or not. */
CREATE FUNCTION public.my_home() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT admin.market_card(m) FROM public.clients c JOIN admin.market m ON m.country = c.home_market WHERE c.id = auth.uid()
$$;
/** For our server, when it writes to or reads for a client. */
CREATE FUNCTION public.client_home(p_client uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT admin.market_card(m) FROM public.clients c JOIN admin.market m ON m.country = c.home_market WHERE c.id = p_client
$$;

DROP FUNCTION public.product_catalog();
/** Without a country: the first one. One that has no catalogue gets an empty one, never somebody else's. */
CREATE FUNCTION public.product_catalog(p_country text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(c.doc, '{"version": 1, "products": [], "quiz": {}}'::jsonb) || jsonb_build_object('fx', admin.home_rates(m.currency), 'country', m.country, 'home', m.currency)
    FROM admin.market m LEFT JOIN admin.product_catalog c USING (country)
   WHERE m.country = coalesce(p_country, m.country) ORDER BY (m.country = 'MU') DESC, m.country LIMIT 1
$$;
REVOKE ALL ON FUNCTION admin.market_card(admin.market), public.open_countries(), public.my_home(), public.client_home(uuid), public.product_catalog(text) FROM PUBLIC, anon, authenticated;
-- By name: a new database gives service_role every new function, live does not.
REVOKE ALL ON FUNCTION public.open_countries(), public.my_home(), public.product_catalog(text) FROM service_role;
GRANT EXECUTE ON FUNCTION public.open_countries(), public.product_catalog(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.my_home() TO authenticated;
GRANT EXECUTE ON FUNCTION public.client_home(uuid) TO service_role;

-- ── 7. The functions that said MUR ──────────────────────────────────────────
CREATE FUNCTION integration.example_rate(p_product_type text, p_country text) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce((SELECT (p ->> 'exampleRatePct')::numeric FROM admin.product_catalog c, jsonb_array_elements(c.doc -> 'products') p
                    WHERE c.country = p_country AND p ->> 'productType' = p_product_type AND p ->> 'exampleRatePct' IS NOT NULL
                    ORDER BY (p ->> 'active')::boolean DESC LIMIT 1), 9) / 100
$$;
REVOKE ALL ON FUNCTION integration.example_rate(text, text) FROM PUBLIC, anon, authenticated;

DO $mig$
DECLARE e record; d text; n int;
BEGIN
  FOR e IN SELECT * FROM (VALUES
    ('admin.sync_apply(uuid,text,text,text,bigint,jsonb)', 1, 'AND p_aggregate_type = ''catalog'' AND p_aggregate_id = ''global''',
       'AND p_aggregate_type = ''catalog'' AND p_aggregate_id = coalesce(p_payload->>''country'', ''global'')'),
    ('admin.sync_apply(uuid,text,text,text,bigint,jsonb)', 1, 'OR (p_topic = ''catalog.published''',
       'OR (p_topic = ''market.changed'' AND p_aggregate_type = ''market'' AND p_aggregate_id = p_payload->>''country''
          AND (p_payload->>''version'')::bigint = p_version)
    OR (p_topic = ''catalog.published'''),
    ('admin.sync_apply(uuid,text,text,text,bigint,jsonb)', 1, 'WHEN ''catalog.published''      THEN',
       'WHEN ''market.changed''         THEN PERFORM admin._sync_market(p_payload);
      WHEN ''catalog.published''      THEN'),

    ('admin.check_request_catalog()', 1, 'DECLARE lo numeric;', 'DECLARE v_home text := (SELECT m.currency FROM admin.market m WHERE m.country = NEW.country); lo numeric;'),
    ('admin.check_request_catalog()', 2, 'admin.home_rates()', 'admin.home_rates(v_home)'),
    ('admin.check_request_catalog()', 3, 'NEW.currency = ''MUR''', 'NEW.currency = v_home'),
    ('admin.check_request_catalog()', 1, 'NEW.currency <> ''MUR''', 'NEW.currency <> v_home'),
    ('admin.check_request_catalog()', 1, 'RAISE EXCEPTION ''This request can only be in MUR.'' USING', 'RAISE EXCEPTION ''This request can only be in %.'', v_home USING'),
    ('admin.check_request_catalog()', 1, 'RAISE EXCEPTION ''You can only ask for this in MUR.'' USING', 'RAISE EXCEPTION ''You can only ask for this in %.'', v_home USING'),
    ('admin.check_request_catalog()', 1, 'coalesce(max(c.income_currency), ''MUR'')', 'coalesce(max(c.income_currency), v_home)'),
    ('admin.check_request_catalog()', 1, 'FROM admin.product_limits WHERE product_type = NEW.product_type;', 'FROM admin.product_limits WHERE country = NEW.country AND product_type = NEW.product_type;'),
    ('admin.check_request_catalog()', 1, 'FROM admin.product_limits WHERE product_type = NEW.product_type AND active;', 'FROM admin.product_limits WHERE country = NEW.country AND product_type = NEW.product_type AND active;'),
    ('admin.check_request_catalog()', 3, 'FROM admin.product_limits l WHERE l.product_type', 'FROM admin.product_limits l WHERE l.country = NEW.country AND l.product_type'),
    ('admin.check_request_catalog()', 1, '''The amount must be between MUR % and MUR %.'',
      to_char(lo, ''FM999,999,999,990''), to_char(hi,', '''The amount must be between % % and % %.'',
      v_home, to_char(lo, ''FM999,999,999,990''), v_home, to_char(hi,'),
    ('admin.check_request_catalog()', 1, 'format('' (%s %s is about MUR %s)'', NEW.currency,
        to_char(NEW.amount, ''FM999,999,999,990''),', 'format('' (%s %s is about %s %s)'', NEW.currency,
        to_char(NEW.amount, ''FM999,999,999,990''), v_home,'),

    ('integration.build_request_published(uuid)', 1, 'DECLARE row_ jsonb := integration.request_row(p_request_id);',
       'DECLARE row_ jsonb := integration.request_row(p_request_id); v_home text := (SELECT m.currency FROM admin.market m WHERE m.country = row_ ->> ''country'');'),
    ('integration.build_request_published(uuid)', 2, 'row_ ->> ''currency'' <> ''MUR''', 'row_ ->> ''currency'' <> v_home'),
    ('integration.build_request_published(uuid)', 1, 'to_jsonb(''MUR''::text)', 'to_jsonb(v_home)'),
    ('integration.request_row(uuid)', 1, 'integration.example_rate(r.product_type::text)', 'integration.example_rate(r.product_type::text, r.country)'),
    ('public.income_preview(text,numeric,integer)', 1, 'integration.example_rate(p_product_type)',
       'integration.example_rate(p_product_type, (SELECT c.home_market FROM public.clients c WHERE c.id = auth.uid()))'),
    ('integration.client_row(uuid)', 1, 'admin.last_home_rate(cd.income_currency)', 'admin.last_home_rate(cd.income_currency, finance.home_currency(p_client))'),
    ('integration.apply_chat_message_event(jsonb,text)', 1, '''About your request for MUR '' ||', '''About your request for '' || r.currency || '' '' ||'),
    ('integration.queue_alert_email()', 1, 'v_local timestamp := now() AT TIME ZONE ''Indian/Mauritius'';', 'v_zone text := finance.home_timezone(NEW.user_id);
  v_local timestamp := now() AT TIME ZONE v_zone;'),
    ('integration.queue_alert_email()', 2, 'AT TIME ZONE ''Indian/Mauritius''', 'AT TIME ZONE v_zone'),
    ('public.integration_portfolio_for(uuid)', 1, 'coalesce(b.payload ->> ''currency'', ''MUR'')', 'coalesce(b.payload ->> ''currency'', q.currency)'),

    ('public.consume_ai_quota(uuid,text,integer)', 1, 'AT TIME ZONE ''Indian/Mauritius''', 'AT TIME ZONE finance.home_timezone(p_client_id)'),
    ('public.my_income()', 1, 'coalesce(d.income_currency, ''MUR'')', 'coalesce(d.income_currency, finance.home_currency(me.id))'),
    ('public.save_my_income(text,numeric,numeric,jsonb,text)', 1, 'p_currency text DEFAULT ''MUR''::text', 'p_currency text DEFAULT NULL::text'),
    ('public.save_my_income(text,numeric,numeric,jsonb,text)', 1, 'v_home boolean := p_currency = ''MUR'';', 'v_own text := finance.home_currency(auth.uid()); v_home boolean;'),
    ('public.save_my_income(text,numeric,numeric,jsonb,text)', 1, 'IF p_work IS NULL OR', 'p_currency := coalesce(p_currency, v_own); v_home := p_currency = v_own;
  IF p_work IS NULL OR'),
    ('public.save_my_income(text,numeric,numeric,jsonb,text)', 1, 'NOT BETWEEN 1 AND 100000000 THEN', 'NOT BETWEEN 1 AND 100000000000 THEN'),
    ('public.save_my_income(text,numeric,numeric,jsonb,text)', 1, 'admin.last_home_rate(p_currency)', 'admin.last_home_rate(p_currency, v_own)'),
    ('public.trg_dossier_income_currency()', 1, 'DECLARE v numeric;', 'DECLARE v numeric; v_home text := finance.home_currency(NEW.client_id);'),
    ('public.trg_dossier_income_currency()', 1, 'IF NEW.income_currency = ''MUR'' THEN', 'IF NEW.income_currency = v_home THEN NEW.monthly_income := coalesce(NEW.monthly_income, NEW.income_amount);'),
    ('public.trg_dossier_income_currency()', 1, 'admin.last_home_rate(NEW.income_currency)', 'admin.last_home_rate(NEW.income_currency, v_home)'),
    ('public.trg_dossier_income_currency()', 1, 'NEW.income_currency := ''MUR''; NEW.income_amount := NULL;   -- somebody wrote rupees', 'NEW.income_currency := v_home; NEW.income_amount := NULL;   -- somebody wrote their home currency'),
    ('public.trg_dossier_income_currency()', 1, '''We have no exchange rate for %. Enter your pay in MUR.'', NEW.income_currency USING', '''We have no exchange rate for %. Enter your pay in %.'', NEW.income_currency, v_home USING'),
    ('public.trg_snapshot_derive()', 3, '''MUR''', 'finance.home_currency(NEW.client_id)'),
    ('public.trg_dossier_derive()', 1, '''income'',            coalesce(', '''unit'',              finance.score_unit(NEW.client_id),
    ''income'',            coalesce('),
    ('finance.get_accounts_summary(text)', 2, '''MUR''', 'finance.home_currency(auth.uid())'),
    ('finance.get_holdings_summary(text)', 2, '''MUR''', 'finance.home_currency(auth.uid())'),
    ('finance.recompute_snapshot(uuid)', 1, '''MUR''', 'finance.home_currency(p_user_id)'),
    ('public.set_reporting_currency(text)', 1, 'if p_currency not in (''MUR'',''USD'',''EUR'',''GBP'',''ZAR'') then', 'if p_currency is null or finance.rate(p_currency, finance.home_currency(auth.uid())) is null then'),
    ('public.handle_new_user()', 1, 'date_of_birth, gender, country
  ) VALUES', 'date_of_birth, gender, country, home_market
  ) VALUES'),
    ('public.handle_new_user()', 1, 'NULLIF(new.raw_user_meta_data->>''country'', '''')', 'NULLIF(new.raw_user_meta_data->>''country'', ''''),
    NULLIF(new.raw_user_meta_data->>''home_market'', '''')'),

    -- The scores: everything that is money is first told in "rupees of an ordinary salary of 50,000".
    ('public.compute_client_scores(jsonb)', 1, 'DECLARE
  inc    numeric := greatest(coalesce((p ->> ''income'')::numeric, 0), 0);', 'DECLARE
  u      numeric := coalesce(nullif((p ->> ''unit'')::numeric, 0), 1);
  inc    numeric := greatest(coalesce((p ->> ''income'')::numeric, 0), 0) / u;'),
    ('public.compute_client_scores(jsonb)', 1, '(p ->> ''net_worth'')::numeric, 0)', '(p ->> ''net_worth'')::numeric, 0) / u'),
    ('public.compute_client_scores(jsonb)', 1, '(p ->> ''total_assets'')::numeric, 0)', '(p ->> ''total_assets'')::numeric, 0) / u'),
    ('public.compute_client_scores(jsonb)', 1, 'greatest(coalesce((p ->> ''monthly_repayment'')::numeric, 0), 0)', 'greatest(coalesce((p ->> ''monthly_repayment'')::numeric, 0), 0) / u'),
    ('public.compute_client_scores(jsonb)', 1, '(p ->> ''annual_revenue'')::numeric, 0)', '(p ->> ''annual_revenue'')::numeric, 0) / u')
  ) v(fn, times, was, becomes) LOOP
    d := pg_get_functiondef(e.fn::regprocedure);
    n := (length(d) - length(replace(d, e.was, ''))) / length(e.was);
    IF n <> e.times THEN RAISE EXCEPTION 'not as expected (% times, not %): %: %', n, e.times, e.fn, e.was; END IF;
    EXECUTE replace(d, e.was, e.becomes);
  END LOOP;
END $mig$;

/** The scores for figures the signed-in client is still typing. */
CREATE FUNCTION public.preview_my_scores(p jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$ SELECT public.compute_client_scores(p || jsonb_build_object('unit', finance.score_unit(auth.uid()))) $$;
REVOKE ALL ON FUNCTION public.preview_my_scores(jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.preview_my_scores(jsonb) TO authenticated;

DROP FUNCTION integration.example_rate(text);

SELECT admin.migration_applied('20270107090000_home_currency');
COMMIT;
