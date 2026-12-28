-- A request says which country it is for.
--
-- Banks were sent requests without a country and guessed it from the currency, which cannot tell Senegal from Côte
-- d'Ivoire (contract 1.19). And every request went to every bank's own API, wherever that bank is.
--
--  * admin.market: the countries a client can ask in. Mauritius alone for now: limits, rates and scores are still in
--    rupees, so a country with another currency can't be added before those are its own (the CHECK says so).
--  * requests.country: where the product is wanted, not always where the client lives. Not said: the client's own
--    country when it is open, else the one that is. A country that isn't open is refused.
--  * Banks get it. A bank's own API gets the requests of its country only; one without a country gets all, as today.
--
-- compat: only adds. An app that sends no country posts as before. Deploy the bank side (ficium-portal-api, db/146) first.
BEGIN;

CREATE TABLE admin.market (
  country  text PRIMARY KEY CHECK (country ~ '^[A-Z]{2}$'),
  name     text NOT NULL UNIQUE,
  currency text NOT NULL CHECK (currency = 'MUR')
);
COMMENT ON TABLE admin.market IS 'Countries a client can ask in. name is how clients.country says it.';
INSERT INTO admin.market (country, name, currency) VALUES ('MU', 'Mauritius', 'MUR');
ALTER TABLE admin.market ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON admin.market FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.requests ADD COLUMN country text NOT NULL DEFAULT 'MU' REFERENCES admin.market(country);
ALTER TABLE public.requests ALTER COLUMN country DROP DEFAULT;
CREATE INDEX requests_country_idx ON public.requests (country);
COMMENT ON COLUMN public.requests.country IS 'Country the product is wanted in. Only its banks get the request.';

CREATE FUNCTION admin.request_country() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF NEW.country IS NULL THEN
    SELECT m.country INTO NEW.country FROM admin.market m JOIN public.clients c ON c.country IN (m.country, m.name) WHERE c.id = NEW.client_id;
    IF NEW.country IS NULL AND (SELECT count(*) FROM admin.market) = 1 THEN SELECT m.country INTO NEW.country FROM admin.market m; END IF;
    IF NEW.country IS NULL THEN RAISE EXCEPTION 'Choose the country you want this in.' USING ERRCODE = '22023'; END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM admin.market m WHERE m.country = NEW.country) THEN
    RAISE EXCEPTION 'Ficium is not open in this country yet.' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION admin.request_country() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER a_request_country BEFORE INSERT ON public.requests FOR EACH ROW EXECUTE FUNCTION admin.request_country();
ALTER TABLE public.requests ENABLE ALWAYS TRIGGER a_request_country;   -- also for rows written with triggers off: none may lack a country

-- ── A bank's own API gets its country's requests ────────────────────────────
ALTER TABLE integration.bank_api ADD COLUMN country text CHECK (country ~ '^[A-Z]{2}$');
COMMENT ON COLUMN integration.bank_api.country IS 'The country whose requests it gets. Null: all of them (the shared API sorts them itself).';

DROP FUNCTION public.integration_add_bank_api(text);
CREATE FUNCTION public.integration_add_bank_api(p_bank text, p_country text DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE n integer;
BEGIN
  IF EXISTS (SELECT 1 FROM integration.bank_api b WHERE b.name = p_bank AND b.country IS NOT DISTINCT FROM p_country) THEN RETURN 0; END IF;
  PERFORM 1 FROM integration.bank_api FOR UPDATE;             -- waits for the events being written now
  INSERT INTO integration.bank_api AS b (name, country) VALUES (p_bank, p_country)
  ON CONFLICT (name) DO UPDATE SET country = EXCLUDED.country WHERE b.country IS DISTINCT FROM EXCLUDED.country;
  IF NOT FOUND THEN RETURN 0; END IF;
  INSERT INTO integration.delivery (event_id, bank, aggregate_id, sequence)
  SELECT o.id, p_bank, o.aggregate_id, o.sequence
    FROM public.requests r
    JOIN LATERAL (SELECT max(x.sequence) AS seq FROM integration.outbox x WHERE x.aggregate_id = r.id::text AND x.type = 'request.published') p ON true
    JOIN integration.outbox o ON o.aggregate_id = r.id::text AND o.sequence >= p.seq AND o.type IN ('request.published', 'request.status_changed')
   WHERE r.status = 'open' AND r.decision_deadline > now() AND (p_country IS NULL OR r.country = p_country)
  ON CONFLICT DO NOTHING;                                     -- a country set later: some were sent already
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM integration.sum_up(d.event_id) FROM integration.delivery d WHERE d.bank = p_bank;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.integration_add_bank_api(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.integration_add_bank_api(text, text) TO service_role;

DO $mig$
DECLARE
  e record; d text;
BEGIN
  FOR e IN SELECT * FROM (VALUES
    ('integration.receivers(text,text,jsonb)', 'RETURN QUERY SELECT b.name FROM integration.bank_api b;',
     'RETURN QUERY SELECT b.name FROM integration.bank_api b
                  WHERE p_type <> ''request.published'' OR b.country IS NULL OR b.country = p_data ->> ''country'';'),
    ('integration.request_row(uuid)', 'r.product_type::text AS product_type, r.amount, r.currency,', 'r.product_type::text AS product_type, r.country, r.amount, r.currency,'),
    ('integration.build_request_published(uuid)', '''currency'', row_ -> ''currency'',', '''country'', row_ -> ''country'', ''currency'', row_ -> ''currency'','),
    ('public.relist_request(uuid,uuid)', 'INSERT INTO public.requests (client_id, product_type, currency, amount,', 'INSERT INTO public.requests (client_id, product_type, country, currency, amount,'),
    ('public.relist_request(uuid,uuid)', 'VALUES (r.client_id, r.product_type, r.currency, r.amount,', 'VALUES (r.client_id, r.product_type, r.country, r.currency, r.amount,')
  ) v(fn, was, becomes) LOOP
    d := pg_get_functiondef(e.fn::regprocedure);
    IF (length(d) - length(replace(d, e.was, ''))) / length(e.was) <> 1 THEN RAISE EXCEPTION 'not as expected: %: %', e.fn, e.was; END IF;
    EXECUTE replace(d, e.was, e.becomes);
  END LOOP;
END $mig$;

SELECT admin.migration_applied('20270105090000_request_country');
COMMIT;
