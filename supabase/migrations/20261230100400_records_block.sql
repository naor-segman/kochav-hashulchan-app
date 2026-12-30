-- =============================================================================
-- Migration: 20261230100400_records_block
-- WORKPLAN 195, the owner's decisions 24 / 25 / 27 / 27b / 27c / 28 (29–30.12).
-- Depends on 20261222100400_package_records (event_records, the overrides,
-- event_purchased_records, event_records_used), 20261222100410 (event_records
-- for the second manager), 20261222100300_event_comanager (event_managers,
-- i_manage_event), 20260724000000_collab_live_table (collab_guests).
--
-- 💬 27:  "חסימה ב-100% — חלה על כל החבילות, כולל החינמית… לא חוסמים את
--         המשתמש — רק הוספת רשומה חדשה… נאכף גם בשרת."
-- 💬 27b: "לא מגיע נספר תמיד. רשומה שנמחקה לפני שנשלחה לה הודעה — לא נספרת;
--         אחרי הודעה — נשארת בספירה לתמיד."
-- 💬 28:  "ברכישה לשמור גם סכום ששולם ומספר קבלה."
--
-- This lifts the freeze (WORKPLAN 42) for the RECORDS cap only, by the
-- owner's decision of 30.12. Every other gate stays off.
--
-- WHAT THIS DOES
--   a. subscriptions.amount_paid (agorot) + receipt_number — written by the
--      payment webhook in the same insert as plan / event_id / records.
--   b. event_used_records — the "נוצלה" mark: a guest-list row the system sent
--      a message to. One row per (event, guest id); it outlives the guest.
--      Written ONLY by mark_records_used(), the single hook the future
--      automatic sender calls (service role). Today nothing calls it.
--   c. The count (src/data/pricingCurve.js recordsIn + packageRecords.js
--      recordsCount): every row of the list, the declined INCLUDED, plus the
--      rows that were sent a message and later deleted. A row deleted before
--      any message is simply gone.
--   d. The allowance, as src/utils/packageRecords.js recordAllowance: the
--      admin's number → what was bought → the free package (100); a paid
--      package that names no number (an admin grant) has no cap.
--   e. trg_events_records_cap — a save of the event that ADDS records past the
--      allowance is refused (event_quota:records, a Hebrew hint). A save that
--      does not grow the count always passes: edits, seating, RSVP answers,
--      deletes, and an event already over its number after a downgrade.
--      Admins exempt. The second manager is held to the owner's event.
--   f. trg_collab_guests_records_cap — the family table cannot take a NEW row
--      once the event's records (list + used-and-deleted + table rows not yet
--      in the list) reach the allowance. Rows already on the list pass.
--   g. event_records() also answers `paid` (agorot, the purchase's
--      amount_paid) and `used_ids`; admin_event_records' `used` is the new
--      count. Same keys otherwise.
--
-- Idempotent. Replayed twice by qa/recordsBlockSql.mjs.
-- =============================================================================

-- a. ──────────────────────────────────────────────────────────────────────────
alter table public.subscriptions add column if not exists amount_paid integer;
alter table public.subscriptions add column if not exists receipt_number text;
alter table public.subscriptions drop constraint if exists subscriptions_amount_paid_range;
alter table public.subscriptions
  add constraint subscriptions_amount_paid_range check (amount_paid is null or amount_paid between 0 and 100000000);
alter table public.subscriptions drop constraint if exists subscriptions_receipt_number_len;
alter table public.subscriptions
  add constraint subscriptions_receipt_number_len check (receipt_number is null or char_length(receipt_number) between 1 and 100);
comment on column public.subscriptions.amount_paid is
  'What the buyer paid for this purchase, in AGOROT (₪1 = 100). Written by the payment webhook (Grow/Morning, WORKPLAN 41) in the same insert as plan + event_id + records (195 decision 28). NULL = not recorded (admin grants, rows before 30.12). An upgrade is priced as the new step minus this.';
comment on column public.subscriptions.receipt_number is
  'The receipt / tax-invoice number the payment provider issued for this purchase. Written by the payment webhook with amount_paid (195 decision 28). NULL = not recorded.';

-- b. ──────────────────────────────────────────────────────────────────────────
create table if not exists public.event_used_records (
  event_id uuid not null references public.events (id) on delete cascade,
  guest_id text not null check (char_length(guest_id) between 1 and 200),
  used_at  timestamptz not null default now(),
  primary key (event_id, guest_id)
);
alter table public.event_used_records enable row level security;
revoke all on table public.event_used_records from public, anon, authenticated;
comment on table public.event_used_records is
  'A guest-list row the system sent a message to ("נוצלה", 195 decision 27b). It keeps counting toward the package after the row is deleted. Written only by mark_records_used().';

-- c. ──────────────────────────────────────────────────────────────────────────
-- The free package's records — MUST equal src/utils/packageRecords.js
-- FREE_RECORDS (pinned by src/utils/recordsBlockSql.test.js).
create or replace function public.free_package_records()
returns integer language sql immutable set search_path = public, pg_temp
as $$ select 100 $$;
revoke all on function public.free_package_records() from public, anon, authenticated;

