alter table public.games
  add column if not exists has_vests boolean not null default false;
