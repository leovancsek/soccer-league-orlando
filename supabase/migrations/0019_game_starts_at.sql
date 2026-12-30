alter table public.games
  add column if not exists starts_at timestamptz;

-- Best-effort backfill for existing rows: game_date/game_time are display
-- text with no year ("Tue, Aug 25" / "7:00 PM"), so this assumes the
-- current year, same assumption the app already makes elsewhere.
update public.games
set starts_at = to_timestamp(
  split_part(game_date, ', ', 2) || ' ' || extract(year from now())::text || ' ' || game_time,
  'Mon DD YYYY HH12:MI AM'
)
where starts_at is null
  and game_date ~ ','
  and game_time ~ '(AM|PM)$';

-- Every game list (player-facing availability, admin history split, stats)
-- filters or sorts by this, so it needs an index.
create index if not exists games_starts_at_idx on public.games (starts_at);
