-- What Ficium posts on the Offers tab (KJ, 31 Dec 2026): a product, in a category, shown for a number of days. It names no
-- bank and gives no rate: only a bank's offer has one. It opens the product, then a request that goes to every bank with
-- that product, as from Home.
--
--  * The admin site is the master. It sends a country's categories and posts as one document (topic offers.published), kept
--    here in admin.offer_post. When each one starts and ends is in it, so nothing has to arrive at that moment.
--  * public.requests.post_id: the post a request came from. For Ficium's own count; no bank is told.
--  * admin.offer_post_use counts what happens on the tab: seen, opened, shared, its video played. Totals for each day: nobody
--    is named. public.offer_save is what each client saved: their own list, and the admin site gets only how many.
--  * public.offer_listing, the banks' adverts, stays for older apps. The admin site has none left to send, so it is empty.
--
-- Goes before ficium-admin 0036_offer_posts.
BEGIN;

CREATE TABLE admin.offer_post (
  country    text PRIMARY KEY CHECK (country ~ '^[A-Z]{2}$'),
  categories jsonb       NOT NULL CHECK (jsonb_typeof(categories) = 'array'),
  posts      jsonb       NOT NULL CHECK (jsonb_typeof(posts) = 'array'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE admin.offer_post IS 'What the Offers tab shows, for each country. Written only by admin-sync (offers.published).';
COMMENT ON COLUMN admin.offer_post.categories IS 'code and label of each category, in order.';
COMMENT ON COLUMN admin.offer_post.posts IS 'Each post as a second admin approved it, with the moments it starts and ends (from, until). Ended ones stay for a while, so a request begun from one is still counted.';

CREATE TABLE admin.offer_post_use (
  post_id  uuid     NOT NULL,
  day      date     NOT NULL,
  slot     smallint NOT NULL,             -- one of 16 rows, picked at random: many clients at once don't wait for one row
  viewed   integer  NOT NULL DEFAULT 0,   -- on the screen, at least half of it for a second
  people   integer  NOT NULL DEFAULT 0,   -- of those, the first time on that phone or browser
  opened   integer  NOT NULL DEFAULT 0,
  shared   integer  NOT NULL DEFAULT 0,
  played   integer  NOT NULL DEFAULT 0,   -- three seconds of the video
  finished integer  NOT NULL DEFAULT 0,   -- to its end
  PRIMARY KEY (post_id, day, slot)
);
COMMENT ON TABLE admin.offer_post_use IS 'What happened to a post, each day. Totals only: no client. A day is the sum of its slots.';

CREATE TABLE public.offer_save (
  client_id uuid        NOT NULL REFERENCES public.clients (id) ON DELETE CASCADE,
  post_id   uuid        NOT NULL,
  saved_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, post_id)
);
CREATE INDEX offer_save_post_idx ON public.offer_save (post_id);
COMMENT ON TABLE public.offer_save IS 'Posts on the Offers tab a client saved. Only they see the list.';
ALTER TABLE public.offer_save ENABLE ROW LEVEL SECURITY;
CREATE POLICY offer_save_own ON public.offer_save FOR SELECT TO authenticated USING (client_id = (SELECT auth.uid()));
CREATE POLICY offer_save_remove ON public.offer_save FOR DELETE TO authenticated USING (client_id = (SELECT auth.uid()));
REVOKE ALL ON public.offer_save FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, DELETE ON public.offer_save TO authenticated;

ALTER TABLE public.requests ADD COLUMN post_id uuid;
COMMENT ON COLUMN public.requests.post_id IS 'The post on the Offers tab this request came from (admin.offer_post). For Ficium''s own count: never sent to a bank.';
CREATE INDEX requests_post_idx ON public.requests (post_id) WHERE post_id IS NOT NULL;

CREATE FUNCTION admin._sync_offer_posts(p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF jsonb_typeof(p -> 'categories') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'categories') > 30 OR EXISTS (
       SELECT 1 FROM jsonb_array_elements(p -> 'categories') c
        WHERE coalesce(c ->> 'code', '') !~ '^[a-z][a-z0-9_]{1,29}$' OR coalesce(length(c ->> 'label'), 0) NOT BETWEEN 2 AND 24) THEN
    RAISE EXCEPTION 'invalid list of categories' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p -> 'posts') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'posts') > 500 OR EXISTS (
       SELECT 1 FROM jsonb_array_elements(p -> 'posts') x
        WHERE coalesce(x ->> 'id', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
           OR NOT (p -> 'categories') @> jsonb_build_array(jsonb_build_object('code', x ->> 'category'))
           OR coalesce(x ->> 'product', '') !~ '^[a-z][a-z0-9_-]{1,39}$'
           OR coalesce(length(x ->> 'title'), 0) NOT BETWEEN 2 AND 60 OR coalesce(length(x ->> 'text'), 0) NOT BETWEEN 10 AND 400
           OR x ->> 'from' IS NULL OR x ->> 'until' IS NULL OR (x ->> 'from')::timestamptz >= (x ->> 'until')::timestamptz) THEN
    RAISE EXCEPTION 'invalid list of posts' USING ERRCODE = '22023';
  END IF;
  INSERT INTO admin.offer_post (country, categories, posts) VALUES (p ->> 'country', p -> 'categories', p -> 'posts')
  ON CONFLICT (country) DO UPDATE SET categories = EXCLUDED.categories, posts = EXCLUDED.posts, updated_at = now();
END $$;

DO $mig$
DECLARE e record; d text := pg_get_functiondef('admin.sync_apply(uuid,text,text,text,bigint,jsonb)'::regprocedure);
BEGIN
  FOR e IN SELECT * FROM (VALUES
    ('OR (p_topic = ''market.changed''', 'OR (p_topic = ''offers.published'' AND p_aggregate_type = ''offers'' AND p_aggregate_id = p_payload->>''country''
          AND (p_payload->>''version'')::bigint = p_version)
    OR (p_topic = ''market.changed'''),
    ('WHEN ''market.changed''         THEN', 'WHEN ''offers.published''       THEN PERFORM admin._sync_offer_posts(p_payload);
      WHEN ''market.changed''         THEN')) v(was, becomes) LOOP
    IF (length(d) - length(replace(d, e.was, ''))) <> length(e.was) THEN RAISE EXCEPTION 'sync_apply is not as expected: %', e.was; END IF;
    d := replace(d, e.was, e.becomes);
  END LOOP;
  EXECUTE d;
END $mig$;

/** What the Offers tab of a country shows now, newest first, with the categories in use. Without a country, Mauritius. When each ends stays with us. */
CREATE FUNCTION public.offer_posts(p_country text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH doc AS (SELECT o.categories, o.posts FROM admin.offer_post o WHERE o.country = coalesce(p_country, 'MU')),
  live AS (SELECT x FROM doc, jsonb_array_elements(doc.posts) x
            WHERE (x ->> 'from')::timestamptz <= now() AND (x ->> 'until')::timestamptz > now())
  SELECT jsonb_build_object(
    'categories', coalesce((SELECT jsonb_agg(c.c ORDER BY c.n) FROM doc, jsonb_array_elements(doc.categories) WITH ORDINALITY c(c, n)
                             WHERE EXISTS (SELECT 1 FROM live WHERE live.x ->> 'category' = c.c ->> 'code')), '[]'::jsonb),
    'posts', coalesce((SELECT jsonb_agg(live.x - '{from,until}'::text[] ORDER BY (live.x ->> 'from')::timestamptz DESC, live.x ->> 'id') FROM live), '[]'::jsonb))
$$;

/** A post the app shows now. */
CREATE FUNCTION admin._offer_post_on(p_post uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM admin.offer_post o, jsonb_array_elements(o.posts) x
    WHERE x ->> 'id' = p_post::text AND (x ->> 'from')::timestamptz <= now() AND (x ->> 'until')::timestamptz > now())
$$;

/** Counts what happened: [{"post", "what": viewed | opened | shared | played | finished, "first": true}]. One that isn't shown now isn't counted. */
CREATE FUNCTION public.count_offer_posts(p_events jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN; END IF;
  IF jsonb_typeof(p_events) IS DISTINCT FROM 'array' OR jsonb_array_length(p_events) > 100 THEN
    RAISE EXCEPTION 'invalid list of events' USING ERRCODE = '22023';
  END IF;
  INSERT INTO admin.offer_post_use AS u (post_id, day, slot, viewed, people, opened, shared, played, finished)
  SELECT e.post, (now() AT TIME ZONE 'utc')::date, floor(random() * 16)::smallint, count(*) FILTER (WHERE e.what = 'viewed'),
         count(*) FILTER (WHERE e.what = 'viewed' AND e.first), count(*) FILTER (WHERE e.what = 'opened'), count(*) FILTER (WHERE e.what = 'shared'),
         count(*) FILTER (WHERE e.what = 'played'), count(*) FILTER (WHERE e.what = 'finished')
    FROM jsonb_to_recordset(p_events) e (post uuid, what text, first boolean)
   WHERE e.what IN ('viewed', 'opened', 'shared', 'played', 'finished') AND admin._offer_post_on(e.post)
   GROUP BY e.post ORDER BY e.post
  ON CONFLICT (post_id, day, slot) DO UPDATE SET viewed = u.viewed + EXCLUDED.viewed, people = u.people + EXCLUDED.people, opened = u.opened + EXCLUDED.opened,
    shared = u.shared + EXCLUDED.shared, played = u.played + EXCLUDED.played, finished = u.finished + EXCLUDED.finished;
END $$;

/** Keeps a post on the client's own list. One that isn't shown now can't be saved. Taking one off the list is a DELETE. */
CREATE FUNCTION public.save_offer_post(p_post uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.offer_save (client_id, post_id)
  SELECT c.id, p_post FROM public.clients c WHERE c.id = auth.uid() AND admin._offer_post_on(p_post)
  ON CONFLICT DO NOTHING
$$;

-- Account closure deletes the list with the other personal data that is not a regulated record.
DO $mig$
DECLARE was text := '  DELETE FROM public.request_draft      WHERE client_id = p_client_id;'; d text := pg_get_functiondef('public.close_account(uuid,integer)'::regprocedure);
BEGIN
  IF length(d) - length(replace(d, was, '')) <> length(was) THEN RAISE EXCEPTION 'close_account is not as expected'; END IF;
  EXECUTE replace(d, was, was || E'\n  DELETE FROM public.offer_save         WHERE client_id = p_client_id;');
END $mig$;

/** Where a request came from is only a count: one we don't know is dropped, and never a reason to refuse the request. */
CREATE FUNCTION public.guard_request_post() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM admin.offer_post o WHERE o.posts @> jsonb_build_array(jsonb_build_object('id', NEW.post_id))) THEN
    NEW.post_id := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER requests_the_post BEFORE INSERT ON public.requests
  FOR EACH ROW WHEN (NEW.post_id IS NOT NULL) EXECUTE FUNCTION public.guard_request_post();

/**
 * For the app admin site, from seen to a finished deal: each post, and each day. p_days: the last so many days, today with them
 * (UTC); 0 is all of it, without the days. p_post: that one alone. A request counts on the day it was made, with whatever came of it since.
 * Totals: no client, request or bank.
 */
CREATE FUNCTION public.admin_offer_post_stats(p_days integer DEFAULT 0, p_post uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH RECURSIVE since AS (SELECT CASE WHEN p_days > 0 THEN (now() AT TIME ZONE 'utc')::date - least(p_days, 366) + 1 ELSE '-infinity'::date END AS d),
  -- A request posted again after a bank said no is still the same one: the first is counted, with whatever came of the rest.
  asks (post_id, ask, day, id) AS (
    SELECT r.post_id, r.id, (r.created_at AT TIME ZONE 'utc')::date, r.id FROM public.requests r, since
     WHERE r.post_id IS NOT NULL AND (p_post IS NULL OR r.post_id = p_post) AND (r.created_at AT TIME ZONE 'utc')::date >= since.d
    UNION ALL SELECT a.post_id, a.ask, a.day, r.id FROM asks a JOIN public.requests r ON r.relisted_from = a.id),
  asked AS (SELECT a.post_id, a.ask, a.day,
      bool_or(EXISTS (SELECT 1 FROM integration.bid_shadow b WHERE b.request_id = a.id)) AS answered,
      bool_or(EXISTS (SELECT 1 FROM public.bid_acceptances c WHERE c.request_id = a.id)) AS accepted,
      bool_or(EXISTS (SELECT 1 FROM integration.deal_progress d WHERE d.request_id = a.id AND d.payload ->> 'status' = 'completed')) AS done
    FROM asks a GROUP BY 1, 2, 3),
  each (post_id, day, viewed, people, opened, saved, shared, played, finished, asked, answered, accepted, done) AS (
    SELECT u.post_id, u.day, u.viewed, u.people, u.opened, 0, u.shared, u.played, u.finished, 0, 0, 0, 0 FROM admin.offer_post_use u, since WHERE u.day >= since.d AND (p_post IS NULL OR u.post_id = p_post)
    UNION ALL SELECT s.post_id, (s.saved_at AT TIME ZONE 'utc')::date, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0 FROM public.offer_save s, since WHERE (s.saved_at AT TIME ZONE 'utc')::date >= since.d AND (p_post IS NULL OR s.post_id = p_post)
    UNION ALL SELECT a.post_id, a.day, 0, 0, 0, 0, 0, 0, 0, 1, a.answered::int, a.accepted::int, a.done::int FROM asked a)
  SELECT jsonb_build_object(
    'posts', (SELECT coalesce(jsonb_object_agg(t.post_id, to_jsonb(t) - 'post_id'), '{}') FROM (
      SELECT post_id, sum(viewed) AS viewed, sum(people) AS people, sum(opened) AS opened, sum(saved) AS saved, sum(shared) AS shared, sum(played) AS played,
             sum(finished) AS finished, sum(asked) AS asked, sum(answered) AS answered, sum(accepted) AS accepted, sum(done) AS done FROM each GROUP BY post_id) t),
    'days', CASE WHEN p_days > 0 THEN (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.day), '[]') FROM (
      SELECT g::date AS day, coalesce(sum(e.viewed), 0) AS viewed, coalesce(sum(e.opened), 0) AS opened, coalesce(sum(e.saved), 0) AS saved, coalesce(sum(e.shared), 0) AS shared,
             coalesce(sum(e.asked), 0) AS asked
        FROM since, generate_series(since.d::timestamp, (now() AT TIME ZONE 'utc')::date, interval '1 day') g LEFT JOIN each e ON e.day = g::date GROUP BY g) t) END)
$$;

ALTER TABLE admin.offer_post     ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin.offer_post_use ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON admin.offer_post, admin.offer_post_use FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION admin._sync_offer_posts(jsonb), public.guard_request_post(), public.offer_posts(text), public.count_offer_posts(jsonb),
  public.save_offer_post(uuid), admin._offer_post_on(uuid), public.admin_offer_post_stats(integer, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.offer_posts(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.count_offer_posts(jsonb), public.save_offer_post(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_offer_post_stats(integer, uuid) TO service_role;

SELECT admin.migration_applied('20270112090000_offer_posts');
COMMIT;
