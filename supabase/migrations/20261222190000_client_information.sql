-- Client information: Ficium's admins decide, per item, when providers see who a client is
-- (KJ, 22 Dec 2026). Set in the app admin site, module Client information (admin DB 0023), and
-- synced like every other app setting.
--
-- ITEMS   full_name, phone, email, address, date_of_birth, document_number
-- WHEN    accepted  only once the client accepts that provider's offer
--         bid       a provider that bids with its name, if the client chose to share early
--         posted    every provider, as soon as the request is posted; the client must agree first
-- Default 'bid' for every item: exactly what happened before this migration.
--
-- WHAT
--   1. Six settings client_info.<item>, read by the app through app_settings().
--   2. requests.shared_on_posting + details_shared_at: the items the client agreed to on the posting
--      screen, and when. requests.named_bidder_fields: the items named when they chose to share early.
--      A trigger keeps only items the admins allow at that moment AND the client was shown, so
--      neither side can widen the other. What was posted stays as posted.
--   3. request.published carries those items (contract 1.13.0); request.identity_disclosed carries
--      only allowed items. Making an item stricter stops every disclosure not yet sent.
--   4. integration_chat_threads_for says which items each provider has, so the chat never claims
--      otherwise.
--
-- compat: additive. App versions that don't know the module send no list: they never share on
-- posting, and "share early" (whose text names every item) shares what is allowed. The new
-- argument of set_named_bidder_consent has a default, so the old call still works.

BEGIN;

INSERT INTO admin.platform_config (key, value, value_type, choices, description)
SELECT 'client_info.' || f, '"bid"', 'string', '["accepted","bid","posted"]', 'When providers see the client''s ' || d
  FROM (VALUES ('full_name', 'name'), ('phone', 'phone'), ('email', 'email'), ('address', 'address'),
               ('date_of_birth', 'date of birth'), ('document_number', 'ID number')) v(f, d);

ALTER TABLE public.requests
  ADD COLUMN shared_on_posting   text[],
  ADD COLUMN details_shared_at   timestamptz,
  ADD COLUMN named_bidder_fields text[];
COMMENT ON COLUMN public.requests.shared_on_posting IS 'Identifying items the client agreed every provider sees. NULL: anonymous.';
COMMENT ON COLUMN public.requests.details_shared_at IS 'When the client agreed to shared_on_posting (server time).';
COMMENT ON COLUMN public.requests.named_bidder_fields IS 'Items covered by named_bidder_consent. NULL with consent: given before this column existed, every allowed item.';

