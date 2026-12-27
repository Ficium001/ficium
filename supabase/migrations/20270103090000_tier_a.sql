-- Let the best clients reach tier A.
--
-- The risk score starts at 30 and only goes up (public.compute_client_scores), but tier A asked for less than 20: nobody
-- could ever be in it, and every bank read B at best. A is now a score under 35: a steady job, an income of 30,000 or
-- more, repayments of at most a quarter of it, and nothing against them. B, C and D stay as they were, so nobody moves
-- down. Requests already sent keep the tier they were sent with.
BEGIN;
SET LOCAL lock_timeout = '10s';

DO $mig$
DECLARE
  fn constant text := 'integration.phase1_from_row(jsonb)';
  was constant text := 'WHEN rs < 20 THEN ''A''';
  d text := pg_get_functiondef(fn::regprocedure);
BEGIN
  IF (length(d) - length(replace(d, was, ''))) / length(was) <> 1 THEN RAISE EXCEPTION 'not as expected: %', fn; END IF;
  EXECUTE replace(d, was, 'WHEN rs < 35 THEN ''A''');
END $mig$;

SELECT admin.migration_applied('20270103090000_tier_a');
COMMIT;
