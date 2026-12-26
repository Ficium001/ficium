-- A document a client sent to a bank can't be changed any more, and a way to put a real mistake right.
--
--  1. Locked when sent. The moment a document goes to a bank it is locked in the client's vault: not removed, not
--     edited, not swapped. (The bank keeps its own copy with a fingerprint; this keeps ours the same as theirs.)
--     A send that fails unlocks it again.
--  2. Files are written once. Clients could overwrite or delete any file in their folder, whatever its record said.
--     Now they can only add and read. Removing a document hides its record; the file stays as long as the law asks.
--  3. Help from Ficium. A client writes to us from the app: a mistake in a document, a problem, a question or a
--     complaint. Staff answer from the admin site, and the client reads and replies in the app.
--  4. Unlocking is a decision taken in the admin site and arrives here signed (topic document.lock_changed): the
--     client may send the right document in its place, for a few days. Or a wrong type or date is corrected.
--     Documents from the ID check are never unlocked: a wrong one means a new ID check (reopen_identity).
--
-- Apply before the app that uses it, and before ficium-portal-api accepts a replacement.
-- compat: no phone app was ever released (Dec 2026). The storage policy dropped here was used by no version of the
-- API: it only adds files and reads them.

BEGIN;

-- ── 1. Locked when sent ─────────────────────────────────────────────────────
ALTER TABLE public.client_vault_document
  ADD COLUMN unlocked_until timestamptz,
  ADD CONSTRAINT vault_unlock_uploads_only CHECK (unlocked_until IS NULL OR (locked AND source = 'upload'));
COMMENT ON COLUMN public.client_vault_document.locked IS 'Filed by the ID check, or sent to a bank. The client cannot change it.';
COMMENT ON COLUMN public.client_vault_document.unlocked_until IS 'Ficium allowed a correction until then. After that it is locked again by itself.';

DROP POLICY vault_doc_owner_write ON public.client_vault_document;
CREATE POLICY vault_doc_owner_write ON public.client_vault_document TO authenticated
  USING (client_id = (SELECT auth.uid()) AND (NOT locked OR unlocked_until > now()))
  WITH CHECK (client_id = (SELECT auth.uid()) AND (NOT locked OR unlocked_until > now()) AND source = 'upload');

-- Whatever the policies say: only the server locks, unlocks or repoints a document, and a sent one is never deleted.
CREATE OR REPLACE FUNCTION public.guard_locked_vault_document() RETURNS trigger
LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' AND current_user NOT IN ('postgres', 'supabase_admin') THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.locked OR NEW.unlocked_until IS NOT NULL OR NEW.source <> 'upload' THEN
        RAISE EXCEPTION 'only verification can file KYC documents' USING ERRCODE = '42501';
      END IF;
    ELSIF OLD.locked AND (TG_OP = 'DELETE' OR OLD.unlocked_until IS NULL OR OLD.unlocked_until <= now()) THEN
      RAISE EXCEPTION 'this document is locked' USING ERRCODE = '42501';
    ELSIF TG_OP = 'UPDATE' AND (NEW.locked, NEW.unlocked_until, NEW.storage_path, NEW.client_id, NEW.source, NEW.kyc_submission_id)
          IS DISTINCT FROM (OLD.locked, OLD.unlocked_until, OLD.storage_path, OLD.client_id, OLD.source, OLD.kyc_submission_id) THEN
      RAISE EXCEPTION 'only Ficium can change this about a document' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;

