-- A sent document is locked; Ficium can open it; a client can ask, and reads the answer.
-- Changes nothing (rolled back). Run it on a database built from supabase/:
--   psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/document_lock_and_help.test.sql
\set ON_ERROR_STOP 1
BEGIN;
CREATE TEMP TABLE t ON COMMIT DROP AS SELECT gen_random_uuid() AS me, gen_random_uuid() AS other, gen_random_uuid() AS deal, gen_random_uuid() AS item;
GRANT SELECT ON t TO authenticated;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, email) SELECT me, 'me@lock.test' FROM t UNION ALL SELECT other, 'other@lock.test' FROM t;
INSERT INTO public.clients (id, email, full_name, first_name) SELECT me, 'me@lock.test', 'Priya Sample', 'Priya' FROM t UNION ALL SELECT other, 'other@lock.test', 'Sam Other', 'Sam' FROM t;
CREATE TEMP TABLE d ON COMMIT DROP AS SELECT gen_random_uuid() AS wrong, gen_random_uuid() AS "right", gen_random_uuid() AS kyc;
GRANT SELECT ON d TO authenticated;
INSERT INTO public.client_vault_document (id, client_id, doc_type, storage_path, file_name, mime_type, doc_date, source, locked, kyc_submission_id)
SELECT x.id, me, x.ty::vault_doc_type, me || '/' || x.n, x.n, 'application/pdf', current_date - 5, x.src, x.src = 'kyc', CASE WHEN x.src = 'kyc' THEN gen_random_uuid() END
  FROM t, d, LATERAL (VALUES (wrong, 'payslip', 'wrong.pdf', 'upload'), ("right", 'payslip', 'right.pdf', 'upload'), (kyc, 'nic', 'nic.jpg', 'kyc')) x(id, ty, n, src);
INSERT INTO integration.deal_documents (pipeline_id, request_id, bid_id, client_id, documents, last_event_id, last_sequence)
SELECT deal, gen_random_uuid(), gen_random_uuid(), me, jsonb_build_array(jsonb_build_object('requirement_id', item, 'name', 'Proof of income', 'provided_by', 'borrower', 'status', 'required', 'max_age_days', 90)), 'e', 1 FROM t;
SET LOCAL session_replication_role = origin;

CREATE FUNCTION pg_temp.is(what text, got anyelement, want anyelement) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF; END $$;
/** Runs it as a signed-in client: 'ok', '0 rows' or the refusal. */
CREATE FUNCTION pg_temp.client(p_sql text, p_other boolean DEFAULT false) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n bigint; r text;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', CASE WHEN p_other THEN t.other ELSE t.me END, 'role', 'authenticated')::text, true) FROM t;
  BEGIN
    SET LOCAL ROLE authenticated;
    EXECUTE p_sql; GET DIAGNOSTICS n = ROW_COUNT; r := CASE WHEN n = 0 THEN '0 rows' ELSE 'ok' END;
    RESET ROLE;
  EXCEPTION WHEN OTHERS THEN r := SQLERRM; RESET ROLE; END;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN r;
END $$;
CREATE FUNCTION pg_temp.send(p_doc uuid) RETURNS text LANGUAGE plpgsql AS $$
BEGIN RETURN public.integration_start_document_submission((SELECT me FROM t), (SELECT deal FROM t), (SELECT item FROM t), 'new', p_doc, current_date - 5)::text;
EXCEPTION WHEN OTHERS THEN RETURN SQLERRM; END $$;
CREATE FUNCTION pg_temp.arrived(p_send text, p_ok boolean) RETURNS void LANGUAGE sql AS $$
  SELECT public.integration_finish_document_submission(p_send::uuid, p_ok, gen_random_uuid(), repeat('a', 64), CASE WHEN NOT p_ok THEN 'no' END, NULL) $$;
CREATE FUNCTION pg_temp.bank_says(p_status text) RETURNS void LANGUAGE sql AS $$
  UPDATE integration.deal_documents SET documents = jsonb_set(documents, '{0,status}', to_jsonb(p_status)) $$;
CREATE FUNCTION pg_temp.doc(p uuid) RETURNS text LANGUAGE sql AS $$
  SELECT CASE WHEN locked THEN 'locked' ELSE 'free' END || CASE WHEN unlocked_until > now() THEN ' open' ELSE '' END FROM public.client_vault_document WHERE id = p $$;
