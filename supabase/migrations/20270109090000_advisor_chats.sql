-- Fixie's chats, each on its own (KJ, 30 Dec 2026): the app lists them at the side. Until now everything a client ever
-- asked was one endless conversation.
--
--  * public.advisor_chats: one row for each chat. Its title is its first question.
--  * public.advisor_messages.chat_id: the chat a message is in. The key takes the client along, so it is always one of
--    their own.
--  * The app makes a chat's id and sends it with every exchange. The first one starts the chat.
--  * An app from before this names no chat. What it saves within 6 hours of the last message goes in the same one, and
--    what is there already is split the same way.
--  * Deleting a chat deletes what was said in it. Closing the account deletes them all.
--
-- compat: a message without a chat still gets one (trigger), so nothing an installed app or the server before this sends
-- is refused.
BEGIN;

CREATE TABLE public.advisor_chats (
  user_id    uuid        NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  id         uuid        NOT NULL DEFAULT gen_random_uuid(),
  title      text        NOT NULL CHECK (char_length(title) <= 80),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);
CREATE INDEX advisor_chats_last_idx ON public.advisor_chats (user_id, last_at DESC);
COMMENT ON TABLE public.advisor_chats IS 'A client''s chats with Fixie, the AI adviser. Only they can read them. Deleting one deletes what was said in it.';
COMMENT ON COLUMN public.advisor_chats.id IS 'Made by the app, so that a chat has an address before it is saved. Unique for each client.';
COMMENT ON COLUMN public.advisor_chats.title IS 'The first question, up to 80 characters.';
COMMENT ON COLUMN public.advisor_chats.last_at IS 'When something was last said in it. The list is in this order.';

ALTER TABLE public.advisor_messages ADD COLUMN chat_id uuid;
COMMENT ON TABLE public.advisor_messages IS 'What a client asked Fixie, the AI adviser, and what it answered.';
COMMENT ON COLUMN public.advisor_messages.chat_id IS 'The chat it was said in (advisor_chats).';

-- ── What is there already ───────────────────────────────────────────────────
WITH said AS (
  SELECT id, user_id, content, created_at, created_at - lag(created_at) OVER w <= interval '6 hours' AS goes_on
    FROM public.advisor_messages WINDOW w AS (PARTITION BY user_id ORDER BY created_at, id)
), sitting AS (
  SELECT *, count(*) FILTER (WHERE goes_on IS NOT TRUE) OVER (PARTITION BY user_id ORDER BY created_at, id) AS n FROM said
), chat AS MATERIALIZED (
  SELECT user_id, n, gen_random_uuid() AS id, min(created_at) AS first_at, max(created_at) AS last_at,
         (array_agg(content ORDER BY created_at, id))[1] AS question
    FROM sitting GROUP BY user_id, n
), made AS (
  INSERT INTO public.advisor_chats (user_id, id, title, created_at, last_at)
  SELECT user_id, id, left(regexp_replace(btrim(question), '\s+', ' ', 'g'), 80), first_at, last_at FROM chat
)
UPDATE public.advisor_messages m SET chat_id = c.id FROM sitting s JOIN chat c USING (user_id, n) WHERE m.id = s.id;

ALTER TABLE public.advisor_messages
  ALTER COLUMN chat_id SET NOT NULL,
  ADD CONSTRAINT advisor_messages_chat_fkey FOREIGN KEY (user_id, chat_id) REFERENCES public.advisor_chats (user_id, id) ON DELETE CASCADE;
CREATE INDEX advisor_messages_chat_idx ON public.advisor_messages (user_id, chat_id, created_at);

-- ── What comes in ───────────────────────────────────────────────────────────
CREATE FUNCTION public.advisor_message_in_chat() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.chat_id IS NULL THEN
    SELECT c.id INTO NEW.chat_id FROM public.advisor_chats c
     WHERE c.user_id = NEW.user_id AND c.last_at > NEW.created_at - interval '6 hours' ORDER BY c.last_at DESC LIMIT 1;
    NEW.chat_id := coalesce(NEW.chat_id, gen_random_uuid());
  END IF;
  INSERT INTO public.advisor_chats AS c (user_id, id, title, created_at, last_at)
  VALUES (NEW.user_id, NEW.chat_id, left(regexp_replace(btrim(NEW.content), '\s+', ' ', 'g'), 80), NEW.created_at, NEW.created_at)
  ON CONFLICT (user_id, id) DO UPDATE SET last_at = greatest(c.last_at, EXCLUDED.last_at);
  RETURN NEW;
END $$;
COMMENT ON FUNCTION public.advisor_message_in_chat() IS 'Puts each message in its chat: starts the chat with the first one, and keeps last_at.';
CREATE TRIGGER advisor_message_in_chat BEFORE INSERT ON public.advisor_messages
  FOR EACH ROW EXECUTE FUNCTION public.advisor_message_in_chat();

-- ── Who may ─────────────────────────────────────────────────────────────────
ALTER TABLE public.advisor_chats ENABLE ROW LEVEL SECURITY;
CREATE POLICY advisor_chats_own ON public.advisor_chats FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
REVOKE ALL ON public.advisor_chats FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, DELETE, UPDATE (last_at) ON public.advisor_chats TO authenticated;
REVOKE ALL ON FUNCTION public.advisor_message_in_chat() FROM PUBLIC, anon, authenticated, service_role;

-- Closing the account: the chats, which take the messages with them.
DO $mig$
DECLARE
  d       text := pg_get_functiondef('public.close_account(uuid,integer)'::regprocedure);
  was     constant text := 'DELETE FROM public.advisor_messages   WHERE user_id = p_client_id;';
  becomes constant text := 'DELETE FROM public.advisor_chats      WHERE user_id = p_client_id;  -- and what was said in them';
BEGIN
  IF (length(d) - length(replace(d, was, ''))) <> length(was) THEN RAISE EXCEPTION 'close_account is not as expected'; END IF;
  EXECUTE replace(d, was, becomes);
END $mig$;

SELECT admin.migration_applied('20270109090000_advisor_chats');
COMMIT;
