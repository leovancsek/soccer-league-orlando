-- The Admin "Users" tab has always shown hardcoded mock rows
-- (src/data/seedData.js initialUsers) — "Desativar"/"Ativar" never touched
-- real data. This wires it to real accounts:
--   1. profiles.is_suspended: the actual on/off flag "Desativar" sets.
--   2. get_admin_user_list(): security-definer (profiles RLS only exposes a
--      user's own row; email lives in auth.users, which client code can
--      never query directly), admin-only, lists every real user.
--   3. set_user_suspended(): security-definer, admin-only, flips the flag.
-- Suspension is enforced client-side at sign-in (AuthContext signs the user
-- back out immediately if their profile comes back suspended) rather than
-- via a DB trigger, since Supabase auth itself has no per-row RLS hook into
-- sign-in.

alter table public.profiles add column if not exists is_suspended boolean not null default false;

create or replace function public.get_admin_user_list()
returns table(
  id uuid,
  name text,
  email text,
  is_suspended boolean,
  games_played integer,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and (is_admin or is_super_admin)
  ) then
    raise exception 'Not authorized';
  end if;

  return query
  select p.id, p.name, u.email, p.is_suspended, p.games_played, p.created_at
  from public.profiles p
  join auth.users u on u.id = p.id
  order by p.created_at desc;
end;
$$;

grant execute on function public.get_admin_user_list() to authenticated;

create or replace function public.set_user_suspended(target_id uuid, suspended boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and (is_admin or is_super_admin)
  ) then
    raise exception 'Not authorized';
  end if;

  update public.profiles set is_suspended = suspended where id = target_id;
end;
$$;

grant execute on function public.set_user_suspended(uuid, boolean) to authenticated;
