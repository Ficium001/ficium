-- fico.consume_message(p_user_id, p_free_quota) out of reach of signed-in users.
--
-- It runs with owner rights, signed-in users could EXECUTE it, and it takes the user id from
-- the caller without checking it against the session: any borrower could spend another
-- borrower's free Fia messages. Nothing calls it (checked 14 Dec: no code in this repo, no
-- database function, no edge function), so EXECUTE is revoked from PUBLIC, anon and
-- authenticated; service_role keeps it. Found by the Knowledge Centre check.
--
-- compat: no app or API path calls it; nothing for the phone apps.

BEGIN;

REVOKE EXECUTE ON FUNCTION fico.consume_message(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION fico.consume_message(uuid, integer) TO service_role;

DO $$
BEGIN
  IF has_function_privilege('authenticated', 'fico.consume_message(uuid, integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'fico.consume_message(uuid, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'fico.consume_message is still callable by client roles';
  END IF;
END $$;

SELECT admin.migration_applied('20261214100000_fico_consume_message_closed');

COMMIT;
