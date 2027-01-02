-- The server can name the two people on a joint request (31 Dec 2026).
--
-- 20270106090000_joint_to_banks let it read the invitations and partners, but not public.clients. So the page of a joint
-- request could not load who it waits for, a partner never saw in the app that they were invited, and the invitation said
-- "Your partner" instead of a name. Only what api/_lib/handlers/joint-requests.ts uses: no phone, address, date of birth or ID.
BEGIN;
GRANT SELECT (id, email, full_name, first_name) ON public.clients TO service_role;
SELECT admin.migration_applied('20270113090000_joint_names');
COMMIT;
