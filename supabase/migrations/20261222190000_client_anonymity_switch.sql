-- Client anonymity becomes a switch in the app admin site (KJ, 22 Dec 2026).
--
--   On (default)  nothing changes: providers see the request, not who posted it.
--   Off           providers see the client's NAME on requests posted from then on, and only when the
--                 client agreed on the posting screen. Phone, email, address and ID number stay hidden
--                 until the client accepts an offer (or chose to share them with named bidders).
--
-- WHAT
--   1. Setting privacy.client_anonymous. Set in the app admin site (admin DB 0023), synced like every
--      other app setting. Read by the app through app_settings().
--   2. requests.name_shared_at: when the client agreed. NULL = anonymous. A trigger decides, whatever
--      the caller sends: it is set only while the switch is off, the request is open and the client has
--      a name; the time is the server's; once set it stays. So turning the switch either way never
--      changes a request already posted.
--   3. public.share_name_on_request(request): the same agreement for a request created by a function.
--   4. request.published carries client_name (contract 1.13.0) for those requests only.
--   5. integration_chat_threads_for says name_shared, so the chat never claims a provider can't see
--      who the client is.
--
-- compat: additive. App versions that do not know the switch never send an agreement, so their
-- requests stay anonymous. app_settings and the chat overview only gain a key.

BEGIN;

INSERT INTO admin.platform_config (key, value, value_type, description) VALUES
  ('privacy.client_anonymous', 'true', 'boolean',
   'Providers see a request without the client''s name until the client accepts an offer');

ALTER TABLE public.requests ADD COLUMN name_shared_at timestamptz;
COMMENT ON COLUMN public.requests.name_shared_at IS
  'When the client agreed that providers see their name on this request. NULL: anonymous. Set by guard_name_shared only.';

CREATE FUNCTION public.guard_name_shared() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.name_shared_at IS NOT NULL THEN
    NEW.name_shared_at := OLD.name_shared_at;
  ELSIF NEW.name_shared_at IS NOT NULL THEN
    NEW.name_shared_at := CASE
      WHEN NEW.status::text = 'open'
       AND EXISTS (SELECT 1 FROM admin.platform_config c WHERE c.key = 'privacy.client_anonymous' AND c.value = 'false'::jsonb)
       AND EXISTS (SELECT 1 FROM public.clients c WHERE c.id = NEW.client_id AND btrim(c.full_name) <> '')
      THEN now() END;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_name_shared() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_name_shared BEFORE INSERT OR UPDATE OF name_shared_at ON public.requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_name_shared();

CREATE FUNCTION public.share_name_on_request(p_request_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_at timestamptz;
BEGIN
  UPDATE public.requests SET name_shared_at = now()
   WHERE id = p_request_id AND client_id = auth.uid() AND status::text = 'open'
  RETURNING name_shared_at INTO v_at;
  RETURN v_at IS NOT NULL;
END $$;
REVOKE ALL ON FUNCTION public.share_name_on_request(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.share_name_on_request(uuid) TO authenticated;

-- Long live functions are edited in place; an anchor that is not found exactly once stops the migration.
CREATE FUNCTION pg_temp.patch(p_fn regprocedure, p_from text, p_to text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := pg_get_functiondef(p_fn);
BEGIN
  IF (length(d) - length(replace(d, p_from, ''))) / length(p_from) <> 1 THEN
    RAISE EXCEPTION 'client_anonymity_switch: anchor not found exactly once in %: %', p_fn, left(p_from, 80);
  END IF;
  EXECUTE replace(d, p_from, p_to);
END $$;

SELECT pg_temp.patch('public.app_settings()', '''app.vault_upload_max_mb'')', '''app.vault_upload_max_mb'', ''privacy.client_anonymous'')');

SELECT pg_temp.patch('integration.build_request_published(uuid)',
  '''created_at'', row_ -> ''created_at''));',
  '''client_name'', (SELECT nullif(left(btrim(c.full_name), 200), '''') FROM public.requests r JOIN public.clients c ON c.id = r.client_id
                     WHERE r.id = p_request_id AND r.name_shared_at IS NOT NULL),
    ''created_at'', row_ -> ''created_at''));');

SELECT pg_temp.patch('integration.trg_requests_emit()', 'NEW.named_bidder_consent)', 'NEW.named_bidder_consent, NEW.name_shared_at)');
SELECT pg_temp.patch('integration.trg_requests_emit()', 'OLD.named_bidder_consent)', 'OLD.named_bidder_consent, OLD.name_shared_at)');

SELECT pg_temp.patch('public.integration_chat_threads_for(uuid, uuid)',
  '''product_type'', q.product_type,', '''product_type'', q.product_type,
    ''name_shared'', q.name_shared_at IS NOT NULL,');

SELECT admin.migration_applied('20261222190000_client_anonymity_switch');

COMMIT;
