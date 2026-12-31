-- What Ficium posts on the Offers tab (KJ, 31 Dec 2026): a product, in a category, shown for a number of days. It names no
-- bank and gives no rate: only a bank's offer has one. It opens the product, then a request that goes to every bank with
-- that product, as from Home.
--
--  * The admin site is the master. It sends a country's categories and posts as one document (topic offers.published), kept
--    here in admin.offer_post. When each one starts and ends is in it, so nothing has to arrive at that moment.
--  * public.requests.post_id: the post a request came from. For Ficium's own count; no bank is told.
--  * admin.offer_post_use counts how often one is opened. Totals for each day: nobody is named.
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
  post_id uuid    NOT NULL,
  day     date    NOT NULL,
  opened  integer NOT NULL DEFAULT 0,
  PRIMARY KEY (post_id, day)
);
COMMENT ON TABLE admin.offer_post_use IS 'How often a post was opened, each day. Totals only: no client.';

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

/** Counts one opened. One that is not shown now isn't counted. */
CREATE FUNCTION public.count_offer_post(p_post uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO admin.offer_post_use AS u (post_id, day, opened)
  SELECT p_post, (now() AT TIME ZONE 'utc')::date, 1
   WHERE auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM admin.offer_post o, jsonb_array_elements(o.posts) x
           WHERE x ->> 'id' = p_post::text AND (x ->> 'from')::timestamptz <= now() AND (x ->> 'until')::timestamptz > now())
  ON CONFLICT (post_id, day) DO UPDATE SET opened = u.opened + 1
$$;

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

/** For the app admin site, since each was first shown: from opened to a finished deal. Totals: no client, request or bank. */
CREATE FUNCTION public.admin_offer_post_stats() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  -- A request posted again after a bank said no is still the same one: the first is counted, with whatever came of the rest.
  WITH RECURSIVE asks (post_id, ask, id) AS (
    SELECT r.post_id, r.id, r.id FROM public.requests r WHERE r.post_id IS NOT NULL
    UNION ALL SELECT a.post_id, a.ask, r.id FROM asks a JOIN public.requests r ON r.relisted_from = a.id),
  asked AS (SELECT a.post_id, count(DISTINCT a.ask) AS asked,
      count(DISTINCT a.ask) FILTER (WHERE EXISTS (SELECT 1 FROM integration.bid_shadow b WHERE b.request_id = a.id)) AS answered,
      count(DISTINCT a.ask) FILTER (WHERE EXISTS (SELECT 1 FROM public.bid_acceptances c WHERE c.request_id = a.id)) AS accepted,
      count(DISTINCT a.ask) FILTER (WHERE EXISTS (SELECT 1 FROM integration.deal_progress d WHERE d.request_id = a.id AND d.payload ->> 'status' = 'completed')) AS done
    FROM asks a GROUP BY 1),
  opened AS (SELECT u.post_id, sum(u.opened) AS n FROM admin.offer_post_use u GROUP BY 1)
  SELECT coalesce(jsonb_object_agg(coalesce(o.post_id, a.post_id), jsonb_build_object('opened', coalesce(o.n, 0), 'asked', coalesce(a.asked, 0),
           'answered', coalesce(a.answered, 0), 'accepted', coalesce(a.accepted, 0), 'done', coalesce(a.done, 0))), '{}'::jsonb)
    FROM opened o FULL JOIN asked a ON a.post_id = o.post_id
$$;

ALTER TABLE admin.offer_post     ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin.offer_post_use ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON admin.offer_post, admin.offer_post_use FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION admin._sync_offer_posts(jsonb), public.guard_request_post(), public.offer_posts(text), public.count_offer_post(uuid),
  public.admin_offer_post_stats() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.offer_posts(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.count_offer_post(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_offer_post_stats() TO service_role;

SELECT admin.migration_applied('20270112090000_offer_posts');
COMMIT;
