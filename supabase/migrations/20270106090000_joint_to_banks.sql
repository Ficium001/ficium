-- Two people ask together, and the banks know it (contract 1.20.0).
--
-- A joint request went to the banks at once, as one person's, on one income. The partner's answer changed nothing.
-- And nobody could answer: the server had no right to read the invitations, partners or couples.
--
--  * A joint request waits (awaiting_consent) until the partner agrees. Then both people's figures go, and the two
--    together. The time to answer starts then. The client can also go ahead alone.
--  * The partner agrees in so many words (terms), after checking their own ID and, for a loan, their income.
--    Banks get their figures without a name. The bank whose offer is accepted gets their name and contact details.
--  * A partner can leave until an offer is accepted. The request then closes: its offers were made to two people.
--  * An invitation nobody answers says so.
--
-- compat: installed apps keep working. They post a joint request as open: it goes out for one person, and again for
-- two once the partner agrees. Deploy the bank side first (contract 1.20.0): an older one refuses the acceptance.
BEGIN;

GRANT SELECT ON public.request_invitation, public.request_participant, public.couple_link, public.couple_relationship_document TO service_role;

ALTER TABLE public.request_participant ADD COLUMN terms text;
COMMENT ON COLUMN public.request_participant.terms IS 'Version of what the partner agreed to on the invitation page. Null for the person who asked.';
ALTER TABLE integration.identity_release ADD COLUMN co_applicants jsonb;
COMMENT ON COLUMN integration.identity_release.co_applicants IS 'What was released about the others on the request, in the shape of the acceptance call.';

ALTER POLICY "Clients create own requests" ON public.requests
  WITH CHECK ((SELECT auth.uid()) = client_id AND status IN ('open', 'awaiting_consent') AND accepted_bid_id IS NULL AND relisted_from IS NULL);

-- Always false for two people who aren't a couple with a checked certificate. Nothing calls it.
DROP FUNCTION public.can_release_request(uuid);

