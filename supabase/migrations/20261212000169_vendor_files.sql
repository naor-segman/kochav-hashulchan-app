-- ─────────────────────────────────────────────────────────────────────────────
-- 169 — a vendor's files (owner 12.12: "זה רק להעלות קובץ").
--
-- WHAT
--
-- The host attaches a quote, a contract or a menu — a PDF or a photo — to a
-- vendor. The bytes go here; the event's payload carries only a reference on
-- the vendor row (path, name, size, type, addedAt). See src/utils/vendorFiles.js.
--
-- WHY A NEW BUCKET, AND WHY PRIVATE
--
-- `event-site` and `event-album` are public-read: guests open those files by
-- URL without signing in. A contract with a price on it is the host's alone.
-- So this bucket is NOT public, there is no public URL, and every read goes
-- through a signed URL — which Storage issues only to a caller the SELECT
-- policy below lets see the object.
--
-- SHAPE
--
--   vendor-files  <events.id>/<vendorId>/<time>-<random>.<ext>
--
-- Same owner rule as event-site (20260816000000, 20260930000000): the FIRST
-- folder must be an event the caller owns. `storage.objects.name` is
-- QUALIFIED in every policy — unqualified, `name` binds to public.events.name
-- inside the subquery and the check is always false (20260816010000).
--
-- No UPDATE policy: the client never overwrites (upsert: false, a fresh name per
-- upload), so there is nothing to grant.
--
-- Deleting the event removes the folder from the client before the row goes
-- (src/utils/eventFiles.js) — after that the policies no longer let the owner
-- reach it. The nightly photo purge does not touch this bucket: a contract is
-- still needed after the party.
--
-- Idempotent — safe to run more than once.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. Bucket: private, 10MB per object (the client says so before uploading),
--    PDFs and images only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'vendor-files', 'vendor-files', false, 10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
)
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 2. A ceiling per event, like the event-site bucket's (20260930000000): one
--    signed-up account must not be able to fill storage. 200 files is ten per
--    vendor for twenty vendors; the app caps a vendor at 20.
create or replace function public.vendor_folder_has_room(folder text)
returns boolean language sql stable security definer set search_path = public as $$
  select (
    select count(*) from storage.objects o
     where o.bucket_id = 'vendor-files'
       and (storage.foldername(o.name))[1] = folder
  ) < 200;
$$;
revoke all on function public.vendor_folder_has_room(text) from public;
-- anon too: Supabase's default privileges grant anon EXECUTE on every new
-- function, which `from public` does not reach (20260930000000).
revoke all on function public.vendor_folder_has_room(text) from anon;
grant execute on function public.vendor_folder_has_room(text) to authenticated;

-- 3. Write: the owner, into <their event>/<vendor>/<file> — exactly two folders
--    deep, so nothing lands loose in the event's folder or deeper than the app
--    writes.
drop policy if exists vendor_files_insert on storage.objects;
create policy vendor_files_insert
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'vendor-files'
    and array_length(storage.foldername(storage.objects.name), 1) = 2
    and exists (
      select 1 from public.events e
      where e.user_id = auth.uid()
        and (storage.foldername(storage.objects.name))[1] = e.id::text
    )
    and public.vendor_folder_has_room((storage.foldername(storage.objects.name))[1])
  );

-- 4. Read (and therefore a signed URL, and listing for the event's delete):
--    the owner only. Nothing for anon — there is no guest-facing use.
drop policy if exists vendor_files_select on storage.objects;
create policy vendor_files_select
  on storage.objects for select to authenticated
  using (
    bucket_id = 'vendor-files'
    and exists (
      select 1 from public.events e
      where e.user_id = auth.uid()
        and (storage.foldername(storage.objects.name))[1] = e.id::text
    )
  );

-- 5. Delete: the owner — a file removed from a vendor, a deleted vendor, and
--    the whole folder when the event is deleted.
drop policy if exists vendor_files_delete on storage.objects;
create policy vendor_files_delete
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'vendor-files'
    and exists (
      select 1 from public.events e
      where e.user_id = auth.uid()
        and (storage.foldername(storage.objects.name))[1] = e.id::text
    )
  );
