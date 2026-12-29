-- A client chooses which banks see a request (contract 1.21.0).
--
-- Every bank with the product saw every request. Somebody who works at a bank, or banks there already, had no say.
--
--  * The bank side sends the banks there are (market.institutions): integration.institution_directory.
--  * A client keeps a list, "never show my requests to" (public.bank_exclusion), and can change it for one request
--    (public.requests.excluded_institutions). A request that says nothing takes the list as it is: also from an
--    installed app that does not know any of this.
--  * On a joint request each person's list counts. Who the partner left out is not shown to the one who asked.
--  * A bank can be let in later, never taken out: it has seen the request.
--  * At least banks.min_left banks must still see it: 1 to start with (KJ, 30 Dec 2026). With one left, the client knows
--    who made an offer without a name; an admin can raise it.
--  * A bank with its own API gets nothing it is kept from, and never the names of others left out.
--  * Off until an admin switches it on (banks.choice_on). Switched off again, lists already made still count.
--
-- Deploy the bank side first (db/149): an older one ignores the list.
BEGIN;

INSERT INTO admin.platform_config (key, value, value_type, description, min_value, max_value) VALUES
  ('banks.choice_on', 'false', 'boolean', 'Clients can choose which banks see a request', NULL, NULL),
  ('banks.min_left',  '1',     'integer', 'Banks that must still see a request when a client leaves some out', 1, 20);