-- ── What banks get ──────────────────────────────────────────────────────────
CREATE FUNCTION integration.joint_figures(p_request uuid, p_row jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'integration' AS $$
DECLARE
  p record; f jsonb; others jsonb := '[]'; borrowers int := 0;
  own jsonb := integration.phase1_from_row(p_row);
  income numeric := (own ->> 'gross_monthly_income')::numeric; repaid numeric := (own ->> 'existing_monthly_repayment')::numeric;
  owed numeric := (own ->> 'existing_loan_balance')::numeric; worth numeric := (own ->> 'net_worth')::numeric; together jsonb;
BEGIN
  FOR p IN SELECT q.client_id, q.role::text AS role, q.liability_type::text AS liability FROM public.request_participant q
            WHERE q.request_id = p_request AND q.consent_state = 'consented' AND NOT q.is_initiator ORDER BY q.consented_at, q.id LIMIT 3 LOOP
    f := integration.phase1_from_row(p_row || integration.client_row(p.client_id));
    others := others || jsonb_strip_nulls(jsonb_build_object('role', p.role, 'liability_type', p.liability, 'profile',
      (SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(f) e WHERE e.key = ANY (ARRAY['kyc_verified', 'age', 'employment_status',
        'employment_type', 'years_employed', 'gross_monthly_income', 'income_currency', 'income_amount', 'income_basis', 'has_existing_loans',
        'existing_monthly_repayment', 'existing_loan_balance', 'loan_breakdown', 'risk_tier']))));
    IF p.role = 'co_applicant' THEN
      borrowers := borrowers + 1;
      -- Not said by either stays not said.
      income := coalesce(income + (f ->> 'gross_monthly_income')::numeric, income, (f ->> 'gross_monthly_income')::numeric);
      repaid := coalesce(repaid + (f ->> 'existing_monthly_repayment')::numeric, repaid, (f ->> 'existing_monthly_repayment')::numeric);
      owed := coalesce(owed + (f ->> 'existing_loan_balance')::numeric, owed, (f ->> 'existing_loan_balance')::numeric);
      worth := coalesce(worth + (f ->> 'net_worth')::numeric, worth, (f ->> 'net_worth')::numeric);
    END IF;
  END LOOP;
  IF others = '[]' THEN RETURN '{}'; END IF;
  IF borrowers > 0 THEN
    -- The same sums as for one person, on what they have together.
    f := integration.phase1_from_row(p_row || jsonb_build_object('monthly_income', income, 'snap_income', NULL, 'monthly_loan_payments', repaid));
    together := jsonb_strip_nulls(jsonb_build_object('gross_monthly_income', income, 'existing_monthly_repayment', repaid, 'existing_loan_balance', owed,
      'dsr_current_pct', f -> 'dsr_current_pct', 'dsr_post_pct', f -> 'dsr_post_pct', 'net_worth', worth));
  END IF;
  RETURN jsonb_strip_nulls(jsonb_build_object('co_applicants', others, 'joint', nullif(together, '{}')));
END $$;

-- What the bank whose offer is accepted gets about the others.
CREATE FUNCTION integration.co_applicant_identities(p_request uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'integration' AS $$
DECLARE p record; who jsonb; res jsonb := '[]';
BEGIN
  FOR p IN SELECT q.client_id, q.role::text AS role FROM public.request_participant q
            WHERE q.request_id = p_request AND q.consent_state = 'consented' AND NOT q.is_initiator ORDER BY q.consented_at, q.id LIMIT 3 LOOP
    who := integration.borrower_identity(p.client_id);
    IF who IS NULL THEN RAISE EXCEPTION 'no name on file for a co-applicant: identity cannot be released' USING ERRCODE = 'P0001'; END IF;
    res := res || jsonb_build_object('role', p.role, 'released_identity', who);
  END LOOP;
  RETURN nullif(res, '[]');
END $$;

CREATE FUNCTION integration.tell_partners(p_request uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
  WITH told AS (
    INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
    SELECT q.client_id, 'joint_offer_accepted', 'An offer was accepted on your joint request',
           'The bank now has your name, contact details and ID number, as you agreed. It will ask you both to sign.', '/couple', jsonb_build_object('request_id', p_request)
      FROM public.request_participant q WHERE q.request_id = p_request AND q.consent_state = 'consented' AND NOT q.is_initiator
    RETURNING user_id)
  INSERT INTO public.audit_events (client_id, actor_id, actor_type, action_category, event_label, resource_type, resource_id, outcome)
  SELECT t.user_id, r.client_id, 'client_user', 'identity.release', 'Your details went to the bank whose offer was accepted', 'requests', p_request, 'success'
    FROM told t, public.requests r WHERE r.id = p_request
$$;

-- ── Waiting, and going out ──────────────────────────────────────────────────
CREATE FUNCTION public.release_joint_request(p_request uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS $$
  -- Banks get the whole time the client gave them, however long the partner took.
  WITH sent AS (UPDATE public.requests SET status = 'open', decision_deadline = decision_deadline + (now() - created_at), updated_at = now()
                 WHERE id = p_request AND status = 'awaiting_consent' RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM sent)
$$;

CREATE FUNCTION public.close_joint_invitations() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  UPDATE public.request_invitation SET status = 'revoked', revoked_at = now(), updated_at = now() WHERE request_id = NEW.id AND status = 'pending';
  RETURN NULL;
END $$;
CREATE TRIGGER close_joint_invitations AFTER UPDATE OF status ON public.requests FOR EACH ROW
  WHEN (OLD.status IN ('open', 'awaiting_consent') AND NEW.status NOT IN ('open', 'awaiting_consent')) EXECUTE FUNCTION public.close_joint_invitations();

CREATE OR REPLACE FUNCTION public.handle_request_created() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF new.status = 'awaiting_consent' THEN
    PERFORM public.create_notification(new.client_id, 'request_created'::notification_kind, 'Waiting for your partner',
      'Your joint request goes to the banks when your partner agrees.', '/requests/' || new.id::text);
  ELSE
    PERFORM public.create_notification(new.client_id, 'request_created'::notification_kind, 'Request posted',
      'The banks on Ficium can now make you offers. We tell you when one does.', '/requests/' || new.id::text);
  END IF;
  RETURN new;
END $$;

DROP FUNCTION public.accept_request_invitation(bytea, uuid);
CREATE FUNCTION public.accept_request_invitation(p_token_hash bytea, p_client_id uuid, p_terms text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_inv public.request_invitation; v_req public.requests; v_kyc public.kyc_status; v_id uuid; v_sent boolean;
BEGIN
  SELECT * INTO v_inv FROM public.request_invitation WHERE token_hash = p_token_hash;
  IF NOT FOUND THEN RAISE EXCEPTION 'invitation_not_found'; END IF;
  -- Request first, then the invitation: the order everything else locks in.
  SELECT * INTO v_req FROM public.requests WHERE id = v_inv.request_id FOR UPDATE;
  SELECT * INTO v_inv FROM public.request_invitation WHERE token_hash = p_token_hash FOR UPDATE;
  IF v_inv.status <> 'pending' THEN RAISE EXCEPTION 'invitation_not_pending'; END IF;
  IF v_inv.expires_at < now() THEN RAISE EXCEPTION 'invitation_expired'; END IF;
  IF v_req.status NOT IN ('open', 'awaiting_consent') THEN RAISE EXCEPTION 'request_closed'; END IF;
  IF p_client_id = v_inv.inviter_client_id THEN RAISE EXCEPTION 'cannot_invite_self'; END IF;
  IF nullif(btrim(p_terms), '') IS NULL THEN RAISE EXCEPTION 'agreement_required'; END IF;
  -- Shared with reopen_identity(): nobody joins on an identity being changed.
  SELECT kyc_status INTO v_kyc FROM public.clients WHERE id = p_client_id FOR SHARE;
  IF v_kyc IS DISTINCT FROM 'verified'::public.kyc_status THEN RAISE EXCEPTION 'kyc_required'; END IF;
  IF public.needs_income(v_req.product_type::text) AND NOT EXISTS (SELECT 1 FROM public.client_dossier d WHERE d.client_id = p_client_id
       AND d.monthly_income > 0 AND d.employment_status IS NOT NULL AND d.income_confirmed_at > now() - interval '3 months') THEN
    RAISE EXCEPTION 'income_required';
  END IF;
  IF (SELECT count(*) FROM public.request_participant p WHERE p.request_id = v_req.id AND p.client_id <> p_client_id
         AND NOT p.is_initiator AND p.consent_state = 'consented') >= 3 THEN RAISE EXCEPTION 'too_many_people'; END IF;

  INSERT INTO public.request_participant (request_id, client_id, role, consent_state, consented_at, is_initiator)
  VALUES (v_req.id, v_req.client_id, 'primary', 'consented', now(), true) ON CONFLICT (request_id, client_id) DO NOTHING;
  INSERT INTO public.request_participant (request_id, client_id, role, liability_type, ownership_bps, consent_state, consented_at, terms)
  VALUES (v_req.id, p_client_id, v_inv.proposed_role, v_inv.proposed_liability, v_inv.proposed_ownership_bps, 'consented', now(), p_terms)
  ON CONFLICT (request_id, client_id) DO UPDATE SET role = EXCLUDED.role, liability_type = EXCLUDED.liability_type, ownership_bps = EXCLUDED.ownership_bps,
    consent_state = 'consented', consented_at = now(), terms = EXCLUDED.terms, updated_at = now()
  RETURNING id INTO v_id;
  UPDATE public.request_invitation SET status = 'accepted', invited_client_id = p_client_id, responded_at = now(), updated_at = now() WHERE id = v_inv.id;
  PERFORM public.get_or_create_couple_link(v_inv.inviter_client_id, p_client_id, v_inv.inviter_client_id);

  v_sent := public.release_joint_request(v_req.id);
  IF NOT v_sent THEN PERFORM integration.publish_request(v_req.id); END IF;   -- already with the banks: they get it again, for two

  INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
  VALUES (v_inv.inviter_client_id, 'joint_invitation_accepted', 'Your partner agreed',
          CASE WHEN v_sent THEN 'Your request is now with the banks, for both of you.' ELSE 'The banks now see your request as a joint one.' END,
          '/requests/' || v_req.id, jsonb_build_object('request_id', v_req.id));
  INSERT INTO public.audit_events (client_id, actor_id, actor_type, action_category, event_label, resource_type, resource_id, state_after, outcome)
  VALUES (p_client_id, p_client_id, 'client_user', 'request.join', 'Joined a request and agreed to share their details', 'requests', v_req.id,
          jsonb_build_object('role', v_inv.proposed_role, 'terms', p_terms), 'success');
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.decline_request_invitation(p_token_hash bytea) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_inv public.request_invitation;
BEGIN
  SELECT * INTO v_inv FROM public.request_invitation WHERE token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invitation_not_found'; END IF;
  IF v_inv.status <> 'pending' THEN RAISE EXCEPTION 'invitation_not_pending'; END IF;
  UPDATE public.request_invitation SET status = 'declined', responded_at = now(), updated_at = now() WHERE id = v_inv.id;
  INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
  SELECT v_inv.inviter_client_id, 'joint_invitation_declined', 'Your partner said no',
         CASE WHEN r.status = 'awaiting_consent' THEN 'Your request has not gone to the banks. Invite someone else, or go ahead alone.'
              ELSE 'Your request goes on with you alone.' END,
         '/requests/' || r.id, jsonb_build_object('request_id', r.id) FROM public.requests r WHERE r.id = v_inv.request_id;
END $$;

CREATE FUNCTION public.go_ahead_alone(p_request_id uuid, p_client_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  PERFORM 1 FROM public.requests WHERE id = p_request_id AND client_id = p_client_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'request_not_found'; END IF;
  IF NOT public.release_joint_request(p_request_id) THEN RAISE EXCEPTION 'request_not_waiting'; END IF;
  UPDATE public.request_invitation SET status = 'revoked', revoked_at = now(), updated_at = now() WHERE request_id = p_request_id AND status = 'pending';
END $$;

CREATE FUNCTION public.leave_joint_request(p_request_id uuid, p_client_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE r public.requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.requests WHERE id = p_request_id FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM public.request_participant p WHERE p.request_id = p_request_id AND p.client_id = p_client_id
                    AND NOT p.is_initiator AND p.consent_state = 'consented') THEN RAISE EXCEPTION 'request_not_found'; END IF;
  IF r.status = 'accepted' THEN RAISE EXCEPTION 'offer_accepted'; END IF;
  IF r.status NOT IN ('open', 'awaiting_consent') THEN RAISE EXCEPTION 'request_closed'; END IF;
  -- An acceptance on its way to a bank carries this person's details. Let it finish.
  IF EXISTS (SELECT 1 FROM integration.identity_release i WHERE i.request_id = p_request_id AND i.outcome = 'prepared'
                AND i.prepared_at > now() - interval '2 minutes') THEN RAISE EXCEPTION 'offer_accepted'; END IF;
  UPDATE public.request_participant SET consent_state = 'revoked', updated_at = now() WHERE request_id = p_request_id AND client_id = p_client_id;
  UPDATE public.requests SET status = 'closed', updated_at = now() WHERE id = p_request_id;
  INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
  VALUES (r.client_id, 'joint_partner_left', 'Your partner left the request',
          'It is closed, because its offers were made to both of you. You can ask again alone or with someone else.',
          '/requests/' || r.id, jsonb_build_object('request_id', r.id));
  INSERT INTO public.audit_events (client_id, actor_id, actor_type, action_category, event_label, resource_type, resource_id, outcome)
  VALUES (p_client_id, p_client_id, 'client_user', 'request.leave', 'Left a joint request', 'requests', r.id, 'success');
END $$;

-- Every quarter of an hour. An invitation that ran out, and a request nobody came back to.
CREATE FUNCTION public.expire_request_invitations() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE n int;
BEGIN
  WITH gone AS (UPDATE public.request_invitation SET status = 'expired', updated_at = now() WHERE status = 'pending' AND expires_at < now()
                RETURNING request_id, inviter_client_id)
  INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
  SELECT g.inviter_client_id, 'joint_invitation_expired', 'Your partner did not answer',
         'The invitation has run out. Send a new one, or go ahead alone.', '/requests/' || r.id, jsonb_build_object('request_id', r.id)
    FROM gone g JOIN public.requests r ON r.id = g.request_id AND r.status = 'awaiting_consent';
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE public.requests r SET status = 'closed', updated_at = now()
   WHERE r.status = 'awaiting_consent' AND r.created_at < now() - interval '30 days'
     AND NOT EXISTS (SELECT 1 FROM public.request_invitation i WHERE i.request_id = r.id AND i.status = 'pending');
  RETURN n;
END $$;
SELECT cron.schedule('expire-request-invitations', '*/15 * * * *', 'select public.expire_request_invitations();');

DO $mig$
DECLARE
  e record; d text;
BEGIN
  FOR e IN SELECT * FROM (VALUES
    ('integration.build_request_published(uuid)', '''created_at'', row_ -> ''created_at''));',
     '''created_at'', row_ -> ''created_at'') || integration.joint_figures(p_request_id, row_));'),
    -- Banks never hear of a request that still waits for somebody.
    ('integration.publish_request(uuid)', '  d := integration.build_request_published(p_request_id);',
     '  IF (SELECT r.status FROM public.requests r WHERE r.id = p_request_id) = ''awaiting_consent'' THEN RETURN; END IF;
  d := integration.build_request_published(p_request_id);'),
    ('integration.trg_requests_emit()', '      IF NEW.status::text <> ''deal_declined'' AND OLD.status::text <> ''deal_declined'' THEN',
     '      IF OLD.status::text = ''awaiting_consent'' THEN
        IF NEW.status::text = ''open'' THEN PERFORM integration.publish_request(NEW.id); END IF;   -- otherwise no bank ever saw it
      ELSIF NEW.status::text <> ''deal_declined'' AND OLD.status::text <> ''deal_declined'' THEN'),
    ('integration.backfill_request_events()', 'SELECT id, status::text AS status FROM public.requests ORDER BY',
     'SELECT id, status::text AS status FROM public.requests WHERE status <> ''awaiting_consent'' ORDER BY'),
    ('integration.prepare_acceptance(uuid,uuid,uuid)', 'DECLARE owner uuid; ident jsonb;', 'DECLARE owner uuid; ident jsonb; others jsonb;'),
    ('integration.prepare_acceptance(uuid,uuid,uuid)', 'SELECT ir.consent_ref, ir.anon_borrower_id, ir.released_identity INTO prev',
     'SELECT ir.consent_ref, ir.anon_borrower_id, ir.released_identity, ir.co_applicants INTO prev'),
    ('integration.prepare_acceptance(uuid,uuid,uuid)', '''released_identity'', prev.released_identity,',
     '''released_identity'', prev.released_identity, ''co_applicants'', prev.co_applicants,'),
    ('integration.prepare_acceptance(uuid,uuid,uuid)', '  ref := ''consent_''', '  others := integration.co_applicant_identities(p_request);
  ref := ''consent_'''),
    ('integration.prepare_acceptance(uuid,uuid,uuid)', 'fields_released, anon_borrower_id, released_identity)', 'fields_released, anon_borrower_id, released_identity, co_applicants)'),
    ('integration.prepare_acceptance(uuid,uuid,uuid)', 'fields, integration.anon_borrower_id(p_client), ident);', 'fields, integration.anon_borrower_id(p_client), ident, others);'),
    ('integration.prepare_acceptance(uuid,uuid,uuid)', '''released_identity'', ident,', '''released_identity'', ident, ''co_applicants'', others,'),
    ('integration.complete_acceptance(text,text,uuid,timestamptz,integer)', '  INSERT INTO public.bid_acceptances', '  PERFORM integration.tell_partners(r.request_id);
  INSERT INTO public.bid_acceptances'),
    ('public.cancel_request(uuid)', 'IF v_status <> ''open'' THEN', 'IF v_status NOT IN (''open'', ''awaiting_consent'') THEN'),
    -- Waiting for a partner is not an acceptance on its way.
    ('public.close_account(uuid,integer)', '  IF EXISTS (SELECT 1 FROM public.requests
             WHERE client_id = p_client_id AND status::text = ''awaiting_consent'') THEN',
     '  IF EXISTS (SELECT 1 FROM integration.identity_release i JOIN public.requests q ON q.id = i.request_id AND q.status::text = ''open''
              WHERE i.outcome = ''prepared'' AND i.prepared_at > now() - interval ''2 minutes''
                AND (i.client_id = p_client_id OR EXISTS (SELECT 1 FROM public.request_participant p WHERE p.request_id = i.request_id AND p.client_id = p_client_id))) THEN'),
    ('public.close_account(uuid,integer)', '  -- Close requests still out for offers.', '  PERFORM public.leave_joint_request(p.request_id, p_client_id) FROM public.request_participant p JOIN public.requests q ON q.id = p.request_id
    WHERE p.client_id = p_client_id AND NOT p.is_initiator AND p.consent_state = ''consented'' AND q.status IN (''open'', ''awaiting_consent'');
  -- Close requests still out for offers.'),
    ('public.close_account(uuid,integer)', 'status::text IN (''open'', ''PENDING'')', 'status::text IN (''open'', ''PENDING'', ''awaiting_consent'')')
  ) v(fn, was, becomes) LOOP
    d := pg_get_functiondef(e.fn::regprocedure);
    IF (length(d) - length(replace(d, e.was, ''))) / length(e.was) <> 1 THEN RAISE EXCEPTION 'not as expected: %: %', e.fn, e.was; END IF;
    EXECUTE replace(d, e.was, e.becomes);
  END LOOP;
END $mig$;

DO $acl$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['integration.joint_figures(uuid,jsonb)', 'integration.co_applicant_identities(uuid)', 'integration.tell_partners(uuid)',
      'public.release_joint_request(uuid)', 'public.close_joint_invitations()', 'public.expire_request_invitations()',
      'public.accept_request_invitation(bytea,uuid,text)', 'public.go_ahead_alone(uuid,uuid)', 'public.leave_joint_request(uuid,uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
  END LOOP;
END $acl$;
GRANT EXECUTE ON FUNCTION public.accept_request_invitation(bytea,uuid,text), public.go_ahead_alone(uuid,uuid), public.leave_joint_request(uuid,uuid) TO service_role;

SELECT admin.migration_applied('20270106090000_joint_to_banks');
COMMIT;
