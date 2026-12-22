-- ─────────────────────────────────────────────────────────────────────────────
-- 195.7a — an event's version history with restore, and a recycle bin for
-- deleted events (owner 22.12: "היסטוריית גרסאות לכל אירוע" + "סל מחזור").
--
-- WHY. Until now "something got deleted" had no answer: the cloud row held the
-- latest copy only, and deleting an event deleted it for good. The owner wants
-- to be able to help on the phone, and the customer to fix it alone.
--
-- WHAT
--
--   1. events.deleted_at / events.deleted_tokens — a DELETE by a customer
--      becomes a soft delete (a BEFORE DELETE trigger turns it into an update
--      and cancels the delete). The row, its RSVP answers, gifts, album rows,
--      family-table rows, its package and its files all stay; the guest links
--      stop working at once (the tokens are moved aside into deleted_tokens,
--      so every *_by_token function finds nothing — none of them had to be
--      touched). Every other DELETE — the account deletion cascade, the
--      service role, the purge below — is a real delete, as before.
--   2. RLS: the owner's select/update/delete policies on events see live rows
--      only. A soft-deleted event therefore vanishes from fetchCloudEvents,
--      exactly as a deleted one did, also for an older cached client; and the
--      caps trigger (which counts under the writer's RLS) no longer counts it.
--   3. The bin: my_deleted_events() / restore_deleted_event() /
--      forget_deleted_event() for the owner, admin_deleted_events() /
--      admin_restore_deleted_event() for the admin. 30 days, then the nightly
--      purge-event-photos run removes the files and the row
--      (event_bin_purge_due / event_bin_purge_finalize, service role), with
--      a SQL backstop at 37 days (event_history_sweep, pg_cron). At most 30
--      events or the account's byte ceiling in the bin; beyond that the
--      oldest go for good at the next delete.
--   4. event_versions — snapshots of the cloud row, written only by the
--      trigger and the definer functions here. Captured AFTER an update, as
--      the row was BEFORE it: at most once per 6 hours ('auto'), and whenever
--      the update removes many guests / tables / seats ('big_change', against
--      the previous row and against the last snapshot, so a list deleted one
--      row at a time is caught too), and when it removes ANY guest or table
--      30 minutes or more after the last copy ('deletion') — never twice
--      inside 2 minutes. Kept 30 days, at most 40 per event and 40 MB per
--      event.
--   5. restore_event_version() (owner) / admin_restore_event_version()
--      (admin_assert + admin_log): snapshot the current row first
--      ('before_restore' — so a restore is itself undoable), then write the
--      version's content back. The CURRENT guest links are kept (a link that
--      was replaced because it leaked must not come back). payload.restoredAt
--      is stamped: a device holding an older copy takes the cloud copy WHOLE
--      instead of merging (useEvents mergeCloudWithLocal), so the next
--      debounced save cannot undo the restore.
--
-- Idempotent — safe to run more than once. Verified by qa/eventHistorySql.mjs.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1. The bin's columns ─────────────────────────────────────────────────────
alter table public.events add column if not exists deleted_at timestamptz;
alter table public.events add column if not exists deleted_tokens jsonb;
create index if not exists events_deleted_at on public.events (user_id, deleted_at) where deleted_at is not null;

-- A customer never writes either column: the soft delete and the restore do,
-- as the table's owner. (A row inserted already "deleted" would sit outside
-- every ceiling.)
create or replace function public.events_guard_bin_columns()
returns trigger language plpgsql volatile set search_path = public, pg_temp as $$
begin
  if current_user = 'authenticated' then
    if tg_op = 'INSERT' then
      new.deleted_at := null;
      new.deleted_tokens := null;
    else
      new.deleted_at := old.deleted_at;
      new.deleted_tokens := old.deleted_tokens;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.events_guard_bin_columns() from public, anon, authenticated;
drop trigger if exists trg_events_guard_bin_columns on public.events;
create trigger trg_events_guard_bin_columns
  before insert or update on public.events
  for each row execute function public.events_guard_bin_columns();

-- ── 2. The owner sees live rows only ─────────────────────────────────────────
alter policy "events: users read own" on public.events
  using (user_id = (select auth.uid()) and deleted_at is null);