-- Items providers may have at a stage: 'posted', or 'bid' (which includes posted).
CREATE FUNCTION integration.client_fields(p_stage text) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(array_agg(split_part(c.key, '.', 2) ORDER BY c.key), '{}')
    FROM admin.platform_config c
   WHERE c.key LIKE 'client\_info.%'
     AND (c.value #>> '{}' = 'posted' OR (p_stage = 'bid' AND c.value #>> '{}' = 'bid'));
$$;
REVOKE ALL ON FUNCTION integration.client_fields(text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.guard_client_sharing() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.shared_on_posting IS NOT NULL THEN
    NEW.shared_on_posting := OLD.shared_on_posting;
    NEW.details_shared_at := OLD.details_shared_at;
  ELSE
    -- Shown to the client, allowed by the admins, and something this client really has.
    NEW.shared_on_posting := CASE WHEN NEW.shared_on_posting IS NOT NULL AND NEW.status::text = 'open' THEN
      (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(integration.borrower_identity(NEW.client_id)) k
        WHERE k = ANY (NEW.shared_on_posting) AND k = ANY (integration.client_fields('posted'))) END;
    NEW.details_shared_at := CASE WHEN NEW.shared_on_posting IS NOT NULL THEN now() END;
  END IF;
  IF NOT NEW.named_bidder_consent THEN
    NEW.named_bidder_fields := NULL;
  ELSIF TG_OP = 'INSERT' OR NOT OLD.named_bidder_consent THEN
    NEW.named_bidder_fields := ARRAY(SELECT f FROM unnest(integration.client_fields('bid')) f
                                      WHERE NEW.named_bidder_fields IS NULL OR f = ANY (NEW.named_bidder_fields));
  ELSE
    NEW.named_bidder_fields := OLD.named_bidder_fields;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_client_sharing() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_client_sharing
  BEFORE INSERT OR UPDATE OF shared_on_posting, details_shared_at, named_bidder_consent, named_bidder_fields ON public.requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_client_sharing();

-- The same agreement for a request created by a function (several products in one request).
CREATE FUNCTION public.share_details_on_request(p_request_id uuid, p_fields text[]) RETURNS text[]
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.requests SET shared_on_posting = p_fields
   WHERE id = p_request_id AND client_id = auth.uid() AND status::text = 'open'
  RETURNING shared_on_posting;
$$;
REVOKE ALL ON FUNCTION public.share_details_on_request(uuid, text[]) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.share_details_on_request(uuid, text[]) TO authenticated;

-- Long live functions are edited in place; an anchor that is not found exactly once stops the migration.
CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_from text, p_to text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn);
BEGIN
  IF (length(d) - length(replace(d, p_from, ''))) / length(p_from) <> 1 THEN
    RAISE EXCEPTION 'client_information: anchor not found exactly once in %: %', p_fn, left(p_from, 80);
  END IF;
  EXECUTE replace(d, p_from, p_to);
END $$;

-- set_named_bidder_consent gains p_fields (the items the client was shown).
DO $mig$
DECLARE d text := pg_get_functiondef('public.set_named_bidder_consent(uuid, boolean)'::regprocedure);
BEGIN
  IF position('p_consent boolean)' IN d) = 0 OR position('SET named_bidder_consent = coalesce(p_consent, false),' IN d) = 0 THEN
    RAISE EXCEPTION 'client_information: set_named_bidder_consent is not as expected';
  END IF;
  DROP FUNCTION public.set_named_bidder_consent(uuid, boolean);
  EXECUTE replace(replace(d, 'p_consent boolean)', 'p_consent boolean, p_fields text[] DEFAULT NULL)'),
                  'SET named_bidder_consent = coalesce(p_consent, false),',
                  'SET named_bidder_consent = coalesce(p_consent, false), named_bidder_fields = p_fields,');
END $mig$;
REVOKE ALL ON FUNCTION public.set_named_bidder_consent(uuid, boolean, text[]) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.set_named_bidder_consent(uuid, boolean, text[]) TO authenticated;

SELECT pg_temp.patch('public.app_settings()', 'WHERE key IN (', 'WHERE key LIKE ''client\_info.%'' OR key IN (');

SELECT pg_temp.patch('integration.build_request_published(uuid)',
  '''created_at'', row_ -> ''created_at''));',
  '''client_details'', (SELECT (SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(integration.borrower_identity(r.client_id)) e
                                   WHERE e.key = ANY (r.shared_on_posting))
                          FROM public.requests r WHERE r.id = p_request_id AND r.shared_on_posting IS NOT NULL),
    ''created_at'', row_ -> ''created_at''));');

SELECT pg_temp.patch('integration.trg_requests_emit()', 'NEW.named_bidder_consent)', 'NEW.named_bidder_consent, NEW.shared_on_posting)');
SELECT pg_temp.patch('integration.trg_requests_emit()', 'OLD.named_bidder_consent)', 'OLD.named_bidder_consent, OLD.shared_on_posting)');

-- Only what the client was shown and the admins allow now.
SELECT pg_temp.patch('integration.disclose_to_named_bidder(uuid, uuid, uuid)',
  'IF ident IS NULL THEN RETURN ''no_identity''; END IF;',
  'IF ident IS NULL THEN RETURN ''no_identity''; END IF;
  SELECT jsonb_object_agg(e.key, e.value) INTO ident FROM jsonb_each(ident) e, public.requests r
   WHERE r.id = p_request AND e.key = ANY (integration.client_fields(''bid''))
     AND (r.named_bidder_fields IS NULL OR e.key = ANY (r.named_bidder_fields));
  IF ident IS NULL THEN RETURN ''nothing_to_share''; END IF;');

SELECT pg_temp.patch('public.integration_chat_threads_for(uuid, uuid)',
  '''product_type'', q.product_type,', '''product_type'', q.product_type,
    ''shared_on_posting'', to_jsonb(coalesce(q.shared_on_posting, ''{}'')),');
SELECT pg_temp.patch('public.integration_chat_threads_for(uuid, uuid)',
  '''knows_client'', t.won OR t.disclosed,', '''knows_client'', t.won OR t.disclosed,
               ''knows'', to_jsonb(ARRAY(
                 SELECT f FROM unnest(ARRAY[''full_name'',''phone'',''email'',''address'',''date_of_birth'',''document_number'']) f
                  WHERE t.won OR f = ANY (q.shared_on_posting)
                     OR EXISTS (SELECT 1 FROM integration.identity_disclosure x
                                 WHERE x.request_id = q.id AND x.institution_id = t.id AND f = ANY (x.fields_disclosed)))),');

SELECT admin.migration_applied('20261222190000_client_information');

COMMIT;
