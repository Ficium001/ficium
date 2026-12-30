-- Sign-up by mobile number: the mobile is the sign-in ID, email is optional.
--
-- 1. clients.email becomes optional (an account made by mobile has none until
--    the person adds one). The unique index on email stays: two accounts still
--    can't share an email, and NULLs don't collide.
-- 2. handle_new_user also takes the phone from auth.users (stored without "+")
--    and the country of residence from the sign-up details.
-- 3. A new trigger keeps clients.email / clients.phone in step when the person
--    adds or changes them later (e.g. the optional email at the last step).

BEGIN;

ALTER TABLE public.clients ALTER COLUMN email DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  INSERT INTO public.clients (
    id, email, full_name, first_name, last_name,
    phone, title, user_type, company_name, company_registration,
    date_of_birth, gender, country
  ) VALUES (
    new.id,
    NULLIF(new.email, ''),
    coalesce(new.raw_user_meta_data->>'full_name', ''),
    new.raw_user_meta_data->>'first_name',
    new.raw_user_meta_data->>'last_name',
    coalesce('+' || NULLIF(to_jsonb(new)->>'phone', ''), NULLIF(new.raw_user_meta_data->>'phone', '')),
    NULLIF(lower(new.raw_user_meta_data->>'title'), '')::public.title_type,
    coalesce(new.raw_user_meta_data->>'user_type', 'individual'),
    new.raw_user_meta_data->>'company_name',
    new.raw_user_meta_data->>'company_registration',
    CASE WHEN new.raw_user_meta_data->>'date_of_birth' ~ '^\d{4}-\d{2}-\d{2}$'
         THEN (new.raw_user_meta_data->>'date_of_birth')::date
         ELSE NULL END,
    NULLIF(new.raw_user_meta_data->>'gender', ''),
    NULLIF(new.raw_user_meta_data->>'country', '')
  ) ON CONFLICT (id) DO NOTHING;

  RETURN new;
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'handle_new_user failed: % %', SQLERRM, SQLSTATE;
END;
$function$;

-- Email or phone added or changed on the auth account → the client row follows.
-- Email: only once confirmed, so an unconfirmed address never lands in clients.
CREATE OR REPLACE FUNCTION public.handle_user_contact_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  UPDATE public.clients c
     SET email = CASE WHEN to_jsonb(new)->>'email_confirmed_at' IS NOT NULL THEN NULLIF(new.email, '') ELSE c.email END,
         phone = coalesce('+' || NULLIF(to_jsonb(new)->>'phone', ''), c.phone)
   WHERE c.id = new.id;
  RETURN new;
END;
$function$;

DROP TRIGGER IF EXISTS on_auth_user_contact_changed ON auth.users;
-- phone and email_confirmed_at are read through to_jsonb so this also builds on
-- the bare auth schema CI uses (GoTrue adds those columns on live).
CREATE TRIGGER on_auth_user_contact_changed
  AFTER UPDATE ON auth.users
  FOR EACH ROW
  WHEN (old.email IS DISTINCT FROM new.email
     OR (to_jsonb(old)->>'email_confirmed_at') IS DISTINCT FROM (to_jsonb(new)->>'email_confirmed_at')
     OR (to_jsonb(old)->>'phone') IS DISTINCT FROM (to_jsonb(new)->>'phone'))
  EXECUTE FUNCTION public.handle_user_contact_change();

SELECT admin.migration_applied('20261219140000_phone_signup');

COMMIT;
