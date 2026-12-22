-- =============================================================================
-- Migration: 20261222100400_package_records
-- WORKPLAN 195.8 (owner, 22.12): how many records a package was bought with,
-- and the admin changing that number for one event.
-- Depends on 20260524000000 (subscriptions), 20260928000000 (event_id on a
-- purchase), 20261213000100_admin_panel (admin_assert, admin_log,
-- event_entitlement_plan, is_admin).
--
-- 💬 "דני דין קנה את חבילת ה-300 רשומות… אני צריך להגדיל ל-400… האם אני יכול
--    להגדיל לו את הרשומות לאירוע שלו ספציפית?"
--
-- WHAT THIS IS
--   a. subscriptions.records — the number of records (rows of the guest list,
--      one phone each: src/data/pricingCurve.js recordsIn) the purchase was
--      bought for. NULL on every row written before this (there are none in
--      production on 22.12) and on an admin grant, which names no number.
--      THE ONE PLACE A PAYMENT WRITES IT: the payment webhook, in the same
--      insert that writes plan + event_id. The Stripe webhook is legacy and is
--      deliberately not changed; the Grow/Morning notifyUrl handler (WORKPLAN
--      41) sets it from the step the buyer chose, re-derived on the server.
--   b. event_record_overrides — the admin's number for ONE event, which wins
--      over the purchase. Admin-only: no policies, no grants; written only by
--      admin_set_event_records (admin_assert first, admin_log after).
--   c. event_records(event) — the owner of the event (or an admin) reads
--      { plan, purchased, override }; the browser turns that into the package's
--      record count with src/utils/packageRecords.js recordAllowance (the free
--      package's number lives there, beside the prices, not here).
--   d. admin_event_records(event) / admin_set_event_records(event, n, note).
--
-- WHAT THIS DOES NOT DO
--   Enforce anything. The gates are frozen (WORKPLAN 42, PLAN_GATES_ENFORCED
--   false); the number only drives the 90% / 95% notices. The server caps
--   (132) will read the same three values when they are built.
--
-- Safe to run more than once. Replayed twice by qa/packageRecordsSql.mjs.
-- =============================================================================

-- a. ──────────────────────────────────────────────────────────────────────────
alter table public.subscriptions
  add column if not exists records integer;
alter table public.subscriptions
  drop constraint if exists subscriptions_records_range;
alter table public.subscriptions
  add constraint subscriptions_records_range check (records is null or records between 1 and 100000);
comment on column public.subscriptions.records is
  'Records (guest-list rows) this purchase was bought for. Written by the payment webhook with plan + event_id (WORKPLAN 41/195.8); NULL = not recorded. An admin change for one event goes to event_record_overrides, never here.';

-- b. ──────────────────────────────────────────────────────────────────────────
create table if not exists public.event_record_overrides (
  event_id  uuid primary key references public.events (id) on delete cascade,
  records   integer not null check (records between 1 and 100000),
  note      text check (note is null or char_length(note) <= 500),
  set_by    uuid,
  set_at    timestamptz not null default now()
);
alter table public.event_record_overrides enable row level security;
revoke all on table public.event_record_overrides from public, anon, authenticated;

-- The purchase that gives the event its package, and its records. The same
-- choice as event_entitlement_plan (live row, the event's own or an admin comp
-- for the whole account, best plan first) — with the event's own row ahead of
-- an account-wide one, since only the event's row can name its size.
-- Internal: not granted.
create or replace function public.event_purchased_records(p_event uuid)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select s.records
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
revoke all on function public.event_purchased_records(uuid) from public, anon, authenticated;

-- How many records the event's list holds, the rule of recordsIn(): one per
-- row, the declined left out. Internal: not granted.
create or replace function public.event_records_used(p_payload jsonb)
returns integer
language sql immutable set search_path = public, pg_temp
as $$
  select count(*)::int
    from jsonb_array_elements(case when jsonb_typeof(p_payload -> 'guests') = 'array'
                                   then p_payload -> 'guests' else '[]'::jsonb end) g
   where jsonb_typeof(g) = 'object'
     and coalesce(g ->> 'rsvp', '') <> 'declined';
$$;
revoke all on function public.event_records_used(jsonb) from public, anon, authenticated;

-- c. ──────────────────────────────────────────────────────────────────────────
-- The event's owner (or an admin) only; NULL for anyone else's event and for
-- an event that does not exist — the same answer, so it cannot probe ids.
create or replace function public.event_records(p_event uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if (select auth.uid()) is null or not exists (
       select 1 from public.events e
        where e.id = p_event and (e.user_id = (select auth.uid()) or public.is_admin())) then
    return null;
  end if;
  return jsonb_build_object(
    'plan',      public.event_entitlement_plan(p_event),
    'purchased', public.event_purchased_records(p_event),
    'override',  (select o.records from public.event_record_overrides o where o.event_id = p_event));
end;
$$;
revoke all on function public.event_records(uuid) from public, anon;
grant execute on function public.event_records(uuid) to authenticated;

-- d. ──────────────────────────────────────────────────────────────────────────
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
    'used',      public.event_records_used(e.payload));
end;
$$;
revoke all on function public.admin_event_records(uuid) from public, anon;
grant execute on function public.admin_event_records(uuid) to authenticated;

-- p_records NULL removes the admin's number (back to what was bought).
create or replace function public.admin_set_event_records(p_event uuid, p_records integer, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_before jsonb;
  v_after  jsonb;
  v_note   text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
  v_audit  bigint;
begin
  perform public.admin_assert('write');
  if p_records is not null and (p_records < 1 or p_records > 100000) then
    raise exception 'מספר הרשומות צריך להיות בין 1 ל־100,000' using errcode = '22023';
  end if;
  if not exists (select 1 from public.events e where e.id = p_event) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('admin:records:' || p_event::text, 0));

  select jsonb_build_object('records', o.records, 'note', o.note) into v_before
    from public.event_record_overrides o where o.event_id = p_event;
  v_before := coalesce(v_before, jsonb_build_object('records', null, 'note', null));

  if p_records is null then
    delete from public.event_record_overrides where event_id = p_event;
    v_after := jsonb_build_object('records', null, 'note', null);
  else
    insert into public.event_record_overrides as o (event_id, records, note, set_by, set_at)
    values (p_event, p_records, v_note, (select auth.uid()), now())
    on conflict (event_id) do update
      set records = excluded.records, note = excluded.note, set_by = excluded.set_by, set_at = now();
    v_after := jsonb_build_object('records', p_records, 'note', v_note);
  end if;

  if (v_before -> 'records') is distinct from (v_after -> 'records') then
    v_audit := public.admin_log('records.set', 'event', p_event::text,
      v_before || jsonb_build_object('purchased', public.event_purchased_records(p_event)),
      v_after, p_note);
  end if;
  return jsonb_build_object(
    'override',  p_records,
    'purchased', public.event_purchased_records(p_event),
    'plan',      public.event_entitlement_plan(p_event),
    'audit_id',  v_audit);
end;
$$;
revoke all on function public.admin_set_event_records(uuid, integer, text) from public, anon;
grant execute on function public.admin_set_event_records(uuid, integer, text) to authenticated;
