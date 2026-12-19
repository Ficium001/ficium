-- KYC UAT findings (KJ, 17 Dec 2026).
--
-- 1. Which KYC fields are mandatory is now policy, set in the app admin site.
--    Five req_* flags join public.kyc_settings and travel the same audited,
--    four-eyes path as the checks: admin DB kyc.check_setting -> outbox
--    'kyc.policy_changed' -> admin._sync_kyc -> here. Making a field optional
--    is "switching off", so it needs a second admin. Core identity fields (ID
--    document, document type and number, date of birth, selfie) are not
--    configurable: without them nothing is verified.
--    Proof of address starts optional (KJ's decision); the admin DB seeds the
--    same value so the two stay in step.
--    The borrower app reads only the req_* flags, through kyc_form_requirements():
--    the fraud-check settings stay admin-only.
--
-- 2. KYC documents land in the borrower's vault, read-only. After a submission
--    that is not rejected, the server copies the ID, proof of address and permit
--    into documents/<uid>/kyc/<submission>/ and files them with
--    kyc_vault_file(). Those rows are source = 'kyc', locked: the borrower can
--    view and share them with a bank but cannot edit or delete them, and the
--    storage objects under <uid>/kyc/ cannot be overwritten or removed by the
--    borrower either. A later decision marks them attested (verified) or
--    withdraws them (rejected). The selfie is never copied (biometric).
--
-- compat: vault_doc_owner is replaced by two narrower policies and
-- documents_storage_policy by three. Every action an installed app performs
-- today is still allowed on the borrower's own non-KYC documents; only the new
-- locked KYC copies are protected.

BEGIN;

-- ------------------------------------------------------------ 1. field rules
ALTER TABLE public.kyc_settings
  ADD COLUMN req_proof_of_address boolean NOT NULL DEFAULT false,
  ADD COLUMN req_address_line1    boolean NOT NULL DEFAULT true,
  ADD COLUMN req_city             boolean NOT NULL DEFAULT true,
  ADD COLUMN req_postal_code      boolean NOT NULL DEFAULT false,
  ADD COLUMN req_permit           boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION admin._sync_kyc(p_event_id uuid, p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE k text; v jsonb; sets text[] := '{}';
  allowed constant text[] := ARRAY['ai_analysis','face_match','duplicate_face','ocr_name_match','proof_of_address',
                                   'velocity_check','document_reuse','liveness_check','mrz_validation','permit_check',
                                   'req_proof_of_address','req_address_line1','req_city','req_postal_code','req_permit'];
BEGIN
  IF jsonb_typeof(p->'checks') <> 'object' THEN RAISE EXCEPTION 'kyc payload has no checks' USING ERRCODE = '22023'; END IF;
  FOR k, v IN SELECT * FROM jsonb_each(p->'checks') LOOP
    IF NOT (k = ANY (allowed)) THEN RAISE EXCEPTION 'unknown KYC check: %', k USING ERRCODE = '22023'; END IF;
    IF jsonb_typeof(v) <> 'boolean' THEN RAISE EXCEPTION 'KYC check % is not boolean', k USING ERRCODE = '22023'; END IF;
    sets := sets || format('%I = %L', k, v::text::boolean);
  END LOOP;
  IF cardinality(sets) = 0 THEN RETURN; END IF;
  PERFORM set_config('ficium.kyc_change_actor', 'admin-db:' || p_event_id, true);
  PERFORM set_config('ficium.kyc_change_reason', 'applied from admin DB, policy version ' || (p->>'version'), true);
  EXECUTE format('UPDATE public.kyc_settings SET %s, updated_at = now() WHERE id = 1', array_to_string(sets, ', '));
  PERFORM set_config('ficium.kyc_change_actor', '', true);
  PERFORM set_config('ficium.kyc_change_reason', '', true);
END $$;
REVOKE ALL ON FUNCTION admin._sync_kyc(uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- What the KYC form must ask for. Field rules only, never the fraud checks.
CREATE FUNCTION public.kyc_form_requirements() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT jsonb_build_object(
    'proof_of_address', s.req_proof_of_address,
    'address_line1',    s.req_address_line1,
    'city',             s.req_city,
    'postal_code',      s.req_postal_code,
    'permit',           s.req_permit)
  FROM public.kyc_settings s WHERE s.id = 1
$$;
REVOKE ALL ON FUNCTION public.kyc_form_requirements() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kyc_form_requirements() TO authenticated, service_role;

-- ------------------------------------------------------- 2. vault KYC copies
ALTER TYPE public.vault_doc_type ADD VALUE IF NOT EXISTS 'proof_of_address';
ALTER TYPE public.vault_doc_type ADD VALUE IF NOT EXISTS 'residence_permit';

ALTER TABLE public.client_vault_document
  ADD COLUMN source text NOT NULL DEFAULT 'upload' CHECK (source IN ('upload', 'kyc')),
  ADD COLUMN locked boolean NOT NULL DEFAULT false,
  ADD COLUMN kyc_submission_id uuid REFERENCES public.kyc_submissions(id),
  ADD CONSTRAINT vault_kyc_copies_locked CHECK (source <> 'kyc' OR (locked AND kyc_submission_id IS NOT NULL));
CREATE UNIQUE INDEX uq_vault_doc_kyc_copy ON public.client_vault_document (kyc_submission_id, doc_type)
  WHERE kyc_submission_id IS NOT NULL;

-- The owner sees all of their documents but changes only unlocked ones.
DROP POLICY vault_doc_owner ON public.client_vault_document;
CREATE POLICY vault_doc_owner_read ON public.client_vault_document FOR SELECT TO authenticated
  USING (client_id = (SELECT auth.uid()));
CREATE POLICY vault_doc_owner_write ON public.client_vault_document FOR ALL TO authenticated
  USING (client_id = (SELECT auth.uid()) AND NOT locked)
  WITH CHECK (client_id = (SELECT auth.uid()) AND NOT locked AND source = 'upload');

-- Belt and braces: whatever the policies say, only the server changes a locked row.
CREATE FUNCTION public.guard_locked_vault_document() RETURNS trigger
LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' AND current_user NOT IN ('postgres', 'supabase_admin') THEN
    IF TG_OP = 'DELETE' AND OLD.locked THEN
      RAISE EXCEPTION 'KYC documents in the vault are read-only' USING ERRCODE = '42501';
    ELSIF TG_OP = 'UPDATE' AND (OLD.locked OR NEW.locked) THEN
      RAISE EXCEPTION 'KYC documents in the vault are read-only' USING ERRCODE = '42501';
    ELSIF TG_OP = 'INSERT' AND (NEW.locked OR NEW.source <> 'upload') THEN
      RAISE EXCEPTION 'only verification can file KYC documents' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
CREATE TRIGGER guard_locked_vault_document BEFORE INSERT OR UPDATE OR DELETE ON public.client_vault_document
  FOR EACH ROW EXECUTE FUNCTION public.guard_locked_vault_document();

-- KYC copies were already checked by verification: no extraction run.
DROP TRIGGER trg_vault_extract ON public.client_vault_document;
CREATE TRIGGER trg_vault_extract AFTER INSERT ON public.client_vault_document
  FOR EACH ROW WHEN (NEW.source = 'upload') EXECUTE FUNCTION vault_extract.on_document_upload();

-- documents bucket: the owner reads everything under <uid>/, writes anything
-- except <uid>/kyc/ (the server's read-only KYC copies).
DROP POLICY documents_storage_policy ON storage.objects;
CREATE POLICY documents_owner_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'documents' AND (SELECT auth.uid())::text = (string_to_array(name, '/'))[1]);
CREATE POLICY documents_owner_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'documents' AND (SELECT auth.uid())::text = (string_to_array(name, '/'))[1]
              AND (string_to_array(name, '/'))[2] IS DISTINCT FROM 'kyc');
CREATE POLICY documents_owner_change ON storage.objects FOR ALL TO authenticated
  USING (bucket_id = 'documents' AND (SELECT auth.uid())::text = (string_to_array(name, '/'))[1]
         AND (string_to_array(name, '/'))[2] IS DISTINCT FROM 'kyc')
  WITH CHECK (bucket_id = 'documents' AND (SELECT auth.uid())::text = (string_to_array(name, '/'))[1]
              AND (string_to_array(name, '/'))[2] IS DISTINCT FROM 'kyc');

-- Files a submission's documents (already copied to documents/<uid>/kyc/<sid>/)
-- into the vault and withdraws the copies from any earlier submission.
CREATE FUNCTION public.kyc_vault_file(p_client uuid, p_submission uuid, p_docs jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE sub public.kyc_submissions; d jsonb; n integer := 0; prefix text;
BEGIN
  SELECT * INTO sub FROM public.kyc_submissions WHERE id = p_submission AND client_id = p_client;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown KYC submission' USING ERRCODE = 'P0002'; END IF;
  IF sub.status = 'rejected' THEN RETURN 0; END IF;
  IF jsonb_typeof(p_docs) <> 'array' THEN RAISE EXCEPTION 'docs must be an array' USING ERRCODE = '22023'; END IF;
  prefix := p_client::text || '/kyc/' || p_submission::text || '/';

  UPDATE public.client_vault_document SET deleted_at = now()
   WHERE client_id = p_client AND source = 'kyc' AND deleted_at IS NULL
     AND kyc_submission_id IS DISTINCT FROM p_submission;

  FOR d IN SELECT * FROM jsonb_array_elements(p_docs) LOOP
    IF left(d->>'storage_path', length(prefix)) <> prefix OR (d->>'storage_path') LIKE '%..%' THEN
      RAISE EXCEPTION 'KYC copy outside the submission folder' USING ERRCODE = '22023';
    END IF;
    IF (d->>'doc_type') NOT IN ('nic', 'passport', 'driving_licence', 'other', 'proof_of_address', 'residence_permit') THEN
      RAISE EXCEPTION 'unexpected KYC document type %', d->>'doc_type' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.client_vault_document (
      client_id, doc_type, storage_path, file_name, file_size_bytes, mime_type,
      extract_status, attested_at, retain_until, source, locked, kyc_submission_id)
    VALUES (
      p_client, (d->>'doc_type')::public.vault_doc_type, d->>'storage_path',
      left(coalesce(d->>'file_name', 'document'), 200), (d->>'file_size_bytes')::integer,
      d->>'mime_type',
      CASE sub.status WHEN 'verified' THEN 'attested' ELSE 'manual_review' END::public.vault_extract_status,
      CASE sub.status WHEN 'verified' THEN now() END,
      (now() + interval '7 years')::date,            -- AML record keeping
      'kyc', true, p_submission)
    ON CONFLICT (kyc_submission_id, doc_type) WHERE kyc_submission_id IS NOT NULL DO NOTHING;
    IF FOUND THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.kyc_vault_file(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kyc_vault_file(uuid, uuid, jsonb) TO service_role;

-- A staff decision on a pending submission settles its vault copies.
CREATE FUNCTION public.kyc_vault_follow_decision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF NEW.status = 'verified' THEN
    UPDATE public.client_vault_document
       SET extract_status = 'attested', attested_at = coalesce(attested_at, now())
     WHERE kyc_submission_id = NEW.id AND deleted_at IS NULL;
  ELSIF NEW.status = 'rejected' THEN
    UPDATE public.client_vault_document SET deleted_at = now()
     WHERE kyc_submission_id = NEW.id AND deleted_at IS NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kyc_vault_follow_decision AFTER UPDATE OF status ON public.kyc_submissions
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.kyc_vault_follow_decision();

SELECT admin.migration_applied('20261217200000_kyc_field_rules_and_vault_copies');

COMMIT;