alter policy "events: users update own" on public.events
  using (user_id = (select auth.uid()) and deleted_at is null)
  with check (user_id = (select auth.uid()));
alter policy "events: users delete own" on public.events
  using (user_id = (select auth.uid()) and deleted_at is null);

-- ── 3. Soft delete ───────────────────────────────────────────────────────────
-- The update itself, as the owner of the table. Granted to authenticated
-- because the trigger below runs as the deleting customer; it checks the
-- caller owns the row, so calling it directly is no more than a DELETE.
create or replace function public.event_soft_delete_apply(p_event uuid)
returns boolean language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid();
  c   record;
begin
  if uid is null or p_event is null then return false; end if;
  update public.events e
     set deleted_at = now(),
         deleted_tokens = jsonb_strip_nulls(jsonb_build_object(
           'rsvp', e.rsvp_token, 'invite', e.invite_token, 'gift', e.gift_token,
           'hostess', e.hostess_token, 'collab', e.collab_token, 'album', e.payload -> 'albumToken')),
         rsvp_token = null, invite_token = null, gift_token = null, hostess_token = null, collab_token = null,
         payload = e.payload - 'albumToken'
   where e.id = p_event and e.user_id = uid and e.deleted_at is null;
  if not found then return false; end if;

  -- The bin's own ceiling: the newest 30, within the account's byte ceiling.
  -- The oldest beyond it are NOT deleted here: their files would stay in
  -- storage with nothing pointing at them, and the owner can no longer remove
  -- them (195 review #3). They are made due for tonight's purge instead —
  -- files first, then the row — exactly as "למחוק לצמיתות" does. Rows already
  -- due are left out of the count.
  select * into c from public.usage_caps();
  update public.events d set deleted_at = now() - interval '30 days 1 minute'
   where d.id in (
     select x.id from (
       select e.id,
              row_number() over (order by e.deleted_at desc, e.id) as rn,
              sum(pg_column_size(e.payload)) over (order by e.deleted_at desc, e.id) as cum
         from public.events e
        where e.user_id = uid and e.deleted_at is not null
          and e.deleted_at > now() - interval '30 days') x
      where x.rn > 30 or (x.rn > 1 and x.cum > c.max_user_bytes));
  return true;
end $$;
revoke all on function public.event_soft_delete_apply(uuid) from public, anon;
grant execute on function public.event_soft_delete_apply(uuid) to authenticated;

-- SECURITY INVOKER on purpose (as events_enforce_caps): `current_user` is the
-- deleter. Only a customer's own DELETE (PostgREST, role authenticated) is
-- turned into a soft delete. A cascade from the account's deletion, the
-- service role, a definer function and the purge below all delete for real.
-- Named so it sorts before trg_*: it cancels the delete before anything else
-- reacts to it (ai_usage_forget_event is AFTER DELETE and so never fires).
create or replace function public.events_soft_delete()
returns trigger language plpgsql volatile set search_path = public, pg_temp as $$
begin
  if current_user <> 'authenticated'
     or coalesce(current_setting('app.event_hard_delete', true), '') = 'on' then
    return old;
  end if;
  perform public.event_soft_delete_apply(old.id);
  return null;
end $$;
revoke all on function public.events_soft_delete() from public, anon, authenticated;
drop trigger if exists events_soft_delete on public.events;
create trigger events_soft_delete
  before delete on public.events
  for each row execute function public.events_soft_delete();

-- Back from the bin: the links come back with it.
create or replace function public.event_undelete(p_event uuid)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  update public.events e
     set deleted_at = null,
         rsvp_token    = coalesce(e.deleted_tokens ->> 'rsvp',    e.rsvp_token),
         invite_token  = coalesce(e.deleted_tokens ->> 'invite',  e.invite_token),
         gift_token    = coalesce(e.deleted_tokens ->> 'gift',    e.gift_token),
         hostess_token = coalesce(e.deleted_tokens ->> 'hostess', e.hostess_token),
         collab_token  = coalesce(e.deleted_tokens ->> 'collab',  e.collab_token),
         payload = case when e.deleted_tokens ? 'album'
                        then e.payload || jsonb_build_object('albumToken', e.deleted_tokens -> 'album')
                        else e.payload end,
         deleted_tokens = null,
         updated_at = now()
   where e.id = p_event and e.deleted_at is not null;
end $$;
revoke all on function public.event_undelete(uuid) from public, anon, authenticated;

-- The bin as the owner sees it (RLS hides these rows from a plain select).
create or replace function public.my_deleted_events()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.id, 'local_id', e.payload ->> 'localId', 'name', e.name, 'type', e.type, 'date', e.date,
           'guest_count', e.guest_count, 'table_count', e.table_count,
           'deleted_at', e.deleted_at, 'purge_at', e.deleted_at + interval '30 days')
         order by e.deleted_at desc), '[]'::jsonb)
    from public.events e
   where e.user_id = auth.uid() and e.deleted_at is not null
     and e.deleted_at > now() - interval '30 days';
