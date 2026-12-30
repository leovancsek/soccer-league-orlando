create table if not exists public.app_config (
  platform text primary key check (platform in ('ios', 'android')),
  latest_version text not null,
  store_url text not null,
  updated_at timestamptz not null default now()
);

alter table public.app_config enable row level security;

create policy "Anyone can read app_config"
  on public.app_config for select
  using (true);

insert into public.app_config (platform, latest_version, store_url) values
  ('ios', '1.2.0', 'https://apps.apple.com/app/id6817384890'),
  ('android', '1.2.0', 'https://play.google.com/store/apps/details?id=com.soccerleagueorlando.app')
on conflict (platform) do update
  set latest_version = excluded.latest_version,
      store_url = excluded.store_url,
      updated_at = now();
