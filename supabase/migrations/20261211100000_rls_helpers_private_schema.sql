-- RLS helper functions out of the API (Supabase security advisor 0029).
--
-- Five SECURITY DEFINER helpers exist only for row-level security policies and two
-- triggers/functions, but sat in `public`, so any signed-in user could call them through
-- /rest/v1/rpc with ANY arguments: is_couple_member(any couple, any client),
-- is_request_participant(any request, any client) and request_chat_is_open(any request, any
-- bank) answered questions about other people's couples, requests and chats.
--
-- They move to schema `private`, which the API does not expose. Policies reference functions by
-- id, so they keep working; signed-in users keep EXECUTE (RLS runs as them) but can no longer
-- reach the functions over HTTP. The two functions that call them by name are re-pointed in the
-- same transaction. The other five advisor findings are meant to be called by the app and each
-- checks the caller itself (cancel_request, get_my_role, report_app_client, report_app_error,
-- write_client_audit): unchanged.
--
-- compat: the app never calls these five over /rpc (checked in this repo); policies keep working
-- because they reference the functions by id, not by name.

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;

ALTER FUNCTION public.current_client_email()                    SET SCHEMA private;
ALTER FUNCTION public.is_couple_member(uuid, uuid)              SET SCHEMA private;
ALTER FUNCTION public.is_ficium_admin()                         SET SCHEMA private;
ALTER FUNCTION public.is_request_participant(uuid, uuid)        SET SCHEMA private;
ALTER FUNCTION public.request_chat_is_open(uuid, uuid)          SET SCHEMA private;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'private.current_client_email()', 'private.is_couple_member(uuid, uuid)', 'private.is_ficium_admin()',
    'private.is_request_participant(uuid, uuid)', 'private.request_chat_is_open(uuid, uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;

-- The two callers by name: same bodies, only the helper's schema changes.
CREATE OR REPLACE FUNCTION public.request_messages_enforce()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tpl public.request_message_template%ROWTYPE;
BEGIN
  IF NEW.institution_id IS NULL THEN
    RAISE EXCEPTION 'request_messages.institution_id is required — chat is scoped per lender';
  END IF;
  IF NOT private.request_chat_is_open(NEW.request_id, NEW.institution_id) THEN
    RAISE EXCEPTION 'This conversation is closed: another lender''s offer was accepted';
  END IF;
  IF NEW.kind = 'free' THEN
    IF NOT public.request_chat_is_winner(NEW.request_id, NEW.institution_id) THEN
      RAISE EXCEPTION 'Free-text messages are only available after this lender''s offer is accepted; use a structured message';
    END IF;
  ELSE
    SELECT * INTO v_tpl FROM public.request_message_template
     WHERE code = NEW.template_code AND is_active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Unknown or inactive message template: %', NEW.template_code;
    END IF;
    IF v_tpl.sender_type <> NEW.sender_type THEN
      RAISE EXCEPTION 'Template % is not available to sender_type %', NEW.template_code, NEW.sender_type;
    END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.submit_couple_relationship_document(p_couple_link_id uuid, p_vault_document_id uuid, p_uploader_client_id uuid, p_extracted_text text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_couple public.couple_link;
  v_name_a text; v_name_b text; v_norm_text text;
  v_matched_a boolean; v_matched_b boolean;
  v_score_a numeric; v_score_b numeric;
  v_match_status public.relationship_match_status;
  v_verification public.relationship_doc_status;
  v_reject text := null;
  v_id uuid;
begin
  if not private.is_couple_member(p_couple_link_id, p_uploader_client_id) then
    raise exception 'not_authorized';
  end if;

  select * into v_couple from public.couple_link where id = p_couple_link_id;
  select full_name into v_name_a from public.clients where id = v_couple.client_a_id;
  select full_name into v_name_b from public.clients where id = v_couple.client_b_id;

  v_norm_text := public.normalize_name(p_extracted_text);
  v_matched_a := v_norm_text ilike '%' || public.normalize_name(v_name_a) || '%';
  v_matched_b := v_norm_text ilike '%' || public.normalize_name(v_name_b) || '%';
  v_score_a := similarity(v_norm_text, public.normalize_name(v_name_a));
  v_score_b := similarity(v_norm_text, public.normalize_name(v_name_b));

  if v_matched_a and v_matched_b then
    v_match_status := 'both_matched'; v_verification := 'verified';
  elsif v_matched_a or v_matched_b then
    v_match_status := 'partial_match'; v_verification := 'rejected';
    v_reject := 'only one partner name was found on the document';
  else
    v_match_status := 'no_match'; v_verification := 'rejected';
    v_reject := 'neither partner name was found on the document';
  end if;

  insert into public.couple_relationship_document (
    couple_link_id, vault_document_id, uploaded_by_client_id, extracted_text,
    name_a_matched, name_b_matched, match_score_a, match_score_b,
    match_status, verification_status, reject_reason, reviewed_at
  ) values (
    p_couple_link_id, p_vault_document_id, p_uploader_client_id, p_extracted_text,
    v_matched_a, v_matched_b, v_score_a, v_score_b,
    v_match_status, v_verification, v_reject,
    case when v_verification = 'verified' then now() else null end
  )
  on conflict (couple_link_id) do update set
    vault_document_id = excluded.vault_document_id,
    uploaded_by_client_id = excluded.uploaded_by_client_id,
    extracted_text = excluded.extracted_text,
    name_a_matched = excluded.name_a_matched,
    name_b_matched = excluded.name_b_matched,
    match_score_a = excluded.match_score_a,
    match_score_b = excluded.match_score_b,
    match_status = excluded.match_status,
    verification_status = excluded.verification_status,
    reject_reason = excluded.reject_reason,
    reviewed_by = null,
    reviewed_at = excluded.reviewed_at,
    updated_at = now()
  returning id into v_id;

  if v_verification = 'verified' then
    update public.couple_link set status = 'verified', verified_at = now(), updated_at = now()
      where id = p_couple_link_id;
  end if;

  insert into public.notifications (user_id, kind, title, link, metadata)
  select c, case when v_verification = 'verified' then 'couple_verified' else 'couple_verification_rejected' end,
         case when v_verification = 'verified' then 'Your couple is verified' else 'Marriage certificate needs attention' end,
         '/couple',
         jsonb_build_object('couple_link_id', p_couple_link_id, 'verification_status', v_verification, 'reject_reason', v_reject)
  from unnest(array[v_couple.client_a_id, v_couple.client_b_id]) as c;

  return v_id;
end $function$;

-- Nothing in public may still call them by name (fails the migration if one does).
DO $$
DECLARE bad text;
BEGIN
  SELECT string_agg(n.nspname || '.' || p.proname, ', ') INTO bad
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'private')
     AND p.prosrc ~ '(public\.|[^.a-z_])(current_client_email|is_couple_member|is_ficium_admin|is_request_participant|request_chat_is_open)\s*\(';
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'still calls a moved helper by its old name: %', bad; END IF;
END $$;

SELECT admin.migration_applied('20261211100000_rls_helpers_private_schema');

COMMIT;