-- ── The banks there are ─────────────────────────────────────────────────────
CREATE TABLE integration.institution_directory (
  institution_id uuid PRIMARY KEY,
  bank           text        NOT NULL REFERENCES integration.bank_api(name),
  name           text        NOT NULL,
  country        text        NOT NULL,
  product_types  text[]      NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX institution_directory_country_idx ON integration.institution_directory (country);
CREATE INDEX institution_directory_bank_idx ON integration.institution_directory (bank);
COMMENT ON TABLE integration.institution_directory IS 'Banks that take requests, as each bank API last said (market.institutions).';

CREATE FUNCTION integration.apply_institutions_event(p_env jsonb, p_bank text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE outcome text; v_said uuid[];
BEGIN
  outcome := integration.record_inbox(p_env ->> 'id', p_env ->> 'type', p_env ->> 'source', p_env ->> 'aggregate_id', (p_env ->> 'sequence')::bigint);
  IF outcome <> 'apply' THEN RETURN outcome; END IF;
  INSERT INTO integration.bank_institution (institution_id, bank)
  SELECT (x ->> 'institution_id')::uuid, p_bank FROM jsonb_array_elements(p_env -> 'data' -> 'institutions') x ON CONFLICT DO NOTHING;
  -- Each API speaks for its own banks only. One that moved to its own copy is no longer the shared API's to list.
  v_said := ARRAY(SELECT i.institution_id FROM jsonb_array_elements(p_env -> 'data' -> 'institutions') x
                    JOIN integration.bank_institution i ON i.institution_id = (x ->> 'institution_id')::uuid AND i.bank = p_bank);
  DELETE FROM integration.institution_directory d WHERE d.bank = p_bank AND d.institution_id <> ALL (v_said);
  INSERT INTO integration.institution_directory AS d (institution_id, bank, name, country, product_types)
  SELECT (x ->> 'institution_id')::uuid, p_bank, x ->> 'name', x ->> 'country', ARRAY(SELECT jsonb_array_elements_text(x -> 'product_types'))
    FROM jsonb_array_elements(p_env -> 'data' -> 'institutions') x WHERE (x ->> 'institution_id')::uuid = ANY (v_said)
  ON CONFLICT (institution_id) DO UPDATE SET bank = EXCLUDED.bank, name = EXCLUDED.name, country = EXCLUDED.country,
    product_types = EXCLUDED.product_types, updated_at = now();
  IF p_bank <> 'shared' THEN PERFORM integration.catch_up(p_bank); END IF;
  RETURN outcome;
END $$;

-- ── What clients chose ──────────────────────────────────────────────────────
CREATE TABLE public.bank_exclusion (
  client_id      uuid        NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  institution_id uuid        NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, institution_id)
);
COMMENT ON TABLE public.bank_exclusion IS 'Banks a client never wants to see a request of theirs. Counts for requests made from then on. No bank is told.';
CREATE INDEX bank_exclusion_institution_idx ON public.bank_exclusion (institution_id);

ALTER TABLE public.requests ADD COLUMN excluded_institutions uuid[];
COMMENT ON COLUMN public.requests.excluded_institutions IS 'Banks this client left out of this request. Set when it is posted (their list, unless they chose otherwise); a bank can be let in later.';

-- Not on request_participant: the one who asked can read that.
CREATE TABLE integration.partner_exclusion (
  request_id   uuid   NOT NULL REFERENCES public.requests(id) ON DELETE CASCADE,
  client_id    uuid   NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  institutions uuid[] NOT NULL,
  PRIMARY KEY (request_id, client_id)
);
CREATE INDEX partner_exclusion_client_idx ON integration.partner_exclusion (client_id);
COMMENT ON TABLE integration.partner_exclusion IS 'Banks the others on a joint request left out, as their list was when they agreed.';

/** Everyone kept from a request, whoever asked for it. */
CREATE FUNCTION integration.left_out(p_request uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(array_agg(DISTINCT x.i ORDER BY x.i), '{}') FROM (
    SELECT unnest(r.excluded_institutions) AS i FROM public.requests r WHERE r.id = p_request
    UNION ALL SELECT unnest(e.institutions) FROM integration.partner_exclusion e WHERE e.request_id = p_request) x
   -- A partner who joins late cannot take a request from a bank that already made an offer on it.
   WHERE NOT EXISTS (SELECT 1 FROM integration.bid_shadow b WHERE b.request_id = p_request AND (b.payload ->> 'institution_id')::uuid = x.i)
$$;

/** Banks that could make an offer on this. */
CREATE FUNCTION integration.banks_for(p_product text, p_country text) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT d.institution_id FROM integration.institution_directory d WHERE d.country = p_country AND p_product = ANY (d.product_types)
$$;

CREATE FUNCTION public.guard_request_banks() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_saved uuid[] := ARRAY(SELECT e.institution_id FROM public.bank_exclusion e WHERE e.client_id = NEW.client_id);
  v_could uuid[] := ARRAY(SELECT integration.banks_for(NEW.product_type::text, NEW.country));
  v_min   int := coalesce((integration.setting('banks.min_left') #>> '{}')::int, 1);
BEGIN
  IF NEW.relisted_from IS NOT NULL THEN     -- the same request again: whoever was left out still is
    NEW.excluded_institutions := ARRAY(SELECT DISTINCT x FROM unnest(v_saved || (SELECT r.excluded_institutions FROM public.requests r WHERE r.id = NEW.relisted_from)) x ORDER BY x);
    RETURN NEW;
  END IF;
  IF NEW.excluded_institutions IS NULL THEN
    NEW.excluded_institutions := v_saved;
  ELSE
    IF NEW.excluded_institutions <> '{}' AND NOT NEW.excluded_institutions <@ v_saved THEN
      IF integration.setting('banks.choice_on') IS DISTINCT FROM 'true'::jsonb THEN
        RAISE EXCEPTION 'You can''t leave out banks at the moment.' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT 1 FROM unnest(NEW.excluded_institutions) x WHERE x <> ALL (v_saved)
                    AND NOT EXISTS (SELECT 1 FROM integration.institution_directory d WHERE d.institution_id = x)) THEN
        RAISE EXCEPTION 'One of the banks you left out is no longer on Ficium. Check the list and try again.' USING ERRCODE = '22023';
      END IF;
    END IF;
    -- Banks on their list that could not offer this today were not on the screen. They stay left out.
    NEW.excluded_institutions := ARRAY(SELECT DISTINCT x FROM unnest(NEW.excluded_institutions || ARRAY(SELECT s FROM unnest(v_saved) s WHERE s <> ALL (v_could))) x ORDER BY x);
  END IF;
  IF NEW.excluded_institutions && v_could
     AND (SELECT count(*) FROM unnest(v_could) x WHERE x <> ALL (NEW.excluded_institutions)) < v_min THEN
    RAISE EXCEPTION '%', CASE WHEN cardinality(v_could) <= v_min THEN 'Too few banks offer this yet to leave one out. Let them all see it, or wait.'
      ELSE format('At least %s must be able to see your request. Let one back in.', CASE v_min WHEN 1 THEN 'one bank' ELSE v_min || ' banks' END) END USING ERRCODE = 'P0001', HINT = 'banks_too_few';
  END IF;
  RETURN NEW;
END $$;
-- Triggers run by name: after the country is known, and after the identity and income checks.
CREATE TRIGGER requests_the_banks BEFORE INSERT ON public.requests FOR EACH ROW EXECUTE FUNCTION public.guard_request_banks();

CREATE FUNCTION integration.keep_partner_exclusions() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_list uuid[] := ARRAY(SELECT e.institution_id FROM public.bank_exclusion e WHERE e.client_id = NEW.client_id ORDER BY 1); v_product text; v_country text;
BEGIN
  IF v_list = '{}' THEN
    DELETE FROM integration.partner_exclusion WHERE request_id = NEW.request_id AND client_id = NEW.client_id;
    RETURN NULL;
  END IF;
  INSERT INTO integration.partner_exclusion AS e (request_id, client_id, institutions) VALUES (NEW.request_id, NEW.client_id, v_list)
  ON CONFLICT (request_id, client_id) DO UPDATE SET institutions = EXCLUDED.institutions;
  SELECT r.product_type::text, r.country INTO v_product, v_country FROM public.requests r WHERE r.id = NEW.request_id;
  IF EXISTS (SELECT 1 FROM integration.banks_for(v_product, v_country)) AND NOT EXISTS (
       SELECT 1 FROM integration.banks_for(v_product, v_country) b(i) WHERE b.i <> ALL (integration.left_out(NEW.request_id))) THEN
    RAISE EXCEPTION 'no_bank_left';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER keep_partner_exclusions AFTER INSERT OR UPDATE OF consent_state ON public.request_participant
  FOR EACH ROW WHEN (NEW.consent_state = 'consented' AND NOT NEW.is_initiator) EXECUTE FUNCTION integration.keep_partner_exclusions();

-- ── The client's side ───────────────────────────────────────────────────────
/** Banks to choose from. With a product: those that could offer it, for the page before posting. */
CREATE FUNCTION public.bank_choices(p_product text DEFAULT NULL, p_country text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH me AS (SELECT auth.uid() AS id, coalesce(p_country, (SELECT c.home_market FROM public.clients c WHERE c.id = auth.uid())) AS country,
                     coalesce(integration.setting('banks.choice_on') = 'true'::jsonb, false) AS on_),
  mine AS (SELECT e.institution_id FROM public.bank_exclusion e, me WHERE e.client_id = me.id),
  banks AS (SELECT d.institution_id, d.name FROM integration.institution_directory d, me
             WHERE me.id IS NOT NULL AND CASE WHEN p_product IS NOT NULL THEN d.country = me.country AND p_product = ANY (d.product_types)
                                              ELSE d.country = me.country OR d.institution_id IN (SELECT m.institution_id FROM mine m) END
               AND (me.on_ OR EXISTS (SELECT 1 FROM mine)))
  SELECT jsonb_build_object('on', me.on_, 'min_left', coalesce((integration.setting('banks.min_left') #>> '{}')::int, 1),
    'banks', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.institution_id, 'name', b.name,
                'left_out', EXISTS (SELECT 1 FROM mine m WHERE m.institution_id = b.institution_id)) ORDER BY lower(b.name), b.institution_id) FROM banks b), '[]'))
    FROM me
$$;

/** The whole list, for requests made from now on. */
CREATE FUNCTION public.save_my_bank_exclusions(p_institutions uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE me uuid := auth.uid(); v_new uuid[];
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000'; END IF;
  IF p_institutions IS NULL OR cardinality(p_institutions) > 100 THEN RAISE EXCEPTION 'Choose up to 100 banks.' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('bank_exclusion:' || me, 0));
  v_new := ARRAY(SELECT DISTINCT x FROM unnest(p_institutions) x WHERE NOT EXISTS (SELECT 1 FROM public.bank_exclusion e WHERE e.client_id = me AND e.institution_id = x));
  IF v_new <> '{}' THEN
    IF integration.setting('banks.choice_on') IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'You can''t leave out banks at the moment.' USING ERRCODE = '22023'; END IF;
    IF EXISTS (SELECT 1 FROM unnest(v_new) x WHERE NOT EXISTS (SELECT 1 FROM integration.institution_directory d WHERE d.institution_id = x)) THEN
      RAISE EXCEPTION 'One of these banks is no longer on Ficium. Check the list and try again.' USING ERRCODE = '22023';
    END IF;
  END IF;
  DELETE FROM public.bank_exclusion WHERE client_id = me AND institution_id <> ALL (p_institutions);
  INSERT INTO public.bank_exclusion (client_id, institution_id) SELECT me, x FROM unnest(v_new) x ON CONFLICT DO NOTHING;
  RETURN public.bank_choices();
END $$;

/** Whom I left out of a request of mine. Never whom my partner did. */
CREATE FUNCTION public.request_banks(p_request_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('can_let_in', r.status IN ('open', 'awaiting_consent'),
    'left_out', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.institution_id, 'name', d.name) ORDER BY lower(d.name), d.institution_id)
                            FROM integration.institution_directory d
                           WHERE d.institution_id = ANY (r.excluded_institutions) AND d.country = r.country AND r.product_type::text = ANY (d.product_types)), '[]'))
    FROM public.requests r WHERE r.id = p_request_id AND r.client_id = auth.uid()
