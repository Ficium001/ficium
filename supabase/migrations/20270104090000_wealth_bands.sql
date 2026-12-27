-- Tell banks more about a net worth above 5 million.
--
-- Everything above 5 million was one band, so a bank with a private banking section could not tell its clients apart. It is
-- four bands now: 5M-10M, 10M-25M, 25M-50M, > 50M. Still a band, never the figure, and the client reads the same one
-- under "What banks see". The bank side knows them from ficium-portal-api db/141. Requests already sent keep "> 5M".
BEGIN;
SET LOCAL lock_timeout = '10s';

DO $mig$
DECLARE
  fn constant text := 'integration.phase1_from_row(jsonb)';
  was constant text := 'WHEN networth < 5000000 THEN ''1M-5M'' ELSE ''> 5M'' END;';
  d text := pg_get_functiondef(fn::regprocedure);
BEGIN
  IF (length(d) - length(replace(d, was, ''))) / length(was) <> 1 THEN RAISE EXCEPTION 'not as expected: %', fn; END IF;
  EXECUTE replace(d, was, 'WHEN networth < 5000000 THEN ''1M-5M'' WHEN networth < 10000000 THEN ''5M-10M''
               WHEN networth < 25000000 THEN ''10M-25M'' WHEN networth < 50000000 THEN ''25M-50M'' ELSE ''> 50M'' END;');
END $mig$;

SELECT admin.migration_applied('20270104090000_wealth_bands');
COMMIT;
