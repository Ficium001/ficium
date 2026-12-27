-- The net worth band banks get.
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/wealth_bands.test.sql      (changes nothing)
\set ON_ERROR_STOP 1
DO $$
DECLARE c record; got text;
BEGIN
  FOR c IN SELECT * FROM (VALUES (-1, 'negative'), (400000, '< 500k'), (999999, '500k-1M'), (4999999, '1M-5M'), (5000000, '5M-10M'),
                                 (10000000, '10M-25M'), (49999999, '25M-50M'), (50000000, '> 50M')) v(worth, want) LOOP
    got := integration.phase1_from_row(jsonb_build_object('product_type', 'personal_loan', 'amount', 100000, 'total_net_worth', c.worth)) ->> 'net_worth_band';
    IF got IS DISTINCT FROM c.want THEN RAISE EXCEPTION '%: got %, want %', c.worth, got, c.want; END IF;
  END LOOP;
END $$;
\echo wealth bands: ok
