-- Chats with Fixie: each on its own, only for the client who had them, and gone when they say so.
-- Changes nothing (rolled back). Run it on a database built from supabase/, never needed on live:
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/advisor_chats.test.sql
\set ON_ERROR_STOP 1
BEGIN;
CREATE TEMP TABLE t ON COMMIT DROP AS SELECT gen_random_uuid() AS me, gen_random_uuid() AS other, gen_random_uuid() AS one, gen_random_uuid() AS two;
GRANT SELECT ON t TO authenticated;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, email) SELECT me, 'me@chats.test' FROM t UNION ALL SELECT other, 'other@chats.test' FROM t;
INSERT INTO public.clients (id, email, full_name) SELECT me, 'me@chats.test', 'Asha Test' FROM t UNION ALL SELECT other, 'other@chats.test', 'Dev Test' FROM t;
SET LOCAL session_replication_role = origin;

CREATE FUNCTION pg_temp.is(what text, got anyelement, want anyelement) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF; END $$;
-- As a client's own session does it. Returns what it answered, what went wrong, or ok.
CREATE FUNCTION pg_temp.as_(p_who uuid, q text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_who, 'role', 'authenticated')::text, true);
  BEGIN SET LOCAL ROLE authenticated; EXECUTE q INTO r; EXCEPTION WHEN OTHERS THEN RESET ROLE; RETURN 'refused: ' || SQLERRM; END;
  RESET ROLE; RETURN coalesce(r, 'ok');
END $$;
CREATE FUNCTION pg_temp.me(q text) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.as_((SELECT me FROM t), q) $$;
CREATE FUNCTION pg_temp.other(q text) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.as_((SELECT other FROM t), q) $$;
-- A question and its answer in one go, as our API saves them. p_ago: how long ago it was.
CREATE FUNCTION pg_temp.say(p_chat uuid, p_question text, p_ago interval DEFAULT '0') RETURNS text LANGUAGE sql AS $$
  SELECT format('WITH x AS (INSERT INTO public.advisor_messages (user_id, chat_id, role, content, created_at) VALUES (auth.uid(), %1$L, ''user'', %2$L, %3$L), (auth.uid(), %1$L, ''assistant'', ''An answer'', %4$L) RETURNING 1) SELECT ''ok'' FROM x LIMIT 1',
    p_chat, p_question, now() - p_ago - interval '1 second', now() - p_ago) $$;
CREATE FUNCTION pg_temp.chats() RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.me('SELECT string_agg(title || '':'' || (SELECT count(*) FROM public.advisor_messages m WHERE m.chat_id = c.id), '', '' ORDER BY last_at DESC) FROM public.advisor_chats c') $$;

-- The first question starts a chat and names it; the next one goes on with it.
SELECT pg_temp.is('starts', pg_temp.me(pg_temp.say(one, E'  How much\n could   I borrow? ', '3 days')), 'ok') FROM t;
SELECT pg_temp.is('named after it', pg_temp.chats(), 'How much could I borrow?:2');
SELECT pg_temp.is('goes on', pg_temp.me(pg_temp.say(one, 'And over ten years?', '2 days')), 'ok') FROM t;
SELECT pg_temp.is('same name', pg_temp.chats(), 'How much could I borrow?:4');
SELECT pg_temp.is('last said', (SELECT last_at FROM public.advisor_chats, t WHERE id = one), now() - interval '2 days');
SELECT pg_temp.is('a late save moves nothing back', pg_temp.me(pg_temp.say(one, 'Sent long ago', '30 days')) || (SELECT last_at = now() - interval '2 days' FROM public.advisor_chats, t WHERE id = one), 'oktrue') FROM t;
SELECT pg_temp.is('a long question', pg_temp.me(pg_temp.say(two, repeat('word ', 1000), '1 day')), 'ok') FROM t;
SELECT pg_temp.is('cut to size', (SELECT char_length(title) FROM public.advisor_chats, t WHERE id = two), 80);

-- An app that names no chat: one sitting is one chat.
SELECT pg_temp.is('no chat named', pg_temp.me(pg_temp.say(NULL, 'From an old app', '7 hours')), 'ok');
SELECT pg_temp.is('a while later', pg_temp.me(pg_temp.say(NULL, 'Still there?', '2 hours')), 'ok');
SELECT pg_temp.is('together', (SELECT string_agg(m.content, ', ' ORDER BY m.created_at) FROM public.advisor_messages m JOIN public.advisor_chats c ON c.id = m.chat_id WHERE c.title = 'From an old app' AND m.role = 'user'), 'From an old app, Still there?');
SELECT pg_temp.is('the next day', pg_temp.me(pg_temp.say(NULL, 'Tomorrow', '-1 day')), 'ok');
SELECT pg_temp.is('three and this one', (SELECT count(*) FROM public.advisor_chats, t WHERE user_id = me), 4::bigint);

-- Somebody else: sees none, deletes none, and the same id is a chat of their own.
SELECT pg_temp.is('sees none', pg_temp.other('SELECT count(*) FROM public.advisor_chats') || pg_temp.other('SELECT count(*) FROM public.advisor_messages'), '00');
SELECT pg_temp.is('deletes none', pg_temp.other('WITH d AS (DELETE FROM public.advisor_chats WHERE true RETURNING 1) SELECT count(*) FROM d'), '0');
SELECT pg_temp.is('same id', pg_temp.other(pg_temp.say(one, 'Mine')), 'ok') FROM t;
SELECT pg_temp.is('their own', pg_temp.other('SELECT string_agg(title, '','') FROM public.advisor_chats') || pg_temp.other('SELECT count(*) FROM public.advisor_messages'), 'Mine2');
SELECT pg_temp.is('in my name', pg_temp.other(format('WITH x AS (INSERT INTO public.advisor_messages (user_id, chat_id, role, content) VALUES (%L, %L, ''user'', ''x'') RETURNING 1) SELECT count(*) FROM x', me, one)),
  'refused: new row violates row-level security policy for table "advisor_chats"') FROM t;
SELECT pg_temp.is('a title stays', pg_temp.me('WITH x AS (UPDATE public.advisor_chats SET title = ''x'' RETURNING 1) SELECT count(*) FROM x'), 'refused: permission denied for table advisor_chats');
SELECT pg_temp.is('signed out', has_table_privilege('anon', 'public.advisor_chats', 'SELECT'), false);

-- One chat deleted: that one only. The account closed: all of them, and nobody else's.
SELECT pg_temp.is('deleted', pg_temp.me(format('WITH d AS (DELETE FROM public.advisor_chats WHERE id = %L RETURNING 1) SELECT count(*) FROM d', one)), '1') FROM t;
SELECT pg_temp.is('with what was said in it', (SELECT count(*) FROM public.advisor_messages, t WHERE user_id = me AND chat_id = one), 0::bigint);
SELECT pg_temp.is('the others are still there', (SELECT count(*) FROM public.advisor_chats, t WHERE user_id = me), 3::bigint);
SELECT pg_temp.is('account closed', public.close_account(me, 7) ->> 'status', 'closed') FROM t;
SELECT pg_temp.is('nothing left', (SELECT count(*) FROM public.advisor_chats, t WHERE user_id = me) + (SELECT count(*) FROM public.advisor_messages, t WHERE user_id = me), 0::bigint);
SELECT pg_temp.is('the other one''s', (SELECT count(*) FROM public.advisor_messages, t WHERE user_id = other), 2::bigint);
ROLLBACK;
