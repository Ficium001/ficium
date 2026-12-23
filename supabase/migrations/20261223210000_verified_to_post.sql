-- Only a verified client can put a request in front of banks.
--
-- Until now only the app's screen asked for it, and only of clients who had not started the ID check: one under
-- review or rejected could post, and anyone could through the API. The rule is on the table, so it covers every
-- way in: a new request, a multi-product one, and an ended request listed again.
-- Requests already open are not touched.
--
-- compat: installed apps show the message below when a client who is not verified posts.

BEGIN;

CREATE FUNCTION public.guard_request_verified() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE v_kyc public.kyc_status;
BEGIN
  -- The lock makes this and reopen_identity() take turns: a request is never posted on an identity being changed.
  SELECT kyc_status INTO v_kyc FROM public.clients WHERE id = NEW.client_id FOR SHARE;
  IF v_kyc IS DISTINCT FROM 'verified' THEN
    RAISE EXCEPTION 'Verify your identity before you post a request.' USING ERRCODE = '42501', HINT = 'kyc_required';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_request_verified() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER requests_guard_verified_new BEFORE INSERT ON public.requests
  FOR EACH ROW WHEN (NEW.status IN ('open', 'awaiting_consent')) EXECUTE FUNCTION public.guard_request_verified();
CREATE TRIGGER requests_guard_verified_again BEFORE UPDATE OF status ON public.requests
  FOR EACH ROW WHEN (NEW.status IN ('open', 'awaiting_consent') AND OLD.status NOT IN ('open', 'awaiting_consent'))
  EXECUTE FUNCTION public.guard_request_verified();

SELECT admin.migration_applied('20261223210000_verified_to_post');

COMMIT;
