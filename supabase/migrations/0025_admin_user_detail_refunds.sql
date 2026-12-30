-- 0025: Admin user list fix + user contact details + booking refunds/history
--
-- 1. get_admin_user_list() was failing for every admin with
--    "structure of query does not match function result type": auth.users.email
--    is varchar(255) but the function declared `text`. (The earlier
--    ambiguous-"id" fix only exposed this second error.) That failure is why
--    the Admin Users tab kept showing the hardcoded sample users.
--    Recreated with an explicit ::text cast and the extra fields the admin
--    user-detail view / Player Activity tab need (phone, avatar, role, last
--    login, last reservation, game counts computed from real bookings).
--    Return shape changes, so it must be dropped and recreated.
-- 2. profiles.phone: players can now add a phone number in Edit Profile.
-- 3. bookings: 'refunded' status + cancellation/refund audit columns, so a
--    cancelled booking stays in the player's history instead of vanishing.
-- 4. Players can no longer cancel a booking for a game that already started
--    (RLS), which also blocks the old app builds' cancel button on past games.
--
-- ROLLBACK (backup of the previous definition, captured 2026-12-29):
--   drop function if exists public.get_admin_user_list();
--   create function public.get_admin_user_list()
--   returns table(id uuid, name text, email text, is_suspended boolean,
--                 games_played integer, created_at timestamptz)
--   language plpgsql security definer set search_path = public as $$
--   begin
--     if not exists (select 1 from public.profiles
--       where profiles.id = auth.uid() and (profiles.is_admin or profiles.is_super_admin))
--     then raise exception 'Not authorized'; end if;
--     return query select p.id, p.name, u.email, p.is_suspended, p.games_played, p.created_at
--       from public.profiles p join auth.users u on u.id = p.id order by p.created_at desc;
--   end; $$;
--   grant execute on function public.get_admin_user_list() to authenticated;
--   drop function if exists public.admin_get_user_bookings(uuid);
--   drop policy if exists "Users can only cancel their own bookings" on public.bookings;
--   create policy "Users can only cancel their own bookings" on public.bookings for update
--     using (auth.uid() = user_id) with check (auth.uid() = user_id and status = 'cancelled');
--   (the new columns are additive and nullable and can be left in place)

alter table public.profiles add column if not exists phone text;

alter table public.bookings add column if not exists cancelled_at timestamptz;
alter table public.bookings add column if not exists refund_id text;
alter table public.bookings add column if not exists refund_amount_cents integer;
alter table public.bookings add column if not exists terms_accepted_at timestamptz;

alter table public.bookings drop constraint if exists bookings_status_check;
alter table public.bookings add constraint bookings_status_check
  check (status = any (array['pending_payment', 'confirmed', 'cancelled', 'refunded']));

drop policy if exists "Users can only cancel their own bookings" on public.bookings;
create policy "Users can only cancel their own bookings" on public.bookings for update
  using (
    auth.uid() = user_id
    and exists (select 1 from public.games g where g.id = bookings.game_id and g.starts_at > now())
  )
  with check (auth.uid() = user_id and status = 'cancelled');

drop function if exists public.get_admin_user_list();

create function public.get_admin_user_list()
returns table(
  id uuid,
  name text,
  email text,
  phone text,
  avatar_url text,
  "position" text,
  level text,
  city text,
  is_suspended boolean,
  is_admin boolean,
  is_super_admin boolean,
  waiver_accepted boolean,
  created_at timestamptz,
  last_sign_in_at timestamptz,
  last_booking_at timestamptz,
  games_total bigint,
  games_last_month bigint
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.profiles me
    where me.id = auth.uid() and (me.is_admin or me.is_super_admin)
  ) then
    raise exception 'Not authorized';
  end if;

  return query
  select
    p.id,
    p.name,
    u.email::text,
    p.phone,
    p.avatar_url,
    p."position",
    p.level,
    p.city,
    coalesce(p.is_suspended, false),
    coalesce(p.is_admin, false),
    coalesce(p.is_super_admin, false),
    coalesce(p.waiver_accepted, false),
    p.created_at,
    u.last_sign_in_at,
    (select max(b.created_at) from public.bookings b
      where b.user_id = p.id and b.status in ('confirmed', 'refunded', 'cancelled')
        and b.stripe_checkout_session_id is not null),
    (select count(*) from public.bookings b where b.user_id = p.id and b.status = 'confirmed'),
    (select count(*) from public.bookings b
      where b.user_id = p.id and b.status = 'confirmed' and b.created_at >= now() - interval '30 days')
  from public.profiles p
  join auth.users u on u.id = p.id
  order by p.created_at desc;
end;
$$;

grant execute on function public.get_admin_user_list() to authenticated;

-- Per-user booking history for the admin user-detail view.
create or replace function public.admin_get_user_bookings(target_user_id uuid)
returns table(
  booking_id bigint,
  game_title text,
  starts_at timestamptz,
  status text,
  amount_charged text,
  booked_at timestamptz,
  cancelled_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.profiles me
    where me.id = auth.uid() and (me.is_admin or me.is_super_admin)
  ) then
    raise exception 'Not authorized';
  end if;

  return query
  select b.id, g.title, g.starts_at, b.status, b.amount_charged, b.created_at, b.cancelled_at
  from public.bookings b
  join public.games g on g.id = b.game_id
  where b.user_id = target_user_id and b.status <> 'pending_payment'
  order by g.starts_at desc;
end;
$$;

grant execute on function public.admin_get_user_bookings(uuid) to authenticated;
