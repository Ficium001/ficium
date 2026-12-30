-- Alerts by email: until now a client only heard of an offer, or of the bank's answer, by opening the app.
--
--  * Every notification that matters is queued for an email when it is written, in the same transaction.
--    Once a minute the API is woken if something is due; it sends, and reports back. A failed send is tried
--    again for about three hours.
--  * The first offer of the day goes at once, the others together at 18:00. A message waits 10 minutes and is
--    not sent if it was read. The rest goes at once.
--  * Clients switch each one off under Profile, Your alerts. The bank's answer always comes.
--  * On or off, the words and the times are settings in the app admin site (App settings, area Alerts).
--  * An email never holds a rate, a bank's name or the client's details beyond their first name.
BEGIN;

-- ── Settings (the admin site owns them; it sends changes here) ──────────────
INSERT INTO admin.platform_config (key, value, value_type, description, min_value, max_value) VALUES
  ('alerts.rest_at_hour',       '18', 'integer', 'Hour of the day when the other new offers are emailed together', 8, 21),
  ('alerts.message_minutes',    '10', 'integer', 'Minutes a message can stay unread before it is emailed', 1, 1440);
INSERT INTO admin.platform_config (key, value, value_type, description)
SELECT 'alerts.' || a.alert || '.' || x.part, x.v, x.t, a.alert || ': ' || x.d
  FROM (VALUES
    ('new_offer',    'You have a new offer',              'You have a new offer for your {product}. Sign in to see what you would pay each month and in total.'),
    ('offer_ending', 'Your offers end soon',              'The time to choose an offer for your {product} is almost over. Sign in to compare them.'),
    ('bank_answer',  'The bank has answered you',         'The bank has decided on your {product}. Sign in to see its answer and what happens next.'),
    ('bank_late',    'The bank hasn''t answered yet',     'The bank was due to answer you about your {product}. You can wait, or take another offer. Sign in to choose.'),
    ('message',      'You have a message about your request', 'There is a message for you about your {product}. Sign in to read it and reply.'),
    ('id_check',     'Your ID check is done',             'We have finished checking your ID. Sign in to see the result.'),
    ('money',        'Did your money arrive?',            'Tell us whether the money for your {product} arrived. It takes a moment.'),
    ('no_offers',    'Your request has closed',           'Your request for a {product} closed with no offers. Sign in to see what you can do next.')
  ) a(alert, subject, body),
  LATERAL (VALUES ('on', 'true'::jsonb, 'boolean', 'email on or off'), ('subject', to_jsonb(a.subject), 'string', 'subject'),
                  ('body', to_jsonb(a.body), 'string', 'text. {product} is replaced')) x(part, v, t, d);

CREATE FUNCTION integration.setting(p_key text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
$$ SELECT value FROM admin.platform_config WHERE key = p_key $$;

-- ── What each client chose ──────────────────────────────────────────────────
CREATE TABLE public.alert_choice (
  client_id  uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  alert      text NOT NULL CHECK (alert IN ('new_offer', 'offer_ending', 'message', 'id_check', 'money', 'no_offers')),
  email      boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, alert)
);
COMMENT ON TABLE public.alert_choice IS 'Emails a client switched off (or on again). No row: on. The bank''s answer has no choice.';
ALTER TABLE public.alert_choice ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alert_choice FROM anon, authenticated;

CREATE FUNCTION public.my_alert_choices() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_object_agg(a.alert, coalesce(c.email, true)), '{}')
    FROM unnest(ARRAY['new_offer', 'offer_ending', 'message', 'id_check', 'money', 'no_offers']) a(alert)
    LEFT JOIN public.alert_choice c ON c.client_id = auth.uid() AND c.alert = a.alert
   WHERE auth.uid() IS NOT NULL AND coalesce(integration.setting('alerts.' || a.alert || '.on') = 'true'::jsonb, true)
$$;
CREATE FUNCTION public.set_my_alert_choice(p_alert text, p_email boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000'; END IF;
  INSERT INTO public.alert_choice (client_id, alert, email) VALUES (auth.uid(), p_alert, p_email)
  ON CONFLICT (client_id, alert) DO UPDATE SET email = EXCLUDED.email, updated_at = now();
  RETURN public.my_alert_choices();
END $$;

-- ── The queue ───────────────────────────────────────────────────────────────
CREATE TABLE integration.alert_email (
  notification_id uuid PRIMARY KEY REFERENCES public.notifications(id) ON DELETE CASCADE,
  client_id   uuid NOT NULL,
  alert       text NOT NULL,
  due_at      timestamptz NOT NULL,
  state       text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'sending', 'sent', 'skipped', 'failed')),
  attempts    smallint NOT NULL DEFAULT 0,
  lease_until timestamptz,
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  done_at     timestamptz
);
ALTER TABLE integration.alert_email ENABLE ROW LEVEL SECURITY;
CREATE INDEX alert_email_due_idx ON integration.alert_email (due_at) WHERE state IN ('waiting', 'sending');
CREATE INDEX alert_email_client_idx ON integration.alert_email (client_id, alert, created_at);
COMMENT ON TABLE integration.alert_email IS 'One row per notification to email. Deleting the notification takes it out.';

CREATE FUNCTION integration.alert_for(p_kind text, p_meta jsonb) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE p_kind
    WHEN 'bid_received' THEN 'new_offer'
    WHEN 'request_expiring' THEN 'offer_ending'  WHEN 'bidding_closed' THEN 'offer_ending'
    WHEN 'bank_answer' THEN 'bank_answer'        WHEN 'bank_answer_late' THEN 'bank_late'
    WHEN 'chat_message' THEN 'message'           WHEN 'kyc_decision' THEN 'id_check'
    WHEN 'money_question' THEN 'money'           WHEN 'bid_expired' THEN 'no_offers'
    WHEN 'request_rejected' THEN CASE WHEN p_meta ->> 'reason' = 'deal_declined' THEN 'bank_answer' END
  END
