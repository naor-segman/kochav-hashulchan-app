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
-- 4. THE SUPPORT ASSISTANT IS FOR PAID ACCOUNTS + THOSE THE ADMIN OPENS
--    (Q-bot access: "support bot only for accounts with a paid package +
--    accounts the admin opens from the panel. Free accounts get only the
--    contact form. Caps 30/user, 300/day stay as protection.")
--      a. support_bot_grants — one row per account the admin opened it for.
--         No per-account override existed (the overrides are per event:
--         event_flags, ai_event_bonus, event_record_overrides), so this is a
--         table of its own. RLS on, no policy, nothing granted.
--      b. support_bot_access(user) — internal: 'paid' (account_best_plan, the
--         entitlement rule: a live pro/enterprise package of the account's,
--         for an event or an account comp), 'granted' (the admin opened it),
--         'admin' (the panel's own accounts, to try it), else NULL.
--      c. my_support_bot_access() — the app asks it before showing "שאלו את
--         העוזר" (the client only hides; this is not the gate).
--      d. claim_support_turn — THE GATE: the support-bot function claims a
--         turn under the caller's JWT before any model call; an account
--         without access gets { ok: false, reason: 'no_access' } and nothing
--         is counted. The ceilings (30 a day per account, 300 for everyone)
--         are unchanged, after it.
--      e. admin_set_support_bot(user, enabled, note) — the panel's switch:
--         admin_assert('write'), one admin_log row 'user.support_bot' per
--         real change; admin_user_detail answers `support_bot` { access,
--         granted, granted_at }.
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

-- ── 4a. The accounts the admin opened it for ────────────────────────────────
create table if not exists public.support_bot_grants (
  user_id    uuid        primary key references auth.users (id) on delete cascade,
  granted_by uuid        references public.profiles (id) on delete set null,
  granted_at timestamptz not null default now(),
  note       text        check (note is null or char_length(note) <= 500)
);
alter table public.support_bot_grants enable row level security;
revoke all on table public.support_bot_grants from public, anon, authenticated;
comment on table public.support_bot_grants is
  'Accounts the admin opened the support assistant for (195 round 3, owner 30.12) — on top of every account with a live paid package. Written only by admin_set_support_bot().';

-- ── 4b. Who may use it ──────────────────────────────────────────────────────
create or replace function public.support_bot_access(p_user uuid)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select case
    when p_user is null then null
    when exists (select 1 from public.profiles p where p.id = p_user and p.role = 'admin') then 'admin'
    when public.account_best_plan(p_user) in ('pro', 'enterprise') then 'paid'
    when exists (select 1 from public.support_bot_grants g where g.user_id = p_user) then 'granted'
  end;
$$;
revoke all on function public.support_bot_access(uuid) from public, anon, authenticated;

-- ── 4c. The app asks ────────────────────────────────────────────────────────
create or replace function public.my_support_bot_access()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object('allowed', a is not null, 'why', a)
    from (select public.support_bot_access(auth.uid()) as a) x;
$$;
revoke all on function public.my_support_bot_access() from public, anon;
grant execute on function public.my_support_bot_access() to authenticated;

-- ── 4d. The gate ────────────────────────────────────────────────────────────
-- 20261230100200's body, with the access check first.
create or replace function public.claim_support_turn()
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_uid  uuid := auth.uid();
  d      date := (now() at time zone 'Asia/Jerusalem')::date;
  since  timestamptz := (d::timestamp at time zone 'Asia/Jerusalem');
  cap_u  integer;
  cap_g  integer;
  used   integer;
  why    text;
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  -- Round 3 (owner 30.12): a paid account, or one the admin opened it for.
  -- Anyone else gets the contact form; nothing is counted for them.
  if public.support_bot_access(v_uid) is null then
    return jsonb_build_object('ok', false, 'reason', 'no_access');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('support_bot', 0));
  -- Two days of memory, no more.
  delete from public.support_bot_turns where created_at < now() - interval '2 days';

  select coalesce(s.support_bot_user_daily_cap, 30), coalesce(s.support_bot_daily_global_cap, 300)
    into cap_u, cap_g
    from (select 1) one
    left join public.app_settings s on s.id = '00000000-0000-0000-0000-000000000001';

  insert into public.support_bot_daily (day) values (d) on conflict (day) do nothing;
  select a.answered into used from public.support_bot_daily a where a.day = d;
  if used >= cap_g then
    why := 'global';
  elsif (select count(*) from public.support_bot_turns t where t.user_id = v_uid and t.created_at >= since) >= cap_u then
    why := 'user_day';
  end if;
  if why is not null then
    update public.support_bot_daily set refused = refused + 1 where day = d;
    return jsonb_build_object('ok', false, 'reason', why);
  end if;
  insert into public.support_bot_turns (user_id) values (v_uid);
  update public.support_bot_daily set answered = answered + 1 where day = d;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.claim_support_turn() from public, anon;
grant execute on function public.claim_support_turn() to authenticated;

-- ── 4e. The panel's switch ──────────────────────────────────────────────────
create or replace function public.admin_set_support_bot(p_user uuid, p_enabled boolean, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_before boolean;
  v_audit  bigint;
begin
  perform public.admin_assert('write');
  if p_user is null or p_enabled is null then
    raise exception 'p_user and p_enabled are required' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('support_bot_grants:' || p_user::text, 0));
  v_before := exists (select 1 from public.support_bot_grants g where g.user_id = p_user);
  if v_before = p_enabled then
    return jsonb_build_object('enabled', p_enabled, 'changed', false, 'audit_id', null,
                              'access', public.support_bot_access(p_user));
  end if;
  if p_enabled then
    insert into public.support_bot_grants (user_id, granted_by, note)
    values (p_user, auth.uid(), nullif(left(btrim(coalesce(p_note, '')), 500), ''));
  else
    delete from public.support_bot_grants where user_id = p_user;
  end if;
  v_audit := public.admin_log('user.support_bot', 'user', p_user::text,
               jsonb_build_object('enabled', v_before), jsonb_build_object('enabled', p_enabled), p_note);
  return jsonb_build_object('enabled', p_enabled, 'changed', true, 'audit_id', v_audit,
                            'access', public.support_bot_access(p_user));
end;
$$;
revoke all on function public.admin_set_support_bot(uuid, boolean, text) from public, anon;
grant execute on function public.admin_set_support_bot(uuid, boolean, text) to authenticated;

-- 20261230100500's body, plus `support_bot`.
create or replace function public.admin_user_detail(p_id uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Jerusalem')::date;
  v jsonb;
begin
  perform public.admin_assert('read');
  select jsonb_build_object(
           'id', p.id, 'email', p.email, 'full_name', p.full_name, 'role', p.role,
           'created_at', p.created_at,
           'last_sign_in_at', u.last_sign_in_at,
           'email_confirmed_at', u.email_confirmed_at,
           'banned_until', u.banned_until,
           'best_plan', public.account_best_plan(p.id),
           -- Round 3: the support assistant — who may use it, and whether the
           -- admin opened it for this account (the panel's switch).
           'support_bot', jsonb_build_object(
             'access',     public.support_bot_access(p.id),
             'granted',    exists (select 1 from public.support_bot_grants g where g.user_id = p.id),
             'granted_at', (select g.granted_at from public.support_bot_grants g where g.user_id = p.id)))
    into v
    from public.profiles p left join auth.users u on u.id = p.id
   where p.id = p_id;
  if v is null then
    raise exception 'not found' using errcode = 'P0002';
  end if;

  return v || jsonb_build_object(
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date,
               'days', public.safe_iso_date(e.date) - v_today,
               'venue', e.venue, 'guest_count', e.guest_count, 'table_count', e.table_count,
               'seated_pct', e.seated_pct, 'updated_at', e.updated_at, 'created_at', e.created_at,
               'plan', public.event_entitlement_plan(e.id),
               'has_override', exists (select 1 from public.ai_event_bonus b where b.event_id = e.id)
                            or exists (select 1 from public.event_flags f where f.event_id = e.id))
             order by e.updated_at desc, e.id desc)
        from (select * from public.events x where x.user_id = p_id and x.deleted_at is null
               order by x.updated_at desc, x.id desc limit 200) e), '[]'::jsonb),
    'purchases', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id, 'event_id', s.event_id,
               'event_name', (select e.name from public.events e where e.id = s.event_id),
               'plan', s.plan, 'status', s.status,
               'is_manually_managed', s.is_manually_managed, 'payment_past_due', s.payment_past_due,
               'scope', s.scope, 'event_deleted_at', s.event_deleted_at,
               'created_at', s.created_at, 'expires_at', s.expires_at,
               'live', s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now()))
             order by s.created_at desc, s.id desc)
        from (select * from public.subscriptions x where x.user_id = p_id
               order by x.created_at desc, x.id desc limit 100) s), '[]'::jsonb),
    'feedback', coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'message', left(f.message, 500),
               'route', f.route, 'created_at', f.created_at, 'seen', f.seen) order by f.created_at desc, f.id desc)
        from (select * from public.feedback x where x.user_id = p_id
               order by x.created_at desc, x.id desc limit 20) f), '[]'::jsonb),
    'errors', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind,
               'message', left(split_part(coalesce(r.message, ''), E'\n', 1), 200),
               'route', r.route, 'created_at', r.created_at, 'seen', r.seen,
               'fingerprint', public.admin_error_fp(r.kind, r.message, r.route)) order by r.created_at desc, r.id desc)
        from (select * from public.error_reports x where x.user_id = p_id
               order by x.created_at desc, x.id desc limit 20) r), '[]'::jsonb),
    'audit', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.id desc)
        from (select * from public.admin_audit_log x
               where (x.target_type = 'user' and x.target_id = p_id::text)
                  or (x.target_type = 'event' and x.target_id in
                        (select e.id::text from public.events e where e.user_id = p_id))
               order by x.id desc limit 20) a), '[]'::jsonb),
    'note', (select n.body from public.admin_notes n where n.target_type = 'user' and n.target_id = p_id));
end;
$$;
revoke all on function public.admin_user_detail(uuid) from public, anon;
grant execute on function public.admin_user_detail(uuid) to authenticated;
