-- 151 — the event-site bucket takes a PDF, up to 10MB.
--
-- The host can upload a ready-made invitation / save-the-date (Canva and the
-- like) as an image or a PDF (owner 12.12: "גם וגם"). It goes to the same
-- `event-site` bucket and `<eventId>/` folder as the site's photos, so the
-- folder policies (20260816010000, 20260930000000) already cover writing,
-- deleting and the 300-file ceiling, and deleting the event already takes it
-- (src/utils/eventFiles.js lists the whole folder).
--
-- The bucket accepted images only, 5MB each (20260816000000), so a PDF was
-- refused by type. Canva's standard PDF of one page is well under 5MB; its
-- print PDF of the same page runs larger, so the per-object limit goes to
-- 10MB. The client still re-encodes every IMAGE before upload (~0.3MB), so
-- nothing changes for photos; what does change is the worst case an abusive
-- account can store in one event folder: 300 x 10MB instead of 300 x 5MB.
--
-- Until this runs, a PDF upload is refused and the host is told so under the
-- button; an image upload works. Idempotent.

update storage.buckets
   set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
       file_size_limit    = 10485760
 where id = 'event-site';