-- The guest ids of a payload, as text.
create or replace function public.payload_guest_ids(p_payload jsonb)
returns setof text language sql immutable set search_path = public, pg_temp
as $$
  select g ->> 'id'
    from jsonb_array_elements(case when jsonb_typeof(p_payload -> 'guests') = 'array'
                                   then p_payload -> 'guests' else '[]'::jsonb end) g
   where jsonb_typeof(g) = 'object' and g ? 'id';
$$;
revoke all on function public.payload_guest_ids(jsonb) from public, anon, authenticated;

-- Every row of the list, the declined included (27b). Was: the declined left out.
create or replace function public.event_records_used(p_payload jsonb)
returns integer
language sql immutable set search_path = public, pg_temp
as $$
  select count(*)::int
    from jsonb_array_elements(case when jsonb_typeof(p_payload -> 'guests') = 'array'
                                   then p_payload -> 'guests' else '[]'::jsonb end) g
   where jsonb_typeof(g) = 'object';
$$;
revoke all on function public.event_records_used(jsonb) from public, anon, authenticated;

-- Rows sent a message and no longer on this list.
create or replace function public.event_used_deleted(p_event uuid, p_payload jsonb)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select count(*)::int from public.event_used_records u
   where u.event_id = p_event
     and u.guest_id not in (select x from public.payload_guest_ids(p_payload) x where x is not null);
$$;
revoke all on function public.event_used_deleted(uuid, jsonb) from public, anon, authenticated;

-- THE count: live rows + used-then-deleted rows.
create or replace function public.event_records_count(p_event uuid, p_payload jsonb)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$ select public.event_records_used(p_payload) + public.event_used_deleted(p_event, p_payload) $$;
revoke all on function public.event_records_count(uuid, jsonb) from public, anon, authenticated;

-- d. ──────────────────────────────────────────────────────────────────────────
-- The purchase's amount (agorot): the same row event_purchased_records reads.
create or replace function public.event_purchased_amount(p_event uuid)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select s.amount_paid
    from public.events e
    join public.subscriptions s on s.user_id = e.user_id
   where e.id = p_event
     and s.status in ('active', 'trialing')
     and (s.expires_at is null or s.expires_at > now())
     and (s.event_id = e.id or (s.event_id is null and s.is_manually_managed is true))
     and s.plan in ('pro', 'enterprise')
   order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc,
            (s.event_id is not null) desc, s.created_at desc
   limit 1;
$$;
revoke all on function public.event_purchased_amount(uuid) from public, anon, authenticated;

-- The allowance of event p_event owned by p_owner. Read by owner id, not by
-- joining events, so it also answers for an event being INSERTED (no row yet:
-- only an account-wide comp can apply, and an override cannot exist).
-- NULL = no cap (a paid package that names no number).
create or replace function public.event_record_allowance(p_event uuid, p_owner uuid)
returns integer
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_override integer;
  v_plan     text;
  v_records  integer;
begin
  select o.records into v_override from public.event_record_overrides o where o.event_id = p_event;
  if v_override is not null then return v_override; end if;
  select s.plan, s.records into v_plan, v_records
    from public.subscriptions s
   where s.user_id = p_owner
     and s.status in ('active', 'trialing')
     and (s.expires_at is null or s.expires_at > now())
     and (s.event_id = p_event or (s.event_id is null and s.is_manually_managed is true))
     and s.plan in ('pro', 'enterprise')
   order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc,
            (s.event_id is not null) desc, s.created_at desc
   limit 1;
  if found then return v_records; end if;
  return public.free_package_records();
end;
$$;
revoke all on function public.event_record_allowance(uuid, uuid) from public, anon, authenticated;

-- b'. THE HOOK. The automatic sender (not built) calls this, with the service
-- role, for the rows it sent a message to — before or right after sending.
-- Only ids that are rows of the event's list now are marked; a row marked
-- twice keeps its first mark. Returns how many rows were newly marked.
create or replace function public.mark_records_used(p_event uuid, p_guest_ids text[])
returns integer
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_payload jsonb;
  n integer;
begin
  select e.payload into v_payload from public.events e where e.id = p_event;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  insert into public.event_used_records (event_id, guest_id)
  select p_event, x
    from (select distinct unnest(coalesce(p_guest_ids, '{}'::text[])) as x) ids
   where x is not null and char_length(x) between 1 and 200
     and x in (select y from public.payload_guest_ids(v_payload) y)
  on conflict (event_id, guest_id) do nothing;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.mark_records_used(uuid, text[]) from public, anon, authenticated;
grant execute on function public.mark_records_used(uuid, text[]) to service_role;

