-- Expiring-request notices and vault extraction never reached the API.
--
-- Both reuse integration_dispatch_url, which ends in ?op=dispatch. internal.ts sends any ?op=dispatch
-- request to the integration dispatcher (Bearer CRON_SECRET), so these X-Service-Secret calls got
-- 401 and were dropped: no "request expires tomorrow" notice has ever been sent (Vercel included).
-- Both now strip the query string and post to /api/internal itself, where X-Service-Secret and
-- the action route them. Checked on UAT before writing this: same call without ?op -> 400 for an
-- unknown action, i.e. authenticated.

BEGIN;

CREATE OR REPLACE FUNCTION public.notify_expiring_requests()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, vault AS $$
declare
  v_url    text;
  v_secret text;
  v_row    record;
begin
  select decrypted_secret into v_url    from vault.decrypted_secrets where name = 'integration_dispatch_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'app_service_secret';
  if v_url is null or v_secret is null then
    raise warning 'notify_expiring_requests: integration_dispatch_url or app_service_secret missing; nothing sent';
    return;
  end if;
  -- The shared URL carries ?op=dispatch for the integration dispatcher; these calls are the
  -- legacy X-Service-Secret actions on the same endpoint, so drop the query string.
  v_url := regexp_replace(v_url, '\?.*$', '');

  for v_row in
    select r.id, r.client_id, r.product_type, r.decision_deadline, r.amount
      from public.requests r
     where r.status = 'open'
       and r.decision_deadline between now() + interval '23 hours'
                                   and now() + interval '25 hours'
       and not exists (
         select 1 from public.notifications n
          where n.user_id = r.client_id
            and n.kind    = 'request_expiring'
            and n.metadata->>'request_id' = r.id::text)
  loop
    perform net.http_post(
      url     := v_url,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Service-Secret', v_secret)
                 || integration.cf_access_headers(),
      body    := jsonb_build_object(
        'action', 'request-expiring', 'request_id', v_row.id, 'client_id', v_row.client_id,
        'product_type', v_row.product_type, 'amount', v_row.amount, 'deadline', v_row.decision_deadline),
      timeout_milliseconds := 10000);
  end loop;
end; $$;

CREATE OR REPLACE FUNCTION vault_extract.dispatch(p_document_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = vault_extract, public, extensions, vault AS $$
declare v_url text; v_secret text;
begin
  select decrypted_secret into v_url    from vault.decrypted_secrets where name = 'integration_dispatch_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'app_service_secret';
  if v_url is null or v_secret is null then
    raise warning 'vault_extract.dispatch: integration_dispatch_url or app_service_secret missing; skipping';
    return;
  end if;
  -- The shared URL carries ?op=dispatch for the integration dispatcher; these calls are the
  -- legacy X-Service-Secret actions on the same endpoint, so drop the query string.
  v_url := regexp_replace(v_url, '\?.*$', '');

  update public.client_vault_document
     set extract_status = 'processing', updated_at = now()
   where id = p_document_id;

  perform net.http_post(
    url     := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-Service-Secret', v_secret)
               || integration.cf_access_headers(),
    body    := jsonb_build_object('action', 'vault-extract', 'document_id', p_document_id),
    timeout_milliseconds := 25000);
end; $$;

SELECT admin.migration_applied('20261202190000_internal_actions_url');

COMMIT;
