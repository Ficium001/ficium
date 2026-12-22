-- Client anonymity switch: whose name is published, when, and that nobody can force it.
-- Changes nothing (rolled back):  psql "$DSN" -v ON_ERROR_STOP=1 -f supabase/tests/client_anonymity.test.sql
\set ON_ERROR_STOP 1
BEGIN;
CREATE TEMP TABLE t ON COMMIT DROP AS SELECT gen_random_uuid() AS me, gen_random_uuid() AS nameless;
GRANT SELECT ON t TO authenticated;
SELECT vault.create_secret('test-only-key-0123456789abcdef', 'borrower_anon_key')
 WHERE NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'borrower_anon_key' AND decrypted_secret <> '');
SET LOCAL session_replication_role = replica;  -- fixtures only
INSERT INTO auth.users (id, email) SELECT me, 'me@name.test' FROM t UNION ALL SELECT nameless, 'no@name.test' FROM t;
INSERT INTO public.clients (id, email, full_name) SELECT me, 'me@name.test', ' Sam Sample ' FROM t
  UNION ALL SELECT nameless, 'no@name.test', '' FROM t;
SET LOCAL session_replication_role = origin;

CREATE FUNCTION pg_temp.post(p_client uuid, p_agree boolean) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE id_ uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.requests (id, client_id, product_type, amount, preferred_term_months, status, name_shared_at)
  VALUES (id_, p_client, 'mortgage', 1500000, 240, 'open', CASE WHEN p_agree THEN 'epoch'::timestamptz END);
  RETURN id_;
END $$;
-- The name on the LAST request.published sent for a request.
CREATE FUNCTION pg_temp.sent_name(p_request uuid) RETURNS text LANGUAGE sql AS $$
  SELECT o.envelope -> 'data' ->> 'client_name' FROM integration.outbox o
   WHERE o.envelope ->> 'type' = 'request.published' AND o.envelope ->> 'aggregate_id' = p_request::text
   ORDER BY (o.envelope ->> 'sequence')::bigint DESC LIMIT 1;
$$;
CREATE FUNCTION pg_temp.sent(p_request uuid) RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM integration.outbox o
   WHERE o.envelope ->> 'type' = 'request.published' AND o.envelope ->> 'aggregate_id' = p_request::text;
$$;

DO $$
DECLARE v t%ROWTYPE; hidden uuid; shown uuid; quiet uuid; r uuid;
BEGIN
  SELECT * INTO v FROM t;

  -- On (default): agreeing changes nothing.
  ASSERT (public.app_settings() -> 'privacy.client_anonymous') = 'true'::jsonb;
  hidden := pg_temp.post(v.me, true);
  ASSERT pg_temp.sent(hidden) = 1, 'the request itself is published';
  ASSERT pg_temp.sent_name(hidden) IS NULL, 'the switch is on: no name leaves';
  ASSERT (SELECT name_shared_at FROM public.requests WHERE id = hidden) IS NULL;

  -- Off, applied the way the admin site's change arrives.
  PERFORM admin._sync_config('{"key":"privacy.client_anonymous","value":false}');
  shown := pg_temp.post(v.me, true);
  ASSERT pg_temp.sent_name(shown) = 'Sam Sample';
  ASSERT (SELECT name_shared_at FROM public.requests WHERE id = shown) = now(), 'the time is the server''s';
  quiet := pg_temp.post(v.me, false);
  ASSERT pg_temp.sent_name(quiet) IS NULL, 'no agreement (an older app): stays anonymous';
  ASSERT pg_temp.sent_name(pg_temp.post(v.nameless, true)) IS NULL, 'no name to share';
  ASSERT pg_temp.sent_name(hidden) IS NULL, 'a request already posted keeps what it was posted with';

  -- Only a name travels.
  ASSERT NOT EXISTS (SELECT 1 FROM integration.outbox o WHERE o.envelope ->> 'aggregate_id' = shown::text
                      AND o.envelope::text ~* 'me@name.test|"phone"|"document_number"|"address"');

  -- The function path (several products in one request): owner only, and it is published again.
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v.nameless, 'role', 'authenticated')::text, true);
  ASSERT NOT public.share_name_on_request(quiet), 'not your request';
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v.me, 'role', 'authenticated')::text, true);
  ASSERT public.share_name_on_request(quiet);
  ASSERT pg_temp.sent_name(quiet) = 'Sam Sample';

  -- The chat overview says so.
  ASSERT (public.integration_chat_threads_for(v.me, shown) ->> 'name_shared')::boolean;
  ASSERT NOT (public.integration_chat_threads_for(v.me, hidden) ->> 'name_shared')::boolean;

  -- On again: new requests are anonymous, the earlier one can't be quietly changed.
  PERFORM admin._sync_config('{"key":"privacy.client_anonymous","value":true}');
  r := pg_temp.post(v.me, true);
  ASSERT pg_temp.sent_name(r) IS NULL;
  ASSERT NOT public.share_name_on_request(r);
  UPDATE public.requests SET name_shared_at = NULL WHERE id = shown;
  ASSERT (SELECT name_shared_at FROM public.requests WHERE id = shown) IS NOT NULL;

  ASSERT NOT has_function_privilege('anon', 'public.share_name_on_request(uuid)', 'EXECUTE');
  ASSERT NOT has_table_privilege('authenticated', 'public.requests', 'UPDATE');
END $$;
\echo 'client anonymity: all checks passed'
ROLLBACK;
