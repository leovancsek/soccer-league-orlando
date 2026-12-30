-- Per-player participation metrics for admins: how many games someone has
-- played in the last day/week/month and overall, plus when they last played.
-- "Played" = a confirmed booking OR a game_rosters entry tied to a real
-- profile (admin-added players who never went through Stripe checkout still
-- count, since manually adding someone to a roster is how casual/league
-- play is often tracked). Security-definer because bookings/game_rosters
-- RLS otherwise only lets a user see their own rows — same pattern as
-- get_confirmed_players(). The function also re-checks admin status itself
-- so a non-admin can't call it directly and see everyone's attendance.
create or replace function public.get_player_participation_stats()
returns table(
  profile_id uuid,
  name text,
  games_last_day bigint,
  games_last_week bigint,
  games_last_month bigint,
  games_total bigint,
  last_played_at timestamptz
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
  with played as (
    select distinct b.user_id as profile_id, g.id as game_id, g.starts_at
    from public.bookings b
    join public.games g on g.id = b.game_id
    where b.status = 'confirmed'
    union
    select distinct r.profile_id, g.id as game_id, g.starts_at
    from public.game_rosters r
    join public.games g on g.id = r.game_id
    where r.profile_id is not null
  )
  select
    p.id as profile_id,
    p.name,
    count(*) filter (where played.starts_at >= now() - interval '1 day') as games_last_day,
    count(*) filter (where played.starts_at >= now() - interval '7 days') as games_last_week,
    count(*) filter (where played.starts_at >= now() - interval '30 days') as games_last_month,
    count(*) as games_total,
    max(played.starts_at) as last_played_at
  from played
  join public.profiles p on p.id = played.profile_id
  group by p.id, p.name
  order by games_total desc;
end;
$$;

grant execute on function public.get_player_participation_stats() to authenticated;
