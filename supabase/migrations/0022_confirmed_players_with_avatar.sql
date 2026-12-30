-- Admin "paid players" report needs a photo next to each name, not just the
-- name (see get_confirmed_players() in 0015_show_confirmed_players.sql).
-- Postgres won't let CREATE OR REPLACE change a function's output columns,
-- so this has to drop and recreate. Safe to do: this function only reads
-- (bookings join profiles), it owns no data of its own, and nothing else in
-- the schema depends on it.
--
-- Rollback: re-run 0015_show_confirmed_players.sql as-is (verified to match
-- the function's live definition byte-for-byte before this migration).
drop function if exists public.get_confirmed_players();

create or replace function public.get_confirmed_players()
returns table(game_id bigint, player_name text, avatar_url text)
language sql
security definer
set search_path = public
as $$
  select b.game_id, p.name as player_name, p.avatar_url
  from public.bookings b
  join public.profiles p on p.id = b.user_id
  where b.status = 'confirmed';
$$;

grant execute on function public.get_confirmed_players() to authenticated;
