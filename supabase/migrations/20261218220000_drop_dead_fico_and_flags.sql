-- Remove two dead leftovers (housekeeping before real data, 18 Dec 2026).
--
--  * fico.*: the first version of the AI adviser (renamed Fia in Oct 2026; Fia
--    keeps its history in public.advisor_messages). Four tables, all empty, and
--    two functions; nothing in the app or API reads them.
--    The empty schema itself stays: if "fico" is still listed under the API's
--    exposed schemas in Supabase, dropping the schema would stop the API from
--    loading. Remove it from that list first, then DROP SCHEMA fico.
--  * public.app_features: a feature-flag table nothing read (the Fia switch is now
--    the app setting app.fia_enabled). The API's keep-alive ping read it; it now
--    calls public.app_settings() instead (deploy that first).
--
-- compat: no shipped app version reads either.

BEGIN;

DROP FUNCTION IF EXISTS fico.consume_message(uuid, integer);
DROP FUNCTION IF EXISTS fico.messages_remaining(uuid, integer);
DROP TABLE IF EXISTS fico.message_meter, fico.message, fico.conversation, fico.profile;
DROP TABLE IF EXISTS public.app_features;

SELECT admin.migration_applied('20261218220000_drop_dead_fico_and_flags');

COMMIT;
