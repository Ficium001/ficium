-- Where a net worth range starts is each bank's decision.
--
-- The app cut net worth into ranges that were the same for every bank. It now sends the figure to Ficium's bank side, which
-- takes it out of the request, lets no bank read it, and shows each bank one of its own ranges (ficium-portal-api db/142,
-- contract 1.18.0). The client reads "a range, never the figure" under "What banks see".
-- Run it after ficium-portal-api has db/142 and is deployed: before that, banks would see no net worth at all.
BEGIN;
SET LOCAL lock_timeout = '10s';

DO $mig$
DECLARE
  fn constant text := 'integration.phase1_from_row(jsonb)';
  was constant text := '''net_worth_band'', to_jsonb(band),';
  d text := pg_get_functiondef(fn::regprocedure);
  cut text := substring(d FROM '  band := CASE WHEN networth IS NULL.*?END;\n');
BEGIN
  IF cut IS NULL OR (length(d) - length(replace(d, was, ''))) / length(was) <> 1 THEN RAISE EXCEPTION 'not as expected: %', fn; END IF;
  EXECUTE replace(replace(replace(d, cut, ''), was, '''net_worth'', to_jsonb(round(networth::numeric)),'), '  band text; ', '  ');
END $mig$;

SELECT admin.migration_applied('20270104090000_net_worth_for_each_bank');
COMMIT;
