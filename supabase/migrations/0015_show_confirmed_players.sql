-- The "Jogadores inscritos" / "Players joined" avatar grid only ever showed
-- manually-added roster entries (game_rosters) — a player who actually paid
-- via Stripe checkout never appeared there at all, even though they count
-- toward spotsFilled. Same RLS trap as get_confirmed_booking_counts: a
-- plain join to bookings would only reveal the viewer's own booking. This
-- returns just the display name (no payment/financial data) for everyone
-- with a confirmed booking on a game.
create or replace function public.get_confirmed_players()
returns table(game_id bigint, player_name text)
language sql
security definer
set search_path = public
as $$
  select b.game_id, p.name as player_name
  from public.bookings b
  join public.profiles p on p.id = b.user_id
  where b.status = 'confirmed';
$$;

grant execute on function public.get_confirmed_players() to authenticated;
