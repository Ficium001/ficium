-- Chat (contract 1.12.0), borrower side: the client is told when a bank writes, sees every
-- conversation with a bank that made an offer, and writes only where the bank can answer.
--
-- WHAT
--   1. A bank's message leaves one unread 'chat_message' notification per conversation. A further
--      message updates it ("3 new messages from ..."). It says who wrote and about which request,
--      never what the message says.
--   2. integration_send_borrower_message refuses (CHAT_NO_OFFER) a bank with no live offer. Until now
--      a message to a bank whose offer had ended was sent, and nobody could answer it.
--   3. public.integration_chat_threads_for: the client's conversations on one request, for the app's
--      server. The app used to work them out from the live offers, which leave out the accepted one:
--      after accepting, the client could not reach the bank they chose. It also says which banks have
--      the client's details, so the screen never calls the client anonymous when they are not.
--
-- compat: additive. Installed apps keep reading request_messages as before, and show the new kind as
-- a plain alert. The new refusal reaches them as "Message not sent".

BEGIN;

-- 1. Alerts ----------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS notifications_chat_message_unread_key
  ON public.notifications (user_id, (metadata ->> 'request_id'), (metadata ->> 'institution_id'))
  WHERE kind = 'chat_message' AND read_at IS NULL;

CREATE OR REPLACE FUNCTION integration.apply_chat_message_event(p_env jsonb, p_refuse text DEFAULT NULL::text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, integration, public AS $$
DECLARE d jsonb := p_env -> 'data'; outcome text; v_reason text := p_refuse; v_new uuid; v_bank text;
BEGIN
  IF p_env ->> 'type' <> 'chat.message' OR p_env ->> 'source' <> 'institution'
     OR d ->> 'sender_side' <> 'institution' THEN
    RAISE EXCEPTION 'apply_chat_message_event: unexpected % from %', p_env ->> 'type', p_env ->> 'source';
  END IF;
  outcome := integration.record_inbox(p_env ->> 'id', p_env ->> 'type', p_env ->> 'source',
                                      p_env ->> 'aggregate_id', (p_env ->> 'sequence')::bigint);
  IF outcome <> 'apply' THEN RETURN outcome; END IF;
  IF v_reason IS NULL THEN
    PERFORM 1 FROM public.requests WHERE id = (d ->> 'request_id')::uuid;
    IF NOT FOUND THEN v_reason := 'unknown request'; END IF;
  END IF;
  IF v_reason IS NULL THEN
    BEGIN
      INSERT INTO public.request_messages (id, request_id, institution_id, sender_type, sender_id, body, kind,
                                           template_code, params, created_at)
      VALUES ((d ->> 'message_id')::uuid, (d ->> 'request_id')::uuid, (d ->> 'institution_id')::uuid, 'institution',
              NULL, d ->> 'body', CASE WHEN d ->> 'template_code' IS NULL THEN 'free' ELSE 'structured' END,
              d ->> 'template_code', coalesce(d -> 'params', '{}'::jsonb), (d ->> 'sent_at')::timestamptz)
      ON CONFLICT (id) DO NOTHING
      RETURNING id INTO v_new;
    EXCEPTION WHEN raise_exception OR check_violation THEN
      v_reason := left(SQLERRM, 300);
    END;
  END IF;
  IF v_reason IS NOT NULL THEN
    INSERT INTO integration.chat_refused (event_id, message_id, request_id, institution_id, reason)
    VALUES (p_env ->> 'id', (d ->> 'message_id')::uuid, (d ->> 'request_id')::uuid, (d ->> 'institution_id')::uuid, v_reason)
    ON CONFLICT (event_id) DO NOTHING;
    RETURN 'refused';
  END IF;

  IF v_new IS NOT NULL THEN  -- a message delivered twice alerts once
    SELECT nullif(btrim(s.payload ->> 'institution_name'), '') INTO v_bank
      FROM integration.bid_shadow s
     WHERE s.request_id = (d ->> 'request_id')::uuid AND s.payload ->> 'institution_id' = d ->> 'institution_id'
     ORDER BY s.updated_at DESC LIMIT 1;
    v_bank := coalesce(v_bank, 'a provider');
    INSERT INTO public.notifications AS n (user_id, kind, title, body, link, metadata)
    SELECT r.client_id, 'chat_message', 'New message from ' || v_bank,
           'About your request for MUR ' || to_char(r.amount, 'FM999,999,999,999,990') || '.',
           '/requests/' || r.id || '?tab=chat&bank=' || (d ->> 'institution_id'),
           jsonb_build_object('request_id', r.id, 'institution_id', d ->> 'institution_id', 'count', 1)
      FROM public.requests r WHERE r.id = (d ->> 'request_id')::uuid
    ON CONFLICT (user_id, (metadata ->> 'request_id'), (metadata ->> 'institution_id'))
      WHERE kind = 'chat_message' AND read_at IS NULL
    DO UPDATE SET title      = ((n.metadata ->> 'count')::int + 1) || ' new messages from ' || v_bank,
                  metadata   = n.metadata || jsonb_build_object('count', (n.metadata ->> 'count')::int + 1),
                  created_at = now();
  END IF;
  RETURN outcome;
END $$;

-- 2. Only to a bank that can answer --------------------------------------------------------
CREATE OR REPLACE FUNCTION public.integration_send_borrower_message(p_client_id uuid, p_request_id uuid, p_institution_id uuid,
  p_template_code text, p_params jsonb, p_body text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, integration AS $$
DECLARE m public.request_messages%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.requests WHERE id = p_request_id AND client_id = p_client_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'CHAT_NOT_YOURS'; END IF;
  IF p_body IS NULL OR char_length(btrim(p_body)) = 0 OR char_length(p_body) > 2000 THEN
    RAISE EXCEPTION 'CHAT_BODY_INVALID';
  END IF;
  -- Once an offer is accepted, the rules trigger on request_messages decides (that bank only).
  IF NOT EXISTS (SELECT 1 FROM public.bid_acceptances a WHERE a.request_id = p_request_id)
     AND NOT EXISTS (SELECT 1 FROM integration.bid_shadow s
                      WHERE s.request_id = p_request_id AND s.payload ->> 'institution_id' = p_institution_id::text
                        AND s.status IN ('submitted', 'under_review')) THEN
    RAISE EXCEPTION 'CHAT_NO_OFFER';
  END IF;
  INSERT INTO public.request_messages (request_id, institution_id, sender_type, sender_id, body, kind, template_code, params)
  VALUES (p_request_id, p_institution_id, 'client', p_client_id, p_body,
          CASE WHEN p_template_code IS NULL THEN 'free' ELSE 'structured' END, p_template_code,
          coalesce(p_params, '{}'::jsonb))
  RETURNING * INTO m;
  PERFORM integration.enqueue('chat.message', m.request_id::text, jsonb_strip_nulls(jsonb_build_object(
    'message_id', m.id, 'request_id', m.request_id, 'institution_id', m.institution_id, 'sender_side', 'borrower',
    'template_code', m.template_code, 'params', m.params, 'body', m.body, 'sent_at', m.created_at)), 'borrower');
  RETURN jsonb_build_object('id', m.id, 'request_id', m.request_id, 'institution_id', m.institution_id,
    'sender_type', m.sender_type, 'body', m.body, 'kind', m.kind, 'template_code', m.template_code,
    'params', m.params, 'created_at', m.created_at);
END $$;

-- 3. The client's conversations ------------------------------------------------------------
-- NULL when the request is not the client's. A bank is listed when its offer is live, when it was
-- chosen, or when messages were exchanged: the chosen bank first, then open ones, then closed ones.
CREATE OR REPLACE FUNCTION public.integration_chat_threads_for(p_client_id uuid, p_request_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, integration AS $$
  SELECT jsonb_build_object(
    'product_type', q.product_type,
    'identity_shared', EXISTS (SELECT 1 FROM public.bid_acceptances a WHERE a.request_id = q.id)
                    OR EXISTS (SELECT 1 FROM integration.identity_disclosure x WHERE x.request_id = q.id),
    'threads', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'institution_id', t.id, 'name', t.name, 'anonymous', t.anonymous, 'rate', t.rate,
               'knows_client', t.won OR t.disclosed,
               'state', CASE WHEN t.won THEN 'won' WHEN t.live AND NOT t.taken THEN 'open' ELSE 'closed' END,
               'closed_reason', CASE WHEN t.won THEN NULL WHEN t.taken THEN 'other_accepted'
                                     WHEN NOT t.live THEN 'offer_ended' END,
               'unread', t.unread)
             ORDER BY t.won DESC, (t.live AND NOT t.taken) DESC, t.rate, t.name, t.id)
        FROM (
          SELECT b.id, o.rate, coalesce(o.live, false) AS live, coalesce(o.anonymous, false) AS anonymous,
                 coalesce(o.name, 'Provider') AS name,
                 EXISTS (SELECT 1 FROM public.bid_acceptances a WHERE a.request_id = q.id AND a.institution_id = b.id) AS won,
                 EXISTS (SELECT 1 FROM public.bid_acceptances a WHERE a.request_id = q.id AND a.institution_id <> b.id) AS taken,
                 EXISTS (SELECT 1 FROM integration.identity_disclosure x WHERE x.request_id = q.id AND x.institution_id = b.id) AS disclosed,
                 coalesce((SELECT (n.metadata ->> 'count')::int FROM public.notifications n
                            WHERE n.user_id = q.client_id AND n.kind = 'chat_message' AND n.read_at IS NULL
                              AND n.metadata ->> 'request_id' = q.id::text AND n.metadata ->> 'institution_id' = b.id::text), 0) AS unread
            FROM (SELECT (s.payload ->> 'institution_id')::uuid AS id FROM integration.bid_shadow s
                   WHERE s.request_id = q.id AND s.status IN ('submitted', 'under_review')
                  UNION SELECT a.institution_id FROM public.bid_acceptances a WHERE a.request_id = q.id
                  UNION SELECT m.institution_id FROM public.request_messages m WHERE m.request_id = q.id) b
            LEFT JOIN LATERAL (
              SELECT s.status IN ('submitted', 'under_review') AS live, (s.payload ->> 'rate')::numeric AS rate,
                     nullif(btrim(s.payload ->> 'institution_name'), '') AS name,
                     coalesce(s.payload ->> 'institution_disclosure', 'named') = 'anonymous' AS anonymous
                FROM integration.bid_shadow s
               WHERE s.request_id = q.id AND s.payload ->> 'institution_id' = b.id::text
               ORDER BY s.status IN ('submitted', 'under_review') DESC, s.updated_at DESC LIMIT 1) o ON true
           WHERE b.id IS NOT NULL) t), '[]'::jsonb))
    FROM public.requests q
   WHERE q.id = p_request_id AND q.client_id = p_client_id;
$$;
COMMENT ON FUNCTION public.integration_chat_threads_for(uuid, uuid) IS
  'A client''s conversations on one request (service_role only). NULL when the request is not theirs.';
REVOKE ALL ON FUNCTION public.integration_chat_threads_for(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.integration_chat_threads_for(uuid, uuid) TO service_role;

DO $$
BEGIN
  IF has_function_privilege('authenticated', 'public.integration_chat_threads_for(uuid, uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.integration_chat_threads_for(uuid, uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.integration_send_borrower_message(uuid, uuid, uuid, text, jsonb, text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'integration.apply_chat_message_event(jsonb, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'self-test: a chat function is callable from the browser';
  END IF;
END $$;

SELECT admin.migration_applied('20261222160000_chat_alerts_and_threads');

COMMIT;
