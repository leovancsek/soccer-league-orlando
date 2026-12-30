insert into storage.buckets (id, name, public)
values ('game-images', 'game-images', true)
on conflict (id) do nothing;

create policy "Game images are publicly readable"
  on storage.objects for select
  using (bucket_id = 'game-images');

create policy "Admins can upload game images"
  on storage.objects for insert
  with check (
    bucket_id = 'game-images'
    and exists (
      select 1 from public.profiles
      where id = auth.uid() and (is_admin or is_super_admin)
    )
  );

create policy "Admins can update game images"
  on storage.objects for update
  using (
    bucket_id = 'game-images'
    and exists (
      select 1 from public.profiles
      where id = auth.uid() and (is_admin or is_super_admin)
    )
  );

create policy "Admins can delete game images"
  on storage.objects for delete
  using (
    bucket_id = 'game-images'
    and exists (
      select 1 from public.profiles
      where id = auth.uid() and (is_admin or is_super_admin)
    )
  );
