-- Named or anonymous bids (contract 1.11.0), borrower side.
--
-- Ficium decides, per bank, whether it bids with its name or anonymously (portal admin site,
-- portal-api db/103). The rule is reciprocal:
--   anonymous bid  the borrower sees "Anonymous institution" (no logo) until they accept; the bank
--                  sees an anonymous borrower. The real name arrives with the acceptance answer.
--   named bid      the borrower sees the bank's name. If the borrower agreed (requests.named_bidder_consent),
--                  their identity goes to THAT bank only, once, as request.identity_disclosed.
--
-- WHAT
--   1. public.requests.named_bidder_consent (default false) + public.set_named_bidder_consent(request, bool):
--      owner only, open requests only. Turning it off stops future disclosures; one already sent stays sent.
--   2. request.published carries named_bidder_consent; a consent change re-publishes the request.
--   3. integration.identity_disclosure: one row per (request, bank) disclosed, with the exact snapshot sent.
--   4. apply_bid_event: a bid.placed / bid.updated that is explicitly 'named', live, on a consenting
--      borrower's request, discloses once. A failure is logged to integration.emit_error and never blocks
--      the bid itself (it is retried by the next bid event for that bid).
--   5. integration_bids_for: adds institution_disclosure and identity_shared for the borrower's offer list.
--   6. public.integration_reveal_bid_institution: after acceptance, an anonymous bid's stored name and logo
--      become the real ones, so the tracker and notifications name the bank.
--
-- compat: additive. New column defaults false; older app builds never send consent, so nothing is disclosed
-- for them. integration_bids_for only gains keys.

BEGIN;

-- 1. Consent -------------------------------------------------------------------
ALTER TABLE public.requests ADD COLUMN IF NOT EXISTS named_bidder_consent boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.set_named_bidder_consent(p_request_id uuid, p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_uid uuid := auth.uid(); n int;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_signed_in'); END IF;
  UPDATE public.requests SET named_bidder_consent = coalesce(p_consent, false), updated_at = now()
   WHERE id = p_request_id AND client_id = v_uid AND status::text = 'open'
     AND named_bidder_consent IS DISTINCT FROM coalesce(p_consent, false);
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 AND NOT EXISTS (SELECT 1 FROM public.requests WHERE id = p_request_id AND client_id = v_uid
                            AND status::text = 'open') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'request_not_open');
  END IF;
  -- Agreeing after named offers already arrived: those banks get it now (the trigger has already
  -- queued request.published with the consent, so the bank side sees consent first).
  IF n = 1 AND p_consent THEN
    PERFORM integration.disclose_to_named_bidder(s.request_id, (s.payload ->> 'institution_id')::uuid, s.bid_id)
       FROM integration.bid_shadow s
      WHERE s.request_id = p_request_id AND s.status IN ('submitted', 'under_review')
        AND s.payload ->> 'institution_disclosure' = 'named';
  END IF;
  RETURN jsonb_build_object('ok', true, 'named_bidder_consent', coalesce(p_consent, false));
