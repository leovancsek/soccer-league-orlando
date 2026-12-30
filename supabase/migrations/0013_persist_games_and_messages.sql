-- ============================================================
-- Fixes three related bugs, all caused by the same root cause:
-- games and conversations/messages were never actually persisted
-- to Supabase — the app held them in client-side mock state
-- (seedData.js), so every fresh install/user saw the same hardcoded
-- demo games/messages, admin-created games never reached other
-- users, and there was no way to delete a message.
-- ============================================================

-- Columns the game form has collected for a while but the schema
-- never grew to store (previously silently kept in local-only state).
-- spotsFilled is intentionally NOT a stored column — it's always derived
-- by counting game_rosters + confirmed bookings for the game, so it can
-- never drift out of sync with the rows that actually back it.
alter table public.games
  add column if not exists reservable_slots integer,
  add column if not exists field_number text,
  add column if not exists has_referee boolean not null default false,
  add column if not exists has_camera boolean not null default false;

-- Let a participant delete their own message.
create policy "Senders can delete their own messages"
  on public.messages for delete using (auth.uid() = sender_id);

-- Per-participant read tracking, so "unread" can be computed from real
-- data instead of a client-side mock flag.
alter table public.conversations
  add column if not exists player_last_read_at timestamptz,
  add column if not exists organizer_last_read_at timestamptz;

-- bookings' RLS only lets a user see their OWN booking rows (by design —
-- one player's payment status is private from another). That means the
-- games list can't embed `bookings(status)` directly to compute
-- spotsFilled: under RLS, each viewer would only see their own booking (if
-- any), silently undercounting every game for every user except the one
-- who booked it. This function returns just the aggregate count per game
-- (no individual booking rows), bypassing RLS via SECURITY DEFINER, so the
-- games list can show an accurate spotsFilled to everyone.
create or replace function public.get_confirmed_booking_counts()
returns table(game_id bigint, confirmed_count bigint)
language sql
security definer
set search_path = public
as $$
  select game_id, count(*) as confirmed_count
  from public.bookings
  where status = 'confirmed'
  group by game_id;
$$;

grant execute on function public.get_confirmed_booking_counts() to authenticated;
