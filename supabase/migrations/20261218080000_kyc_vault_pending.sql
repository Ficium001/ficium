-- Vault sync for existing clients (follow-up to 20261217200000).
--
-- service_role deliberately has no SELECT on public.kyc_submissions (writes go
-- through kyc_record_outcome()), so ?action=vault-sync got 403 and filed
-- nothing. Rather than widen that grant, this returns exactly what the sync
-- needs: the files of the client's latest submission, only when it is not
-- rejected and nothing from it is in the vault yet. Server only.
--
-- Same bug class, older: the NIC-scan rate limit read and wrote
-- kyc_scan_attempts directly, both refused (403), both errors swallowed, so
-- the limit (10/h per IP before sign-in, per user after) never applied. It now
-- matters more: a signup scan stores a photo. kyc_scan_take() checks and
-- records in one step, serialised per key, and the caller refuses the scan if
-- the call fails (fail closed).

BEGIN;

CREATE FUNCTION public.kyc_vault_pending(p_client uuid)
RETURNS TABLE (submission_id uuid, document_type text, id_document_path text,
               proof_of_address_path text, permit_path text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT s.id, s.document_type, s.id_document_path, s.proof_of_address_path, s.permit_path
  FROM (SELECT * FROM public.kyc_submissions WHERE client_id = p_client
        ORDER BY submitted_at DESC LIMIT 1) s
  WHERE s.status IN ('verified', 'pending_review')
    AND NOT EXISTS (SELECT 1 FROM public.client_vault_document v WHERE v.kyc_submission_id = s.id)
$$;
REVOKE ALL ON FUNCTION public.kyc_vault_pending(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kyc_vault_pending(uuid) TO service_role;

CREATE INDEX IF NOT EXISTS idx_kyc_scan_attempts_ip_time ON public.kyc_scan_attempts (ip_hash, created_at);
CREATE INDEX IF NOT EXISTS idx_kyc_scan_attempts_client_time ON public.kyc_scan_attempts (client_id, created_at)
  WHERE client_id IS NOT NULL;

CREATE FUNCTION public.kyc_scan_take(p_ip_hash text, p_client uuid, p_limit integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE used integer;
BEGIN
  IF p_ip_hash IS NULL OR length(p_ip_hash) < 16 OR p_limit < 1 THEN
    RAISE EXCEPTION 'bad scan key' USING ERRCODE = '22023';
  END IF;
  -- One key at a time, so parallel requests can't both slip under the limit.
  PERFORM pg_advisory_xact_lock(hashtext('kyc_scan:' || coalesce(p_client::text, p_ip_hash)));
  IF p_client IS NOT NULL THEN
    SELECT count(*) INTO used FROM public.kyc_scan_attempts
     WHERE client_id = p_client AND created_at >= now() - interval '1 hour';
  ELSE
    SELECT count(*) INTO used FROM public.kyc_scan_attempts
     WHERE ip_hash = p_ip_hash AND client_id IS NULL AND created_at >= now() - interval '1 hour';
  END IF;
  IF used >= p_limit THEN RETURN false; END IF;
  INSERT INTO public.kyc_scan_attempts (ip_hash, client_id) VALUES (p_ip_hash, p_client);
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.kyc_scan_take(text, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kyc_scan_take(text, uuid, integer) TO service_role;

SELECT admin.migration_applied('20261218080000_kyc_vault_pending');

COMMIT;
