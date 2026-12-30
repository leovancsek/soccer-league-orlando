-- Admin-facing notification log: one row per confirmed (paid) booking, so
-- admins can see who reserved a spot and for which game without having to
-- cross-reference bookings/games manually. Populated only by the
-- stripe-webhook edge function (service role, bypasses RLS) right after a
-- booking is marked 'confirmed' — never by the client.
create table if not exists public.admin_notifications (
  id bigint generated always as identity primary key,
  type text not null default 'booking_confirmed',
  user_id uuid references public.profiles(id) on delete set null,
  game_id bigint references public.games(id) on delete set null,
  read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists admin_notifications_created_at_idx
  on public.admin_notifications (created_at desc);

alter table public.admin_notifications enable row level security;

-- Admins only — this surfaces other users' booking activity, which no
-- regular user should be able to read.
create policy "Admins can view notifications"
  on public.admin_notifications for select
  using (
    exists (
      select 1 from public.profiles
      where id = auth.uid() and (is_admin or is_super_admin)
    )
  );

create policy "Admins can mark notifications read"
  on public.admin_notifications for update
  using (
    exists (
      select 1 from public.profiles
      where id = auth.uid() and (is_admin or is_super_admin)
    )
  );

-- No insert/delete policy for authenticated users: only the service-role
-- webhook writes these, which bypasses RLS entirely.
