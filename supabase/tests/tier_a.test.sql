-- The tier Ficium works out for banks: A can be reached, and nobody is worse off than before.
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/tier_a.test.sql      (changes nothing)
\set ON_ERROR_STOP 1
BEGIN;
CREATE FUNCTION pg_temp.tier(p_client jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT integration.phase1_from_row(jsonb_build_object('product_type', 'personal_loan', 'amount', 100000,
           'risk_score', public.compute_client_scores(p_client) -> 'risk_score')) ->> 'risk_tier' $$;
DO $$
DECLARE c record; got text;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('steady, 60,000 a month, no debt', '{"income": 60000, "employment_status": "employed"}', 'A'),
    ('repays a quarter of their pay', '{"income": 60000, "employment_status": "employed", "monthly_repayment": 15000}', 'A'),
    ('repays a third of it', '{"income": 60000, "employment_status": "employed", "monthly_repayment": 20000}', 'B'),
    ('earns 20,000', '{"income": 20000, "employment_status": "employed"}', 'B'),
    ('missed repayments', '{"income": 60000, "employment_status": "employed", "missed_repayments": true}', 'C'),
    ('went bankrupt', '{"income": 60000, "employment_status": "employed", "bankruptcy": true}', 'D')
  ) v(who, client, want) LOOP
    got := pg_temp.tier(c.client::jsonb);
    IF got IS DISTINCT FROM c.want THEN RAISE EXCEPTION '%: got %, want %', c.who, got, c.want; END IF;
  END LOOP;
END $$;
ROLLBACK;
\echo tier A: ok
