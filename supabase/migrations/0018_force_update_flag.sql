alter table public.app_config
  add column if not exists force_update boolean not null default false;

update public.app_config
set latest_version = '1.2.1',
    force_update = true,
    updated_at = now()
where platform in ('ios', 'android');
