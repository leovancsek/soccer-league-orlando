-- 0026: Audit log ("Logs" in Admin → Features)
--
-- Records who changed what, written by database triggers, so every write
-- path is covered (app, web portal, Stripe webhook, edge functions) and
-- nothing in the client can skip or forge it.
--
-- Design / best practices:
--   * Append-only: RLS allows SELECT for super admins only; there are no
--     insert/update/delete policies, so clients can't write or tamper.
--     Rows are written only by the SECURITY DEFINER trigger function.
--   * Small rows: updates store only the columns that changed
--     ({"col": [old, new]}); a human label (game title, player name,
--     discount code) is captured at write time so entries stay readable
--     after the target is deleted.
--   * Fail-open: if logging ever errors, the real write still succeeds
--     (a warning is raised) — the log must never block bookings/payments.
--   * Noise filtered: abandoned checkouts (pending_payment rows and their
--     expiry) aren't logged; chat messages aren't logged (privacy/volume).
--   * Retention: 24 hours (owner's choice, 2026-12-30). pg_cron purges once a day at
--     07:00 UTC = 2 AM Orlando (EST; 3 AM during daylight time). Since the purge
--     is daily, an entry can be up to ~48h old just before it runs.
--     At this app's volume a full year would be only ~30-40 MB, so this can be
--     raised later by rescheduling the job with a longer interval.
--
-- Additive only — no existing objects are dropped or replaced.
-- ROLLBACK:
--   select cron.unschedule('purge-audit-log');
--   drop trigger if exists audit_games on public.games;            -- (and the others below)
--   drop function if exists public.audit_row_change();
--   drop table if exists public.audit_log;

create table if not exists public.audit_log (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  actor_id    uuid,
  actor_name  text,
  action      text not null check (action in ('insert','update','delete')),
  entity      text not null,
  entity_id   text,
  label       text,
  changes     jsonb
);

create index if not exists audit_log_created_at_idx on public.audit_log (created_at desc);
create index if not exists audit_log_entity_idx on public.audit_log (entity, created_at desc);

alter table public.audit_log enable row level security;

drop policy if exists "Super admins can read the audit log" on public.audit_log;
create policy "Super admins can read the audit log" on public.audit_log
  for select to authenticated
  using (exists (select 1 from public.profiles me where me.id = auth.uid() and me.is_super_admin));

create or replace function public.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) else null end;
  v_new jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) else null end;
  v_row jsonb := coalesce(v_new, v_old);
  v_changes jsonb := '{}'::jsonb;
  v_key text;
  v_label text;
  v_actor uuid := auth.uid();
  v_actor_name text;
begin
  begin
    -- Skip abandoned-checkout noise on bookings.
    if tg_table_name = 'bookings' then
      if tg_op = 'INSERT' and new.status = 'pending_payment' then return null; end if;
      if tg_op = 'UPDATE' and old.status = 'pending_payment' and new.status = 'cancelled' then return null; end if;
      if tg_op = 'DELETE' and old.status = 'pending_payment' then return null; end if;
    end if;

    if tg_op = 'UPDATE' then
      for v_key in select jsonb_object_keys(v_new) loop
        if v_key not in ('updated_at') and (v_old -> v_key) is distinct from (v_new -> v_key) then
          v_changes := v_changes || jsonb_build_object(v_key, jsonb_build_array(v_old -> v_key, v_new -> v_key));
        end if;
      end loop;
      if v_changes = '{}'::jsonb then return null; end if;
    else
      v_changes := v_row;
    end if;

    v_label := case tg_table_name
      when 'games' then v_row ->> 'title'
      when 'profiles' then v_row ->> 'name'
      when 'discount_codes' then v_row ->> 'code'
      when 'app_config' then v_row ->> 'platform'
      when 'app_settings' then v_row ->> 'key'
      when 'game_rosters' then (v_row ->> 'player_name') || ' · ' ||
        coalesce((select g.title from games g where g.id = (v_row ->> 'game_id')::bigint), 'game ' || (v_row ->> 'game_id'))
      when 'bookings' then
        coalesce((select p.name from profiles p where p.id = (v_row ->> 'user_id')::uuid), 'unknown player') || ' · ' ||
        coalesce((select g.title from games g where g.id = (v_row ->> 'game_id')::bigint), 'game ' || (v_row ->> 'game_id'))
      when 'user_reports' then v_row ->> 'target_name'
      else null
    end;

    if v_actor is not null then
      select name into v_actor_name from profiles where id = v_actor;
    end if;

    insert into audit_log (actor_id, actor_name, action, entity, entity_id, label, changes)
    values (v_actor, coalesce(v_actor_name, case when v_actor is null then 'System' else 'Unknown' end),
            lower(tg_op), tg_table_name, coalesce(v_row ->> 'id', v_row ->> 'platform', v_row ->> 'key'),
            v_label, v_changes);
  exception when others then
    raise warning 'audit_row_change failed on %: %', tg_table_name, sqlerrm;
  end;
  return null;
end;
$$;

revoke all on function public.audit_row_change() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['games','bookings','profiles','discount_codes','app_config','app_settings','game_rosters','user_reports'] loop
    execute format('drop trigger if exists audit_%1$s on public.%1$I', t);
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$I for each row execute function public.audit_row_change()', t);
  end loop;
end $$;

-- Retention: daily at 07:00 UTC (2 AM Orlando), delete entries older than 24 hours.
create extension if not exists pg_cron;
select cron.unschedule('purge-audit-log') where exists (select 1 from cron.job where jobname = 'purge-audit-log');
select cron.schedule('purge-audit-log', '0 7 * * *', $$delete from public.audit_log where created_at < now() - interval '24 hours'$$);
