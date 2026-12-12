-- 151 — a ready-made invitation is deleted with the event's photos.
--
-- The host's own invitation / save-the-date file (image or PDF) lives at
-- payload announcements.<kind>.ready = { kind, src, ... }, in the `event-site`
-- bucket under the event's folder (the bucket takes PDFs since
-- 20261212000000_event_site_pdf.sql). The nightly retention listed the cover,
-- the gallery, each announcement's photo and the cards' logo, so a ready file
-- would have outlived its event forever and never been counted in the host's
-- "photos are deleted in N days" notice.
--
-- Both functions are their latest bodies (20261208000000_card_logo_retention
-- .sql) with the ready file added; finalize also puts each page back to
-- "design", whose text and design were kept all along. The client-side list
-- (src/utils/photoRetention.js eventPhotoUrls) gained the same line. Until
-- this runs, a ready file is simply kept past the retention date.

create or replace function public.photo_purge_due(batch_limit integer default 200)
returns table (event_id uuid, urls text[])
language sql
security definer
set search_path = public, pg_temp
as $$
  select
    e.id,
    array_agg(u.url)
  from public.events e
  -- Every place an event can hold a photo, flattened. The invitation photo
  -- under `announcements` is the LARGEST object an event has (1400px, q0.82) —
  -- collecting the gallery but not this one would clear the payload, report
  -- the event purged, and strand the heaviest file with its only reference
  -- deleted.
  cross join lateral (
    select e.payload->'eventSite'->>'coverPhoto' as url
    union all
    select jsonb_array_elements_text(
      case when jsonb_typeof(e.payload->'eventSite'->'gallery') = 'array'
           then e.payload->'eventSite'->'gallery' else '[]'::jsonb end)
    union all
    select a.value->>'photo'
    from jsonb_each(
      case when jsonb_typeof(e.payload->'announcements') = 'object'
           then e.payload->'announcements' else '{}'::jsonb end) as a
    union all
    -- 151: the host's own ready-made invitation / save-the-date (image or
    -- PDF). Same bucket, same folder. `->` on a non-object answers NULL, which
    -- the filter below drops.
    select a.value->'ready'->>'src'
    from jsonb_each(
      case when jsonb_typeof(e.payload->'announcements') = 'object'
           then e.payload->'announcements' else '{}'::jsonb end) as a
    where jsonb_typeof(a.value) = 'object'
    union all
    -- 171: the printed cards' logo / background image. Same bucket, same
    -- `<eventId>/` folder; without this line it outlives the event forever.
    select e.payload->'cardDesign'->>'logo'
  ) u
  where
    -- Through safe_iso_date, which answers NULL for anything that is not a real
    -- calendar day (30.9 review, סב43). A NULL here means "never due".
    public.safe_iso_date(e.date) <= (public.photo_retention_today() - public.photo_retention_days())
    -- `<=`, NOT `<`: on day 30 the host's banner reads "התמונות נמחקות היום"
    -- (see 20260817000000). A postponement the host asked for outranks it.
    and coalesce(public.safe_iso_date(e.payload->'eventSite'->>'photosKeepUntil'), '-infinity'::date)
        <= public.photo_retention_today()
    -- Only real objects. A legacy base64 photo has nothing behind it to remove.
    and u.url is not null
    and u.url <> ''
    and u.url not like 'data:%'
  group by e.id
  limit batch_limit
$$;

create or replace function public.photo_purge_finalize(ev_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  site jsonb;
  ann  jsonb;
begin
  select
    case when jsonb_typeof(e.payload->'eventSite') = 'object'
         then e.payload->'eventSite' else '{}'::jsonb end,
    case when jsonb_typeof(e.payload->'announcements') = 'object'
         then e.payload->'announcements' else null end
  into site, ann
  from public.events e where e.id = ev_id;

  if not found then return; end if;

  site := site
       || jsonb_build_object('coverPhoto', null)
       || jsonb_build_object('gallery', '[]'::jsonb)
       || jsonb_build_object('photosKeepUntil', null)
       || jsonb_build_object('photosPurgedAt',
            to_jsonb(to_char(now() at time zone 'Asia/Jerusalem', 'YYYY-MM-DD')));

  if ann is not null then
    -- 151: the ready file goes with the photo, and the page goes back to the
    -- one designed in the app — its text and design were kept all along. A
    -- non-object entry is left as it was (`||` on a scalar would build an
    -- array out of it).
    select jsonb_object_agg(k, case when jsonb_typeof(v) = 'object'
                                    then v || jsonb_build_object('photo', null, 'ready', null, 'mode', 'design')
                                    else v end)
      into ann
      from jsonb_each(ann) as t(k, v);
  end if;

  update public.events e
  set payload = jsonb_set(
        case when ann is null then e.payload
             else jsonb_set(e.payload, '{announcements}', ann) end,
        '{eventSite}', site)
      -- 171: the cards' logo goes with the rest. Only when the design is an
      -- object — jsonb_set on a missing path would create a stub.
      #- case when jsonb_typeof(e.payload->'cardDesign') = 'object'
              then '{cardDesign,logo}'::text[] else '{__none__}'::text[] end
        -- THE PAYLOAD'S OWN updatedAt, not just the column — see
        -- 20260817000000: the client merges `announcements` and `eventSite`
        -- whole by the payload's updatedAt, so an older local copy would
        -- otherwise push the deleted URLs straight back.
        || jsonb_build_object('updatedAt', (extract(epoch from now()) * 1000)::bigint),
      version    = coalesce(e.version, 1) + 1,
      updated_at = now()
  where e.id = ev_id;
end;
$$;

revoke all on function public.photo_purge_due(integer)   from public, anon, authenticated;
revoke all on function public.photo_purge_finalize(uuid) from public, anon, authenticated;
grant execute on function public.photo_purge_due(integer)   to service_role;
grant execute on function public.photo_purge_finalize(uuid) to service_role;
