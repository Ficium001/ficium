-- 20270116090000_market_rates.sql — exchange rates for any country (KJ, 2 Jan 2027).
--
-- The only rates we had are what banks in Mauritius quote against the rupee. Somebody in Kenya could use shillings and
-- nothing else. Now a market rate for each currency against the dollar arrives once a day, and any two currencies can be
-- converted through it. What banks really quoted still comes first, so Mauritius keeps its figures; if those quotes are
-- older than a week, the market rate steps in where a product used to lose its other currencies.
--
--  * Our own API fetches them (api/_lib/handlers/market-rates.ts), on the main site and on a country's own site. Nothing
--    about a client is sent.
--  * A rate more than 20% away from the last one is not used until a later day's figures say the same: one bad file must
--    not move somebody's limits.
BEGIN;

CREATE TABLE finance.market_rate (
  currency  text PRIMARY KEY CHECK (currency ~ '^[A-Z]{3}$'),
  per_usd   numeric NOT NULL CHECK (per_usd > 0),          -- how much of it one dollar buys
  quoted_at timestamptz NOT NULL,
  doubt     numeric CHECK (doubt > 0),                     -- a figure too far from the last one, until another day confirms it
  doubt_at  timestamptz,
  CHECK ((doubt IS NULL) = (doubt_at IS NULL))
);
COMMENT ON TABLE finance.market_rate IS 'Daily market rate of each currency against the dollar. Used where no bank quote covers a pair. Source: ExchangeRate-API, which asks for a link where its rates show.';
ALTER TABLE finance.market_rate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON finance.market_rate FROM PUBLIC, anon, authenticated, service_role;

/** Takes one day's rates, {"KES": 129.1, ...} for one dollar. Returns the currencies whose figure is in doubt. */
CREATE FUNCTION public.save_market_rates(p_rates jsonb, p_quoted_at timestamptz) RETURNS text[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF jsonb_typeof(p_rates) IS DISTINCT FROM 'object' OR (p_rates ->> 'USD')::numeric IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'rates must be for one dollar' USING ERRCODE = '22023';
  END IF;
  IF p_quoted_at IS NULL OR p_quoted_at > now() + interval '1 hour' OR p_quoted_at < now() - interval '5 days' THEN
    RAISE EXCEPTION 'rates of % are not today''s', p_quoted_at USING ERRCODE = '22023';
  END IF;
  INSERT INTO finance.market_rate AS r (currency, per_usd, quoted_at)
  SELECT k, v::numeric, p_quoted_at FROM jsonb_each_text(p_rates) e(k, v)
  ON CONFLICT (currency) DO UPDATE SET
    per_usd   = CASE WHEN abs(EXCLUDED.per_usd / r.per_usd - 1) <= 0.2 OR abs(EXCLUDED.per_usd / r.doubt - 1) <= 0.2 THEN EXCLUDED.per_usd ELSE r.per_usd END,
    quoted_at = CASE WHEN abs(EXCLUDED.per_usd / r.per_usd - 1) <= 0.2 OR abs(EXCLUDED.per_usd / r.doubt - 1) <= 0.2 THEN EXCLUDED.quoted_at ELSE r.quoted_at END,
    doubt     = CASE WHEN abs(EXCLUDED.per_usd / r.per_usd - 1) <= 0.2 OR abs(EXCLUDED.per_usd / r.doubt - 1) <= 0.2 THEN NULL ELSE EXCLUDED.per_usd END,
    doubt_at  = CASE WHEN abs(EXCLUDED.per_usd / r.per_usd - 1) <= 0.2 OR abs(EXCLUDED.per_usd / r.doubt - 1) <= 0.2 THEN NULL ELSE EXCLUDED.quoted_at END
  WHERE EXCLUDED.quoted_at > greatest(r.quoted_at, r.doubt_at);   -- the same file twice confirms nothing
  RETURN coalesce((SELECT array_agg(currency ORDER BY currency) FROM finance.market_rate WHERE doubt IS NOT NULL), '{}');
END $$;
REVOKE ALL ON FUNCTION public.save_market_rates(jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_market_rates(jsonb, timestamptz) TO service_role;

/** What one p_from is worth in p_to: as banks quoted it last, or else at the market rate; nothing older than p_within. Null: we don't know. */
CREATE OR REPLACE FUNCTION finance.rate(p_from text, p_to text, p_within interval DEFAULT NULL) RETURNS numeric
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
    (SELECT x.r * y.r FROM leg x JOIN leg y ON y.a = x.b WHERE x.a = p_from AND y.b = p_to ORDER BY x.b LIMIT 1),
    (SELECT t.per_usd / f.per_usd FROM finance.market_rate f, finance.market_rate t
      WHERE f.currency = p_from AND t.currency = p_to AND (p_within IS NULL OR least(f.quoted_at, t.quoted_at) > now() - p_within))) END
$$;

/** What other currencies are worth in this one: those an app admin can put on a product, and any a bank quotes. */
CREATE OR REPLACE FUNCTION admin.home_rates(p_home text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(jsonb_object_agg(x.code, x.rate) FILTER (WHERE x.rate IS NOT NULL), '{}'::jsonb) FROM (
    SELECT c.code, finance.written_rate(finance.rate(c.code, p_home, interval '7 days')) AS rate
      FROM (SELECT unnest(ARRAY['USD', 'EUR', 'GBP', 'ZAR']) AS code UNION SELECT currency_code FROM public.market_fx_rates
            UNION SELECT split_part(currency_pair, '/', 2) FROM public.market_fx_rates WHERE currency_code = p_home) c
     WHERE c.code <> p_home AND c.code ~ '^[A-Z]{3}$') x
$$;

/** Asks our API for today's rates, every hour until they are in. */
CREATE FUNCTION integration.trigger_market_rates() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'pg_catalog', 'integration' AS $$
DECLARE v_url text; v_secret text;
BEGIN
  IF EXISTS (SELECT 1 FROM finance.market_rate WHERE currency = 'USD' AND quoted_at > now() - interval '24 hours') THEN RETURN; END IF;
  SELECT decrypted_secret INTO v_url    FROM vault.decrypted_secrets WHERE name = 'integration_dispatch_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'app_service_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN RAISE WARNING 'market rates: address or secret missing; nothing fetched'; RETURN; END IF;
  PERFORM net.http_post(
    url     := regexp_replace(v_url, '\?.*$', ''),
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-Service-Secret', v_secret) || integration.cf_access_headers(),
    body    := '{"action": "market-rates"}'::jsonb,
    timeout_milliseconds := 30000);
END $$;
REVOKE ALL ON FUNCTION integration.trigger_market_rates() FROM PUBLIC, anon, authenticated;
SELECT cron.schedule('market-rates', '35 * * * *', 'SELECT integration.trigger_market_rates()');

SELECT admin.migration_applied('20270116090000_market_rates');
COMMIT;
