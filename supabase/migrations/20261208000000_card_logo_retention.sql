-- 171 — the printed cards' logo / background is deleted with the event's photos.
--
-- The host can now put a logo or a background image on the name and table
-- cards (payload cardDesign.logo). It is uploaded to the same `event-site`
-- bucket, under the same `<eventId>/` folder, as the event site's photos, so
-- the storage policies already cover it. What did not know about it is the
-- nightly retention: photo_purge_due listed only the cover, the gallery and
-- the invitation photos, so a logo would have outlived its event forever and
-- never been counted in the host's "photos are deleted in N days" notice.
--
-- Both functions are their latest bodies (photo_purge_due from
-- 20260930000100_purge_bad_dates.sql, photo_purge_finalize from
-- 20260817000000_photo_retention.sql) with one addition each. The client-side
-- list (src/utils/photoRetention.js eventPhotoUrls) gained the same line.
-- Until this runs, a logo is simply kept; nothing breaks.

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
    -- 171: the printed cards' logo / background image. Same bucket, same
    -- `<eventId>/` folder; without this line it outlives the event forever.
    select e.payload->'cardDesign'->>'logo'
  ) u
  where
    -- Through safe_iso_date, which answers NULL for anything that is not a real
    -- calendar day. The regex this replaces checked the SHAPE only: '2026-02-30'
    -- passed it, then the cast raised and aborted the whole scan — so any
    -- signed-in user could switch retention off for every account by saving
    -- their own event with that date (30.9 review, סב43). And Postgres does not
    -- promise to evaluate an AND left to right, so a guard in front of a cast
    -- is not a guard. A NULL here means "never due", as the old rule meant for
    -- an event with no date.
    public.safe_iso_date(e.date) <= (public.photo_retention_today() - public.photo_retention_days())
    -- `<=`, NOT `<`: on day 30 the host's banner reads "התמונות נמחקות היום"
    -- (see 20260817000000). A postponement the host asked for outranks it.
    and coalesce(public.safe_iso_date(e.payload->'eventSite'->>'photosKeepUntil'), '-infinity'::date)
        <= public.photo_retention_today()
    -- Only real objects. A legacy base64 photo has nothing behind it to remove,
    -- and an event holding only those must not be reported as having work — it
    -- would be finalized, cleared, and the host would lose photos that were
    -- costing nothing.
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
       -- Cleared too: a postponement that has already lapsed would otherwise
       -- sit in the payload forever, and a host who postponed once would see
       -- a stale "kept until" date on an event whose photos are long gone.
       || jsonb_build_object('photosKeepUntil', null)
       || jsonb_build_object('photosPurgedAt',
            to_jsonb(to_char(now() at time zone 'Asia/Jerusalem', 'YYYY-MM-DD')));

  if ann is not null then
    select jsonb_object_agg(k, v || jsonb_build_object('photo', null))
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
        -- THE PAYLOAD'S OWN updatedAt, not just the column.
        --
        -- mapCloudEventToLocalEvent reads `updatedAt` out of the PAYLOAD, and
        -- mergeCloudWithLocal gives the whole `eventSite` object to whichever
        -- side's updatedAt is newer. Bumping only the column — which is what
        -- every other definer function in this schema does, correctly, because
        -- they all touch collections that are merged row-by-row — would leave
        -- any host with an older local copy winning the merge and pushing the
        -- deleted URLs straight back into the cloud. The photos would be gone
        -- and the event would point at them forever.
        || jsonb_build_object('updatedAt', (extract(epoch from now()) * 1000)::bigint),
      -- Bump the version so an open tab's next optimistic push conflicts and
      -- re-pulls instead of silently overwriting the purge.
      version    = coalesce(e.version, 1) + 1,
      updated_at = now()
  where e.id = ev_id;
end;
$$;

revoke all on function public.photo_purge_due(integer)   from public, anon, authenticated;
revoke all on function public.photo_purge_finalize(uuid) from public, anon, authenticated;
grant execute on function public.photo_purge_due(integer)   to service_role;
grant execute on function public.photo_purge_finalize(uuid) to service_role;