END $$;
REVOKE ALL ON FUNCTION public.set_named_bidder_consent(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_named_bidder_consent(uuid, boolean) TO authenticated;

-- 2. Publish it -------------------------------------------------------------------
CREATE OR REPLACE FUNCTION integration.build_request_published(p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, integration AS $$
DECLARE row_ jsonb := integration.request_row(p_request_id);
BEGIN
  IF row_ IS NULL THEN RETURN NULL; END IF;
  RETURN integration._strip_top_nulls(jsonb_build_object(
    'request_id', row_ -> 'id',
    'anon_borrower_id', to_jsonb(integration.anon_borrower_id((row_ ->> 'client_id')::uuid)),
    'product_type', row_ -> 'product_type', 'amount', row_ -> 'amount', 'currency', 'MUR',
    'term_months', row_ -> 'preferred_term_months', 'max_rate', row_ -> 'max_rate',
    'decision_deadline', row_ -> 'decision_deadline', 'allocation_mode', row_ -> 'allocation_mode',
    'allocations', coalesce(row_ -> 'allocations', '[]'::jsonb),
    'phase1', integration.phase1_from_row(row_),
    'named_bidder_consent', (SELECT r.named_bidder_consent FROM public.requests r WHERE r.id = p_request_id),
    'created_at', row_ -> 'created_at'));
END $$;

CREATE OR REPLACE FUNCTION integration.trg_requests_emit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, integration AS $$
BEGIN
  BEGIN
    IF TG_OP = 'INSERT' THEN
      PERFORM integration.publish_request(NEW.id);
    ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
      IF NEW.status::text <> 'deal_declined' AND OLD.status::text <> 'deal_declined' THEN
        PERFORM integration.publish_status(NEW.id, NEW.status::text);
      END IF;
    ELSIF (NEW.amount, NEW.preferred_term_months, NEW.purpose, NEW.product_answers, NEW.max_rate, NEW.decision_deadline,
           NEW.allocation_mode, NEW.product_type, NEW.named_bidder_consent)
          IS DISTINCT FROM
          (OLD.amount, OLD.preferred_term_months, OLD.purpose, OLD.product_answers, OLD.max_rate, OLD.decision_deadline,
           OLD.allocation_mode, OLD.product_type, OLD.named_bidder_consent) THEN
      PERFORM integration.publish_request(NEW.id);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO integration.emit_error (request_id, stage, error) VALUES (NEW.id, 'requests ' || TG_OP, left(SQLERRM, 500));
  END;
  RETURN NULL;
END $$;

-- 3. What was disclosed, to whom ---------------------------------------------------
CREATE TABLE IF NOT EXISTS integration.identity_disclosure (
  request_id        uuid        NOT NULL,
  institution_id    uuid        NOT NULL,
  bid_id            uuid        NOT NULL,
  client_id         uuid        NOT NULL,
  consent_ref       text        NOT NULL UNIQUE,
  fields_disclosed  text[]      NOT NULL,
  disclosed_identity jsonb      NOT NULL,
  event_id          text        NOT NULL,
  disclosed_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (request_id, institution_id)
);
CREATE INDEX IF NOT EXISTS identity_disclosure_client_idx ON integration.identity_disclosure (client_id, disclosed_at DESC);
ALTER TABLE integration.identity_disclosure ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON integration.identity_disclosure FROM PUBLIC, anon, authenticated;

-- The same identity, built the same way, as the acceptance call releases (prepare_acceptance).
CREATE OR REPLACE FUNCTION integration.borrower_identity(p_client uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $_$
DECLARE ident jsonb;
BEGIN
  SELECT jsonb_strip_nulls(jsonb_build_object(
           'full_name', nullif(btrim(c.full_name), ''), 'email', nullif(btrim(c.email), ''), 'phone', nullif(btrim(c.phone), ''),
           'address', nullif(concat_ws(', ', nullif(btrim(c.address_line_1), ''), nullif(btrim(c.city), ''), nullif(btrim(c.postal_code), '')), ''),
           'date_of_birth', c.date_of_birth, 'document_number', k.document_number))
    INTO ident
    FROM public.clients c
    LEFT JOIN LATERAL (SELECT ks.document_number FROM public.kyc_submissions ks
                        WHERE ks.client_id = c.id AND ks.status = 'approved' ORDER BY ks.submitted_at DESC LIMIT 1) k ON true
   WHERE c.id = p_client;
  IF ident IS NULL OR NOT (ident ? 'full_name') THEN RETURN NULL; END IF;
  IF ident ? 'email' AND NOT (ident ->> 'email' ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') THEN ident := ident - 'email'; END IF;
  RETURN ident;
END $_$;
REVOKE ALL ON FUNCTION integration.borrower_identity(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION integration.disclose_to_named_bidder(p_request uuid, p_institution uuid, p_bid uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, integration, public AS $$
DECLARE v_client uuid; ident jsonb; ref text; fields text[]; env jsonb;
BEGIN
  SELECT r.client_id INTO v_client FROM public.requests r
   WHERE r.id = p_request AND r.named_bidder_consent AND r.status::text = 'open';
  IF v_client IS NULL THEN RETURN 'no_consent'; END IF;
  IF EXISTS (SELECT 1 FROM integration.identity_disclosure x WHERE x.request_id = p_request AND x.institution_id = p_institution) THEN
    RETURN 'already';
  END IF;
  ident := integration.borrower_identity(v_client);
  IF ident IS NULL THEN RETURN 'no_identity'; END IF;
  ref := 'disclose_' || replace(gen_random_uuid()::text, '-', '');
  SELECT array_agg(k ORDER BY k) INTO fields FROM jsonb_object_keys(ident) k;
  env := integration.enqueue('request.identity_disclosed', p_request::text, jsonb_build_object(
           'request_id', p_request, 'anon_borrower_id', integration.anon_borrower_id(v_client),
           'institution_id', p_institution, 'bid_id', p_bid, 'consent_ref', ref,
           'disclosed_identity', ident,
           'disclosed_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')), 'borrower');
  INSERT INTO integration.identity_disclosure
    (request_id, institution_id, bid_id, client_id, consent_ref, fields_disclosed, disclosed_identity, event_id)
  VALUES (p_request, p_institution, p_bid, v_client, ref, fields, ident, env ->> 'id');
  RETURN 'disclosed';
END $$;
REVOKE ALL ON FUNCTION integration.disclose_to_named_bidder(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- 4. Disclose on a named, live bid ----------------------------------------------------
CREATE OR REPLACE FUNCTION integration.apply_bid_event(p_env jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, integration AS $$
DECLARE
  d jsonb := p_env -> 'data';
  t text := p_env ->> 'type';
  outcome text;
  prev_status text;
  v_client uuid;
  v_bank text;
BEGIN
  IF t NOT IN ('bid.placed','bid.updated','bid.withdrawn') OR p_env ->> 'source' <> 'institution' THEN
    RAISE EXCEPTION 'apply_bid_event: unexpected % from %', t, p_env ->> 'source';
  END IF;
  outcome := integration.record_inbox(p_env ->> 'id', t, p_env ->> 'source', p_env ->> 'aggregate_id', (p_env ->> 'sequence')::bigint);
  IF outcome <> 'apply' THEN
    RETURN outcome;
  END IF;
  IF t IN ('bid.placed','bid.updated') THEN
    SELECT s.status INTO prev_status FROM integration.bid_shadow s WHERE s.bid_id = (d ->> 'bid_id')::uuid;
    INSERT INTO integration.bid_shadow AS s (bid_id, request_id, status, payload, last_event_id, last_sequence)
    VALUES ((d ->> 'bid_id')::uuid, (d ->> 'request_id')::uuid, d ->> 'status', d, p_env ->> 'id', (p_env ->> 'sequence')::bigint)
    ON CONFLICT (bid_id) DO UPDATE SET request_id = EXCLUDED.request_id, status = EXCLUDED.status, payload = EXCLUDED.payload,
      last_event_id = EXCLUDED.last_event_id, last_sequence = EXCLUDED.last_sequence, updated_at = now();

    IF t = 'bid.placed' AND (prev_status IS NULL OR prev_status IN ('withdrawn', 'rejected', 'expired')) THEN
      SELECT q.client_id INTO v_client FROM public.requests q WHERE q.id = (d ->> 'request_id')::uuid;
      IF v_client IS NOT NULL THEN
        v_bank := nullif(btrim(d ->> 'institution_name'), '');
        INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
        VALUES (v_client, 'bid_received',
                'New offer from ' || coalesce(v_bank, 'a provider'),
                coalesce(v_bank, 'A provider') || ' made an offer on your request. Compare offers before the window closes.',
                '/requests/' || (d ->> 'request_id'),
                jsonb_build_object('request_id', d ->> 'request_id', 'bid_id', d ->> 'bid_id'));
      END IF;
    END IF;

    -- Contract 1.11.0: only an explicitly named, live bid; never blocks the bid itself.
    IF d ->> 'institution_disclosure' = 'named' AND d ->> 'status' IN ('submitted', 'under_review') THEN
      BEGIN
        PERFORM integration.disclose_to_named_bidder((d ->> 'request_id')::uuid, (d ->> 'institution_id')::uuid, (d ->> 'bid_id')::uuid);
      EXCEPTION WHEN OTHERS THEN
        INSERT INTO integration.emit_error (request_id, stage, error)
        VALUES ((d ->> 'request_id')::uuid, 'identity_disclosed', left(SQLERRM, 500));
      END;
    END IF;
  ELSE
    UPDATE integration.bid_shadow SET status = d ->> 'reason', last_event_id = p_env ->> 'id',
           last_sequence = (p_env ->> 'sequence')::bigint, updated_at = now()
     WHERE bid_id = (d ->> 'bid_id')::uuid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'bid.withdrawn for a bid never placed: %', d ->> 'bid_id';
    END IF;
  END IF;
  RETURN outcome;
END $$;

-- 5. The borrower's offer list --------------------------------------------------------
CREATE OR REPLACE FUNCTION public.integration_bids_for(p_client_id uuid, p_request_ids uuid[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, integration, public AS $$
  SELECT coalesce(jsonb_object_agg(q.id::text, coalesce(b.bids, '[]'::jsonb)), '{}'::jsonb)
  FROM public.requests q
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object(
             'id',               s.bid_id,
             'request_id',       s.request_id,
             'institution_id',   s.payload -> 'institution_id',
             'institution_name', s.payload -> 'institution_name',
             'institution_logo', s.payload -> 'institution_logo_url',
             'institution_disclosure', coalesce(s.payload -> 'institution_disclosure', '"named"'::jsonb),
             'identity_shared',  EXISTS (SELECT 1 FROM integration.identity_disclosure x
                                          WHERE x.request_id = s.request_id
                                            AND x.institution_id = (s.payload ->> 'institution_id')::uuid),
             'rate',             s.payload -> 'rate',
             'rate_type',        s.payload -> 'rate_type',
             'rate_valid_days',  s.payload -> 'rate_valid_days',
             'amount_offered',   s.payload -> 'amount_offered',
             'term_months',      s.payload -> 'term_months',
             'conditions',       coalesce(s.payload -> 'conditions', '{}'::jsonb),
             'fee_structure',    coalesce(s.payload -> 'fee_structure', '{}'::jsonb),
             'status',           s.status,
             'submitted_at',     s.payload -> 'submitted_at',
             'expires_at',       s.payload -> 'expires_at',
             'benefits',         coalesce(s.payload -> 'benefits', '[]'::jsonb),
             'allocations',      coalesce(s.payload -> 'allocations', '[]'::jsonb))
           ORDER BY (s.payload ->> 'rate')::numeric ASC) AS bids
      FROM integration.bid_shadow s
     WHERE s.request_id = q.id
       AND s.status IN ('submitted', 'under_review')
       AND s.bid_id IS DISTINCT FROM q.accepted_bid_id
  ) b ON true
  WHERE q.client_id = p_client_id AND q.id = ANY(p_request_ids);
$$;

-- 6. Name the bank once the borrower accepted ---------------------------------------
CREATE OR REPLACE FUNCTION public.integration_reveal_bid_institution(p_bid_id uuid, p_name text, p_logo text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, integration, public AS $$
  UPDATE integration.bid_shadow s
     SET payload = s.payload || jsonb_build_object('institution_name', left(btrim(p_name), 200),
                                                    'institution_logo_url', p_logo),
         updated_at = now()
   WHERE s.bid_id = p_bid_id
     AND s.payload ->> 'institution_disclosure' = 'anonymous'
     AND nullif(btrim(p_name), '') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.requests r WHERE r.accepted_bid_id = p_bid_id);
$$;
REVOKE ALL ON FUNCTION public.integration_reveal_bid_institution(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.integration_reveal_bid_institution(uuid, text, text) TO service_role;

SELECT admin.migration_applied('20261216120000_named_or_anonymous_bids');

COMMIT;
