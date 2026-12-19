-- Fix: account closure broke when fico.* was dropped (20261218220000).
-- public.close_account still deleted from the four fico tables; with them gone,
-- closing an account raised "relation fico.message does not exist". Same
-- function, without those four lines (Fia's history is public.advisor_messages,
-- which it still deletes). Grants are unchanged by CREATE OR REPLACE.

BEGIN;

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

SELECT admin.migration_applied('20261218230000_close_account_without_fico');

COMMIT;
