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
-- 2. A CO-MANAGER INVITATION EXPIRES AFTER 14 DAYS (Q-invite: "pending
--    co-manager invite expires after 14 days; can be re-sent.")
--      a. event_manager_invites.expires_at defaults to 14 days from the
--         sending (was 7); every invitation still open is re-dated to
--         created_at + 14 days — the rule, whatever it said before.
--      b. claim_my_manager_invites (20261230100300) took an open invitation
--         however old ("the 7-day expiry does NOT apply here"). It ignores an
--         expired one now, and does not listen for it (`shared`). The link
--         (accept_event_manager_invite), the app's list (my_manager_invites)
--         and the owner's card (event_managers_of `expired`) already read
--         expires_at, so they follow the new date.
--      c. Re-sending is invite_event_manager as it is: it cancels the open
--         invitation and writes a new one — the clock starts again.
--
-- 3. A SIGNUP BECOMES A LEAD AFTER ONE DAY (Q-lead: "signup lead appears
--    after 1 DAY (not 3), still 90-day window, non-buyers.")
--      app_settings.leads_stalled_days defaults to 1, the row still on the
--      old default (3) moves to 1, and leads_sync_stalled's fallback (no
--      settings row) is 1. The 90-day window and the rule (lead_signup_stage:
--      a buyer or a second manager is 'done') are unchanged.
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

-- ── 2a. Fourteen days ───────────────────────────────────────────────────────
alter table public.event_manager_invites alter column expires_at set default now() + interval '14 days';
update public.event_manager_invites i
   set expires_at = i.created_at + interval '14 days'
 where i.accepted_at is null and i.revoked_at is null
   and i.expires_at is distinct from i.created_at + interval '14 days';
comment on column public.event_manager_invites.expires_at is
  'An open invitation is good for 14 days from the sending (195 round 3, owner 30.12). Re-sending (invite_event_manager) cancels it and writes a new one.';

-- ── 2b. The address claims only a live invitation ───────────────────────────
-- 20261230100300's body; the expiry is read in the claim and in `shared`.
create or replace function public.claim_my_manager_invites()
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  uid     uuid := auth.uid();
  me      text := public.my_confirmed_email();
  i       record;
  n       integer;
  claimed jsonb := '[]'::jsonb;
  capped  integer := 0;
begin
  if uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if me is not null then
    -- Same lock order as accept_event_manager_invite: invitation, event, account.
    for i in
      select inv.id, inv.event_id, inv.invited_by
        from public.event_manager_invites inv
        join public.events e on e.id = inv.event_id and e.deleted_at is null
       where inv.email = me
         and inv.accepted_at is null and inv.revoked_at is null
         and e.user_id <> uid
         and inv.expires_at > now()   -- round 3: 14 days, then the owner re-sends
       order by inv.created_at
         for update of inv skip locked
    loop
      perform 1 from public.events e where e.id = i.event_id and e.deleted_at is null for update;
      if not found then continue; end if;
      if exists (select 1 from public.event_managers m where m.event_id = i.event_id) then continue; end if;
      perform pg_advisory_xact_lock(hashtextextended('event_managers:' || uid::text, 0));
      select count(*) into n from public.event_managers m where m.user_id = uid;
      if n >= 20 then capped := capped + 1; continue; end if;
      insert into public.event_managers (event_id, user_id, invited_by) values (i.event_id, uid, i.invited_by);
      update public.event_manager_invites set accepted_at = now(), accepted_by = uid where id = i.id;
      claimed := claimed || jsonb_build_array(jsonb_build_object(
        'event_id', i.event_id, 'name', (select e.name from public.events e where e.id = i.event_id)));
    end loop;
  end if;
  return jsonb_build_object(
    'claimed', claimed,
    'capped', capped,
    -- My live events that have a second manager — or an invitation still
    -- open and not expired, so the app is listening before the partner
    -- arrives — and the live events I co-manage.
    'shared', (select coalesce(jsonb_agg(x.id), '[]'::jsonb) from (
        select e.id from public.events e
         where e.user_id = uid and e.deleted_at is null
           and (exists (select 1 from public.event_managers m where m.event_id = e.id)
                or exists (select 1 from public.event_manager_invites inv
                            where inv.event_id = e.id and inv.accepted_at is null and inv.revoked_at is null
                              and inv.expires_at > now()))
        union
        select m.event_id from public.event_managers m
          join public.events e on e.id = m.event_id and e.deleted_at is null
         where m.user_id = uid) x));
end $$;
revoke all on function public.claim_my_manager_invites() from public, anon;
grant execute on function public.claim_my_manager_invites() to authenticated;

-- ── 3. One day ──────────────────────────────────────────────────────────────
alter table public.app_settings alter column leads_stalled_days set default 1;
-- The row still on 20261230100200's default. A number the admin chose
-- (anything but 3) is left alone.
update public.app_settings set leads_stalled_days = 1
 where id = '00000000-0000-0000-0000-000000000001' and leads_stalled_days = 3;

-- 20261230100200's body; only the fallback (no settings row) is 1.
create or replace function public.leads_sync_stalled()
returns integer
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  n_days integer;
  v_n    integer;
begin
  select greatest(coalesce(s.leads_stalled_days, 1), 1) into n_days
    from (select 1) one
    left join public.app_settings s on s.id = '00000000-0000-0000-0000-000000000001';
  insert into public.leads (source, user_id, context)
  select 'signup', p.id, jsonb_build_object('days', n_days)
    from public.profiles p
   where p.role <> 'admin'
     and p.created_at <= now() - make_interval(days => n_days)
     and p.created_at > now() - interval '90 days'
     and public.lead_signup_stage(p.id) <> 'done'
     and not exists (select 1 from public.leads x where x.source = 'signup' and x.user_id = p.id)
     -- Asked not to be contacted through the form or the chat, with the
     -- address the account signed up with (do_not_contact). An account's own
     -- signup row so marked stays, and is never made again (the check above).
     and not exists (select 1 from public.leads x
                      where x.status = 'do_not_contact' and x.contact is not null
                        and lower(btrim(x.contact)) = lower(btrim(p.email)))
  on conflict do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.leads_sync_stalled() from public, anon, authenticated;