/** The vault document behind what the bank has for one item: the last one that arrived. */
CREATE FUNCTION integration.sent_document(p_pipeline uuid, p_requirement uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT s.vault_document_id FROM integration.document_submission s
   WHERE s.pipeline_id = p_pipeline AND s.requirement_id = p_requirement AND s.status = 'completed'
   ORDER BY s.completed_at DESC LIMIT 1
$$;
/** May the client send another one in its place? Closes by itself once the new one arrives (it is locked). */
CREATE FUNCTION integration.correction_open(p_pipeline uuid, p_requirement uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.client_vault_document v
                  WHERE v.id = integration.sent_document(p_pipeline, p_requirement) AND v.unlocked_until > now())
$$;
REVOKE ALL ON FUNCTION integration.sent_document(uuid, uuid), integration.correction_open(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.integration_start_document_submission(p_client_id uuid, p_pipeline_id uuid, p_requirement_id uuid, p_source text, p_vault_document_id uuid, p_document_date date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'integration', 'public'
AS $function$
DECLARE v_id uuid; v_item jsonb;
BEGIN
  SELECT e INTO v_item FROM integration.deal_documents s, jsonb_array_elements(s.documents) e
   WHERE s.pipeline_id = p_pipeline_id AND s.client_id = p_client_id
     AND e ->> 'requirement_id' = p_requirement_id::text;
  IF v_item IS NULL THEN RAISE EXCEPTION 'DOC_NOT_REQUESTED'; END IF;
  IF v_item ->> 'provided_by' <> 'borrower' THEN RAISE EXCEPTION 'DOC_NOT_FROM_BORROWER'; END IF;
  IF v_item ->> 'status' IN ('verified', 'waived') THEN RAISE EXCEPTION 'DOC_ALREADY_DONE'; END IF;
  -- The bank has one already. It is replaced only while Ficium has unlocked it.
  IF v_item ->> 'status' = 'received' AND NOT integration.correction_open(p_pipeline_id, p_requirement_id) THEN
    RAISE EXCEPTION 'DOC_LOCKED';
  END IF;
  IF p_source = 'vault' THEN
    PERFORM 1 FROM public.client_vault_document v
     WHERE v.id = p_vault_document_id AND v.client_id = p_client_id AND v.deleted_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'DOC_VAULT_NOT_FOUND'; END IF;
    IF p_document_date IS NULL THEN RAISE EXCEPTION 'DOC_VAULT_UNDATED'; END IF;
    IF (v_item ->> 'max_age_days') IS NOT NULL
       AND p_document_date < current_date - (v_item ->> 'max_age_days')::int THEN
      RAISE EXCEPTION 'DOC_VAULT_TOO_OLD';
    END IF;
  END IF;
  INSERT INTO integration.document_submission
      (pipeline_id, requirement_id, client_id, source, vault_document_id, document_date)
  VALUES (p_pipeline_id, p_requirement_id, p_client_id, p_source, p_vault_document_id, p_document_date)
  RETURNING id INTO v_id;
  -- Locked before the file is read, so what the bank gets is what stays here.
  UPDATE public.client_vault_document SET locked = true
   WHERE id = p_vault_document_id AND client_id = p_client_id AND NOT locked;
  RETURN v_id;
END $function$;

CREATE OR REPLACE FUNCTION public.integration_finish_document_submission(p_submission_id uuid, p_ok boolean, p_upload_id uuid, p_sha256 text, p_error text, p_bank_name text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'integration', 'public'
AS $function$
DECLARE s integration.document_submission%ROWTYPE;
BEGIN
  UPDATE integration.document_submission
     SET status = CASE WHEN p_ok THEN 'completed' ELSE 'failed' END, upload_id = p_upload_id,
         sha256 = p_sha256, error = left(p_error, 500), completed_at = now()
   WHERE id = p_submission_id AND status = 'started'
  RETURNING * INTO s;
  IF NOT FOUND THEN RAISE EXCEPTION 'DOC_SUBMISSION_NOT_OPEN'; END IF;
  -- It never reached the bank, and no other bank has it: the client's to change again.
  IF NOT p_ok THEN
    UPDATE public.client_vault_document v SET locked = false, unlocked_until = NULL
     WHERE v.id = s.vault_document_id AND v.source = 'upload'
       AND NOT EXISTS (SELECT 1 FROM integration.document_submission o
                        WHERE o.vault_document_id = v.id AND o.id <> s.id
                          AND (o.status = 'completed' OR (o.status = 'started' AND o.created_at > now() - interval '15 minutes')));
  END IF;
  IF p_ok AND s.source = 'vault' THEN
    INSERT INTO public.client_vault_access_log (document_id, client_id, action, actor_id)
    VALUES (s.vault_document_id, s.client_id, 'share:' || coalesce(p_bank_name, 'bank') || ':' || s.pipeline_id, s.client_id);
  END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.integration_deal_documents_for(p_client_id uuid, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'integration'
AS $function$
  SELECT jsonb_build_object('pipeline_id', s.pipeline_id, 'request_id', s.request_id, 'bid_id', s.bid_id,
                            'documents', (
             SELECT coalesce(jsonb_agg(e || jsonb_build_object(
                      'sent_document_id', integration.sent_document(s.pipeline_id, (e ->> 'requirement_id')::uuid),
                      'correction_open', integration.correction_open(s.pipeline_id, (e ->> 'requirement_id')::uuid)) ORDER BY n), '[]')
               FROM jsonb_array_elements(s.documents) WITH ORDINALITY x(e, n)), 'updated_at', s.updated_at)
    FROM integration.deal_documents s
   WHERE s.client_id = p_client_id AND s.request_id = p_request_id;
$function$;

UPDATE public.client_vault_document v SET locked = true
 WHERE NOT v.locked AND EXISTS (SELECT 1 FROM integration.document_submission s WHERE s.vault_document_id = v.id AND s.status = 'completed');

-- ── 2. Files are written once ───────────────────────────────────────────────
DROP POLICY documents_owner_change ON storage.objects;   -- documents_owner_insert and documents_owner_read stay

-- ── 3. Help from Ficium ─────────────────────────────────────────────────────
CREATE SEQUENCE public.help_request_ref;
CREATE TABLE public.help_request (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref          text NOT NULL UNIQUE DEFAULT 'H-' || lpad(nextval('public.help_request_ref')::text, 5, '0'),
  client_id    uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('document', 'problem', 'question', 'complaint')),
  document_id  uuid REFERENCES public.client_vault_document(id) ON DELETE SET NULL,
  status       text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'in_review', 'needs_you', 'answered', 'withdrawn')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.help_request IS 'A client asking Ficium for help. The decisions and deadlines are kept in the admin database.';
CREATE INDEX help_request_client_idx ON public.help_request (client_id, created_at DESC);
CREATE INDEX help_request_open_idx ON public.help_request (created_at) WHERE status IN ('sent', 'in_review', 'needs_you');
CREATE INDEX help_request_document_idx ON public.help_request (document_id) WHERE document_id IS NOT NULL;
CREATE TABLE public.help_message (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id   uuid NOT NULL REFERENCES public.help_request(id) ON DELETE CASCADE,
  from_client  boolean NOT NULL,
  reply_no     integer,   -- Ficium's own number for its reply: the same one arriving twice is written once
  body         text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (request_id, reply_no),
  CHECK (from_client = (reply_no IS NULL))
);
CREATE INDEX help_message_request_idx ON public.help_message (request_id, id);
ALTER TABLE public.help_request ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.help_message ENABLE ROW LEVEL SECURITY;
-- Only through the functions below, for the service key too. Said in full, because what a new table is given by default differs between databases.
REVOKE ALL ON public.help_request, public.help_message FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.help_request_ref FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.help_message_id_seq FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION integration.help_view(h public.help_request) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT jsonb_build_object('id', h.id, 'ref', h.ref, 'kind', h.kind, 'status', h.status, 'created_at', h.created_at, 'updated_at', h.updated_at,
    'document', (SELECT jsonb_build_object('id', v.id, 'doc_type', v.doc_type, 'file_name', v.file_name, 'doc_date', v.doc_date,
                          'unlocked_until', CASE WHEN v.unlocked_until > now() THEN v.unlocked_until END)
                   FROM public.client_vault_document v WHERE v.id = h.document_id),
    'messages', (SELECT coalesce(jsonb_agg(jsonb_build_object('from_client', m.from_client, 'body', m.body, 'at', m.created_at) ORDER BY m.created_at, m.id), '[]')
                   FROM public.help_message m WHERE m.request_id = h.id))
$$;
REVOKE ALL ON FUNCTION integration.help_view(public.help_request) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.my_help_requests() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(jsonb_agg(integration.help_view(h) ORDER BY h.updated_at DESC), '[]')
    FROM (SELECT * FROM public.help_request WHERE client_id = auth.uid() ORDER BY updated_at DESC LIMIT 50) h
$$;

CREATE FUNCTION public.ask_for_help(p_kind text, p_text text, p_document_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE me uuid := auth.uid(); t text := btrim(coalesce(p_text, '')); d public.client_vault_document; h public.help_request;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000'; END IF;
  IF length(t) NOT BETWEEN 10 AND 2000 THEN
    RAISE EXCEPTION 'Tell us what happened, in 10 to 2000 characters.' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.clients WHERE id = me FOR UPDATE;   -- one at a time per client, so the limit holds
  IF (SELECT count(*) FROM public.help_request WHERE client_id = me AND status IN ('sent', 'in_review', 'needs_you')) >= 5 THEN
    RAISE EXCEPTION 'You have 5 requests open with us. Add to one of those, or wait for our answer.' USING ERRCODE = '22023';
  END IF;
  IF (p_kind = 'document') IS DISTINCT FROM (p_document_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Choose the document this is about.' USING ERRCODE = '22023';
  END IF;
  IF p_document_id IS NOT NULL THEN
    SELECT * INTO d FROM public.client_vault_document WHERE id = p_document_id AND client_id = me AND deleted_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'We couldn''t find this document.' USING ERRCODE = '22023'; END IF;
    IF d.source = 'kyc' THEN
      RAISE EXCEPTION 'This came from your ID check. To change it, do the ID check again from your profile.' USING ERRCODE = '22023';
    END IF;
    IF NOT d.locked OR d.unlocked_until > now() THEN
      RAISE EXCEPTION 'You can change this document yourself.' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM public.help_request WHERE document_id = d.id AND status IN ('sent', 'in_review', 'needs_you')) THEN
      RAISE EXCEPTION 'You already asked us about this document.' USING ERRCODE = '22023';
    END IF;
  END IF;
  INSERT INTO public.help_request (client_id, kind, document_id) VALUES (me, p_kind, p_document_id) RETURNING * INTO h;
  INSERT INTO public.help_message (request_id, from_client, body) VALUES (h.id, true, t);
  RETURN integration.help_view(h);
END $$;

/** Adds to an open request, or takes it back (p_text null). */
CREATE FUNCTION public.continue_help_request(p_id uuid, p_text text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE h public.help_request; t text := btrim(p_text);
BEGIN
  SELECT * INTO h FROM public.help_request WHERE id = p_id AND client_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'We couldn''t find this request.' USING ERRCODE = '22023'; END IF;
  IF h.status IN ('answered', 'withdrawn') THEN RAISE EXCEPTION 'This one is closed. Send us a new one.' USING ERRCODE = '22023'; END IF;
  IF t IS NULL THEN
    UPDATE public.help_request SET status = 'withdrawn', updated_at = now() WHERE id = h.id RETURNING * INTO h;
  ELSE
    IF length(t) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Write up to 2000 characters.' USING ERRCODE = '22023'; END IF;
    IF (SELECT count(*) FROM public.help_message WHERE request_id = h.id AND from_client) >= 50 THEN
      RAISE EXCEPTION 'That is a lot of messages. Wait for our answer first.' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.help_message (request_id, from_client, body) VALUES (h.id, true, t);
    UPDATE public.help_request SET status = CASE WHEN status = 'needs_you' THEN 'in_review' ELSE status END, updated_at = now()
     WHERE id = h.id RETURNING * INTO h;
  END IF;
  RETURN integration.help_view(h);
END $$;
REVOKE ALL ON FUNCTION public.my_help_requests(), public.ask_for_help(text, text, uuid), public.continue_help_request(uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.my_help_requests(), public.ask_for_help(text, text, uuid), public.continue_help_request(uuid, text) TO authenticated;

/** What a bank has of it: [{ item, status }]. "verified" can't be replaced any more. The bank itself is not named. */
CREATE FUNCTION integration.sent_for(p_document uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('item', e ->> 'name', 'status', e ->> 'status')), '[]')
    FROM integration.document_submission s
    JOIN integration.deal_documents k ON k.pipeline_id = s.pipeline_id
    CROSS JOIN LATERAL jsonb_array_elements(k.documents) e
   WHERE s.vault_document_id = p_document AND s.status = 'completed' AND e ->> 'requirement_id' = s.requirement_id::text
     AND integration.sent_document(s.pipeline_id, s.requirement_id) = p_document
$$;
REVOKE ALL ON FUNCTION integration.sent_for(uuid) FROM PUBLIC, anon, authenticated;

-- What the admin site reads (signed calls, service role). Never the file itself: staff see what a document is, not what is in it.
CREATE FUNCTION public.admin_help_requests(p_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(jsonb_agg(integration.help_view(h) || jsonb_build_object('client_id', c.id, 'name', coalesce(nullif(btrim(c.full_name), ''), 'No name'),
           'contact', coalesce(nullif(c.email, ''), nullif(c.phone, ''), 'In the app'),
           'sent_for', CASE WHEN h.document_id IS NOT NULL THEN integration.sent_for(h.document_id) END) ORDER BY h.created_at), '[]')
    FROM (SELECT * FROM public.help_request
           WHERE CASE WHEN p_id IS NOT NULL THEN id = p_id
                      ELSE status IN ('sent', 'in_review', 'needs_you') OR updated_at > now() - interval '30 days' END
           ORDER BY (status IN ('sent', 'in_review', 'needs_you')) DESC, created_at LIMIT 300) h
    JOIN public.clients c ON c.id = h.client_id
$$;
/** The documents a client sent to banks, for a mistake reported by phone or email. */
CREATE FUNCTION public.admin_sent_documents(p_client_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'doc_type', v.doc_type, 'file_name', v.file_name, 'doc_date', v.doc_date,
           'unlocked_until', CASE WHEN v.unlocked_until > now() THEN v.unlocked_until END, 'sent_for', integration.sent_for(v.id),
           'sent_at', (SELECT max(s.completed_at) FROM integration.document_submission s WHERE s.vault_document_id = v.id AND s.status = 'completed'))
           ORDER BY v.created_at DESC), '[]')
    FROM public.client_vault_document v
   WHERE v.client_id = p_client_id AND v.source = 'upload' AND v.locked AND v.deleted_at IS NULL
$$;
REVOKE ALL ON FUNCTION public.admin_help_requests(uuid), public.admin_sent_documents(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_help_requests(uuid), public.admin_sent_documents(uuid) TO service_role;

-- ── 4. What Ficium decides ──────────────────────────────────────────────────
-- Both events carry everything decided so far, not only the last step: one that arrives late or never loses nothing.
CREATE FUNCTION admin._sync_help_request(p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE h public.help_request; v_status text := p->>'status'; v_last text;
BEGIN
  IF v_status IS NULL OR v_status NOT IN ('in_review', 'needs_you', 'answered') OR jsonb_typeof(p->'replies') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid help request event' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO h FROM public.help_request WHERE id = (p->>'request_id')::uuid FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;   -- the client's account is gone, and the request with it
  WITH added AS (
    INSERT INTO public.help_message (request_id, from_client, reply_no, body, created_at)
    SELECT h.id, false, (r->>'n')::int, btrim(r->>'text'), (r->>'at')::timestamptz FROM jsonb_array_elements(p->'replies') r
    ON CONFLICT (request_id, reply_no) DO NOTHING RETURNING reply_no, body)
  SELECT body INTO v_last FROM added ORDER BY reply_no DESC LIMIT 1;
  UPDATE public.help_request SET status = CASE WHEN status = 'withdrawn' THEN status ELSE v_status END, updated_at = now() WHERE id = h.id;
  IF v_last IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
    VALUES (h.client_id, 'help_reply', CASE v_status WHEN 'in_review' THEN 'Ficium wrote to you' WHEN 'needs_you' THEN 'We have a question for you' ELSE 'We have answered you' END,
            left(v_last, 200), '/help', jsonb_build_object('help_request_id', h.id));
  END IF;
END $$;

CREATE FUNCTION admin._sync_document_lock(p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE d public.client_vault_document; was public.client_vault_document; v_until timestamptz := (p->>'unlocked_until')::timestamptz;
        v_unlocked boolean; v_corrected boolean;
BEGIN
  IF coalesce(length(p->>'reason'), 0) < 10 OR (p->>'approved_by_id') IS NULL OR v_until > now() + interval '31 days' THEN
    RAISE EXCEPTION 'invalid document event' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO was FROM public.client_vault_document WHERE id = (p->>'document_id')::uuid AND client_id = (p->>'client_id')::uuid FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;   -- the client's account is gone, and the document with it
  IF was.source <> 'upload' OR NOT was.locked THEN RAISE EXCEPTION 'this document is not one Ficium unlocks' USING ERRCODE = '22023'; END IF;
  UPDATE public.client_vault_document SET
      unlocked_until = CASE WHEN v_until > now() THEN v_until ELSE unlocked_until END,
      doc_type = coalesce((p->>'doc_type')::public.vault_doc_type, doc_type),
      doc_date = coalesce((p->>'doc_date')::date, doc_date)
   WHERE id = was.id RETURNING * INTO d;
  v_unlocked  := d.unlocked_until IS DISTINCT FROM was.unlocked_until;
  v_corrected := (d.doc_type, d.doc_date) IS DISTINCT FROM (was.doc_type, was.doc_date);
  INSERT INTO public.audit_events (client_id, actor_id, actor_type, action_category, event_label, resource_type, resource_id, state_before, state_after, outcome, outcome_note)
  VALUES (d.client_id, (p->>'approved_by_id')::uuid, 'ficium_admin', CASE WHEN v_unlocked THEN 'document.unlock' ELSE 'document.correct' END,
          CASE WHEN v_unlocked THEN 'Document unlocked by Ficium' ELSE 'Document details corrected by Ficium' END, 'vault_document', d.id,
          jsonb_build_object('doc_type', was.doc_type, 'doc_date', was.doc_date, 'unlocked_until', was.unlocked_until),
          jsonb_build_object('doc_type', d.doc_type, 'doc_date', d.doc_date, 'unlocked_until', d.unlocked_until, 'asked_by', p->>'asked_by', 'approved_by', p->>'approved_by'),
          'success', left(p->>'reason', 500));
  IF v_unlocked OR v_corrected THEN
    INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
    VALUES (d.client_id, 'help_reply', CASE WHEN v_unlocked THEN 'You can now correct your document' ELSE 'We corrected your document''s details' END,
            CASE WHEN v_unlocked THEN 'Send the bank the right one by ' || to_char(d.unlocked_until AT TIME ZONE 'Indian/Mauritius', 'FMDD FMMonth') || '. After that it locks again.'
                 ELSE 'The file itself has not changed.' END,
            CASE WHEN v_unlocked THEN '/requests' ELSE '/vault' END, jsonb_build_object('document_id', d.id));
  END IF;
END $$;
REVOKE ALL ON FUNCTION admin._sync_help_request(jsonb), admin._sync_document_lock(jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION admin.sync_apply(p_event_id uuid, p_topic text, p_aggregate_type text, p_aggregate_id text, p_version bigint, p_payload jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE cur bigint; outcome text;
BEGIN
  IF p_event_id IS NULL OR p_version IS NULL OR p_version < 1 OR p_payload IS NULL THEN
    RAISE EXCEPTION 'invalid sync event' USING ERRCODE = '22023';
  END IF;
  -- topic, aggregate and payload must agree: no cross-wiring
  IF NOT (
       (p_topic IN ('offer.listing_upserted','offer.listing_removed') AND p_aggregate_type = 'offer'
          AND p_aggregate_id = p_payload->>'id')
    OR (p_topic = 'kyc.policy_changed' AND p_aggregate_type = 'kyc_policy' AND p_aggregate_id = 'global'
          AND (p_payload->>'version')::bigint = p_version)
    OR (p_topic = 'config.setting_changed' AND p_aggregate_type = 'setting' AND p_aggregate_id = p_payload->>'key'
          AND (p_payload->>'version')::bigint = p_version)
    OR (p_topic = 'kyc.case_decided' AND p_aggregate_type = 'kyc_submission'
          AND p_aggregate_id = p_payload->>'submission_id' AND p_version = 1)
    OR (p_topic = 'client.access_changed' AND p_aggregate_type = 'client'
          AND p_aggregate_id = p_payload->>'client_id' AND (p_payload->>'version')::bigint = p_version)
    OR (p_topic = 'app.release_policy_changed' AND p_aggregate_type = 'app_release'
          AND p_aggregate_id = p_payload->>'platform' AND (p_payload->>'version')::bigint = p_version)
    OR (p_topic = 'api.channel_policy_changed' AND p_aggregate_type = 'api_channel'
          AND p_aggregate_id = p_payload->>'channel' AND (p_payload->>'version')::bigint = p_version)
    OR (p_topic = 'help.request_updated' AND p_aggregate_type = 'help_request'
          AND p_aggregate_id = p_payload->>'request_id' AND (p_payload->>'version')::bigint = p_version)
    OR (p_topic = 'document.lock_changed' AND p_aggregate_type = 'vault_document'
          AND p_aggregate_id = p_payload->>'document_id' AND (p_payload->>'version')::bigint = p_version)
    OR (p_topic = 'catalog.published' AND p_aggregate_type = 'catalog' AND p_aggregate_id = 'global'
          AND (p_payload->>'version')::bigint = p_version)) THEN
    RAISE EXCEPTION 'unknown topic or inconsistent event %', p_topic USING ERRCODE = '22023';
  END IF;

  IF EXISTS (SELECT 1 FROM admin.sync_log WHERE event_id = p_event_id) THEN RETURN 'duplicate'; END IF;

  INSERT INTO admin.sync_state (aggregate_type, aggregate_id, applied_version, last_event_id)
  VALUES (p_aggregate_type, p_aggregate_id, 0, p_event_id) ON CONFLICT DO NOTHING;
  SELECT applied_version INTO cur FROM admin.sync_state
   WHERE aggregate_type = p_aggregate_type AND aggregate_id = p_aggregate_id FOR UPDATE;

  IF p_version <= cur THEN
    outcome := 'stale';
  ELSE
    CASE p_topic
      WHEN 'offer.listing_upserted' THEN PERFORM admin._sync_offer_upsert(p_payload);
      WHEN 'offer.listing_removed'  THEN DELETE FROM public.offer_listing WHERE id = (p_payload->>'id')::uuid;
      WHEN 'kyc.policy_changed'     THEN PERFORM admin._sync_kyc(p_event_id, p_payload);
      WHEN 'config.setting_changed' THEN PERFORM admin._sync_config(p_payload);
      WHEN 'kyc.case_decided'       THEN PERFORM admin._sync_kyc_decision(p_payload);
      WHEN 'client.access_changed'  THEN PERFORM admin._sync_client_access(p_payload);
      WHEN 'app.release_policy_changed' THEN PERFORM admin._sync_app_release(p_payload);
      WHEN 'api.channel_policy_changed' THEN PERFORM admin._sync_api_channel(p_payload);
      WHEN 'help.request_updated'   THEN PERFORM admin._sync_help_request(p_payload);
      WHEN 'document.lock_changed'  THEN PERFORM admin._sync_document_lock(p_payload);
      WHEN 'catalog.published'      THEN PERFORM admin._sync_catalog(p_payload);
    END CASE;
    UPDATE admin.sync_state SET applied_version = p_version, last_event_id = p_event_id, applied_at = now()
     WHERE aggregate_type = p_aggregate_type AND aggregate_id = p_aggregate_id;
    outcome := 'applied';
  END IF;

  INSERT INTO admin.sync_log (event_id, topic, aggregate_type, aggregate_id, aggregate_version, outcome)
  VALUES (p_event_id, p_topic, p_aggregate_type, p_aggregate_id, p_version, outcome)
  ON CONFLICT (event_id) DO NOTHING;
  RETURN outcome;
END $function$;

-- The email that says we replied. It always comes: the client asked. The words are settings in the app admin site.
INSERT INTO admin.platform_config (key, value, value_type, description) VALUES
  ('alerts.help.on',      'true', 'boolean', 'help: email on or off'),
  ('alerts.help.subject', '"Ficium has replied to you"', 'string', 'help: subject'),
  ('alerts.help.body',    '"There is a reply to what you asked us. Sign in to read it."', 'string', 'help: text. {product} is replaced');
CREATE OR REPLACE FUNCTION integration.alert_for(p_kind text, p_meta jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT CASE p_kind
    WHEN 'bid_received' THEN 'new_offer'
    WHEN 'request_expiring' THEN 'offer_ending'  WHEN 'bidding_closed' THEN 'offer_ending'
    WHEN 'bank_answer' THEN 'bank_answer'        WHEN 'bank_answer_late' THEN 'bank_late'
    WHEN 'chat_message' THEN 'message'           WHEN 'kyc_decision' THEN 'id_check'
    WHEN 'help_reply' THEN 'help'
    WHEN 'money_question' THEN 'money'           WHEN 'bid_expired' THEN 'no_offers'
    WHEN 'request_rejected' THEN CASE WHEN p_meta ->> 'reason' = 'deal_declined' THEN 'bank_answer' END
  END
$function$;

CREATE OR REPLACE FUNCTION public.claim_alert_emails(p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r jsonb;
BEGIN
  -- Read in the app already, or nowhere to send it: nothing to say. The bank's answer is always sent.
  UPDATE integration.alert_email q SET state = 'skipped', done_at = now(),
         error = CASE WHEN n.read_at IS NULL THEN 'no email address' END
    FROM public.notifications n LEFT JOIN public.clients c ON c.id = n.user_id
   WHERE n.id = q.notification_id AND q.state = 'waiting' AND q.due_at <= now()
     AND ((n.read_at IS NOT NULL AND q.alert <> 'bank_answer') OR coalesce(c.email, '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');

  WITH due AS (
    SELECT q.notification_id FROM integration.alert_email q
     WHERE (q.state = 'waiting' AND q.due_at <= now()) OR (q.state = 'sending' AND q.lease_until < now())
     ORDER BY q.due_at LIMIT least(greatest(p_limit, 1), 200) FOR UPDATE SKIP LOCKED),
  mine AS (
    UPDATE integration.alert_email q SET state = 'sending', attempts = q.attempts + 1, lease_until = now() + interval '5 minutes'
      FROM due WHERE q.notification_id = due.notification_id RETURNING q.*),
  one AS (
    SELECT m.client_id, m.alert, jsonb_agg(m.notification_id ORDER BY m.notification_id) AS ids, count(*) AS n,
           (array_agg(n.link ORDER BY n.created_at DESC))[1] AS link, count(DISTINCT n.link) AS links,
           (array_agg(n.metadata ->> 'request_id' ORDER BY n.created_at DESC))[1] AS request_id
      FROM mine m JOIN public.notifications n ON n.id = m.notification_id GROUP BY m.client_id, m.alert)
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'ids', o.ids, 'alert', o.alert, 'count', o.n, 'to', c.email,
           'name', coalesce(nullif(btrim(c.first_name), ''), nullif(split_part(btrim(c.full_name), ' ', 1), '')),
           'link', CASE WHEN o.links = 1 THEN o.link ELSE '/requests' END, 'product', q.product_type::text,
           'subject', integration.setting('alerts.' || o.alert || '.subject') #>> '{}',
           'body', integration.setting('alerts.' || o.alert || '.body') #>> '{}',
           'can_switch_off', o.alert NOT IN ('bank_answer', 'bank_late', 'help'))), '[]')
    INTO r FROM one o JOIN public.clients c ON c.id = o.client_id
    LEFT JOIN public.requests q ON q.id::text = o.request_id;
  RETURN r;
END $function$;

SELECT admin.migration_applied('20261230090000_document_lock_and_help');
COMMIT;