$$;

CREATE FUNCTION integration.queue_alert_email() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_alert text := integration.alert_for(NEW.kind, NEW.metadata);
  v_due   timestamptz := now();
  v_local timestamp := now() AT TIME ZONE 'Indian/Mauritius';
  v_rest  timestamp;
BEGIN
  IF v_alert IS NULL OR integration.setting('alerts.' || v_alert || '.on') = 'false'::jsonb
     OR EXISTS (SELECT 1 FROM public.alert_choice c WHERE c.client_id = NEW.user_id AND c.alert = v_alert AND NOT c.email) THEN
    RETURN NEW;
  END IF;
  IF v_alert = 'message' THEN
    v_due := now() + make_interval(mins => coalesce(integration.setting('alerts.message_minutes')::text::int, 10));
  ELSIF v_alert = 'new_offer' AND EXISTS (
      SELECT 1 FROM integration.alert_email q WHERE q.client_id = NEW.user_id AND q.alert = 'new_offer' AND q.state <> 'skipped'
         AND q.created_at >= date_trunc('day', v_local) AT TIME ZONE 'Indian/Mauritius') THEN
    v_rest := date_trunc('day', v_local) + make_interval(hours => coalesce(integration.setting('alerts.rest_at_hour')::text::int, 18));
    IF v_rest <= v_local THEN v_rest := date_trunc('day', v_local) + interval '1 day 8 hours'; END IF;  -- the evening one has gone: next morning
    v_due := v_rest AT TIME ZONE 'Indian/Mauritius';
  END IF;
  INSERT INTO integration.alert_email (notification_id, client_id, alert, due_at) VALUES (NEW.id, NEW.user_id, v_alert, v_due);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'alert email not queued: %', SQLERRM;  -- an email never stops the offer, the answer or the message itself
  RETURN NEW;
END $$;
CREATE TRIGGER notifications_email AFTER INSERT ON public.notifications FOR EACH ROW EXECUTE FUNCTION integration.queue_alert_email();

/** Emails due now, one per client and alert, ready to send. Ours for five minutes; then somebody else may try. */
CREATE FUNCTION public.claim_alert_emails(p_limit int DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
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
           'can_switch_off', o.alert NOT IN ('bank_answer', 'bank_late'))), '[]')
    INTO r FROM one o JOIN public.clients c ON c.id = o.client_id
    LEFT JOIN public.requests q ON q.id::text = o.request_id;
  RETURN r;
END $$;

/** What became of them: [{ ids, ok, error? }]. A failure is tried again after 2, 8, 32 and 128 minutes, then given up. */
CREATE FUNCTION public.finish_alert_emails(p_results jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE integration.alert_email q
     SET state = CASE WHEN (x ->> 'ok')::boolean THEN 'sent' WHEN q.attempts >= 5 THEN 'failed' ELSE 'waiting' END,
         due_at = CASE WHEN (x ->> 'ok')::boolean THEN q.due_at ELSE now() + make_interval(mins => (power(4, q.attempts) / 2)::int) END,
         done_at = CASE WHEN (x ->> 'ok')::boolean OR q.attempts >= 5 THEN now() END,
         error = left(x ->> 'error', 200), lease_until = NULL
    FROM jsonb_array_elements(p_results) x, jsonb_array_elements_text(x -> 'ids') id
   WHERE q.notification_id = id::uuid AND q.state = 'sending'
$$;

/** Every minute: wake the API, only when something is due. */
CREATE FUNCTION integration.trigger_alert_emails() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'pg_catalog', 'integration' AS $$
DECLARE v_url text; v_secret text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM integration.alert_email q
                  WHERE (q.state = 'waiting' AND q.due_at <= now()) OR (q.state = 'sending' AND q.lease_until < now())) THEN RETURN; END IF;
  SELECT decrypted_secret INTO v_url    FROM vault.decrypted_secrets WHERE name = 'integration_dispatch_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'app_service_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN RAISE WARNING 'alert emails: address or secret missing; nothing sent'; RETURN; END IF;
  PERFORM net.http_post(
    url     := regexp_replace(v_url, '\?.*$', ''),
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-Service-Secret', v_secret) || integration.cf_access_headers(),
    body    := '{"action": "send-alerts"}'::jsonb,
    timeout_milliseconds := 30000);
END $$;
SELECT cron.schedule('alert-emails', '* * * * *', 'SELECT integration.trigger_alert_emails()');
SELECT cron.schedule('alert-email-purge', '47 2 * * *', $$DELETE FROM integration.alert_email WHERE done_at < now() - interval '90 days'$$);

-- Only the banks on Ficium, not "Banks across Mauritius".
CREATE OR REPLACE FUNCTION public.handle_request_created() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public' AS $$
begin
  perform public.create_notification(new.client_id, 'request_created'::notification_kind, 'Request posted',
    'The banks on Ficium can now make you offers. We tell you when one does.', '/requests/' || new.id::text);
  return new;
end $$;

REVOKE ALL ON TABLE integration.alert_email FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION integration.setting(text), integration.alert_for(text, jsonb), integration.queue_alert_email(), integration.trigger_alert_emails(),
  public.claim_alert_emails(int), public.finish_alert_emails(jsonb), public.my_alert_choices(), public.set_my_alert_choice(text, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.my_alert_choices(), public.set_my_alert_choice(text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_alert_emails(int), public.finish_alert_emails(jsonb) TO service_role;

SELECT admin.migration_applied('20261229090000_alert_emails');
COMMIT;
