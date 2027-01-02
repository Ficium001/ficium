-- public.handle_user_contact_change() is the trigger on auth.users that copies a confirmed email or phone into
-- public.clients. It is SECURITY DEFINER and, like every function, was created executable by PUBLIC, so
-- PostgREST also offered it as /rest/v1/rpc/handle_user_contact_change to anon and authenticated (Supabase
-- security advisor, lint 0028/0029). Nothing can call it today: the db_pre_request hook only_our_api() refuses
-- any request without Ficium's key, and a trigger function called outside a trigger raises. Revoked anyway, so
-- the hook is not the only thing standing in the way.
--
-- A trigger does not need EXECUTE on its function when it fires (Postgres checks it only at CREATE TRIGGER),
-- so the auth.users trigger keeps working.
--
-- only_our_api() keeps its grants on purpose: it is the pre-request hook itself and runs as the request's role,
-- so revoking it from anon would refuse every signed-out request, Ficium's own API included.
--
-- compat: no caller changes.
BEGIN;

REVOKE EXECUTE ON FUNCTION public.handle_user_contact_change() FROM PUBLIC, anon, authenticated;

SELECT admin.migration_applied('20270114090000_revoke_contact_trigger_rpc');

COMMIT;
