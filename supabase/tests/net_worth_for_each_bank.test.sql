-- What the bank side gets about net worth: the figure, and no range of our own.
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/net_worth_for_each_bank.test.sql      (changes nothing)
\set ON_ERROR_STOP 1
DO $$
DECLARE c record; got jsonb;
BEGIN
  FOR c IN SELECT * FROM (VALUES (-250000.4, -250000), (499999, 499999), (27654321.5, 27654322), (0, NULL), (NULL, NULL)) v(worth, want) LOOP
    got := integration.phase1_from_row(jsonb_build_object('product_type', 'personal_loan', 'amount', 100000, 'total_net_worth', c.worth));
    IF (got ->> 'net_worth')::numeric IS DISTINCT FROM c.want OR got ? 'net_worth_band' THEN RAISE EXCEPTION '%: got %', c.worth, got; END IF;
  END LOOP;
END $$;
\echo net worth for each bank: ok
