-- 0027: let players save their own phone number.
--
-- profiles uses column-level UPDATE grants (so players can't set is_admin,
-- is_suspended, waiver fields, etc. on themselves). 0025 added profiles.phone
-- but never granted UPDATE on it, so saving a phone failed with
-- "permission denied for table profiles" on the Complete Profile screen and
-- in Edit Profile (1.2.9). RLS still limits updates to the user's own row.
--
-- Rollback: revoke update (phone) on public.profiles from authenticated;

grant update (phone) on public.profiles to authenticated;
