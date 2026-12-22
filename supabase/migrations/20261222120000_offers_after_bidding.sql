-- Offers stay open to the borrower after bidding closes, and better terms are announced.
-- (ficium-portal-api db/111 works out the last moment to accept and sends it as expires_at.)
--
--  1. expire_overdue_requests() ended a request at its deadline, which told every bank the
--     request was over and expired their offers, minutes after the borrower was asked to
--     compare them. A request with an offer that can still be accepted now stays open;
--     it ends when the last such offer does. Bids with no end date (none since db/111) get
--     7 days, so a request can never stay open for good.
--  2. A bank can improve its offer once. The borrower gets a notification when it does.
-- compat: both functions keep their names, arguments and results; no client calls either directly.
BEGIN;

CREATE OR REPLACE FUNCTION public.expire_overdue_requests() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  n integer;
begin
  update public.requests r
     set status = 'expired',
         updated_at = now()
   where r.status = 'open'
     and r.decision_deadline is not null
     and r.decision_deadline < now()
     and not exists (
       select 1 from integration.bid_shadow b
        where b.request_id = r.id
          and b.status in ('submitted', 'under_review')
          and coalesce((b.payload ->> 'expires_at')::timestamptz, r.decision_deadline + interval '7 days') > now());
  get diagnostics n = row_count;
  return n;
end;
$$;

DO $mig$
DECLARE
  fn regprocedure := 'integration.apply_bid_event(jsonb)'::regprocedure;
  d text := pg_get_functiondef('integration.apply_bid_event(jsonb)'::regprocedure);
  step text[];
BEGIN
  FOREACH step SLICE 1 IN ARRAY ARRAY[
    ['  prev_status text;', '  prev_status text;
  prev jsonb;'],
    ['SELECT s.status INTO prev_status FROM', 'SELECT s.status, s.payload INTO prev_status, prev FROM'],
    ['''bid_id'', d ->> ''bid_id''));
      END IF;
    END IF;', '''bid_id'', d ->> ''bid_id''));
      END IF;
    ELSIF t = ''bid.updated'' AND prev_status IN (''submitted'', ''under_review'')
          AND ((d ->> ''rate'') IS DISTINCT FROM (prev ->> ''rate'')
            OR (d ->> ''amount_offered'') IS DISTINCT FROM (prev ->> ''amount_offered'')
            OR (d -> ''fee_structure'') IS DISTINCT FROM (prev -> ''fee_structure'')) THEN
      SELECT q.client_id INTO v_client FROM public.requests q WHERE q.id = (d ->> ''request_id'')::uuid;
      IF v_client IS NOT NULL THEN
        v_bank := nullif(btrim(d ->> ''institution_name''), '''');
        INSERT INTO public.notifications (user_id, kind, title, body, link, metadata)
        VALUES (v_client, ''bid_received'',
                coalesce(v_bank, ''A provider'') || '' improved its offer'',
                ''The new terms replace the old ones. Compare them with your other offers.'',
                ''/requests/'' || (d ->> ''request_id''),
                jsonb_build_object(''request_id'', d ->> ''request_id'', ''bid_id'', d ->> ''bid_id''));
      END IF;
    END IF;']
  ] LOOP
    IF (length(d) - length(replace(d, step[1], ''))) / length(step[1]) <> 1 THEN
      RAISE EXCEPTION 'apply_bid_event is not as expected near: %', left(step[1], 60);
    END IF;
    d := replace(d, step[1], step[2]);
  END LOOP;
  EXECUTE d;
END $mig$;

SELECT admin.migration_applied('20261222120000_offers_after_bidding');

COMMIT;
