-- A bank can have its own API and database (ficium-infra ADR 0001). Until now every event went to one place.
--
--  * integration.bank_api: who receives events. 'shared' is the API the banks use together; each other name is
--    one bank's own copy, by its address part (absa). Our server adds them from its settings; the first time,
--    the bank is given every request that is open.
--  * integration.delivery: one line per event and receiver, each with its own order, retries and errors, so a
--    bank whose API is down delays nobody else. integration.outbox keeps the event and sums its lines up.
--  * What concerns one bank (an identity, a message, what the client did after accepting) goes to that bank only.
--  * integration_apply: the one way in for what banks send. A bank can only speak for itself: whose an
--    institution is, is remembered from its first event, and anybody else's is refused.
--  * Told once, whatever the number of copies: bidding closed (added up over the banks), market figures (worked
--    out here from every bank's offers), and to the other banks that another offer was accepted for good.
--
-- With 'shared' alone, as today, nothing changes. The version of the API before this one keeps working.
-- compat: the functions dropped here are only called by our server; the new ones answer the same calls (p_bank has a default).
BEGIN;

-- ── Who receives, and whose an institution is ───────────────────────────────
CREATE TABLE integration.bank_api (
  name  text        PRIMARY KEY CHECK (name ~ '^[a-z][a-z0-9-]{1,28}[a-z0-9]$'),
  since timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE integration.bank_api IS 'APIs that receive our events: shared, or the bank whose own copy it is (its portal address part).';
INSERT INTO integration.bank_api (name) VALUES ('shared');

CREATE TABLE integration.bank_institution (
  institution_id uuid PRIMARY KEY,
  bank           text NOT NULL REFERENCES integration.bank_api(name),
  since          timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE integration.bank_institution IS 'Which API speaks for an institution. Set by its first event; moved by integration.move_institution().';
INSERT INTO integration.bank_institution (institution_id, bank)
SELECT DISTINCT x.i, 'shared' FROM (
  SELECT (s.payload ->> 'institution_id')::uuid i FROM integration.bid_shadow s
  UNION SELECT a.institution_id FROM public.bid_acceptances a
  UNION SELECT m.institution_id FROM public.request_messages m) x WHERE x.i IS NOT NULL;

CREATE FUNCTION integration.bank_of(p_institution uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((SELECT b.bank FROM integration.bank_institution b WHERE b.institution_id = p_institution), 'shared')
$$;
CREATE FUNCTION integration.institution_of_bid(p_bid uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (s.payload ->> 'institution_id')::uuid FROM integration.bid_shadow s WHERE s.bid_id = p_bid
$$;
/** For the calls we make to a bank (acceptance, documents): which API, and who must answer. */
CREATE FUNCTION public.integration_bank_of_bid(p_bid uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('bank', integration.bank_of(i.id), 'institution_id', i.id) FROM (SELECT integration.institution_of_bid(p_bid) AS id) i
$$;

/** When a bank moves from the shared API to its own copy, or back. Run by hand, with its data already moved. */
CREATE FUNCTION integration.move_institution(p_institution uuid, p_bank text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO integration.bank_institution AS b (institution_id, bank) VALUES (p_institution, p_bank)
  ON CONFLICT (institution_id) DO UPDATE SET bank = EXCLUDED.bank, since = now()
$$;

-- ── One line per event and receiver ─────────────────────────────────────────
CREATE TABLE integration.delivery (
  event_id        text        NOT NULL REFERENCES integration.outbox(id) ON DELETE CASCADE,
  bank            text        NOT NULL REFERENCES integration.bank_api(name),
  aggregate_id    text        NOT NULL,
  sequence        bigint      NOT NULL,
  status          text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'delivered', 'dead')),
  attempts        integer     NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_until     timestamptz,
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  delivered_at    timestamptz,
  PRIMARY KEY (event_id, bank)
);
COMMENT ON TABLE integration.delivery IS 'One event for one bank API: in order per aggregate, with its own retries.';
CREATE INDEX delivery_due_idx   ON integration.delivery (bank, next_attempt_at) WHERE status IN ('pending', 'sending');
CREATE INDEX delivery_order_idx ON integration.delivery (bank, aggregate_id, sequence) WHERE status <> 'delivered';
CREATE INDEX delivery_aggregate_idx ON integration.delivery (aggregate_id, bank);
INSERT INTO integration.delivery (event_id, bank, aggregate_id, sequence, status, attempts, next_attempt_at, lease_until, last_error, created_at, delivered_at)
SELECT o.id, 'shared', o.aggregate_id, o.sequence, o.status, o.attempts, o.next_attempt_at, o.lease_until, o.last_error, o.created_at, o.delivered_at
  FROM integration.outbox o;

/** Who an event is for. */
CREATE FUNCTION integration.receivers(p_type text, p_aggregate text, p_data jsonb) RETURNS SETOF text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_type IN ('request.identity_disclosed', 'chat.message') THEN
    RETURN NEXT integration.bank_of((p_data ->> 'institution_id')::uuid);
  ELSIF p_type = 'acceptance.client_update' THEN
    RETURN NEXT integration.bank_of(integration.institution_of_bid((p_data ->> 'bid_id')::uuid));
  ELSIF p_type = 'request.status_changed' THEN   -- a bank that never had the request would refuse its status
    RETURN QUERY SELECT DISTINCT d.bank FROM integration.delivery d JOIN integration.outbox o ON o.id = d.event_id
                  WHERE d.aggregate_id = p_aggregate AND o.type = 'request.published';
  ELSE
    RETURN QUERY SELECT b.name FROM integration.bank_api b;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION integration.enqueue(p_type text, p_aggregate_id text, p_data jsonb, p_source text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'pg_catalog', 'integration' AS $$
DECLARE
  v_seq bigint;
  v_id  text := 'evt_' || replace(gen_random_uuid()::text, '-', '');
  v_env jsonb;
BEGIN
  IF p_source NOT IN ('borrower','institution') THEN
    RAISE EXCEPTION 'integration.enqueue: bad source %', p_source;
  END IF;
  -- Not while a bank is being added: it gets this event from there or from here, never from neither.
  PERFORM 1 FROM integration.bank_api FOR KEY SHARE;
  INSERT INTO integration.aggregate_sequence AS s (aggregate_id, last_sequence)
  VALUES (p_aggregate_id, 1)
  ON CONFLICT (aggregate_id) DO UPDATE SET last_sequence = s.last_sequence + 1
  RETURNING last_sequence INTO v_seq;

  v_env := jsonb_build_object(
    'id', v_id, 'type', p_type, 'version', 1, 'source', p_source,
    'occurred_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'aggregate_id', p_aggregate_id, 'sequence', v_seq, 'data', coalesce(p_data, '{}'::jsonb));

  INSERT INTO integration.outbox (id, type, aggregate_id, sequence, envelope)
  VALUES (v_id, p_type, p_aggregate_id, v_seq, v_env);
  INSERT INTO integration.delivery (event_id, bank, aggregate_id, sequence)
  SELECT v_id, r, p_aggregate_id, v_seq FROM integration.receivers(p_type, p_aggregate_id, p_data) r;
  RETURN v_env;
END $$;

/** The outbox line sums its deliveries up: what other functions and the admin site read. */
CREATE FUNCTION integration.sum_up(p_event text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE integration.outbox o
     SET attempts = d.attempts, last_error = d.last_error, lease_until = d.lease_until, next_attempt_at = coalesce(d.next_at, o.next_attempt_at),
         status = CASE WHEN d.sending THEN 'sending' WHEN d.waiting THEN 'pending' WHEN d.dead THEN 'dead' ELSE 'delivered' END,
         delivered_at = CASE WHEN d.sending OR d.waiting OR d.dead THEN NULL ELSE d.delivered_at END
    FROM (SELECT max(x.attempts) attempts, max(x.last_error) last_error, max(x.lease_until) lease_until, max(x.delivered_at) delivered_at,
                 min(x.next_attempt_at) FILTER (WHERE x.status = 'pending') next_at,
                 bool_or(x.status = 'sending') sending, bool_or(x.status = 'pending') waiting, bool_or(x.status = 'dead') dead
            FROM integration.delivery x WHERE x.event_id = p_event) d
   WHERE o.id = p_event AND d.attempts IS NOT NULL
$$;

-- The same four calls as before, now for one receiver. Without p_bank: the shared API, as the version before asks.
DROP FUNCTION public.integration_claim_batch(integer, integer);
DROP FUNCTION public.integration_mark_delivered(text);
DROP FUNCTION public.integration_mark_failed(text, text);
DROP FUNCTION public.integration_defer(text);
DROP FUNCTION integration.claim_batch(integer, integer);
DROP FUNCTION integration.mark_delivered(text);
DROP FUNCTION integration.mark_failed(text, text);

CREATE FUNCTION public.integration_claim_batch(p_limit integer DEFAULT 20, p_lease_seconds integer DEFAULT 60, p_bank text DEFAULT 'shared')
RETURNS TABLE(id text, envelope jsonb, attempts integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE v_ids text[];
BEGIN
  WITH taken AS (
    UPDATE integration.delivery d
       SET status = 'sending', lease_until = now() + make_interval(secs => p_lease_seconds), attempts = d.attempts + 1
     WHERE d.bank = p_bank AND d.event_id IN (
       SELECT x.event_id FROM integration.delivery x
        WHERE x.bank = p_bank
          AND ((x.status = 'pending' AND x.next_attempt_at <= now()) OR (x.status = 'sending' AND x.lease_until < now()))
          AND NOT EXISTS (SELECT 1 FROM integration.delivery e
                           WHERE e.bank = p_bank AND e.aggregate_id = x.aggregate_id AND e.sequence < x.sequence AND e.status <> 'delivered')
        ORDER BY x.created_at
        LIMIT greatest(1, least(p_limit, 100))
        FOR UPDATE SKIP LOCKED)
    RETURNING d.event_id)
  SELECT array_agg(t.event_id) INTO v_ids FROM taken t;
  PERFORM integration.sum_up(e) FROM unnest(v_ids) e;
  RETURN QUERY SELECT o.id, o.envelope, d.attempts FROM integration.delivery d JOIN integration.outbox o ON o.id = d.event_id
                WHERE d.bank = p_bank AND d.event_id = ANY (v_ids) ORDER BY o.created_at, o.sequence;
END $$;

CREATE FUNCTION public.integration_mark_delivered(p_id text, p_bank text DEFAULT 'shared') RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE integration.delivery SET status = 'delivered', delivered_at = now(), lease_until = NULL, last_error = NULL WHERE event_id = p_id AND bank = p_bank;
  SELECT integration.sum_up(p_id);
$$;

CREATE FUNCTION public.integration_mark_failed(p_id text, p_error text, p_bank text DEFAULT 'shared') RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d integration.delivery%ROWTYPE; v_delay interval; v_status text;
BEGIN
  SELECT * INTO d FROM integration.delivery x WHERE x.event_id = p_id AND x.bank = p_bank;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  v_delay := CASE d.attempts WHEN 1 THEN interval '30 seconds' WHEN 2 THEN interval '2 minutes'
                             WHEN 3 THEN interval '10 minutes' ELSE interval '1 hour' END;
  v_delay := v_delay * (1 + random() * 0.1);
  v_status := CASE WHEN now() + v_delay > d.created_at + interval '24 hours' THEN 'dead' ELSE 'pending' END;
  UPDATE integration.delivery
     SET status = v_status, next_attempt_at = now() + v_delay, lease_until = NULL, last_error = left(p_error, 1000)
   WHERE event_id = p_id AND bank = p_bank;
  PERFORM integration.sum_up(p_id);
  RETURN v_status;
END $$;

/** Held on purpose (the receiver paused, or cannot be reached at all): back in line without using an attempt. */
CREATE FUNCTION public.integration_defer(p_id text, p_bank text DEFAULT 'shared') RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE integration.delivery SET status = 'pending', attempts = greatest(attempts - 1, 0), lease_until = NULL,
         next_attempt_at = now() + interval '1 minute' * (1 + random() * 0.2), last_error = 'held: the receiving side has paused this channel or cannot be reached'
   WHERE event_id = p_id AND bank = p_bank AND status = 'sending';
  SELECT integration.sum_up(p_id);
$$;

-- A request is a request to every bank, also to one that joins after it was posted.
CREATE FUNCTION public.integration_add_bank_api(p_bank text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE n integer;
BEGIN
  IF EXISTS (SELECT 1 FROM integration.bank_api b WHERE b.name = p_bank) THEN RETURN 0; END IF;
  PERFORM 1 FROM integration.bank_api FOR UPDATE;             -- waits for the events being written now
  INSERT INTO integration.bank_api (name) VALUES (p_bank) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN 0; END IF;
  INSERT INTO integration.delivery (event_id, bank, aggregate_id, sequence)
  SELECT o.id, p_bank, o.aggregate_id, o.sequence
    FROM public.requests r
    JOIN LATERAL (SELECT max(x.sequence) AS seq FROM integration.outbox x WHERE x.aggregate_id = r.id::text AND x.type = 'request.published') p ON true
    JOIN integration.outbox o ON o.aggregate_id = r.id::text AND o.sequence >= p.seq AND o.type IN ('request.published', 'request.status_changed')
   WHERE r.status = 'open' AND r.decision_deadline > now();
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM integration.sum_up(d.event_id) FROM integration.delivery d WHERE d.bank = p_bank;
  RETURN n;
END $$;

-- An event already sent to one bank must not be rewritten for the next: publish_request() only rewrites one that
-- nobody was sent (attempts = 0), which sum_up() now says for all of them.

-- ── Bidding closed, said once ───────────────────────────────────────────────
CREATE TABLE integration.window_report (
  request_id  uuid        NOT NULL,
  bank        text        NOT NULL REFERENCES integration.bank_api(name),
  offers      integer     NOT NULL,
  reported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (request_id, bank)
);
COMMENT ON TABLE integration.window_report IS 'Bidding closed, as each bank API reports it for its own offers. The client is told the total, once.';
CREATE TABLE integration.window_told (request_id uuid PRIMARY KEY, offers integer NOT NULL, told_at timestamptz NOT NULL DEFAULT now());
COMMENT ON TABLE integration.window_told IS 'Requests whose client was told that bidding closed.';

CREATE FUNCTION integration.tell_window_closed(p_request uuid, n integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_client uuid;
BEGIN
  SELECT client_id INTO v_client FROM public.requests WHERE id = p_request;
  IF NOT FOUND THEN RAISE EXCEPTION 'request.window_closed for an unknown request: %', p_request; END IF;
  IF n = 0 THEN
    INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
    VALUES (v_client, 'bid_expired', 'Your request closed with no offers',
            'No lenders placed a bid before your window closed. You can post a new request at any time.',
            '/requests/' || p_request, jsonb_build_object('request_id', p_request));
  ELSE
    INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
    VALUES (v_client, 'bidding_closed', 'Bidding closed: ' || n || CASE WHEN n = 1 THEN ' offer' ELSE ' offers' END || ' to compare',
            'Compare the offers and accept the one that suits you.',
            '/requests/' || p_request, jsonb_build_object('request_id', p_request, 'offer_count', n));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION integration.apply_request_window_closed_event(p_env jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'pg_catalog', 'integration', 'public' AS $$
DECLARE d jsonb := p_env -> 'data'; outcome text;
BEGIN
  IF p_env ->> 'type' <> 'request.window_closed' OR p_env ->> 'source' <> 'institution' THEN
    RAISE EXCEPTION 'apply_request_window_closed_event: unexpected % from %', p_env ->> 'type', p_env ->> 'source';
  END IF;
  outcome := integration.record_inbox(p_env ->> 'id', p_env ->> 'type', p_env ->> 'source',
                                      p_env ->> 'aggregate_id', (p_env ->> 'sequence')::bigint);
  IF outcome = 'apply' THEN
    PERFORM integration.tell_window_closed((d ->> 'request_id')::uuid, CASE WHEN d ->> 'outcome' = 'no_offers' THEN 0 ELSE (d ->> 'offer_count')::int END);
  END IF;
  RETURN outcome;
END $$;

/** Tell the client once every bank that has the request reported, or an hour after the first did. */
CREATE FUNCTION integration.settle_windows(p_request uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r record;
BEGIN
  FOR r IN SELECT w.request_id, sum(w.offers)::int AS offers FROM integration.window_report w
            WHERE (p_request IS NULL OR w.request_id = p_request)
              AND NOT EXISTS (SELECT 1 FROM integration.window_told t WHERE t.request_id = w.request_id)
            GROUP BY w.request_id
           HAVING min(w.reported_at) < now() - interval '1 hour'
               OR count(*) >= (SELECT count(DISTINCT d.bank) FROM integration.delivery d JOIN integration.outbox o ON o.id = d.event_id
                                WHERE d.aggregate_id = w.request_id::text AND o.type = 'request.published')
  LOOP
    INSERT INTO integration.window_told (request_id, offers) VALUES (r.request_id, r.offers) ON CONFLICT DO NOTHING;
    IF FOUND THEN PERFORM integration.tell_window_closed(r.request_id, r.offers); END IF;
  END LOOP;
END $$;

-- ── Market figures over every bank ──────────────────────────────────────────
/** What integration.build_market_intelligence() of the bank side says, from the offers of all banks. */
CREATE FUNCTION integration.build_market() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = 'pg_catalog', 'integration', 'public' AS $$
  WITH live AS (
    SELECT s.bid_id, s.request_id, s.payload ->> 'institution_id' AS bank, (s.payload ->> 'rate')::numeric AS rate, q.product_type::text AS product
      FROM integration.bid_shadow s JOIN public.requests q ON q.id = s.request_id
     WHERE s.status = 'submitted' AND (s.payload ->> 'submitted_at')::timestamptz > now() - interval '90 days'),
  won AS (
    SELECT q.product_type::text AS product, (s.payload ->> 'rate')::numeric AS rate, (s.payload ->> 'amount_offered')::numeric AS amount, (s.payload ->> 'term_months')::numeric AS term
      FROM public.bid_acceptances a JOIN integration.bid_shadow s ON s.bid_id = a.bid_id JOIN public.requests q ON q.id = a.request_id
     WHERE a.released_at IS NULL AND a.accepted_at > now() - interval '90 days'),
  rates AS (
    SELECT product, jsonb_strip_nulls(jsonb_build_object('product_code', product, 'bid_count', count(*), 'request_count', count(DISTINCT request_id),
      'min_rate', round(min(rate), 6), 'max_rate', round(max(rate), 6), 'avg_rate', round(avg(rate), 6),
      'p25_rate', round((percentile_cont(0.25) WITHIN GROUP (ORDER BY rate))::numeric, 6),
      'p75_rate', round((percentile_cont(0.75) WITHIN GROUP (ORDER BY rate))::numeric, 6))) j FROM live GROUP BY product),
  outcomes AS (
    SELECT product, jsonb_strip_nulls(jsonb_build_object('product_code', product, 'total_acceptances', count(*),
      'avg_winning_rate', round(avg(rate), 6), 'min_winning_rate', round(min(rate), 6), 'max_winning_rate', round(max(rate), 6),
      'avg_winning_amount', round(avg(amount), 0), 'avg_winning_term_months', greatest(1, round(avg(term))::int),
      'rate_vs_market_avg', round(avg(rate) - (SELECT avg(l.rate) FROM live l WHERE l.product = won.product), 6))) j FROM won GROUP BY product),
  comp AS (
    SELECT product, jsonb_build_object('product_code', product, 'active_institutions', count(DISTINCT bank),
      'avg_bids_per_request', round(count(*)::numeric / count(DISTINCT request_id), 1), 'max_bids_per_request', max(per)) j
      FROM (SELECT l.*, count(*) OVER (PARTITION BY l.request_id) per FROM live l) x GROUP BY product)
  SELECT jsonb_build_object('as_of', current_date,
    'rates', coalesce((SELECT jsonb_agg(j ORDER BY product) FROM rates), '[]'), 'outcomes', coalesce((SELECT jsonb_agg(j ORDER BY product) FROM outcomes), '[]'),
    'competitiveness', coalesce((SELECT jsonb_agg(j ORDER BY product) FROM comp), '[]'))
$$;

-- ── The one way in ──────────────────────────────────────────────────────────
CREATE FUNCTION public.integration_apply(p_bank text, p_env jsonb, p_refuse text DEFAULT NULL) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  d jsonb := p_env -> 'data'; t text := p_env ->> 'type'; env jsonb := p_env; v_out text;
  v_bid uuid := (d ->> 'bid_id')::uuid; v_known uuid; v_inst uuid; v_owner text;
  v_own boolean := EXISTS (SELECT 1 FROM integration.bank_api b WHERE b.name <> 'shared');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM integration.bank_api b WHERE b.name = p_bank) THEN RAISE EXCEPTION 'NOT_THIS_BANK: no API is called %', p_bank USING ERRCODE = '42501'; END IF;

  -- Whose is it? The bid says so once it is known here; before that, the event.
  v_known := integration.institution_of_bid(v_bid);
  v_inst  := coalesce(v_known, (d ->> 'institution_id')::uuid);
  IF v_inst IS NOT NULL THEN
    INSERT INTO integration.bank_institution (institution_id, bank) VALUES (v_inst, p_bank) ON CONFLICT DO NOTHING;
    SELECT b.bank INTO v_owner FROM integration.bank_institution b WHERE b.institution_id = v_inst;
    IF v_owner <> p_bank OR (d ->> 'institution_id')::uuid <> v_inst THEN
      RAISE EXCEPTION 'NOT_THIS_BANK: % sent % of another bank', p_bank, t USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Each copy counts its own events from 1, also those about the same request.
  IF p_bank <> 'shared' THEN env := jsonb_set(env, '{aggregate_id}', to_jsonb(p_bank || ':' || (p_env ->> 'aggregate_id'))); END IF;

  CASE t
    WHEN 'ping' THEN v_out := integration.record_inbox(env ->> 'id', t, env ->> 'source', env ->> 'aggregate_id', (env ->> 'sequence')::bigint);
    WHEN 'bid.placed', 'bid.updated', 'bid.withdrawn' THEN v_out := integration.apply_bid_event(env);
    WHEN 'chat.message'           THEN v_out := integration.apply_chat_message_event(env, p_refuse);
    WHEN 'request.declined'       THEN v_out := integration.apply_request_declined_event(env);
    WHEN 'deal.progress_updated'  THEN v_out := integration.apply_deal_progress_event(env);
    WHEN 'deal.documents_updated' THEN v_out := integration.apply_deal_documents_event(env);
    WHEN 'market.intelligence'    THEN
      v_out := integration.apply_market_intelligence_event(CASE WHEN v_own THEN jsonb_set(env, '{data}', integration.build_market()) ELSE env END);
    WHEN 'request.window_closed'  THEN
      IF NOT v_own THEN RETURN integration.apply_request_window_closed_event(env); END IF;
      v_out := integration.record_inbox(env ->> 'id', t, env ->> 'source', env ->> 'aggregate_id', (env ->> 'sequence')::bigint);
      IF v_out = 'apply' THEN
        INSERT INTO integration.window_report AS w (request_id, bank, offers) VALUES ((d ->> 'request_id')::uuid, p_bank, (d ->> 'offer_count')::int)
        ON CONFLICT (request_id, bank) DO UPDATE SET offers = EXCLUDED.offers;
        PERFORM integration.settle_windows((d ->> 'request_id')::uuid);
      END IF;
    WHEN 'acceptance.answered'    THEN
      v_out := integration.apply_acceptance_answered_event(env);
      -- The bank said yes: the others hear that it is over (their own API cannot know).
      IF v_out = 'apply' AND v_own AND EXISTS (SELECT 1 FROM public.bid_acceptances a WHERE a.bid_id = v_bid AND a.answer = 'confirmed' AND a.released_at IS NULL) THEN
        PERFORM integration.enqueue('request.status_changed', d ->> 'request_id',
          jsonb_build_object('request_id', d ->> 'request_id', 'status', 'accepted', 'reason', 'settled', 'changed_at', now()), 'borrower');
      END IF;
    ELSE RAISE EXCEPTION 'integration_apply: no receiver for %', t;
  END CASE;
  RETURN v_out;
END $$;

-- ── Every minute ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION integration.trigger_dispatch() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'pg_catalog', 'integration' AS $$
DECLARE v_url text; v_secret text;
BEGIN
  PERFORM integration.settle_windows();
  IF NOT EXISTS (SELECT 1 FROM integration.delivery d
                  WHERE (d.status = 'pending' AND d.next_attempt_at <= now()) OR (d.status = 'sending' AND d.lease_until < now())) THEN RETURN; END IF;   -- nothing due: don't wake the API
  SELECT decrypted_secret INTO v_url    FROM vault.decrypted_secrets WHERE name = 'integration_dispatch_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'integration_cron_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN RETURN; END IF;
  PERFORM net.http_post(
    url     := v_url,
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || v_secret)
               || integration.cf_access_headers(),
    body    := '{}'::jsonb,
    timeout_milliseconds := 30000);
END $$;

-- ── Who may ─────────────────────────────────────────────────────────────────
ALTER TABLE integration.bank_api         ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration.bank_institution ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration.delivery         ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration.window_report    ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration.window_told      ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON integration.bank_api, integration.bank_institution, integration.delivery, integration.window_report, integration.window_told
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION integration.bank_of(uuid), integration.institution_of_bid(uuid), integration.move_institution(uuid, text),
  integration.receivers(text, text, jsonb), integration.sum_up(text), integration.tell_window_closed(uuid, integer), integration.settle_windows(uuid),
  integration.build_market(), public.integration_bank_of_bid(uuid), public.integration_add_bank_api(text), public.integration_apply(text, jsonb, text),
  public.integration_claim_batch(integer, integer, text), public.integration_mark_delivered(text, text),
  public.integration_mark_failed(text, text, text), public.integration_defer(text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.integration_bank_of_bid(uuid), public.integration_add_bank_api(text), public.integration_apply(text, jsonb, text),
  public.integration_claim_batch(integer, integer, text), public.integration_mark_delivered(text, text),
  public.integration_mark_failed(text, text, text), public.integration_defer(text, text) TO service_role;

SELECT admin.migration_applied('20261230090000_banks_own_copies');
COMMIT;