-- g. ──────────────────────────────────────────────────────────────────────────
-- 20261222100410's body (owner, admin, second manager), plus `paid` and
-- `used_ids`.
create or replace function public.event_records(p_event uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if (select auth.uid()) is null or not (
       exists (select 1 from public.events e
                where e.id = p_event and (e.user_id = (select auth.uid()) or public.is_admin()))
       or public.i_manage_event(p_event)) then
    return null;
  end if;
  return jsonb_build_object(
    'plan',      public.event_entitlement_plan(p_event),
    'purchased', public.event_purchased_records(p_event),
    'override',  (select o.records from public.event_record_overrides o where o.event_id = p_event),
    'paid',      public.event_purchased_amount(p_event),
    'used_ids',  coalesce((select jsonb_agg(u.guest_id order by u.guest_id)
                             from public.event_used_records u where u.event_id = p_event), '[]'::jsonb));
end;
$$;
revoke all on function public.event_records(uuid) from public, anon;
grant execute on function public.event_records(uuid) to authenticated;

-- 20261222100400's body; `used` is the count of 27b. Same keys.
create or replace function public.admin_event_records(p_event uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  e public.events%rowtype;
begin
  perform public.admin_assert('read');
  select * into e from public.events where id = p_event;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'plan',      public.event_entitlement_plan(p_event),
    'purchased', public.event_purchased_records(p_event),
    'override',  (select o.records from public.event_record_overrides o where o.event_id = p_event),
    'note',      (select o.note    from public.event_record_overrides o where o.event_id = p_event),
    'set_at',    (select o.set_at  from public.event_record_overrides o where o.event_id = p_event),
    'used',      public.event_records_count(p_event, e.payload));
end;
$$;
revoke all on function public.admin_event_records(uuid) from public, anon;
grant execute on function public.admin_event_records(uuid) to authenticated;

-- e. ──────────────────────────────────────────────────────────────────────────
-- Called by the INVOKER trigger below (current_user must stay the writer, as
-- in events_enforce_caps), so it is granted to authenticated. It answers only
-- for the caller's own account or an event the caller co-manages — NULL for
-- anyone else (RLS refuses their write anyway) and for admins (exempt).
-- Returns NULL when the write may go ahead, else { used, allowance }.
create or replace function public.event_records_refusal(p_event uuid, p_owner uuid, p_new jsonb, p_old jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_new   integer;
  v_old   integer;
  v_allow integer;
  v_row_owner uuid;
begin
  if (select auth.uid()) is null or public.is_admin() then return null; end if;
  select e.user_id into v_row_owner from public.events e where e.id = p_event;
  if found then
    if v_row_owner is distinct from p_owner then return null; end if;
    if p_owner is distinct from (select auth.uid()) and not exists (
         select 1 from public.event_managers m where m.event_id = p_event and m.user_id = (select auth.uid())) then
      return null;
    end if;
  elsif p_owner is distinct from (select auth.uid()) then
    return null;
  end if;
  v_new := public.event_records_count(p_event, p_new);
  if p_old is not null then
    v_old := public.event_records_count(p_event, p_old);
    if v_new <= v_old then return null; end if;   -- not adding: always passes
  end if;
  v_allow := public.event_record_allowance(p_event, p_owner);
  if v_allow is null or v_new <= v_allow then return null; end if;
  return jsonb_build_object('used', v_new, 'allowance', v_allow);
end;
$$;
revoke all on function public.event_records_refusal(uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.event_records_refusal(uuid, uuid, jsonb, jsonb) to authenticated;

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
  r := public.event_records_refusal(new.id, new.user_id, new.payload,
                                    case when tg_op = 'UPDATE' then old.payload else null end);
  if r is not null then
    raise exception 'event_quota:records — the list holds % records, the package %', r ->> 'used', r ->> 'allowance'
      using hint = 'הגעתם למספר הרשומות בחבילה. כדי להוסיף עוד — מגדילים את החבילה.';
  end if;
  return new;
end; $$;
revoke all on function public.events_records_cap() from public, anon, authenticated;

drop trigger if exists trg_events_records_cap on public.events;
create trigger trg_events_records_cap
  before insert or update on public.events
  for each row execute function public.events_records_cap();

-- f. ──────────────────────────────────────────────────────────────────────────
-- Fires for every way a row reaches the family table (collab_upsert_by_token,
-- the owner's direct upsert). A BEFORE INSERT trigger fires for an ON CONFLICT
-- upsert of an existing row too, so an existing id passes first.
create or replace function public.collab_guests_records_cap()
returns trigger language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_owner   uuid;
  v_payload jsonb;
  v_allow   integer;
  v_used    integer;
begin
  if exists (select 1 from public.collab_guests c where c.id = new.id) then return new; end if;
  select e.user_id, e.payload into v_owner, v_payload from public.events e where e.id = new.event_id;
  if not found then return new; end if;   -- the FK answers
  -- A guest already on the list (the owner's app pushing its own row) is not new.
  if new.id::text in (select x from public.payload_guest_ids(v_payload) x where x is not null) then return new; end if;
  if public.is_admin() then return new; end if;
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

drop trigger if exists trg_collab_guests_records_cap on public.collab_guests;
create trigger trg_collab_guests_records_cap
  before insert on public.collab_guests
  for each row execute function public.collab_guests_records_cap();
