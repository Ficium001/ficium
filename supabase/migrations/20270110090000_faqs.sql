-- Common questions with ready answers, next to Fixie (KJ, 30 Dec 2026). The same answer for everybody, approved in the
-- app admin site by a second admin, and it uses none of a client's Fixie messages.
--
--  * The admin site is the master. It sends a country's whole list (topic faq.published), kept here in admin.faq.
--  * admin.faq_use counts how often one is opened, and how often the client asks Fixie about it afterwards. Totals for
--    each day: nobody is named.
--
-- Goes before ficium-admin 0033_faqs.
BEGIN;

CREATE TABLE admin.faq (
  country    text PRIMARY KEY CHECK (country ~ '^[A-Z]{2}$'),
  items      jsonb       NOT NULL CHECK (jsonb_typeof(items) = 'array'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE admin.faq IS 'Common questions the app shows, for each country, in order. Written only by admin-sync (faq.published).';
COMMENT ON COLUMN admin.faq.items IS 'id, topic, question and answer of each. Approved by two admins in the app admin site.';

CREATE TABLE admin.faq_use (
  faq_id uuid    NOT NULL,
  day    date    NOT NULL,
  opened integer NOT NULL DEFAULT 0,
  asked  integer NOT NULL DEFAULT 0,
  PRIMARY KEY (faq_id, day)
);
COMMENT ON TABLE admin.faq_use IS 'How often a common question was opened, and Fixie asked about it afterwards, each day. Totals only: no client.';

CREATE FUNCTION admin._sync_faq(p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF jsonb_typeof(p -> 'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'items') > 100 OR EXISTS (
       SELECT 1 FROM jsonb_array_elements(p -> 'items') i
        WHERE coalesce(i ->> 'id', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
           OR coalesce(length(i ->> 'topic'), 0) NOT BETWEEN 1 AND 40 OR coalesce(length(i ->> 'question'), 0) NOT BETWEEN 5 AND 140
           OR coalesce(length(i ->> 'answer'), 0) NOT BETWEEN 10 AND 1500) THEN
    RAISE EXCEPTION 'invalid list of questions' USING ERRCODE = '22023';
  END IF;
  INSERT INTO admin.faq (country, items) VALUES (p ->> 'country', p -> 'items')
  ON CONFLICT (country) DO UPDATE SET items = EXCLUDED.items, updated_at = now();
END $$;

DO $mig$
DECLARE e record; d text := pg_get_functiondef('admin.sync_apply(uuid,text,text,text,bigint,jsonb)'::regprocedure);
BEGIN
  FOR e IN SELECT * FROM (VALUES
    ('OR (p_topic = ''market.changed''', 'OR (p_topic = ''faq.published'' AND p_aggregate_type = ''faq'' AND p_aggregate_id = p_payload->>''country''
          AND (p_payload->>''version'')::bigint = p_version)
    OR (p_topic = ''market.changed'''),
    ('WHEN ''market.changed''         THEN', 'WHEN ''faq.published''          THEN PERFORM admin._sync_faq(p_payload);
      WHEN ''market.changed''         THEN')) v(was, becomes) LOOP
    IF (length(d) - length(replace(d, e.was, ''))) <> length(e.was) THEN RAISE EXCEPTION 'sync_apply is not as expected: %', e.was; END IF;
    d := replace(d, e.was, e.becomes);
  END LOOP;
  EXECUTE d;
END $mig$;

/** The questions of a country; without one, Mauritius. A country that has none gets an empty list, never another's. */
CREATE FUNCTION public.faqs(p_country text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((SELECT f.items FROM admin.faq f WHERE f.country = coalesce(p_country, 'MU')), '[]'::jsonb)
$$;

/** Counts one opened, or asked about. One that is not shown any more isn't counted. */
CREATE FUNCTION public.count_faq(p_faq uuid, p_asked boolean) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO admin.faq_use AS u (faq_id, day, opened, asked)
  SELECT p_faq, (now() AT TIME ZONE 'utc')::date, (NOT p_asked)::int, p_asked::int
   WHERE auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM admin.faq f WHERE f.items @> jsonb_build_array(jsonb_build_object('id', p_faq)))
  ON CONFLICT (faq_id, day) DO UPDATE SET opened = u.opened + EXCLUDED.opened, asked = u.asked + EXCLUDED.asked
$$;

/** For the app admin site: the last 30 days. */
CREATE FUNCTION public.admin_faq_stats() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_object_agg(x.faq_id, jsonb_build_object('opened', x.opened, 'asked', x.asked)), '{}'::jsonb)
    FROM (SELECT u.faq_id, sum(u.opened) AS opened, sum(u.asked) AS asked FROM admin.faq_use u
           WHERE u.day > (now() AT TIME ZONE 'utc')::date - 30 GROUP BY 1) x
$$;

ALTER TABLE admin.faq     ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin.faq_use ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON admin.faq, admin.faq_use FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION admin._sync_faq(jsonb), public.faqs(text), public.count_faq(uuid, boolean), public.admin_faq_stats() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.faqs(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.count_faq(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_faq_stats() TO service_role;

SELECT admin.migration_applied('20270110090000_faqs');
COMMIT;
