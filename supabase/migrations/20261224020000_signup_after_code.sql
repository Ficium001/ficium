-- Sign-up by mobile: the person's details and their agreement are saved by the person who proved the number.
--
-- Supabase creates the account when a code is SENT and ignores details sent with later codes. So whoever typed a
-- number first decided the name on it, and a typo could not be corrected. The app now sends no details with the
-- code; after the code it calls save_signup_details(), which replaces whatever is there.
-- Agreement to the terms was a time from the phone's clock, in data the person can edit, taken before they saw the
-- terms. accept_terms() records it when they press "Create account", with the server's time, and nobody can edit it.
--
-- compat: installed apps sign up by email and do not call either function. They are unaffected.

BEGIN;

CREATE FUNCTION public.save_signup_details(p_first_name text, p_last_name text, p_date_of_birth date, p_gender text, p_country text)
    RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_first text := nullif(btrim(regexp_replace(coalesce(p_first_name, ''), '\s+', ' ', 'g')), '');
  v_last  text := nullif(btrim(regexp_replace(coalesce(p_last_name, ''), '\s+', ' ', 'g')), '');
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_signed_in'); END IF;
  IF v_first IS NULL OR v_last IS NULL OR length(v_first) > 100 OR length(v_last) > 100
     OR p_date_of_birth IS NULL OR p_date_of_birth < DATE '1900-01-01'
     OR coalesce(p_country, '') !~ '^[A-Z]{2}$' OR coalesce(p_gender, 'M') NOT IN ('M', 'F') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  IF p_date_of_birth > (current_date - interval '18 years')::date THEN
    RETURN jsonb_build_object('ok', false, 'error', 'under_age');
  END IF;
  -- Only before the ID check: afterwards the identity is locked (20261223200000_identity_lock).
  UPDATE public.clients
     SET first_name = v_first, middle_name = NULL, last_name = v_last, full_name = v_first || ' ' || v_last,
         date_of_birth = p_date_of_birth, gender = p_gender, country = p_country
   WHERE id = v_uid AND kyc_status = 'pending';
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'locked'); END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE TABLE public.legal_acceptance (
  client_id       uuid        NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  terms_version   text        NOT NULL CHECK (terms_version ~ '^[0-9A-Za-z._-]{1,20}$'),
  privacy_version text        NOT NULL CHECK (privacy_version ~ '^[0-9A-Za-z._-]{1,20}$'),
  accepted_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, terms_version, privacy_version)
);
COMMENT ON TABLE public.legal_acceptance IS
  'Which terms and privacy notice a client agreed to, and when (server time). Written only by accept_terms(); never changed.';
ALTER TABLE public.legal_acceptance ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.legal_acceptance FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.legal_acceptance TO authenticated, service_role;
GRANT SELECT ON public.legal_acceptance TO ci_readonly;   -- to lock it for the schema dump; no policy, so it sees no row
CREATE POLICY legal_acceptance_own ON public.legal_acceptance FOR SELECT TO authenticated
  USING (client_id = (SELECT auth.uid()));

CREATE FUNCTION public.accept_terms(p_terms_version text, p_privacy_version text) RETURNS timestamptz
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE v_uid uuid := auth.uid(); v_at timestamptz;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not signed in' USING ERRCODE = '28000'; END IF;
  INSERT INTO public.legal_acceptance (client_id, terms_version, privacy_version)
  VALUES (v_uid, p_terms_version, p_privacy_version)
  ON CONFLICT DO NOTHING;   -- the first agreement to a version stands
  SELECT accepted_at INTO v_at FROM public.legal_acceptance
   WHERE client_id = v_uid AND terms_version = p_terms_version AND privacy_version = p_privacy_version;
  RETURN v_at;
END $$;

REVOKE ALL ON FUNCTION public.save_signup_details(text, text, date, text, text), public.accept_terms(text, text)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.save_signup_details(text, text, date, text, text), public.accept_terms(text, text)
  TO authenticated;

-- A trigger's function, for nobody to call. The file that made it left the default rights, which differ between live
-- and a database built from the files.
REVOKE ALL ON FUNCTION public.handle_user_contact_change() FROM PUBLIC, anon, authenticated, service_role;

SELECT admin.migration_applied('20261224020000_signup_after_code');

COMMIT;
