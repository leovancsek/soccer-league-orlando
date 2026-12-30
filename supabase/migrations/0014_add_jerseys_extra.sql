-- Adds a third game "extra" (alongside referee/camera): whether jerseys
-- (team uniforms) are provided for the game.
alter table public.games
  add column if not exists has_jerseys boolean not null default false;