$$;
revoke all on function public.my_deleted_events() from public, anon;
grant execute on function public.my_deleted_events() to authenticated;

-- Internal: the account's ceilings, before an event comes back.
create or replace function public.event_undelete_room(p_user uuid, p_event uuid)
returns void language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  c      record;
  n      integer;
  stored bigint;
  mine   bigint;
begin
  select * into c from public.usage_caps();
  select count(*), coalesce(sum(pg_column_size(e.payload)), 0) into n, stored
    from public.events e where e.user_id = p_user and e.deleted_at is null;
  if n >= c.max_events then
    raise exception 'event_quota:count — at most % events per account', c.max_events
      using hint = format('הגעתם למספר האירועים המרבי בחשבון (%s).', c.max_events);
  end if;
  select coalesce(pg_column_size(e.payload), 0) into mine from public.events e where e.id = p_event;
  if stored + mine > c.max_user_bytes then
    raise exception 'event_quota:total — the account holds % bytes, the ceiling is %', stored + mine, c.max_user_bytes
      using hint = 'נגמר מקום האחסון בענן בחשבון.';
  end if;
end $$;
revoke all on function public.event_undelete_room(uuid, uuid) from public, anon, authenticated;

create or replace function public.restore_deleted_event(p_event uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid();
  e   public.events%rowtype;
begin
  if uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into e from public.events
   where id = p_event and user_id = uid and deleted_at is not null
     and deleted_at > now() - interval '30 days'
   for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  perform public.event_undelete_room(uid, e.id);
  perform public.event_undelete(e.id);
  return jsonb_build_object('event_id', e.id, 'local_id', e.payload ->> 'localId');
end $$;
revoke all on function public.restore_deleted_event(uuid) from public, anon;
grant execute on function public.restore_deleted_event(uuid) to authenticated;

-- "למחוק לצמיתות" from the bin: due for tonight's purge, which removes the
-- files first and then the row (the owner can no longer reach the files of a
-- binned event — the storage policies see live events only).
create or replace function public.forget_deleted_event(p_event uuid)
returns boolean language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  update public.events e set deleted_at = now() - interval '30 days 1 minute'
   where e.id = p_event and e.user_id = auth.uid() and e.deleted_at is not null
     and e.deleted_at > now() - interval '30 days';
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  return true;
end $$;
revoke all on function public.forget_deleted_event(uuid) from public, anon;
grant execute on function public.forget_deleted_event(uuid) to authenticated;

-- ── 4. Versions ──────────────────────────────────────────────────────────────
create table if not exists public.event_versions (
  id            bigint generated always as identity primary key,
  event_id      uuid not null references public.events(id) on delete cascade,
  user_id       uuid not null,
  created_at    timestamptz not null default now(),
  reason        text not null check (reason in ('auto', 'deletion', 'big_change', 'before_restore')),
  actor         text not null default 'system' check (actor in ('system', 'owner', 'admin')),
  event_version integer,
  name          text,
  type          text,
  date          text,
  venue         text,
  guest_count   integer not null default 0,   -- seats, as events.guest_count
  guest_rows    integer not null default 0,   -- rows of the list (a family is one)
  table_count   integer not null default 0,
  seated_rows   integer not null default 0,
  seated_pct    numeric,
  size          integer not null default 0,   -- bytes of the payload as text
  -- The counts of the row that REPLACED this one: what the next edits are
  -- measured against, so a list deleted one row at a time is caught, and a
  -- big change is not counted twice.
  ref_guest_rows  integer,
  ref_table_rows  integer,
  ref_seated_rows integer,
  payload       jsonb not null
);
create index if not exists event_versions_event on public.event_versions (event_id, created_at desc, id desc);

alter table public.event_versions enable row level security;
revoke all on table public.event_versions from public, anon, authenticated;
grant select on table public.event_versions to authenticated;
grant select, delete on table public.event_versions to service_role;

-- Through the EVENT's owner (not the user_id stamped on the version): an
-- event moved to another account takes its history along, and the previous
-- account reads nothing. The subquery is under events' own RLS, so a binned
-- event's versions are hidden until it comes back.
drop policy if exists event_versions_owner_select on public.event_versions;
create policy event_versions_owner_select on public.event_versions
  for select to authenticated
  using (exists (select 1 from public.events e
                  where e.id = event_versions.event_id and e.user_id = (select auth.uid())));

create or replace function public.event_payload_counts(p jsonb, out guest_rows integer, out table_rows integer, out seated_rows integer)
language sql immutable set search_path = public, pg_temp as $$
  select case when jsonb_typeof(p -> 'guests') = 'array' then jsonb_array_length(p -> 'guests') else 0 end,
         case when jsonb_typeof(p -> 'tables') = 'array' then jsonb_array_length(p -> 'tables') else 0 end,
         case when jsonb_typeof(p -> 'seating') = 'object'
              then (select count(*)::integer from jsonb_object_keys(p -> 'seating')) else 0 end;
$$;
revoke all on function public.event_payload_counts(jsonb) from public, anon, authenticated;

-- "A lot fewer": at least `min_abs` gone AND at least `min_frac` of what was there.
create or replace function public.event_shrank(was integer, now_ integer, min_abs integer, min_frac numeric)
returns boolean language sql immutable set search_path = public, pg_temp as $$
  select coalesce(was, 0) - coalesce(now_, 0) >= min_abs
     and coalesce(was, 0) - coalesce(now_, 0) >= coalesce(was, 0) * min_frac;
$$;
revoke all on function public.event_shrank(integer, integer, integer, numeric) from public, anon, authenticated;

-- One snapshot of a row, then the event's retention. Internal.
create or replace function public.event_version_capture(p_row public.events, p_reason text, p_actor text, p_next jsonb)
returns bigint language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  k     record;
  r     record;
  v_id  bigint;
  v_max bigint;
begin
  select * into k from public.event_payload_counts(p_row.payload);
  select * into r from public.event_payload_counts(coalesce(p_next, p_row.payload));
  insert into public.event_versions (event_id, user_id, reason, actor, event_version, name, type, date, venue,
                                     guest_count, guest_rows, table_count, seated_rows, seated_pct, size,
                                     ref_guest_rows, ref_table_rows, ref_seated_rows, payload)
  values (p_row.id, p_row.user_id, p_reason, coalesce(p_actor, 'system'), p_row.version, p_row.name, p_row.type,
          p_row.date, p_row.venue, coalesce(p_row.guest_count, 0), k.guest_rows, k.table_rows, k.seated_rows,
          p_row.seated_pct, octet_length(p_row.payload::text), r.guest_rows, r.table_rows, r.seated_rows, p_row.payload)
  returning id into v_id;

  -- 30 days, the newest 40, 40 MB — the one just written always stays.
  delete from public.event_versions v
   where v.event_id = p_row.id and v.id <> v_id
     and (v.created_at < now() - interval '30 days'
          or v.id in (select x.id from (
                        select w.id,
                               row_number() over (order by w.created_at desc, w.id desc) as rn,
                               sum(w.size) over (order by w.created_at desc, w.id desc) as cum
                          from public.event_versions w where w.event_id = p_row.id) x
                       where x.rn > 40 or x.cum > 40000000));

  -- And the ACCOUNT's ceiling (195 review #5): events_enforce_caps holds an
  -- account to max_user_payload_bytes over events.payload, and the history
  -- sat outside it — 40 MB per event, times every event. All the versions of
  -- every event the owner holds share that same ceiling; beyond it the
  -- account's oldest versions go first, whichever event they belong to.
  -- Measured as `size` (the text, larger than the stored size): it errs
  -- toward keeping less, never more. The one just written always stays.
  select u.max_user_bytes into v_max from public.usage_caps() u;
  delete from public.event_versions v
   where v.id in (select x.id from (
                    select w.id,
                           sum(w.size) over (order by (w.id = v_id) desc, w.created_at desc, w.id desc) as cum
                      from public.event_versions w
                      join public.events e on e.id = w.event_id
                     where e.user_id = p_row.user_id) x
                   where x.cum > v_max and x.id <> v_id);
  return v_id;
end $$;
revoke all on function public.event_version_capture(public.events, text, text, jsonb) from public, anon, authenticated;

create or replace function public.events_capture_version()
returns trigger language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  last record;
  o    record;
  n    record;
  big  boolean;
begin
  -- Into or out of the bin, and the restore (it snapshots itself), are not edits.
  if new.deleted_at is distinct from old.deleted_at or new.deleted_at is not null then return null; end if;
  if coalesce(current_setting('app.event_restore', true), '') = 'on' then return null; end if;
  if new.payload = old.payload and new.name is not distinct from old.name and new.type is not distinct from old.type
     and new.date is not distinct from old.date and new.venue is not distinct from old.venue then
    return null;
  end if;

  select v.created_at,
         coalesce(v.ref_guest_rows, v.guest_rows) as guest_rows,
         coalesce(v.ref_table_rows, v.table_count) as table_rows,
         coalesce(v.ref_seated_rows, v.seated_rows) as seated_rows into last
    from public.event_versions v where v.event_id = old.id
   order by v.created_at desc, v.id desc limit 1;
  if found and last.created_at > now() - interval '2 minutes' then return null; end if;

  select * into o from public.event_payload_counts(old.payload);
  select * into n from public.event_payload_counts(new.payload);
  big := public.event_shrank(o.guest_rows, n.guest_rows, 5, 0.1)
      or public.event_shrank(o.table_rows, n.table_rows, 3, 0.1)
      or public.event_shrank(o.seated_rows, n.seated_rows, 10, 0.2)
      or (last.created_at is not null and (
            public.event_shrank(last.guest_rows, n.guest_rows, 5, 0.1)
         or public.event_shrank(last.table_rows, n.table_rows, 3, 0.1)
         or public.event_shrank(last.seated_rows, n.seated_rows, 10, 0.2)));

  if big then
    perform public.event_version_capture(old, 'big_change', 'system', new.payload);
  elsif (n.guest_rows < o.guest_rows or n.table_rows < o.table_rows)
        and (last.created_at is null or last.created_at < now() - interval '30 minutes') then
    -- Any guest or table removed, half an hour or more after the last copy:
    -- "אורח שנמחק — אפשר להחזיר מגרסה קודמת" has to be true for one guest too.
    perform public.event_version_capture(old, 'deletion', 'system', new.payload);
  elsif (last.created_at is null or last.created_at < now() - interval '6 hours')
        and (o.guest_rows > 0 or o.table_rows > 0) then
    -- An empty event is not worth a version.
    perform public.event_version_capture(old, 'auto', 'system', new.payload);
  end if;
  return null;
end $$;
revoke all on function public.events_capture_version() from public, anon, authenticated;
drop trigger if exists trg_events_capture_version on public.events;
create trigger trg_events_capture_version
  after update on public.events
  for each row execute function public.events_capture_version();

-- ── 5. Restore ───────────────────────────────────────────────────────────────
-- The tombstones a restored copy carries (useEvents' deletedRows): no row the
-- version holds stays tombstoned, and every row the current copy holds that
-- the version does not is tombstoned now — so a merge with any copy of the
-- event drops it instead of bringing it back.
create or replace function public.event_tombstones_after_restore(p_restored jsonb, p_current jsonb, p_now_ms bigint)
returns jsonb language plpgsql immutable set search_path = public, pg_temp as $$
declare
  k      text;
  v_ids  text[];
  c_ids  text[];
  merged jsonb;
  bucket jsonb;
  outp   jsonb := '{}'::jsonb;
begin
  foreach k in array array['guests', 'tables', 'constraints', 'tasks', 'vendors'] loop
    v_ids := array(select r ->> 'id' from jsonb_array_elements(
                     case when jsonb_typeof(p_restored -> k) = 'array' then p_restored -> k else '[]'::jsonb end) r
                    where r ->> 'id' is not null);
    c_ids := array(select r ->> 'id' from jsonb_array_elements(
                     case when jsonb_typeof(p_current -> k) = 'array' then p_current -> k else '[]'::jsonb end) r
                    where r ->> 'id' is not null);
    merged := (case when jsonb_typeof(p_restored -> 'deletedRows' -> k) = 'object' then p_restored -> 'deletedRows' -> k else '{}'::jsonb end)
           || (case when jsonb_typeof(p_current -> 'deletedRows' -> k) = 'object' then p_current -> 'deletedRows' -> k else '{}'::jsonb end);
    select coalesce(jsonb_object_agg(x.key, x.value), '{}'::jsonb) into bucket from (
      select m.key, m.value from jsonb_each(merged) m where not (m.key = any(v_ids))
      union all
      select distinct cid, to_jsonb(p_now_ms) from unnest(c_ids) cid
       where not (cid = any(v_ids)) and not (merged ? cid)
    ) x;
    if bucket <> '{}'::jsonb then outp := outp || jsonb_build_object(k, bucket); end if;
  end loop;
  return outp;
end $$;
revoke all on function public.event_tombstones_after_restore(jsonb, jsonb, bigint) from public, anon, authenticated;

-- Internal: write version `p_version` back over its event.
create or replace function public.event_apply_version(p_version bigint, p_actor text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v      public.event_versions%rowtype;
  e      public.events%rowtype;
  now_ms bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  new_v  integer;
begin
  select * into v from public.event_versions where id = p_version;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  select * into e from public.events where id = v.event_id for update;
  if not found or e.deleted_at is not null then raise exception 'not found' using errcode = 'P0002'; end if;

  perform public.event_version_capture(e, 'before_restore', p_actor, v.payload);

  perform set_config('app.event_restore', 'on', true);
  update public.events
     set name = coalesce(v.name, e.name), type = coalesce(v.type, e.type), date = v.date, venue = v.venue,
         guest_count = v.guest_count, table_count = v.table_count, seated_pct = coalesce(v.seated_pct, 0),
         updated_at = now(),
         -- The links as they are NOW, never as they were: one replaced because
         -- it leaked must not come back with an old copy.
         payload = (v.payload - 'tokens' - 'albumToken' - 'tokensRotatedAt' - 'tokenRotations' - 'localId')
                   || jsonb_strip_nulls(jsonb_build_object(
                        'localId',         coalesce(e.payload -> 'localId', v.payload -> 'localId'),
                        'tokens',          e.payload -> 'tokens',
                        'albumToken',      e.payload -> 'albumToken',
                        'tokensRotatedAt', e.payload -> 'tokensRotatedAt',
                        'tokenRotations',  e.payload -> 'tokenRotations'))
                   || jsonb_build_object(
                        'deletedRows', public.event_tombstones_after_restore(v.payload, e.payload, now_ms),
                        'restoredAt',  now_ms,
                        'updatedAt',   now_ms,
                        'version',     e.version + 1)
   where id = e.id
   returning version into new_v;
  perform set_config('app.event_restore', 'off', true);

  return jsonb_build_object('event_id', e.id, 'version', new_v, 'restored_from', v.created_at, 'restored_at', now_ms);
end $$;
revoke all on function public.event_apply_version(bigint, text) from public, anon, authenticated;

create or replace function public.restore_event_version(p_version bigint)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not exists (select 1 from public.event_versions v join public.events e on e.id = v.event_id
                  where v.id = p_version and e.user_id = auth.uid() and e.deleted_at is null) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  return public.event_apply_version(p_version, 'owner');
end $$;
revoke all on function public.restore_event_version(bigint) from public, anon;
grant execute on function public.restore_event_version(bigint) to authenticated;

-- ── 6. The admin panel ───────────────────────────────────────────────────────
-- Metadata only (no payload, no guest names): reading it is not logged.
create or replace function public.admin_event_versions(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  e public.events%rowtype;
begin
  perform public.admin_assert('read');
  select * into e from public.events where id = p_event;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  return jsonb_build_object(
    'event_id', e.id, 'deleted_at', e.deleted_at,
    'purge_at', case when e.deleted_at is not null then e.deleted_at + interval '30 days' end,
    'versions', coalesce((select jsonb_agg(jsonb_build_object(
        'id', v.id, 'created_at', v.created_at, 'reason', v.reason, 'actor', v.actor,
        'guest_count', v.guest_count, 'guest_rows', v.guest_rows, 'table_count', v.table_count,
        'seated_rows', v.seated_rows, 'size', v.size) order by v.created_at desc, v.id desc)
      from public.event_versions v where v.event_id = e.id), '[]'::jsonb));
end $$;
revoke all on function public.admin_event_versions(uuid) from public, anon;
grant execute on function public.admin_event_versions(uuid) to authenticated;

create or replace function public.admin_restore_event_version(p_version bigint, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_event uuid;
  v_at    timestamptz;
  res     jsonb;
  v_audit bigint;
begin
  perform public.admin_assert('write');
  select v.event_id, v.created_at into v_event, v_at from public.event_versions v where v.id = p_version;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  res := public.event_apply_version(p_version, 'admin');
  v_audit := public.admin_log('event.restore_version', 'event', v_event::text,
                              jsonb_build_object('version_id', p_version, 'version_at', v_at), res, p_note);
  return res || jsonb_build_object('audit_id', v_audit);
end $$;
revoke all on function public.admin_restore_event_version(bigint, text) from public, anon;
grant execute on function public.admin_restore_event_version(bigint, text) to authenticated;

create or replace function public.admin_deleted_events(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.admin_assert('read');
  return coalesce((select jsonb_agg(jsonb_build_object(
           'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date,
           'guest_count', e.guest_count, 'table_count', e.table_count,
           'deleted_at', e.deleted_at, 'purge_at', e.deleted_at + interval '30 days',
           'restorable', e.deleted_at > now() - interval '30 days')
         order by e.deleted_at desc)
    from public.events e where e.user_id = p_user and e.deleted_at is not null), '[]'::jsonb);
end $$;
revoke all on function public.admin_deleted_events(uuid) from public, anon;
grant execute on function public.admin_deleted_events(uuid) to authenticated;

-- The admin is not held to the account's ceilings (as in events_enforce_caps).
create or replace function public.admin_restore_deleted_event(p_event uuid, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  e       public.events%rowtype;
  v_audit bigint;
begin
  perform public.admin_assert('write');
  select * into e from public.events where id = p_event and deleted_at is not null
     and deleted_at > now() - interval '30 days' for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  perform public.event_undelete(e.id);
  v_audit := public.admin_log('event.undelete', 'event', e.id::text,
                              jsonb_build_object('deleted_at', e.deleted_at), null, p_note);
  return jsonb_build_object('event_id', e.id, 'audit_id', v_audit);
end $$;
revoke all on function public.admin_restore_deleted_event(uuid, text) from public, anon;
grant execute on function public.admin_restore_deleted_event(uuid, text) to authenticated;

-- ── 7. The purge ─────────────────────────────────────────────────────────────
-- purge-event-photos (service role) removes a due event's files, then calls
-- finalize. Files first, as with the photo retention: the reverse order would
-- leave files nothing points at.
--
-- Every row handed out is stamped here; finalize deletes the row (and the
-- stamp, by the cascade). A row whose purge keeps failing therefore goes to
-- the back of the queue instead of filling every night's batch and starving
-- the rest (195 review #8). `tries` is for the person looking into it.
create table if not exists public.event_bin_purge_tries (
  event_id uuid primary key references public.events(id) on delete cascade,
  tries    integer not null default 1,
  tried_at timestamptz not null default now()
);
alter table public.event_bin_purge_tries enable row level security;
revoke all on table public.event_bin_purge_tries from public, anon, authenticated;

create or replace function public.event_bin_purge_due(batch_limit integer default 100)
returns table (event_id uuid, objects jsonb)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  ids uuid[];
begin
  ids := array(select e.id from public.events e
                 left join public.event_bin_purge_tries t on t.event_id = e.id
                where e.deleted_at is not null and e.deleted_at <= now() - interval '30 days'
                order by t.tried_at asc nulls first, e.deleted_at, e.id
                limit greatest(coalesce(batch_limit, 100), 1));
  insert into public.event_bin_purge_tries as t (event_id, tries, tried_at)
    select i, 1, now() from unnest(ids) i
  on conflict (event_id) do update set tries = t.tries + 1, tried_at = now();
  if to_regclass('storage.objects') is null then
    return query select u.i, '[]'::jsonb from unnest(ids) with ordinality u(i, n) order by u.n;
    return;
  end if;
  return query execute $q$
    select u.i,
           coalesce((select jsonb_agg(jsonb_build_object('bucket', o.bucket_id, 'name', o.name) order by o.bucket_id, o.name)
                       from storage.objects o
                      where o.bucket_id in ('event-site', 'event-album', 'vendor-files')
                        and (storage.foldername(o.name))[1] = u.i::text), '[]'::jsonb)
      from unnest($1) with ordinality u(i, n)
     order by u.n$q$ using ids;
end $$;
revoke all on function public.event_bin_purge_due(integer) from public, anon, authenticated;
grant execute on function public.event_bin_purge_due(integer) to service_role;

create or replace function public.event_bin_purge_finalize(ev_id uuid)
returns boolean language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  n integer;
begin
  perform set_config('app.event_hard_delete', 'on', true);
  delete from public.events e
   where e.id = ev_id and e.deleted_at is not null and e.deleted_at <= now() - interval '30 days';
  get diagnostics n = row_count;
  perform set_config('app.event_hard_delete', 'off', true);
  return n > 0;
end $$;
revoke all on function public.event_bin_purge_finalize(uuid) from public, anon, authenticated;
grant execute on function public.event_bin_purge_finalize(uuid) to service_role;

-- Nightly: versions past 30 days (an event nobody edits never reaches the
-- trigger's own pruning), and — a backstop for a purge run that is not
-- scheduled or keeps failing — rows a week past their date. That is the ONE
-- place a binned row goes before its files (the bin's own ceiling makes rows
-- due instead, 195 review #3): it runs only when the purge did not, for a
-- week. So it says so — a warning in the database log and a heartbeat row
-- ('event_history_sweep', ok = false, with the event ids) — and the files
-- then show up in the admin's "קבצים שלא שייכים לאף אירוע".
create or replace function public.event_history_sweep()
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  nv  integer;
  ne  integer;
  ids jsonb;
begin
  delete from public.event_versions where created_at < now() - interval '30 days';
  get diagnostics nv = row_count;
  perform set_config('app.event_hard_delete', 'on', true);
  with gone as (
    delete from public.events where deleted_at is not null and deleted_at < now() - interval '37 days'
    returning id)
  select coalesce(jsonb_agg(id), '[]'::jsonb) into ids from gone;
  perform set_config('app.event_hard_delete', 'off', true);
  ne := jsonb_array_length(ids);
  if ne > 0 then
    raise warning 'event_history_sweep: % binned event(s) past 37 days deleted by the backstop — the nightly purge did not remove them; their files are orphaned: %', ne, ids;
  end if;
  insert into public.system_heartbeat (key, ok, at, detail)
  values ('event_history_sweep', ne = 0, now(), jsonb_build_object('versions', nv, 'events', ne, 'event_ids', ids))
  on conflict (key) do update set ok = excluded.ok, at = excluded.at, detail = excluded.detail;
  return jsonb_build_object('versions', nv, 'events', ne, 'event_ids', ids);
end $$;
revoke all on function public.event_history_sweep() from public, anon, authenticated;

do $$
begin
  if to_regnamespace('cron') is not null then
    -- cron.schedule with a job name replaces that job: re-running is harmless.
    perform cron.schedule('event-history-sweep', '17 3 * * *', 'select public.event_history_sweep()');
  else
    raise notice 'pg_cron is not installed: event_history_sweep is not scheduled';
  end if;
end $$;
