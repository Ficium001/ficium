-- After a borrower accepts, the bank says yes or no by a date (contract 1.15.0).
-- (ficium-portal-api db/133 holds the bank side. Apply and deploy this first.)
--
--  * bid_acceptances keeps the bank's answer and its due date. There can be a second acceptance on a request
--    once the first is released: the bank said no, or the borrower changed their mind.
--  * No: the request is open again. The other offers were never closed, so they can still be accepted.
--  * The borrower can change their mind before the answer, say they didn't sign after it, and say whether the
--    money arrived. The bank hears of it as acceptance.client_update.
--  * Offers accepted from a bank side that gives no due date yet behave as before.
-- compat: complete_acceptance keeps its three arguments; the two new ones have defaults.
BEGIN;

ALTER TABLE public.bid_acceptances
  ADD COLUMN answer_due_at  timestamptz,
  ADD COLUMN contact_days   smallint,
  ADD COLUMN answer         text CHECK (answer IN ('confirmed', 'declined', 'withdrawn')),
  ADD COLUMN answer_reason  text,
  ADD COLUMN answered_at    timestamptz,
  ADD COLUMN released_at    timestamptz,
  ADD COLUMN late_told_at   timestamptz,
  ADD COLUMN money_asked_at timestamptz,
  ADD COLUMN money          text CHECK (money IN ('arrived', 'not_yet', 'different')),
  ADD COLUMN money_amount   numeric(14,2) CHECK (money_amount > 0),
  ADD COLUMN money_at       timestamptz;
COMMENT ON COLUMN public.bid_acceptances.answer IS 'confirmed / declined: the bank. withdrawn: the borrower changed their mind or did not sign.';
COMMENT ON COLUMN public.bid_acceptances.released_at IS 'This acceptance is over: the bank said no or the borrower left. Null: it stands.';

DROP INDEX public.bid_acceptances_request_uniq;
CREATE UNIQUE INDEX bid_acceptances_request_uniq ON public.bid_acceptances (request_id) WHERE released_at IS NULL;
CREATE UNIQUE INDEX bid_acceptances_bid_uniq ON public.bid_acceptances (bid_id);

-- The borrower reads these rows and changes them only through the functions below.
DROP POLICY client_own_acceptances ON public.bid_acceptances;
CREATE POLICY client_own_acceptances ON public.bid_acceptances FOR SELECT TO authenticated USING (client_id = (SELECT auth.uid()));
REVOKE INSERT, UPDATE, DELETE ON public.bid_acceptances FROM anon, authenticated;

