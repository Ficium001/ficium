-- A verified identity stays the one that was checked.
--
-- Until now a signed-in client could change any column of their own row through the API: a name or date of birth
-- after passing the ID check (still "verified", and sent to the bank on acceptance), or an email address that is
-- not theirs (invitations to a joint request are matched on it).
--
-- 1. Clients may update only what the app's two profile forms write. Everything else is set by the server: the ID
--    check (date of birth, nationality, ...), sign-in (email, phone) or an admin (review notes).
-- 2. The name is locked while the client is verified or under review.
-- 3. reopen_identity() is the way to change it: verified status ends, the name unlocks, and a new ID check is needed.
--    Refused while a request is live, so no bank sees a different person than the one it bid for.
--
-- compat: installed apps write only the six columns granted below (checked back to September 2026). Their name form
-- is refused for a verified client; address and country still save.

BEGIN;

REVOKE UPDATE ON public.clients FROM authenticated, anon;
GRANT UPDATE (first_name, last_name, full_name, country, address_line_1, city) ON public.clients TO authenticated;

CREATE FUNCTION public.guard_client_identity() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  -- current_user is the caller's API role; the ID check and sign-in run as their owner and pass.
  IF current_user IN ('authenticated', 'anon')
     AND OLD.kyc_status IN ('verified', 'pending_review', 'under_review')
     AND (NEW.first_name, NEW.middle_name, NEW.last_name, NEW.full_name)
         IS DISTINCT FROM (OLD.first_name, OLD.middle_name, OLD.last_name, OLD.full_name) THEN
    RAISE EXCEPTION 'identity_locked' USING ERRCODE = '42501',
      HINT = 'The name was checked against an ID. reopen_identity() starts a change.';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_client_identity() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER clients_guard_identity BEFORE UPDATE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.guard_client_identity();

CREATE FUNCTION public.reopen_identity() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_kyc public.kyc_status;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_signed_in'); END IF;
  -- The row lock also holds back a request being posted at the same moment (its foreign key needs this row).
  SELECT kyc_status INTO v_kyc FROM public.clients WHERE id = v_uid FOR UPDATE;
  IF v_kyc IS DISTINCT FROM 'verified' THEN RETURN jsonb_build_object('ok', false, 'error', 'not_verified'); END IF;
  IF EXISTS (SELECT 1 FROM public.requests r
              WHERE r.status IN ('open', 'awaiting_consent')
                AND (r.client_id = v_uid OR EXISTS (SELECT 1 FROM public.request_participant p
                                                     WHERE p.request_id = r.id AND p.client_id = v_uid))) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'request_live');
  END IF;
  UPDATE public.clients SET kyc_status = 'pending' WHERE id = v_uid;   -- recorded by the existing audit trigger
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.reopen_identity() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.reopen_identity() TO authenticated;

SELECT admin.migration_applied('20261223200000_identity_lock');

COMMIT;
