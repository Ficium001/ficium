-- App DB jobs through Cloudflare Access.
--
-- Three functions call the borrower API at integration_dispatch_url (/api/integration):
--   integration.trigger_dispatch()      every minute: integration events to the bank portal
--   public.notify_expiring_requests()   hourly: "request expires tomorrow" notices
--   vault_extract.dispatch(uuid)        on upload: document extraction
-- On UAT the app host is behind Access, so they also send an Access service token valid for
-- /api/integration only (ficium-infra machine_access.tf, app_db_jobs). Production's app host is
-- not gated: there the Vault entries stay unset and nothing changes.
--
-- Vault (values from the Cloudflare dashboard, set in the SQL editor):
--   app_jobs_cf_access_id, app_jobs_cf_access_secret
-- Bodies are otherwise unchanged; each just adds integration.cf_access_headers().

BEGIN;

CREATE OR REPLACE FUNCTION integration.cf_access_headers() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_id text; v_secret text;
BEGIN
  SELECT decrypted_secret INTO v_id     FROM vault.decrypted_secrets WHERE name = 'app_jobs_cf_access_id';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'app_jobs_cf_access_secret';
  IF v_id IS NULL OR v_secret IS NULL THEN RETURN '{}'::jsonb; END IF;
  RETURN jsonb_build_object('CF-Access-Client-Id', v_id, 'CF-Access-Client-Secret', v_secret);
END $$;
REVOKE ALL ON FUNCTION integration.cf_access_headers() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION integration.trigger_dispatch()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, integration AS $$
DECLARE v_url text; v_secret text; v_pending int;
BEGIN
  SELECT decrypted_secret INTO v_url    FROM vault.decrypted_secrets WHERE name = 'integration_dispatch_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'integration_cron_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN RETURN; END IF;
  SELECT count(*) INTO v_pending FROM integration.outbox o
   WHERE (o.status = 'pending' AND o.next_attempt_at <= now())
      OR (o.status = 'sending' AND o.lease_until < now());
  IF v_pending = 0 THEN RETURN; END IF;   -- nothing due: don't wake the API
  PERFORM net.http_post(
    url     := v_url,
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || v_secret)
               || integration.cf_access_headers(),
    body    := '{}'::jsonb,
    timeout_milliseconds := 30000);
END $$;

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

SELECT admin.migration_applied('20261202150000_app_db_jobs_cf_access');

COMMIT;