$$;

CREATE FUNCTION public.let_bank_see_request(p_request_id uuid, p_institution uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r public.requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.requests q WHERE q.id = p_request_id AND q.client_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'We couldn''t find this request.' USING ERRCODE = '22023'; END IF;
  IF r.status NOT IN ('open', 'awaiting_consent') THEN RAISE EXCEPTION 'This request is closed.' USING ERRCODE = '22023'; END IF;
  UPDATE public.requests SET excluded_institutions = array_remove(excluded_institutions, p_institution), updated_at = now()
   WHERE id = p_request_id AND p_institution = ANY (excluded_institutions);
  RETURN public.request_banks(p_request_id);
END $$;

-- ── What goes to the banks ──────────────────────────────────────────────────
/** May this API have this request? One that already has it goes on hearing of it, and hides it itself. */
CREATE FUNCTION integration.api_may_have(p_bank text, p_aggregate text, p_data jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_bank = 'shared' OR NOT p_data ? 'excluded_institutions'
      -- Whose API it is must be known. Until then it gets no request that somebody is kept from.
      OR EXISTS (SELECT 1 FROM integration.bank_institution i WHERE i.bank = p_bank AND NOT p_data -> 'excluded_institutions' ? i.institution_id::text)
      OR EXISTS (SELECT 1 FROM integration.delivery d JOIN integration.outbox o ON o.id = d.event_id
                  WHERE d.bank = p_bank AND d.aggregate_id = p_aggregate AND o.type = 'request.published' AND d.attempts > 0)
$$;

/** The list, as this API may read it: the shared one enforces all of it, a bank's own knows only about itself. */
CREATE FUNCTION integration.envelope_for(p_bank text, p_envelope jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN p_bank = 'shared' OR NOT p_envelope -> 'data' ? 'excluded_institutions' THEN p_envelope
    ELSE p_envelope #- '{data,excluded_institutions}' || coalesce((
      SELECT jsonb_build_object('data', (p_envelope -> 'data') || jsonb_build_object('excluded_institutions', jsonb_agg(i.institution_id)))
        FROM integration.bank_institution i WHERE i.bank = p_bank AND p_envelope -> 'data' -> 'excluded_institutions' ? i.institution_id::text
      HAVING count(*) > 0), '{}') END
$$;

/** Open requests a bank's own API did not get while nobody knew whose it was. */
CREATE FUNCTION integration.catch_up(p_bank text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE n integer;
BEGIN
  INSERT INTO integration.delivery (event_id, bank, aggregate_id, sequence)
  SELECT o.id, p_bank, o.aggregate_id, o.sequence
    FROM public.requests r
    JOIN LATERAL (SELECT x.sequence AS seq, x.envelope -> 'data' AS data FROM integration.outbox x
                   WHERE x.aggregate_id = r.id::text AND x.type = 'request.published' ORDER BY x.sequence DESC LIMIT 1) p ON p.data ? 'excluded_institutions'
    JOIN integration.outbox o ON o.aggregate_id = r.id::text AND o.sequence >= p.seq AND o.type IN ('request.published', 'request.status_changed')
    JOIN integration.bank_api b ON b.name = p_bank AND (b.country IS NULL OR b.country = r.country)
   WHERE r.status = 'open' AND r.decision_deadline > now() AND integration.api_may_have(p_bank, r.id::text, p.data)
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

DO $mig$
DECLARE e record; d text;
BEGIN
  FOR e IN SELECT * FROM (VALUES
    ('integration.build_request_published(uuid)', '|| integration.joint_figures(p_request_id, row_));',
     '|| integration.joint_figures(p_request_id, row_)
    || jsonb_build_object(''excluded_institutions'', (SELECT to_jsonb(x) FROM (SELECT integration.left_out(p_request_id) AS x) l WHERE x <> ''{}'')));'),
    ('integration.trg_requests_emit()', 'NEW.named_bidder_consent, NEW.shared_on_posting)', 'NEW.named_bidder_consent, NEW.shared_on_posting, NEW.excluded_institutions)'),
    ('integration.trg_requests_emit()', 'OLD.named_bidder_consent, OLD.shared_on_posting)', 'OLD.named_bidder_consent, OLD.shared_on_posting, OLD.excluded_institutions)'),
    ('integration.receivers(text,text,jsonb)', 'WHERE p_type <> ''request.published'' OR b.country IS NULL OR b.country = p_data ->> ''country'';',
     'WHERE p_type <> ''request.published''
                     OR ((b.country IS NULL OR b.country = p_data ->> ''country'') AND integration.api_may_have(b.name, p_aggregate, p_data));'),
    -- Rewritten before anybody was sent it: who gets it may be rewritten too.
    ('integration.publish_request(uuid)', 'DECLARE d jsonb; n int;', 'DECLARE d jsonb; n int; v_event text; v_seq bigint;'),
    ('integration.publish_request(uuid)', 'ORDER BY o.sequence DESC LIMIT 1);
  GET DIAGNOSTICS n = ROW_COUNT;', 'ORDER BY o.sequence DESC LIMIT 1) RETURNING id, sequence INTO v_event, v_seq;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN
    DELETE FROM integration.delivery x WHERE x.event_id = v_event AND x.attempts = 0
       AND x.bank NOT IN (SELECT integration.receivers(''request.published'', p_request_id::text, d));
    INSERT INTO integration.delivery (event_id, bank, aggregate_id, sequence)
    SELECT v_event, r, p_request_id::text, v_seq FROM integration.receivers(''request.published'', p_request_id::text, d) r ON CONFLICT DO NOTHING;
  END IF;'),
    ('public.integration_claim_batch(integer,integer,text)', 'SELECT o.id, o.envelope, d.attempts', 'SELECT o.id, integration.envelope_for(p_bank, o.envelope), d.attempts'),
    ('public.integration_add_bank_api(text,text)', 'AND (p_country IS NULL OR r.country = p_country)
', 'AND (p_country IS NULL OR r.country = p_country)
     AND integration.api_may_have(p_bank, r.id::text, (SELECT x.envelope -> ''data'' FROM integration.outbox x WHERE x.aggregate_id = r.id::text AND x.sequence = p.seq))
'),
    ('public.integration_apply(text,jsonb,text)', '    WHEN ''request.window_closed''  THEN', '    WHEN ''market.institutions''    THEN v_out := integration.apply_institutions_event(env, p_bank);
    WHEN ''request.window_closed''  THEN'),
    ('public.close_account(uuid,integer)', '  DELETE FROM public.request_draft      WHERE client_id = p_client_id;', '  DELETE FROM public.request_draft      WHERE client_id = p_client_id;
  DELETE FROM public.bank_exclusion     WHERE client_id = p_client_id;'),
    -- Totals for the admin site: which banks clients leave out. No client, no request.
    ('public.admin_marketplace_stats(integer)', '    ''days'', d,
', '    ''days'', d,
    ''left_out'', (SELECT jsonb_build_object(
        ''requests'', (SELECT count(*) FROM r WHERE integration.left_out(r.id) <> ''{}''),
        ''clients'', (SELECT count(DISTINCT e.client_id) FROM public.bank_exclusion e),
        ''banks'', coalesce((SELECT jsonb_agg(jsonb_build_object(''name'', b.name, ''country'', b.country, ''requests'', b.requests, ''clients'', b.clients)
                             ORDER BY b.requests DESC, b.clients DESC, b.name)
          FROM (SELECT i.name, i.country, coalesce(q.n, 0) AS requests, coalesce(c.n, 0) AS clients FROM integration.institution_directory i
                  LEFT JOIN (SELECT x AS id, count(*) AS n FROM r, unnest(integration.left_out(r.id)) x GROUP BY x) q ON q.id = i.institution_id
                  LEFT JOIN (SELECT e.institution_id AS id, count(*) AS n FROM public.bank_exclusion e GROUP BY 1) c ON c.id = i.institution_id
                 WHERE q.n > 0 OR c.n > 0) b), ''[]''::jsonb))),
')
  ) v(fn, was, becomes) LOOP
    d := pg_get_functiondef(e.fn::regprocedure);
    IF (length(d) - length(replace(d, e.was, ''))) / length(e.was) <> 1 THEN RAISE EXCEPTION 'not as expected: %: %', e.fn, e.was; END IF;
    EXECUTE replace(d, e.was, e.becomes);
  END LOOP;
END $mig$;

-- Several products in one request: the same choice.
-- compat: only our server calls it, and the call without the new argument goes on working (it has a default).
DROP FUNCTION public.create_multi_product_request(numeric, text, text, integer, numeric, timestamptz, text, jsonb);
CREATE FUNCTION public.create_multi_product_request(p_amount numeric, p_purpose text, p_anonymized_brief text, p_preferred_term_months integer,
  p_max_rate numeric, p_decision_deadline timestamptz, p_allocation_mode text, p_allocations jsonb, p_excluded_institutions uuid[] DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE v_client_id uuid := auth.uid(); v_request_id uuid;
BEGIN
  IF v_client_id IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF p_allocation_mode NOT IN ('client_specified', 'institution_decides') THEN RAISE EXCEPTION 'Invalid allocation_mode: %', p_allocation_mode; END IF;
  IF jsonb_array_length(p_allocations) < 2 THEN RAISE EXCEPTION 'Multi-product request needs at least 2 allocation lines'; END IF;
  INSERT INTO requests (client_id, product_type, amount, purpose, preferred_term_months, max_rate, decision_deadline, anonymized_brief, status, allocation_mode, excluded_institutions)
  VALUES (v_client_id, 'mixed_portfolio', p_amount, p_purpose, p_preferred_term_months, p_max_rate, p_decision_deadline, p_anonymized_brief, 'open', p_allocation_mode, p_excluded_institutions)
  RETURNING id INTO v_request_id;
  INSERT INTO request_allocations (request_id, product_type, amount, sort_order)
  SELECT v_request_id, (a ->> 'product_type')::product_type, nullif(a ->> 'amount', '')::numeric, coalesce((a ->> 'sort_order')::int, 0) FROM jsonb_array_elements(p_allocations) a;
  RETURN v_request_id;
END $$;

-- ── Who may ─────────────────────────────────────────────────────────────────
ALTER TABLE integration.institution_directory ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration.partner_exclusion     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bank_exclusion             ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON integration.institution_directory, integration.partner_exclusion, public.bank_exclusion FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION integration.apply_institutions_event(jsonb, text), integration.left_out(uuid), integration.banks_for(text, text), integration.keep_partner_exclusions(),
  integration.api_may_have(text, text, jsonb), integration.envelope_for(text, jsonb), integration.catch_up(text), public.guard_request_banks(),
  public.bank_choices(text, text), public.save_my_bank_exclusions(uuid[]), public.request_banks(uuid), public.let_bank_see_request(uuid, uuid),
  public.create_multi_product_request(numeric, text, text, integer, numeric, timestamptz, text, jsonb, uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.bank_choices(text, text), public.save_my_bank_exclusions(uuid[]), public.request_banks(uuid), public.let_bank_see_request(uuid, uuid),
  public.create_multi_product_request(numeric, text, text, integer, numeric, timestamptz, text, jsonb, uuid[]) TO authenticated;

SELECT admin.migration_applied('20270108090000_choose_banks');
COMMIT;
