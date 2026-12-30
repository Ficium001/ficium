-- Common questions: from the admin site to the app, and how often they are used.
-- Changes nothing (rolled back). Run it on a database built from supabase/, never needed on live:
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/faqs.test.sql
\set ON_ERROR_STOP 1
BEGIN;
CREATE FUNCTION pg_temp.is(what text, got anyelement, want anyelement) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF; END $$;
CREATE FUNCTION pg_temp.send(p_country text, p_version int, p_items jsonb, p_id text DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS $$
BEGIN RETURN admin.sync_apply(gen_random_uuid(), 'faq.published', 'faq', coalesce(p_id, p_country), p_version, jsonb_build_object('country', p_country, 'version', p_version, 'items', p_items));
EXCEPTION WHEN invalid_parameter_value THEN RETURN 'refused: ' || SQLERRM; END $$;
CREATE TEMP TABLE i ON COMMIT DROP AS SELECT jsonb_build_object('id', gen_random_uuid(), 'topic', 'Borrowing', 'question', 'Question ' || n || '?', 'answer', 'A ready answer') AS x FROM generate_series(1, 3) n;

SELECT pg_temp.is('nothing yet', public.faqs(), '[]'::jsonb);
SELECT pg_temp.is('arrives', pg_temp.send('MU', 2, (SELECT jsonb_agg(x) FROM i)), 'applied');
SELECT pg_temp.is('in order', (SELECT string_agg(q ->> 'question', ' ') FROM jsonb_array_elements(public.faqs('MU')) q), 'Question 1? Question 2? Question 3?');
SELECT pg_temp.is('an older list', pg_temp.send('MU', 1, '[]'), 'stale');
SELECT pg_temp.is('another country has its own', public.faqs('KE'), '[]'::jsonb);
SELECT pg_temp.is('for one country, about another', left(pg_temp.send('MU', 3, '[]', 'KE'), 22), 'refused: unknown topic');
SELECT pg_temp.is('without an answer', pg_temp.send('MU', 3, '[{"id": "7b1d9f5e-0000-4000-8000-000000000001", "topic": "T", "question": "Why so?"}]'), 'refused: invalid list of questions');
SELECT pg_temp.is('still there', jsonb_array_length(public.faqs()), 3);

SELECT public.count_faq((x ->> 'id')::uuid, false) FROM i;
SELECT pg_temp.is('signed out: not counted', public.admin_faq_stats(), '{}'::jsonb);
SELECT set_config('request.jwt.claims', jsonb_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
SELECT public.count_faq((x ->> 'id')::uuid, asked) FROM i, unnest(ARRAY[false, false, true]) asked;
SELECT public.count_faq(gen_random_uuid(), false);
SELECT pg_temp.is('counted', public.admin_faq_stats(), (SELECT jsonb_object_agg(x ->> 'id', '{"opened": 2, "asked": 1}'::jsonb) FROM i));
UPDATE admin.faq_use SET day = day - 30 WHERE true;
SELECT pg_temp.is('30 days', public.admin_faq_stats(), '{}'::jsonb);
SELECT pg_temp.is('who may', concat_ws(',', has_function_privilege('anon', 'public.faqs(text)', 'EXECUTE'), has_function_privilege('anon', 'public.count_faq(uuid,boolean)', 'EXECUTE'),
  has_function_privilege('authenticated', 'public.admin_faq_stats()', 'EXECUTE'), has_table_privilege('authenticated', 'admin.faq_use', 'SELECT')), 't,f,f,f');
ROLLBACK;
