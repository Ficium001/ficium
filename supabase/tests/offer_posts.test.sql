-- What Ficium posts on the Offers tab: from the admin site to the app, the days each is shown, and what comes of it.
-- Changes nothing (rolled back). Run it on a database built from supabase/, never needed on live:
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/offer_posts.test.sql
\set ON_ERROR_STOP 1
BEGIN;
SELECT vault.create_secret(md5(random()::text), 'borrower_anon_key') WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'borrower_anon_key');
CREATE FUNCTION pg_temp.is(what text, got anyelement, want anyelement) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF; END $$;
CREATE FUNCTION pg_temp.send(p_version int, p_posts jsonb, p_country text DEFAULT 'MU', p_id text DEFAULT NULL,
  p_categories jsonb DEFAULT '[{"code": "home", "label": "Home"}, {"code": "savings", "label": "Savings"}, {"code": "vehicle", "label": "Vehicle"}]') RETURNS text LANGUAGE plpgsql AS $$
BEGIN RETURN admin.sync_apply(gen_random_uuid(), 'offers.published', 'offers', coalesce(p_id, p_country), p_version,
  jsonb_build_object('country', p_country, 'version', p_version, 'categories', p_categories, 'posts', p_posts));
EXCEPTION WHEN invalid_parameter_value THEN RETURN 'refused: ' || SQLERRM; END $$;
CREATE FUNCTION pg_temp.a_post(n int, p_from interval, p_until interval, p_more jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('id', '00000000-0000-4000-8000-00000000000' || n, 'category', 'vehicle', 'product', 'leasing', 'title', 'Post ' || n,
    'text', 'What it is, in a line or two.', 'from', now() + p_from, 'until', now() + p_until) || p_more $$;
CREATE FUNCTION pg_temp.shown(p_country text DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws(' | ', (SELECT string_agg(c ->> 'label', ', ') FROM jsonb_array_elements(d -> 'categories') c), (SELECT string_agg(x ->> 'title', ', ') FROM jsonb_array_elements(d -> 'posts') x))
    FROM public.offer_posts(p_country) d $$;
CREATE TEMP TABLE posts ON COMMIT DROP AS SELECT jsonb_build_array(
  pg_temp.a_post(1, '-2 days', '5 days'), pg_temp.a_post(2, '-1 day', '6 days', '{"category": "home", "product": "mortgage"}'),
  pg_temp.a_post(3, '1 hour', '7 days', '{"category": "savings", "product": "fixed_deposit"}'), pg_temp.a_post(4, '-9 days', '-1 hour')) AS p;

-- To the app.
SELECT pg_temp.is('nothing yet', public.offer_posts(), '{"posts": [], "categories": []}'::jsonb);
SELECT pg_temp.is('arrives', pg_temp.send(2, p), 'applied') FROM posts;
SELECT pg_temp.is('started and not over, newest first, and the categories in use in their order', pg_temp.shown(), 'Home, Vehicle | Post 2, Post 1');
SELECT pg_temp.is('an older list', pg_temp.send(1, '[]'), 'stale');
SELECT pg_temp.is('another country has its own', pg_temp.shown('KE'), '');
SELECT pg_temp.is('for one country, about another', left(pg_temp.send(3, '[]', 'MU', 'KE'), 22), 'refused: unknown topic');
SELECT pg_temp.is('refused: ' || what, pg_temp.send(3, jsonb_build_array(pg_temp.a_post(1, '-1 day', '1 day', bad))), 'refused: invalid list of posts') FROM (VALUES
  ('a category that isn''t there', '{"category": "boats"}'::jsonb), ('no title', '{"title": ""}'), ('a long one', jsonb_build_object('title', repeat('x', 61))),
  ('no text', '{"text": "Short"}'), ('no end', '{"until": null}'), ('over before it starts', '{"until": "2020-01-01T00:00:00Z"}'), ('an id that isn''t one', '{"id": "7"}'),
  ('a product that isn''t one', '{"product": "Leasing!"}')) b(what, bad);
SELECT pg_temp.is('a category without a name', pg_temp.send(3, '[]', p_categories => '[{"code": "home"}]'), 'refused: invalid list of categories');
SELECT pg_temp.is('still there', pg_temp.shown(), 'Home, Vehicle | Post 2, Post 1');

-- What happened: totals, by somebody signed in, while it is shown.
CREATE FUNCTION pg_temp.id(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('00000000-0000-4000-8000-00000000000' || n)::uuid $$;
CREATE FUNCTION pg_temp.happens(what text, VARIADIC n int[]) RETURNS void LANGUAGE sql AS $$
  SELECT public.count_offer_posts((SELECT jsonb_agg(jsonb_build_object('post', pg_temp.id(x), 'what', what, 'first', o = 1) ORDER BY o) FROM unnest(n) WITH ORDINALITY u(x, o))) $$;
CREATE FUNCTION pg_temp.of(n int, VARIADIC keys text[]) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(coalesce(public.admin_offer_post_stats() -> 'posts' -> pg_temp.id(n)::text ->> k, '-'), ' ' ORDER BY o) FROM unnest(keys) WITH ORDINALITY u(k, o) $$;
SELECT pg_temp.happens('opened', 1);
SELECT pg_temp.is('signed out: not counted', public.admin_offer_post_stats(), '{"posts": {}, "days": null}'::jsonb);
CREATE TEMP TABLE t ON COMMIT DROP AS SELECT gen_random_uuid() AS me;
GRANT SELECT ON t TO authenticated;
SELECT set_config('request.jwt.claims', jsonb_build_object('sub', me, 'role', 'authenticated')::text, true) FROM t;
SELECT pg_temp.happens('viewed', 1, 1, 1, 2), pg_temp.happens('opened', 1, 1, 2, 3, 4, 9), pg_temp.happens('shared', 1), pg_temp.happens('played', 1, 1), pg_temp.happens('finished', 1), pg_temp.happens('bought', 1);
SELECT pg_temp.is('counted: seen, the first time on a phone, opened, shared, played, to the end', pg_temp.of(1, 'viewed', 'people', 'opened', 'shared', 'played', 'finished'), '3 1 2 1 2 1');
SELECT pg_temp.is('the other one', pg_temp.of(2, 'viewed', 'people', 'opened'), '1 0 1');
SELECT pg_temp.is('not started, over, or unknown: not counted', concat(pg_temp.of(3, 'opened'), pg_temp.of(4, 'opened'), pg_temp.of(9, 'opened')), '---');
SELECT pg_temp.happens('viewed', 2) FROM generate_series(1, 40);
SELECT pg_temp.is('adds up over its slots', pg_temp.of(2, 'viewed', 'people'), '41 40');
DO $$ BEGIN
  PERFORM public.count_offer_posts((SELECT jsonb_agg('{}'::jsonb) FROM generate_series(1, 101)));
  RAISE EXCEPTION 'too many at once went through';
EXCEPTION WHEN invalid_parameter_value THEN NULL; END $$;

-- Asked for: by the client's own session, as the app does it.
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, email) SELECT me, 'me@posts.test' FROM t;
INSERT INTO public.clients (id, email, full_name, kyc_status) SELECT me, 'me@posts.test', 'Asha Test', 'verified'::public.kyc_status FROM t;
SET LOCAL session_replication_role = origin;
INSERT INTO public.client_dossier (client_id, employment_status, monthly_income, income_amount, income_currency, income_confirmed_at) SELECT me, 'employed', 85000, 85000, 'MUR', now() FROM t
  ON CONFLICT (client_id) DO UPDATE SET employment_status = 'employed', monthly_income = 85000, income_amount = 85000, income_currency = 'MUR', income_confirmed_at = now();
CREATE TEMP TABLE req (n int, id uuid, post_id uuid) ON COMMIT DROP;
GRANT ALL ON req TO authenticated;
SET LOCAL ROLE authenticated;
WITH x AS (INSERT INTO public.requests (client_id, product_type, amount, purpose, preferred_term_months, decision_deadline, status, anonymized_brief, post_id)
  SELECT me, 'leasing', 500000 + n, 'Purpose: car', 60, now() + interval '7 days', 'open', 'x', ('00000000-0000-4000-8000-00000000000' || p)::uuid
    FROM t, (VALUES (1, 1), (2, 1), (3, 4), (4, 9)) v(n, p) RETURNING amount, id, post_id)
INSERT INTO req SELECT amount - 500000, id, post_id FROM x;
RESET ROLE;
SELECT pg_temp.is('kept, also for one that has just ended; one we don''t know is dropped and the request goes on',
  (SELECT string_agg(n || ':' || coalesce(right(post_id::text, 1), '-'), ' ' ORDER BY n) FROM req), '1:1 2:1 3:4 4:-');
SELECT pg_temp.is('and no bank is told', (SELECT count(*)::int FROM integration.outbox o, req WHERE o.aggregate_id = req.id::text AND o.envelope::text LIKE '%00000000-0000-4000-8000-0000000000%'), 0);
SELECT pg_temp.is('though each did go to the banks', (SELECT count(DISTINCT o.aggregate_id)::int FROM integration.outbox o, req WHERE o.aggregate_id = req.id::text AND o.type = 'request.published'), 4);

-- What came of it. The first request: two offers, one accepted, the bank says no, posted again, and that one ends in a deal.
CREATE FUNCTION pg_temp.count(n int) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.of(n, 'opened', 'asked', 'answered', 'accepted', 'done') $$;
SELECT pg_temp.is('asked', pg_temp.count(1), '2 2 0 0 0');
SELECT pg_temp.is('a post nobody opened, with a request', pg_temp.count(4), '0 1 0 0 0');
CREATE FUNCTION pg_temp.offer(p_request uuid, p_accept boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_bid uuid := gen_random_uuid(); v_bank uuid := gen_random_uuid();
BEGIN
  INSERT INTO integration.bid_shadow (bid_id, request_id, status, payload, last_event_id, last_sequence) VALUES (v_bid, p_request, 'submitted', '{}', 'e', 1);
  IF p_accept THEN INSERT INTO public.bid_acceptances (bid_id, request_id, client_id, institution_id) SELECT v_bid, p_request, me, v_bank FROM t; END IF;
END $$;
SET LOCAL session_replication_role = replica;
SELECT pg_temp.offer(id, accept) FROM req, unnest(ARRAY[false, true]) accept WHERE n = 1;
SELECT pg_temp.is('answered and accepted', pg_temp.count(1), '2 2 1 1 0');
UPDATE public.requests SET status = 'deal_declined' WHERE id = (SELECT id FROM req WHERE n = 1);
SET LOCAL session_replication_role = origin;
INSERT INTO req SELECT 5, (public.relist_request(me, req.id) ->> 'request_id')::uuid FROM t, req WHERE n = 1;
SELECT pg_temp.is('posted again is the same one', pg_temp.count(1), '2 2 1 1 0');
SET LOCAL session_replication_role = replica;
SELECT pg_temp.offer(id, true) FROM req WHERE n = 5;
INSERT INTO integration.deal_progress (pipeline_id, request_id, bid_id, client_id, payload, last_event_id, last_sequence)
  SELECT gen_random_uuid(), req.id, gen_random_uuid(), me, '{"status": "in_progress"}', 'e', 1 FROM t, req WHERE n = 5;
SELECT pg_temp.is('not finished yet', pg_temp.count(1), '2 2 1 1 0');
UPDATE integration.deal_progress SET payload = '{"status": "completed"}' WHERE request_id = (SELECT id FROM req WHERE n = 5);
SELECT pg_temp.is('finished', pg_temp.count(1), '2 2 1 1 1');

-- Saved: each client's own list.
SET LOCAL session_replication_role = origin;
SET LOCAL ROLE authenticated;
SELECT public.save_offer_post(('00000000-0000-4000-8000-00000000000' || n)::uuid) FROM unnest(ARRAY[1, 1, 2, 4, 9]) n;
CREATE TEMP TABLE mine ON COMMIT DROP AS SELECT right(post_id::text, 1) AS n FROM public.offer_save;
DELETE FROM public.offer_save WHERE right(post_id::text, 1) = '2';
RESET ROLE;
SELECT pg_temp.is('what is shown now, once', (SELECT string_agg(n, ' ' ORDER BY n) FROM mine), '1 2');
SELECT pg_temp.is('and one taken off the list again', concat_ws(' ', pg_temp.of(1, 'saved'), pg_temp.of(2, 'saved')), '1 0');
SELECT set_config('request.jwt.claims', jsonb_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.save_offer_post('00000000-0000-4000-8000-000000000001');   -- no client: nothing to keep it on
CREATE TEMP TABLE theirs ON COMMIT DROP AS SELECT * FROM public.offer_save;
DELETE FROM public.offer_save;
RESET ROLE;
SELECT pg_temp.is('nobody else sees or empties it', concat_ws(' ', (SELECT count(*) FROM theirs), (SELECT count(*) FROM public.offer_save)), '0 1');
SELECT set_config('request.jwt.claims', jsonb_build_object('sub', me, 'role', 'authenticated')::text, true) FROM t;

-- By period: each day, and only what falls in it.
UPDATE admin.offer_post_use SET day = day - 10 WHERE post_id = pg_temp.id(2);
SELECT pg_temp.is('a week', (SELECT concat_ws(' ', jsonb_array_length(d -> 'days'), d -> 'days' -> 6 ->> 'viewed', d -> 'days' -> 6 ->> 'asked', d -> 'days' -> 0 ->> 'viewed', d -> 'posts' -> pg_temp.id(2)::text ->> 'viewed')
  FROM public.admin_offer_post_stats(7) d), '7 3 3 0');
SELECT pg_temp.is('a month', (SELECT concat_ws(' ', jsonb_array_length(d -> 'days'), d -> 'days' -> 19 ->> 'viewed', d -> 'posts' -> pg_temp.id(2)::text ->> 'viewed') FROM public.admin_offer_post_stats(30) d), '30 41 41');

SELECT pg_temp.is('one post alone', (SELECT concat_ws(' ', (SELECT count(*) FROM jsonb_object_keys(d -> 'posts')), d -> 'days' -> 29 ->> 'viewed', d -> 'days' -> 29 ->> 'saved', d -> 'days' -> 29 ->> 'asked', d -> 'days' -> 19 ->> 'viewed')
  FROM public.admin_offer_post_stats(30, pg_temp.id(1)) d), '1 3 1 2 0');

-- A post taken off: gone from the tab at once, its totals stay.
SET LOCAL session_replication_role = origin;
SELECT pg_temp.is('taken off', pg_temp.send(3, p - 0), 'applied') FROM posts;
SELECT pg_temp.is('no longer shown, nor its category', pg_temp.shown(), 'Home | Post 2');
SELECT pg_temp.happens('opened', 1);
SELECT pg_temp.is('nor counted', pg_temp.count(1), '2 2 1 1 1');

-- Closing the account empties the list.
UPDATE public.requests SET status = 'closed' WHERE client_id = (SELECT me FROM t);
SELECT pg_temp.is('closed', public.close_account(me, 7) ->> 'status', 'closed') FROM t;
SELECT pg_temp.is('no list left', (SELECT count(*)::int FROM public.offer_save), 0);

SELECT pg_temp.is('who may', concat_ws(',', has_function_privilege('anon', 'public.offer_posts(text)', 'EXECUTE'), has_function_privilege('authenticated', 'public.offer_posts(text)', 'EXECUTE'),
  has_function_privilege('authenticated', 'public.count_offer_posts(jsonb)', 'EXECUTE'), has_function_privilege('authenticated', 'public.save_offer_post(uuid)', 'EXECUTE'),
  has_function_privilege('service_role', 'public.admin_offer_post_stats(integer,uuid)', 'EXECUTE')), 't,t,t,t,t');
SELECT pg_temp.is('who may not', concat_ws(',', has_function_privilege('anon', 'public.count_offer_posts(jsonb)', 'EXECUTE'), has_function_privilege('anon', 'public.save_offer_post(uuid)', 'EXECUTE'),
  has_function_privilege('authenticated', 'public.admin_offer_post_stats(integer,uuid)', 'EXECUTE'), has_function_privilege('authenticated', 'admin._offer_post_on(uuid)', 'EXECUTE'),
  has_table_privilege('authenticated', 'admin.offer_post', 'SELECT'), has_table_privilege('authenticated', 'admin.offer_post_use', 'SELECT'), has_table_privilege('authenticated', 'public.offer_save', 'INSERT'),
  has_table_privilege('service_role', 'public.offer_save', 'SELECT'), has_table_privilege('service_role', 'admin.offer_post', 'INSERT')), 'f,f,f,f,f,f,f,f,f');
ROLLBACK;
