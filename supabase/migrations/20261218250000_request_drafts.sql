-- Unfinished request applications are kept as a draft (KJ, 18 Dec 2026): a borrower
-- who leaves the flow by mistake (back button, another screen, the app closing)
-- picks up where they left off, or deletes it.
--
-- One draft per borrower, on the server rather than the device: it follows them
-- across devices and is never left behind on a shared browser. Owner-only by RLS,
-- capped at 32 KB, gone after 30 days without a change, and deleted on account
-- closure (it is not a regulated record).
--
-- compat: nothing is emptied; "TRUNCATE" below is a privilege list kept identical to live.

BEGIN;

CREATE TABLE public.request_draft (
  client_id  uuid PRIMARY KEY REFERENCES public.clients(id) ON DELETE CASCADE,
  payload    jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND pg_column_size(payload) <= 32768),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.request_draft IS 'A borrower''s unfinished request application; purged 30 days after the last change.';

ALTER TABLE public.request_draft ENABLE ROW LEVEL SECURITY;
CREATE POLICY request_draft_own ON public.request_draft FOR ALL TO authenticated
  USING (client_id = (SELECT auth.uid())) WITH CHECK (client_id = (SELECT auth.uid()));
-- Spelled out so the repo build and the live database agree. The API never
-- needs the rows (service_role has no data access, as on the other client tables).
REVOKE ALL ON public.request_draft FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.request_draft TO authenticated;
GRANT REFERENCES, TRIGGER, TRUNCATE, MAINTAIN ON public.request_draft TO service_role;
GRANT SELECT ON public.request_draft TO ci_readonly;

CREATE FUNCTION public.request_draft_touch() RETURNS trigger
LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.request_draft_touch() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER request_draft_touch BEFORE UPDATE ON public.request_draft
  FOR EACH ROW EXECUTE FUNCTION public.request_draft_touch();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('request-draft-purge', '41 2 * * *',
      $job$DELETE FROM public.request_draft WHERE updated_at < now() - interval '30 days'$job$);
  END IF;
END $$;

-- Account closure deletes the draft with the other non-regulated personal data.
CREATE OR REPLACE FUNCTION public.close_account(p_client_id uuid, p_retain_years integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_existing public.account_closures%ROWTYPE;
  v_closed   integer;
  v_until    date;
BEGIN
  IF p_client_id IS NULL THEN
    RAISE EXCEPTION 'client id required';
  END IF;
  IF p_retain_years IS NULL OR p_retain_years < 7 THEN
    RAISE EXCEPTION 'retention must be at least 7 years (FIAMLA)';
  END IF;

  -- One closure per client; serialise concurrent calls for the same client.
  PERFORM pg_advisory_xact_lock(hashtextextended('close_account:' || p_client_id::text, 0));

  SELECT * INTO v_existing FROM public.account_closures WHERE client_id = p_client_id;
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'already_closed', 'retain_until', v_existing.retain_until);
  END IF;

  -- An acceptance mid-flight must finish first; closing under it would leave the
  -- bank with a half-made deal.
  IF EXISTS (SELECT 1 FROM public.requests
             WHERE client_id = p_client_id AND status::text = 'awaiting_consent') THEN
    RETURN jsonb_build_object('status', 'acceptance_in_progress');
  END IF;

  -- Close requests still out for offers. The integration trigger tells the banks.
  UPDATE public.requests SET status = 'closed'
   WHERE client_id = p_client_id AND status::text IN ('open', 'PENDING');
  GET DIAGNOSTICS v_closed = ROW_COUNT;

  -- Personal data that is not a regulated record.
  DELETE FROM public.advisor_messages   WHERE user_id = p_client_id;
  DELETE FROM finance.holdings          WHERE user_id = p_client_id;
  DELETE FROM finance.accounts          WHERE user_id = p_client_id;
  DELETE FROM finance.net_worth_history WHERE user_id = p_client_id;
  DELETE FROM public.market_preferences WHERE user_id = p_client_id;
  DELETE FROM public.notifications      WHERE user_id = p_client_id;
  DELETE FROM public.activity_events    WHERE client_id = p_client_id;
  DELETE FROM public.request_draft      WHERE client_id = p_client_id;

  v_until := (now() + make_interval(years => p_retain_years))::date;

  INSERT INTO public.account_closures (client_id, retain_until, open_requests_closed)
  VALUES (p_client_id, v_until, v_closed);

  INSERT INTO public.audit_events
    (client_id, actor_id, actor_type, action_category, event_label,
     resource_type, resource_id, state_after, outcome)
  VALUES
    (p_client_id, p_client_id, 'client_user', 'account.close', 'Account closed by client',
     'client', p_client_id,
     jsonb_build_object('retain_until', v_until, 'open_requests_closed', v_closed),
     'success');

  RETURN jsonb_build_object('status', 'closed', 'retain_until', v_until,
                            'open_requests_closed', v_closed);
END;
$$;

SELECT admin.migration_applied('20261218250000_request_drafts');

COMMIT;
