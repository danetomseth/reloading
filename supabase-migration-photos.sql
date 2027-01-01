-- ============================================================================
-- LRS Tracker — rifle photos.
-- Run ONCE in Supabase Dashboard → SQL Editor → New query → Run.
-- Safe to re-run. Needed before adding a rifle photo in the app.
-- ============================================================================

-- 1) Where each rifle's photo is stored (a path inside the bucket below)
alter table public.rifles add column if not exists photo text;

-- 2) A private bucket for the photos (JPEG only, 5 MB per file).
--    Each user's files sit in a folder named after their user id:
--    <user id>/<rifle id>-<time>.jpg and a small -thumb.jpg beside it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('rifle-photos', 'rifle-photos', false, 5242880, array['image/jpeg'])
  on conflict (id) do update
    set public = false, file_size_limit = 5242880, allowed_mime_types = array['image/jpeg'];

-- 3) Each user can see and change only their own folder
drop policy if exists "rifle photos: read own"   on storage.objects;
drop policy if exists "rifle photos: add own"    on storage.objects;
drop policy if exists "rifle photos: change own" on storage.objects;
drop policy if exists "rifle photos: delete own" on storage.objects;

create policy "rifle photos: read own" on storage.objects for select to authenticated
  using (bucket_id = 'rifle-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "rifle photos: add own" on storage.objects for insert to authenticated
  with check (bucket_id = 'rifle-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "rifle photos: change own" on storage.objects for update to authenticated
  using (bucket_id = 'rifle-photos' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'rifle-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "rifle photos: delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'rifle-photos' and (storage.foldername(name))[1] = auth.uid()::text);
