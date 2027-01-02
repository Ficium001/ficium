-- Market rates: bank quotes first, then the day's market rate, and no wild figure used before it is confirmed.
-- Changes nothing (rolled back). Run it on a database built from supabase/, never needed on live:
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/market_rates.test.sql
\set ON_ERROR_STOP 1
BEGIN;
CREATE FUNCTION pg_temp.is(what text, got anyelement, want anyelement) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF; END $$;
CREATE FUNCTION pg_temp.try(q text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE q; RETURN 'ok'; EXCEPTION WHEN invalid_parameter_value OR check_violation OR insufficient_privilege THEN RETURN SQLERRM; END $$;
DELETE FROM public.market_fx_rates WHERE true;
DELETE FROM finance.market_rate WHERE true;
INSERT INTO public.market_fx_rates (currency_code, currency_pair, bank_name, buy_rate, sell_rate, fetched_at) VALUES
  ('USD', 'USD/MUR', 'A', 45, 47, now()), ('EUR', 'EUR/MUR', 'A', 49, 51, now() - interval '30 days');

SELECT pg_temp.is('nothing yet', admin.home_rates('KES'), '{}'::jsonb);
SELECT pg_temp.is('first day', public.save_market_rates('{"USD": 1, "MUR": 48, "KES": 120, "EUR": 0.8, "GBP": 0.75, "XOF": 600}', now() - interval '3 days'), '{}'::text[]);

-- ── what a bank quoted comes first; the market rate is for the rest
SELECT pg_temp.is('quoted', finance.rate('USD', 'MUR'), 46::numeric);
SELECT pg_temp.is('not quoted', finance.rate('USD', 'KES'), 120::numeric);
SELECT pg_temp.is('neither is a dollar', round(finance.rate('EUR', 'KES'), 6), 150.000000);
SELECT pg_temp.is('the other way', round(finance.rate('KES', 'EUR') * 150, 6), 1.000000);
SELECT pg_temp.is('an old quote gives way', finance.rate('EUR', 'MUR', interval '7 days'), 60::numeric);
SELECT pg_temp.is('unknown', finance.rate('KES', 'ZZZ'), NULL::numeric);
SELECT pg_temp.is('Kenya', admin.home_rates('KES'), '{"USD": 120.0000, "EUR": 150.0000, "GBP": 160.0000}'::jsonb);
SELECT pg_temp.is('Mauritius', admin.home_rates('MUR'), '{"USD": 46.0000, "EUR": 60.0000, "GBP": 64.0000}'::jsonb);

-- ── a jump waits for another day
SELECT pg_temp.is('doubt', public.save_market_rates('{"USD": 1, "MUR": 48.5, "KES": 12, "EUR": 0.81}', now() - interval '2 days'), '{KES}'::text[]);
SELECT pg_temp.is('the last good one stays', finance.rate('USD', 'KES'), 120::numeric);
SELECT pg_temp.is('the others move', (SELECT per_usd FROM finance.market_rate WHERE currency = 'MUR'), 48.5);
SELECT pg_temp.is('the same file again', public.save_market_rates('{"USD": 1, "KES": 12}', now() - interval '2 days'), '{KES}'::text[]);
SELECT pg_temp.is('confirms nothing', finance.rate('USD', 'KES'), 120::numeric);
SELECT pg_temp.is('back to normal', public.save_market_rates('{"USD": 1, "KES": 121, "XOF": 900}', now() - interval '1 day'), '{XOF}'::text[]);
SELECT pg_temp.is('used at once', finance.rate('USD', 'KES'), 121::numeric);
SELECT pg_temp.is('a real fall, confirmed', public.save_market_rates('{"USD": 1, "XOF": 920}', now()), '{}'::text[]);
SELECT pg_temp.is('is used', finance.rate('USD', 'XOF'), 920::numeric);

-- ── too old for a limit
UPDATE finance.market_rate SET quoted_at = now() - interval '8 days' WHERE currency = 'KES';
SELECT pg_temp.is('not for a limit', admin.home_rates('KES'), '{}'::jsonb);
SELECT pg_temp.is('still for an income', admin.last_home_rate('USD', 'KES'), 121.0000);

-- ── refused, and by whom
SELECT pg_temp.is('not for a dollar', pg_temp.try($q$SELECT public.save_market_rates('{"USD": 2, "KES": 120}', now())$q$), 'rates must be for one dollar');
SELECT pg_temp.is('old', left(pg_temp.try($q$SELECT public.save_market_rates('{"USD": 1}', now() - interval '6 days')$q$), 8), 'rates of');
SELECT pg_temp.is('zero', left(pg_temp.try($q$SELECT public.save_market_rates('{"USD": 1, "AAA": 0}', now())$q$), 7), 'new row');
SET LOCAL ROLE authenticated;
SELECT pg_temp.is('a client can''t set them', left(pg_temp.try($q$SELECT public.save_market_rates('{"USD": 1}', now())$q$), 17), 'permission denied');
SELECT pg_temp.is('nor read the table', left(pg_temp.try($q$SELECT 1 FROM finance.market_rate$q$), 17), 'permission denied');
RESET ROLE;
SELECT 'market rates: all passed' AS result;
ROLLBACK;
