-- =============================================================================
-- Migration: 20261230100600_round3
-- WORKPLAN 195, round 3 — the owner's answers of 30.12 (evening).
-- Depends on 20261230100400_records_block (events_records_cap,
-- collab_guests_records_cap, event_records_refusal),
-- 20260930000100_purge_bad_dates (safe_iso_date).
--
-- 1. WALK-IN ON THE EVENT DAY (Q-walkin: "on the EVENT DAY the host may add
--    guests past the 100% records cap (door). Other days: block stays.")
--      a. event_day_open(date) — true from 00:00 of the event's date in
--         Asia/Jerusalem until 06:00 of the next day (events run past
--         midnight). Wall-clock arithmetic on the Israel time, never a fixed
--         number of milliseconds (bug class 2): the window is the same on the
--         nights the clocks move. The client's copy is
--         src/utils/packageRecords.js eventDayOpen — the same window, pinned
--         by src/utils/round3Sql.test.js.
--      b. events_records_cap — an UPDATE of an event whose date (the row being
--         saved, as the host's app sends it) is open today passes the records
--         cap. An INSERT does not: an event first saved on its own day is
--         held to its package, as the app holds an event that is not in the
--         cloud yet. The rows added count as records like any other
--         (event_records_count is unchanged), so the day after, the event is
--         simply over its number — every save that does not grow the list
--         still passes, as after a downgrade.
--      c. collab_guests_records_cap — on the event day a NEW family-table row
--         passes too (the event's stored date), so a row the host's app
--         pushes for a walk-in is never refused while the save of the list
--         was accepted.
--
-- Idempotent. Verified by qa/round3Sql.mjs (+ the 195 harnesses).
-- =============================================================================

-- ── 1a. The event day ───────────────────────────────────────────────────────
create or replace function public.event_day_open(p_date text, p_at timestamptz default now())
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(public.safe_iso_date(p_date) in (
           (p_at at time zone 'Asia/Jerusalem')::date,
           ((p_at at time zone 'Asia/Jerusalem') - interval '6 hours')::date), false);
$$;
revoke all on function public.event_day_open(text, timestamptz) from public, anon;
-- events_records_cap runs as the writer (authenticated): it calls this.
grant execute on function public.event_day_open(text, timestamptz) to authenticated, service_role;
comment on function public.event_day_open(text, timestamptz) is
  'The event day (195 round 3, owner 30.12): from 00:00 of the date in Asia/Jerusalem until 06:00 of the next day. The records cap does not block adding guests then. Mirror: src/utils/packageRecords.js eventDayOpen.';

-- ── 1b. The list's save ─────────────────────────────────────────────────────
-- 20261230100400's body, with the event day before the refusal.
create or replace function public.events_records_cap()
returns trigger language plpgsql volatile set search_path = public, pg_temp as $$
declare
  r jsonb;
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  -- The cheap way out first: the list did not change.
  if tg_op = 'UPDATE' and (new.payload -> 'guests') is not distinct from (old.payload -> 'guests') then
    return new;
  end if;
  -- The event day (round 3): guests who came to the door are added past the
  -- package. They still count — tomorrow the event is over its number.
  if tg_op = 'UPDATE' and public.event_day_open(new.date) then
    return new;
  end if;
  r := public.event_records_refusal(new.id, new.user_id, new.payload,
                                    case when tg_op = 'UPDATE' then old.payload else null end);
  if r is not null then
    raise exception 'event_quota:records — the list holds % records, the package %', r ->> 'used', r ->> 'allowance'
      using hint = 'הגעתם למספר הרשומות בחבילה. כדי להוסיף עוד — מגדילים את החבילה.';
  end if;
  return new;
end; $$;
revoke all on function public.events_records_cap() from public, anon, authenticated;

-- ── 1c. The family table ────────────────────────────────────────────────────
-- 20261230100400's body, with the event day after the admin's exemption.
create or replace function public.collab_guests_records_cap()
returns trigger language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_owner   uuid;
  v_payload jsonb;
  v_date    text;
  v_allow   integer;
  v_used    integer;
begin
  if exists (select 1 from public.collab_guests c where c.id = new.id) then return new; end if;
  select e.user_id, e.payload, e.date into v_owner, v_payload, v_date from public.events e where e.id = new.event_id;
  if not found then return new; end if;   -- the FK answers
  -- A guest already on the list (the owner's app pushing its own row) is not new.
  if new.id::text in (select x from public.payload_guest_ids(v_payload) x where x is not null) then return new; end if;
  if public.is_admin() then return new; end if;
  if public.event_day_open(v_date) then return new; end if;   -- round 3: the event day
  v_allow := public.event_record_allowance(new.event_id, v_owner);
  if v_allow is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('collab:records:' || new.event_id::text, 0));
  v_used := public.event_records_count(new.event_id, v_payload)
          + (select count(*)::int from public.collab_guests c
              where c.event_id = new.event_id
                and c.id::text not in (select x from public.payload_guest_ids(v_payload) x where x is not null));
  if v_used >= v_allow then
    raise exception 'records full — the event holds % records, the package %', v_used, v_allow
      using hint = 'הרשימה הגיעה למספר הרשומות בחבילה של האירוע.';
  end if;
  return new;
end; $$;
revoke all on function public.collab_guests_records_cap() from public, anon, authenticated;