CREATE FUNCTION pg_temp.ficium(p_topic text, p_type text, p_id uuid, p_version bigint, p jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT admin.sync_apply(gen_random_uuid(), p_topic, p_type, p_id::text, p_version, p || jsonb_build_object('version', p_version)) $$;
CREATE FUNCTION pg_temp.told() RETURNS text LANGUAGE sql AS $$ SELECT string_agg(title, ' | ' ORDER BY title) FROM public.notifications WHERE kind = 'help_reply' $$;

-- Before it is sent, it is the client's. But never where the file is, nor the lock.
SELECT pg_temp.is('rename', pg_temp.client($$UPDATE public.client_vault_document SET file_name = 'x.pdf' WHERE file_name = 'right.pdf'$$), 'ok');
SELECT pg_temp.is('put back', pg_temp.client($$UPDATE public.client_vault_document SET file_name = 'right.pdf' WHERE file_name = 'x.pdf'$$), 'ok');
SELECT pg_temp.is('another file', pg_temp.client($$UPDATE public.client_vault_document SET storage_path = 'x' WHERE file_name = 'right.pdf'$$), 'only Ficium can change this about a document');
SELECT pg_temp.is('unlock by hand', pg_temp.client($$UPDATE public.client_vault_document SET unlocked_until = now() WHERE file_name = 'right.pdf'$$), 'only Ficium can change this about a document');

-- A send that fails gives it back. One that arrives locks it.
SELECT pg_temp.send(wrong) AS s FROM d \gset
SELECT pg_temp.is('locked while it is on its way', pg_temp.doc(wrong), 'locked') FROM d;
SELECT pg_temp.arrived(:'s', false);
SELECT pg_temp.is('given back', pg_temp.doc(wrong), 'free') FROM d;
SELECT pg_temp.send(wrong) AS s FROM d \gset
SELECT pg_temp.arrived(:'s', true);
UPDATE integration.document_submission SET completed_at = now() - interval '1 day';
SELECT pg_temp.bank_says('received');
SELECT pg_temp.is('locked', pg_temp.doc(wrong), 'locked') FROM d;
SELECT pg_temp.is('edit', pg_temp.client($$UPDATE public.client_vault_document SET file_name = 'x' WHERE file_name = 'wrong.pdf'$$), '0 rows');
SELECT pg_temp.is('remove', pg_temp.client($$DELETE FROM public.client_vault_document WHERE file_name = 'wrong.pdf'$$), '0 rows');
SELECT pg_temp.is('send another', pg_temp.send("right"), 'DOC_LOCKED') FROM d;
SELECT pg_temp.is('still free', pg_temp.doc("right"), 'free') FROM d;
SELECT pg_temp.is('files: add and read, nothing else',
  (SELECT string_agg(cmd, ',' ORDER BY cmd) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname LIKE 'documents%'), 'INSERT,SELECT');

-- Asking for help: about a sent document, once, in words.
SELECT pg_temp.is('no words', pg_temp.client($$SELECT public.ask_for_help('document', 'wrong', (SELECT wrong FROM d))$$), 'Tell us what happened, in 10 to 2000 characters.');
SELECT pg_temp.is('no document', pg_temp.client($$SELECT public.ask_for_help('document', 'I sent the wrong one')$$), 'Choose the document this is about.');
SELECT pg_temp.is('a free one', pg_temp.client($$SELECT public.ask_for_help('document', 'I sent the wrong one', (SELECT "right" FROM d))$$), 'You can change this document yourself.');
SELECT pg_temp.is('an ID', pg_temp.client($$SELECT public.ask_for_help('document', 'I sent the wrong one', (SELECT kyc FROM d))$$), 'This came from your ID check. To change it, do the ID check again from your profile.');
SELECT pg_temp.is('somebody else''s', pg_temp.client($$SELECT public.ask_for_help('document', 'I sent the wrong one', (SELECT wrong FROM d))$$, true), 'We couldn''t find this document.');
SELECT pg_temp.is('asks', pg_temp.client($$SELECT public.ask_for_help('document', 'I sent the wrong payslip', (SELECT wrong FROM d))$$), 'ok');
SELECT pg_temp.is('asks again', pg_temp.client($$SELECT public.ask_for_help('document', 'I sent the wrong payslip', (SELECT wrong FROM d))$$), 'You already asked us about this document.');
SELECT id AS h FROM public.help_request \gset
SELECT pg_temp.is('tables are closed', pg_temp.client('SELECT * FROM public.help_request'), 'permission denied for table help_request');
SELECT pg_temp.is('staff reads are closed', pg_temp.client('SELECT public.admin_help_requests()'), 'permission denied for function admin_help_requests');
SELECT pg_temp.is('not another client''s', pg_temp.client(format('SELECT public.continue_help_request(%L, NULL)', :'h'), true), 'We couldn''t find this request.');
SELECT pg_temp.is('staff see', (SELECT j ->> 'name' || ', ' || (j #>> '{document,file_name}') || ', ' || (j #>> '{messages,0,body}') FROM jsonb_array_elements(public.admin_help_requests()) j), 'Priya Sample, wrong.pdf, I sent the wrong payslip');

SELECT pg_temp.is('and what the bank has', (SELECT j #>> '{sent_for,0,item}' || ' ' || (j #>> '{sent_for,0,status}') FROM jsonb_array_elements(public.admin_help_requests()) j), 'Proof of income received');

-- Ficium answers. Every event carries all replies, so one that never arrived is made up for by the next.
SELECT pg_temp.is('a question', pg_temp.ficium('help.request_updated', 'help_request', :'h', 2,
  '{"status":"needs_you","replies":[{"n":1,"at":"2026-12-26T08:00:00Z","text":"We are looking"},{"n":2,"at":"2026-12-26T09:00:00Z","text":"Which month?"}]}'::jsonb || jsonb_build_object('request_id', :'h')), 'applied');
SELECT pg_temp.is('the late one', pg_temp.ficium('help.request_updated', 'help_request', :'h', 1, '{"status":"in_review","replies":[{"n":1,"at":"2026-12-26T08:00:00Z","text":"We are looking"}]}'::jsonb || jsonb_build_object('request_id', :'h')), 'stale');
SELECT pg_temp.is('told once', pg_temp.told(), 'We have a question for you');
SELECT pg_temp.is('and by email', (SELECT alert || ' ' || (due_at <= now()) FROM integration.alert_email WHERE client_id = (SELECT me FROM t)), 'help true');
SELECT pg_temp.is('replies', pg_temp.client(format('SELECT public.continue_help_request(%L, %L)', :'h', 'November')), 'ok');
SELECT pg_temp.is('back with us', (SELECT status FROM public.help_request), 'in_review');

-- Unlocked: the right one can go, in its place. Then it is locked too, and the item is closed again.
SELECT pg_temp.is('ID copies never', (SELECT count(*) FROM d WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(public.admin_sent_documents((SELECT me FROM t))) j WHERE j ->> 'id' = kyc::text)), 0::bigint);
CREATE TEMP TABLE e ON COMMIT DROP AS SELECT jsonb_build_object('document_id', wrong, 'client_id', me, 'reason', 'Sent October, bank asked November', 'asked_by', 'the client',
  'approved_by', 'kj@ficium.net', 'approved_by_id', gen_random_uuid(), 'unlocked_until', now() + interval '7 days') AS j FROM t, d;
SELECT pg_temp.is('unlocked', pg_temp.ficium('document.lock_changed', 'vault_document', wrong, 1, j), 'applied') FROM d, e;
SELECT pg_temp.is('open', pg_temp.doc(wrong), 'locked open') FROM d;
SELECT pg_temp.is('told', pg_temp.told(), 'We have a question for you | You can now correct your document');
SELECT pg_temp.is('on record', (SELECT action_category || ' ' || outcome_note FROM public.audit_events WHERE resource_type = 'vault_document'), 'document.unlock Sent October, bank asked November');
SELECT pg_temp.is('the app knows', (SELECT (public.integration_deal_documents_for((SELECT me FROM t), request_id) #>> '{documents,0,correction_open}') FROM integration.deal_documents), 'true');
SELECT pg_temp.is('remove the wrong one', pg_temp.client($$UPDATE public.client_vault_document SET deleted_at = now() WHERE file_name = 'wrong.pdf'$$), 'ok');
SELECT pg_temp.is('but not the file under it', pg_temp.client($$UPDATE public.client_vault_document SET storage_path = 'x' WHERE file_name = 'wrong.pdf'$$), 'only Ficium can change this about a document');
SELECT pg_temp.send("right") AS s FROM d \gset
SELECT pg_temp.arrived(:'s', true);
SELECT pg_temp.is('locked too', pg_temp.doc("right"), 'locked') FROM d;
SELECT pg_temp.is('closed again', pg_temp.send(wrong), 'DOC_LOCKED') FROM d;
SELECT pg_temp.bank_says('verified');
SELECT pg_temp.is('verified stays', pg_temp.send(wrong), 'DOC_ALREADY_DONE') FROM d;

-- Left alone, it locks again by itself. A wrong date is corrected without touching the file.
UPDATE public.client_vault_document SET unlocked_until = now() - interval '1 second' WHERE file_name = 'wrong.pdf';
SELECT pg_temp.is('expired', pg_temp.client($$UPDATE public.client_vault_document SET file_name = 'x' WHERE file_name = 'wrong.pdf'$$), '0 rows');
SELECT pg_temp.is('corrected', pg_temp.ficium('document.lock_changed', 'vault_document', "right", 1,
  j - 'unlocked_until' || jsonb_build_object('document_id', "right", 'doc_type', 'bank_statement', 'doc_date', '2026-11-30')), 'applied') FROM d, e;
SELECT pg_temp.is('as corrected', (SELECT doc_type || ' ' || doc_date || ' ' || pg_temp.doc(id) FROM public.client_vault_document WHERE file_name = 'right.pdf'), 'bank_statement 2026-11-30 locked');

-- Taking it back; and no more than five at once.
SELECT pg_temp.is('withdraw', pg_temp.client(format('SELECT public.continue_help_request(%L, NULL)', :'h')), 'ok');
SELECT pg_temp.is('closed', pg_temp.client(format('SELECT public.continue_help_request(%L, %L)', :'h', 'one more')), 'This one is closed. Send us a new one.');
SELECT pg_temp.is('ask ' || n, pg_temp.client($$SELECT public.ask_for_help('question', 'How long does it take?')$$), 'ok') FROM generate_series(1, 5) n;
SELECT pg_temp.is('the sixth', pg_temp.client($$SELECT public.ask_for_help('question', 'How long does it take?')$$), 'You have 5 requests open with us. Add to one of those, or wait for our answer.');
ROLLBACK;
\echo ok