-- ── The acceptance is recorded ──────────────────────────────────────────────
DROP FUNCTION public.integration_complete_acceptance(text, text, uuid);
DROP FUNCTION integration.complete_acceptance(text, text, uuid);
CREATE FUNCTION integration.complete_acceptance(p_consent_ref text, p_outcome text, p_institution uuid, p_due timestamptz DEFAULT NULL, p_contact_days int DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'integration', 'public' AS $$
DECLARE r integration.identity_release%ROWTYPE; n int;
BEGIN
  UPDATE integration.identity_release SET outcome = p_outcome, institution_id = p_institution, completed_at = now()
   WHERE consent_ref = p_consent_ref AND outcome = 'prepared'
  RETURNING * INTO r;
  IF NOT FOUND OR p_outcome <> 'accepted' THEN
    RETURN;
  END IF;
  IF p_institution IS NULL THEN
    RAISE EXCEPTION 'accepted without an institution (consent %)', p_consent_ref USING ERRCODE = 'P0001';
  END IF;

  -- The deal progress and document receivers accept events only for requests.accepted_bid_id.
  UPDATE public.requests SET status = 'accepted', accepted_bid_id = r.bid_id, updated_at = now()
   WHERE id = r.request_id AND client_id = r.client_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN
    RAISE EXCEPTION 'request % not updated on acceptance', r.request_id USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.bid_acceptances (bid_id, request_id, client_id, institution_id, accepted_at, answer_due_at, contact_days)
  VALUES (r.bid_id, r.request_id, r.client_id, p_institution, now(), p_due, p_contact_days)
  ON CONFLICT DO NOTHING;
END $$;
CREATE FUNCTION public.integration_complete_acceptance(p_consent_ref text, p_outcome text, p_institution uuid, p_due timestamptz DEFAULT NULL, p_contact_days int DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog', 'integration' AS $$
  SELECT integration.complete_acceptance(p_consent_ref, p_outcome, p_institution, p_due, p_contact_days);
$$;

-- ── It ends without a loan: the request is the borrower's again ─────────────
CREATE FUNCTION integration.release_acceptance(p_bid uuid, p_answer text, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE a public.bid_acceptances%ROWTYPE;
BEGIN
  UPDATE public.bid_acceptances
     SET answer = p_answer, answer_reason = p_reason, answered_at = now(), released_at = now()
   WHERE bid_id = p_bid AND released_at IS NULL
  RETURNING * INTO a;
  IF a.id IS NULL THEN RETURN; END IF;
  -- With the deadline gone and no offer left there is nothing to go back to: it ends, and can be relisted.
  UPDATE public.requests r
     SET accepted_bid_id = NULL, updated_at = now(),
         status = CASE WHEN r.decision_deadline < now() AND NOT EXISTS (
                         SELECT 1 FROM integration.bid_shadow b WHERE b.request_id = r.id AND b.bid_id <> p_bid
                            AND b.status IN ('submitted', 'under_review') AND (b.payload ->> 'expires_at')::timestamptz > now())
                       THEN 'expired' ELSE 'open' END::public.request_status
   WHERE r.id = a.request_id AND r.accepted_bid_id = p_bid;
  -- An offer that was refused must not come back as one to accept.
  UPDATE integration.bid_shadow SET status = 'rejected', updated_at = now() WHERE bid_id = p_bid AND status IN ('submitted', 'under_review', 'accepted');
END $$;

CREATE FUNCTION integration.answer_words(p_reason text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT CASE p_reason
    WHEN 'repayments_too_high'     THEN 'repayments too high for the income'
    WHEN 'information_unconfirmed' THEN 'it couldn''t confirm the information'
    WHEN 'repayment_history'       THEN 'repayment history'
    WHEN 'client_unreachable'      THEN 'it couldn''t reach you'
    ELSE 'another reason' END
$$;

-- ── The bank's answer arrives ───────────────────────────────────────────────
CREATE FUNCTION integration.apply_acceptance_answered_event(p_env jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'integration', 'public' AS $$
DECLARE d jsonb := p_env -> 'data'; outcome text; a public.bid_acceptances%ROWTYPE; v_bank text; v_held int; v_no boolean := d ->> 'answer' = 'declined';
BEGIN
  IF p_env ->> 'type' <> 'acceptance.answered' OR p_env ->> 'source' <> 'institution' THEN
    RAISE EXCEPTION 'apply_acceptance_answered_event: unexpected % from %', p_env ->> 'type', p_env ->> 'source';
  END IF;
  outcome := integration.record_inbox(p_env ->> 'id', p_env ->> 'type', p_env ->> 'source',
                                      p_env ->> 'aggregate_id', (p_env ->> 'sequence')::bigint);
  IF outcome <> 'apply' THEN RETURN outcome; END IF;
  PERFORM 1 FROM public.requests q WHERE q.id = (d ->> 'request_id')::uuid FOR UPDATE;
  SELECT * INTO a FROM public.bid_acceptances x
   WHERE x.bid_id = (d ->> 'bid_id')::uuid AND x.request_id = (d ->> 'request_id')::uuid;
  -- The bank can answer before this side has written the acceptance down: refuse, and it is sent again.
  IF NOT FOUND THEN RAISE EXCEPTION 'acceptance.answered for a bid the borrower did not accept: %', d ->> 'bid_id'; END IF;
  IF a.answer IS NOT NULL THEN RETURN outcome; END IF;   -- the borrower left first

  SELECT coalesce(nullif(btrim(b.payload ->> 'institution_name'), ''), 'The bank') INTO v_bank FROM integration.bid_shadow b WHERE b.bid_id = a.bid_id;
  v_bank := coalesce(v_bank, 'The bank');
  IF v_no THEN
    PERFORM integration.release_acceptance(a.bid_id, 'declined', d ->> 'reason');
    SELECT count(*) INTO v_held FROM integration.bid_shadow b WHERE b.request_id = a.request_id AND b.status IN ('submitted', 'under_review')
       AND coalesce((b.payload ->> 'expires_at')::timestamptz, now() + interval '1 day') > now();
  ELSE
    UPDATE public.bid_acceptances SET answer = 'confirmed', answered_at = (d ->> 'answered_at')::timestamptz WHERE id = a.id;
  END IF;
  INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
  VALUES (a.client_id, 'bank_answer',
          v_bank || CASE WHEN v_no THEN ' can''t go ahead' ELSE ' said yes' END,
          CASE WHEN v_no THEN 'Its reason: ' || integration.answer_words(d ->> 'reason') || '. ' ||
                 CASE v_held WHEN 0 THEN 'You can ask again.' WHEN 1 THEN 'You still have an offer.' ELSE 'You still have ' || v_held || ' offers.' END
               ELSE 'Check the terms before you sign.' END,
          '/requests/' || a.request_id || '?tab=bids',
          jsonb_build_object('request_id', a.request_id, 'bid_id', a.bid_id, 'answer', d ->> 'answer'));
  RETURN outcome;
END $$;
CREATE FUNCTION public.integration_apply_acceptance_answered_event(p_env jsonb) RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog', 'integration' AS $$ SELECT integration.apply_acceptance_answered_event(p_env); $$;

-- ── What the borrower says after accepting ──────────────────────────────────
CREATE FUNCTION public.after_accept(p_request_id uuid, p_outcome text, p_amount numeric DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE a public.bid_acceptances%ROWTYPE; v_uid uuid := auth.uid();
BEGIN
  PERFORM 1 FROM public.requests r WHERE r.id = p_request_id AND r.client_id = v_uid FOR UPDATE;
  SELECT * INTO a FROM public.bid_acceptances x WHERE x.request_id = p_request_id AND x.client_id = v_uid AND x.released_at IS NULL FOR UPDATE;
  IF v_uid IS NULL OR a.id IS NULL OR a.answer_due_at IS NULL THEN
    RAISE EXCEPTION 'There is no accepted offer to change on this request.' USING ERRCODE = 'P0001';
  END IF;
  IF p_outcome NOT IN ('withdrawn', 'not_signed', 'money_arrived', 'money_not_yet', 'money_different')
     OR (p_outcome = 'money_different') <> (p_amount IS NOT NULL) OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Tell us how much you received.' USING ERRCODE = 'P0001';
  END IF;
  IF p_outcome = 'withdrawn' AND a.answer IS NOT NULL THEN
    RAISE EXCEPTION 'The bank has already said yes. If you don''t want to go on, tell us you didn''t sign.' USING ERRCODE = 'P0001';
  ELSIF p_outcome <> 'withdrawn' AND a.answer IS NULL THEN
    RAISE EXCEPTION 'The bank hasn''t answered yet.' USING ERRCODE = 'P0001';
  END IF;

  IF p_outcome IN ('withdrawn', 'not_signed') THEN
    PERFORM integration.enqueue('acceptance.client_update', p_request_id::text, jsonb_build_object(
      'bid_id', a.bid_id, 'request_id', p_request_id, 'outcome', p_outcome, 'reported_at', now()), 'borrower');
    PERFORM integration.release_acceptance(a.bid_id, 'withdrawn', p_outcome);
  ELSE
    UPDATE public.bid_acceptances
       SET money = replace(p_outcome, 'money_', ''), money_amount = p_amount, money_at = now(), money_asked_at = coalesce(money_asked_at, now())
     WHERE id = a.id;
    PERFORM integration.enqueue('acceptance.client_update', p_request_id::text, jsonb_strip_nulls(jsonb_build_object(
      'bid_id', a.bid_id, 'request_id', p_request_id, 'outcome', p_outcome, 'amount', p_amount, 'reported_at', now())), 'borrower');
  END IF;
  INSERT INTO public.audit_events (client_id, actor_id, actor_type, action_category, event_label, resource_type, resource_id, state_after, outcome)
  VALUES (v_uid, v_uid, 'client_user', 'bid.after_accept', 'Borrower said what happened after accepting', 'bid_acceptances', a.id,
          jsonb_strip_nulls(jsonb_build_object('outcome', p_outcome, 'amount', p_amount)), 'success');
END $$;

-- What the screen shows: the acceptance that stands, or the last one a bank said no to. The terms are the offer's own.
CREATE FUNCTION public.my_acceptance(p_request_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT jsonb_build_object(
           'bid_id', a.bid_id, 'institution_id', a.institution_id, 'institution_name', coalesce(nullif(btrim(b.payload ->> 'institution_name'), ''), 'The bank'),
           'accepted_at', a.accepted_at, 'answer_due_at', a.answer_due_at, 'contact_days', a.contact_days,
           'answer', a.answer, 'answer_reason', a.answer_reason, 'answered_at', a.answered_at, 'released', a.released_at IS NOT NULL,
           'money', a.money, 'money_amount', a.money_amount, 'ask_money', a.money_asked_at IS NOT NULL AND a.money IS DISTINCT FROM 'arrived',
           'amount', b.payload -> 'amount_offered', 'rate', b.payload -> 'rate', 'rate_type', b.payload -> 'rate_type',
           'term_months', b.payload -> 'term_months', 'terms', coalesce(b.payload -> 'fee_structure', '{}'::jsonb))
    FROM public.bid_acceptances a
    JOIN public.requests r ON r.id = a.request_id
    LEFT JOIN integration.bid_shadow b ON b.bid_id = a.bid_id
   WHERE a.request_id = p_request_id AND a.client_id = auth.uid() AND a.answer IS DISTINCT FROM 'withdrawn'
   ORDER BY a.released_at IS NULL DESC, a.accepted_at DESC LIMIT 1
$$;

-- ── Told once: the answer is late; did the money arrive? ─────────────────────
CREATE FUNCTION public.follow_acceptances() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE n int; m int;
BEGIN
  WITH late AS (
    UPDATE public.bid_acceptances a SET late_told_at = now()
     WHERE a.answer IS NULL AND a.answer_due_at < now() AND a.late_told_at IS NULL
    RETURNING a.client_id, a.request_id, a.bid_id)
  INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
  SELECT l.client_id, 'bank_answer_late', 'The bank hasn''t answered yet',
         'Its answer was due yesterday. You can wait, or change your mind and take another offer.',
         '/requests/' || l.request_id || '?tab=bids', jsonb_build_object('request_id', l.request_id, 'bid_id', l.bid_id) FROM late l;
  GET DIAGNOSTICS n = ROW_COUNT;
  -- Ten days after the yes, or as soon as the bank finishes the deal on Ficium.
  WITH asked AS (
    UPDATE public.bid_acceptances a SET money_asked_at = now()
     WHERE a.answer = 'confirmed' AND a.answer_due_at IS NOT NULL AND a.money_asked_at IS NULL
       AND (a.answered_at < now() - interval '10 days'
         OR EXISTS (SELECT 1 FROM integration.deal_progress p WHERE p.bid_id = a.bid_id AND p.payload ->> 'status' = 'completed'))
       -- Only for money the bank pays the borrower.
       AND EXISTS (SELECT 1 FROM public.requests r WHERE r.id = a.request_id AND r.product_type::text IN
                   ('personal_loan', 'sme_loan', 'business_loan', 'mortgage', 'leasing'))
    RETURNING a.client_id, a.request_id, a.bid_id)
  INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
  SELECT s.client_id, 'money_question', 'Did the money arrive?', 'Tell us, so we know the bank kept its word.',
         '/requests/' || s.request_id || '?tab=bids', jsonb_build_object('request_id', s.request_id, 'bid_id', s.bid_id) FROM asked s;
  GET DIAGNOSTICS m = ROW_COUNT;
  RETURN n + m;
END $$;
SELECT cron.schedule('follow-acceptances', '20 * * * *', 'SELECT public.follow_acceptances()');

-- ── Functions that took any acceptance for the one that stands ──────────────
CREATE OR REPLACE FUNCTION private.request_chat_is_open(p_request_id uuid, p_institution_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.bid_acceptances ba WHERE ba.request_id = p_request_id AND ba.released_at IS NULL)
      OR public.request_chat_is_winner(p_request_id, p_institution_id);
$$;
CREATE OR REPLACE FUNCTION public.request_chat_is_winner(p_request_id uuid, p_institution_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.bid_acceptances ba
                  WHERE ba.request_id = p_request_id AND ba.institution_id = p_institution_id AND ba.released_at IS NULL);
$$;

DO $mig$
DECLARE d text; step text[];
BEGIN
  d := pg_get_functiondef('integration.apply_deal_progress_event(jsonb)'::regprocedure);
  FOREACH step SLICE 1 IN ARRAY ARRAY[
    -- The deal of an acceptance that is over still sends its last word. There is nothing left to show it on.
    ['  IF r.accepted_bid_id IS DISTINCT FROM (d ->> ''bid_id'')::uuid THEN', '  IF EXISTS (SELECT 1 FROM public.bid_acceptances a WHERE a.bid_id = (d ->> ''bid_id'')::uuid AND a.released_at IS NOT NULL) THEN
    RETURN outcome;
  END IF;
  IF r.accepted_bid_id IS DISTINCT FROM (d ->> ''bid_id'')::uuid THEN'],
    -- Before the bank has answered, "declined" is its answer, and that comes as acceptance.answered.
    ['  IF d ->> ''status'' = ''declined'' AND r.status = ''accepted'' THEN', '  IF d ->> ''status'' = ''declined'' AND r.status = ''accepted''
     AND NOT EXISTS (SELECT 1 FROM public.bid_acceptances a WHERE a.bid_id = (d ->> ''bid_id'')::uuid AND a.answer IS NULL AND a.answer_due_at IS NOT NULL) THEN']
  ] LOOP
    IF (length(d) - length(replace(d, step[1], ''))) / length(step[1]) <> 1 THEN
      RAISE EXCEPTION 'apply_deal_progress_event is not as expected near: %', left(step[1], 60);
    END IF;
    d := replace(d, step[1], step[2]);
  END LOOP;
  EXECUTE d;

  -- Who a conversation is with, and whether a bank knows the borrower: only the acceptance that stands counts.
  d := pg_get_functiondef('public.integration_chat_threads_for(uuid, uuid)'::regprocedure);
  IF (length(d) - length(replace(d, 'public.bid_acceptances a WHERE a.request_id = q.id', ''))) / 50 <> 4 THEN
    RAISE EXCEPTION 'integration_chat_threads_for is not as expected';
  END IF;
  EXECUTE replace(d, 'public.bid_acceptances a WHERE a.request_id = q.id', 'public.bid_acceptances a WHERE a.released_at IS NULL AND a.request_id = q.id');
  d := pg_get_functiondef((SELECT p.oid FROM pg_proc p WHERE p.proname = 'integration_send_borrower_message' AND p.pronamespace = 'public'::regnamespace));
  IF position('public.bid_acceptances a WHERE a.request_id = p_request_id)' IN d) = 0 THEN
    RAISE EXCEPTION 'integration_send_borrower_message is not as expected';
  END IF;
  EXECUTE replace(d, 'public.bid_acceptances a WHERE a.request_id = p_request_id)', 'public.bid_acceptances a WHERE a.released_at IS NULL AND a.request_id = p_request_id)');
END $mig$;

REVOKE ALL ON FUNCTION integration.complete_acceptance(text, text, uuid, timestamptz, int), integration.release_acceptance(uuid, text, text),
  integration.answer_words(text), integration.apply_acceptance_answered_event(jsonb),
  public.integration_complete_acceptance(text, text, uuid, timestamptz, int), public.integration_apply_acceptance_answered_event(jsonb),
  public.follow_acceptances(), public.after_accept(uuid, text, numeric), public.my_acceptance(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.integration_complete_acceptance(text, text, uuid, timestamptz, int),
  public.integration_apply_acceptance_answered_event(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.after_accept(uuid, text, numeric), public.my_acceptance(uuid) TO authenticated;

SELECT admin.migration_applied('20261227090000_after_accept');

COMMIT;
