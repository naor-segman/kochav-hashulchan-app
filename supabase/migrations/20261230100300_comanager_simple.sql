-- ─────────────────────────────────────────────────────────────────────────────
-- 195 follow-up (owner's decisions 19, 20, 21 of 29–30.12) — the second
-- manager, simpler. Builds on 20261222100300_event_comanager (live).
--
-- WHAT
--
--   1. claim_my_manager_invites() — no link, no invitation screen, no accept
--      click (decision 20: "השני נכנס רגיל עם המייל שלו (מאומת) והאירוע מופיע
--      אוטומטית"). The app calls it on every read of the account's events:
--      every open invitation to the caller's CONFIRMED address is taken, with
--      the same rules as accept_event_manager_invite — not revoked, not taken,
--      the event live and someone else's, at most 2 managers per event, at
--      most 20 shared events per account. An unconfirmed address takes
--      nothing. The 7-day expiry does NOT apply here: the owner adds an
--      address and the partner may open an account weeks later; the address
--      itself is the proof, and the owner cancels from the card at any time.
--      (A link already sent keeps its 7 days — accept_event_manager_invite is
--      unchanged.) It also answers which of the caller's events are shared
--      (`shared`), so the app opens a live channel for those only.
--   2. event_sync_pings — one row per SHARED event, written by a trigger when
--      the event's version moves: version, who saved (updated_by), when. In
--      the supabase_realtime publication; RLS = the events I manage. The app
--      listens to it for its shared events and re-reads the one row through
--      the usual merge. The events table itself is NOT published: its rows
--      are large (the whole payload) and every account's saves would pass
--      through the realtime decoder; the pings are small and exist only for
--      events with a second manager.
--   3. events_guard_owner — an event moved (admin_transfer_event) TO its
--      second manager: the roles swap — the new owner is the old co-manager,
--      the old owner becomes the second manager; both stay (decision 19).
--      Moved to anyone else: as before — the second manager goes. Open
--      invitations go either way.
--   4. admin_transfer_event — same body, and says whether the roles were
--      swapped (return value and admin_log), and whether the old owner could
--      stay on: the swap holds the 20-shared-events ceiling of every other
--      way in — an old owner already managing 20 others' events is not added
--      (old_owner_kept false, reason 'shared_cap'; review of 30.12 #6).
--   5. A new second manager pings: an event_managers insert writes the
--      event's ping (updated_by null — nobody "updated" anything), and the
--      owner's app already listens to it, since `shared` (1.) also lists the
--      owner's events with an invitation still open. So the owner's open app
--      hears the partner's first save without waiting for its next read.
--
-- Idempotent — safe to run more than once. Verified by qa/comanagerSimpleSql.mjs.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1. The address is the invitation ─────────────────────────────────────────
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
    -- open, so the app is listening before the partner arrives (review of
    -- 30.12 #6) — and the live events I co-manage.
    'shared', (select coalesce(jsonb_agg(x.id), '[]'::jsonb) from (
        select e.id from public.events e
         where e.user_id = uid and e.deleted_at is null
           and (exists (select 1 from public.event_managers m where m.event_id = e.id)
                or exists (select 1 from public.event_manager_invites inv
                            where inv.event_id = e.id and inv.accepted_at is null and inv.revoked_at is null))
        union
        select m.event_id from public.event_managers m
          join public.events e on e.id = m.event_id and e.deleted_at is null
         where m.user_id = uid) x));
end $$;
revoke all on function public.claim_my_manager_invites() from public, anon;
grant execute on function public.claim_my_manager_invites() to authenticated;

-- ── 2. Live sync of shared events ────────────────────────────────────────────
create table if not exists public.event_sync_pings (
  event_id   uuid        primary key references public.events(id) on delete cascade,
  version    integer     not null,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
alter table public.event_sync_pings enable row level security;
revoke all on table public.event_sync_pings from public, anon, authenticated;
grant select on table public.event_sync_pings to authenticated;
grant select on table public.event_sync_pings to service_role;
-- Realtime delivers a change only to a subscriber this policy lets read it.
drop policy if exists event_sync_pings_managers_select on public.event_sync_pings;
create policy event_sync_pings_managers_select on public.event_sync_pings
  for select to authenticated
  using (event_id in (select public.my_event_ids()));

-- A definer: the saver (owner or co-manager) has no write grant on the table.
-- updated_by is the saver only when the saver manages THIS event (its owner
-- or its second manager); an admin action, a restore by support or a service
-- write leaves it null — the app says nothing for a null, and neither manager
-- learns an admin's account id (review of 30.12 #4).
create or replace function public.events_sync_ping()
returns trigger language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_by uuid := auth.uid();
begin
  if new.deleted_at is null
     and exists (select 1 from public.event_managers m where m.event_id = new.id) then
    if v_by is not null and v_by is distinct from new.user_id
       and not exists (select 1 from public.event_managers m where m.event_id = new.id and m.user_id = v_by) then
      v_by := null;
    end if;
    insert into public.event_sync_pings as p (event_id, version, updated_by, updated_at)
    values (new.id, new.version, v_by, now())
    on conflict (event_id) do update
      set version = excluded.version, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  end if;
  return null;
end $$;
revoke all on function public.events_sync_ping() from public, anon, authenticated;
drop trigger if exists trg_events_sync_ping on public.events;
create trigger trg_events_sync_ping
  after update on public.events
  for each row when (new.version is distinct from old.version)
  execute function public.events_sync_ping();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'event_sync_pings') then
    alter publication supabase_realtime add table public.event_sync_pings;
  end if;
end $$;

-- ── 3. A move to the second manager swaps the roles ──────────────────────────
create or replace function public.events_guard_owner()
returns trigger language plpgsql volatile set search_path = public, pg_temp as $$
begin
  if new.user_id is distinct from old.user_id then
    if current_user = 'authenticated' then
      raise exception 'an event''s owner cannot be changed here' using errcode = '42501';
    end if;
    if old.user_id is not null
       and exists (select 1 from public.event_managers m where m.event_id = new.id and m.user_id = new.user_id) then
      -- To its second manager: they own it now, and the old owner stays on as
      -- its second manager (owner 29.12, decision 19) — within the ceiling
      -- every other way in holds: at most 20 events shared with one account.
      -- Over it the old owner is not added (admin_transfer_event says so).
      delete from public.event_managers m where m.event_id = new.id;
      perform pg_advisory_xact_lock(hashtextextended('event_managers:' || old.user_id::text, 0));
      if (select count(*) from public.event_managers m where m.user_id = old.user_id) < 20 then
        insert into public.event_managers (event_id, user_id, invited_by)
        values (new.id, old.user_id, new.user_id)
        on conflict do nothing;
      end if;
    else
      -- To anyone else: the new owner did not choose the second manager.
      delete from public.event_managers m where m.event_id = new.id;
    end if;
    update public.event_manager_invites i set revoked_at = now()
     where i.event_id = new.id and i.accepted_at is null and i.revoked_at is null;
  end if;
  return new;
end $$;
revoke all on function public.events_guard_owner() from public, anon, authenticated;
drop trigger if exists trg_events_guard_owner on public.events;
create trigger trg_events_guard_owner
  before update of user_id on public.events
  for each row execute function public.events_guard_owner();

-- ── 4. The admin's transfer says when it swapped ─────────────────────────────
create or replace function public.admin_transfer_event(p_event uuid, p_to_email text, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  e       public.events%rowtype;
  v_to    uuid;
  v_to_em text;
  v_from_em text;
  v_role  text;
  v_subs  uuid[];
  v_audit bigint;
  c        record;
  v_n      integer;
  v_stored bigint;
  v_swap   boolean;
  v_kept   boolean;
begin
  perform public.admin_assert('write');
  select * into e from public.events where id = p_event for update;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if e.deleted_at is not null then
    raise exception 'האירוע בסל המחזור של הלקוח — מחזירים אותו קודם, ואז מעבירים' using errcode = '22023';
  end if;
  select p.id, p.email, p.role into v_to, v_to_em, v_role
    from public.profiles p where lower(p.email) = lower(btrim(coalesce(p_to_email, '')))
   limit 1;
  if v_to is null then
    raise exception 'אין חשבון עם המייל הזה — הלקוח צריך להירשם קודם' using errcode = '22023';
  end if;
  if v_to = e.user_id then
    raise exception 'האירוע כבר בחשבון הזה' using errcode = '22023';
  end if;
  if v_role = 'admin' then
    raise exception 'לא מעבירים אירוע לחשבון מנהל' using errcode = '22023';
  end if;
  -- The recipient's ceilings (195 review #9). Live events only, as
  -- events_enforce_caps counts them.
  select * into c from public.usage_caps();
  perform pg_advisory_xact_lock(hashtextextended('events:' || v_to::text, 0));
  select count(*), coalesce(sum(pg_column_size(x.payload)), 0) into v_n, v_stored
    from public.events x where x.user_id = v_to and x.deleted_at is null;
  if v_n >= c.max_events then
    raise exception 'בחשבון של הנמען כבר יש % אירועים — המקסימום לחשבון. מפנים שם מקום קודם (מחיקה או העברה), ואז מעבירים', v_n
      using errcode = '22023';
  end if;
  if v_stored + coalesce(pg_column_size(e.payload), 0) > c.max_user_bytes then
    raise exception 'אין בחשבון של הנמען מספיק מקום אחסון לאירוע הזה — מפנים שם מקום קודם, ואז מעבירים'
      using errcode = '22023';
  end if;
  select p.email into v_from_em from public.profiles p where p.id = e.user_id;
  -- To the event's second manager: events_guard_owner swaps the roles.
  v_swap := exists (select 1 from public.event_managers m where m.event_id = p_event and m.user_id = v_to);

  select coalesce(array_agg(s.id order by s.created_at, s.id), '{}') into v_subs
    from public.subscriptions s where s.event_id = p_event;
  update public.subscriptions set user_id = v_to where id = any (v_subs);
  update public.events set user_id = v_to where id = p_event;
  -- Did the old owner stay on? Not when they already manage 20 others' events.
  v_kept := v_swap and exists (select 1 from public.event_managers m
                                where m.event_id = p_event and m.user_id = e.user_id);

  v_audit := public.admin_log('event.transfer', 'event', p_event::text,
               jsonb_build_object('user_id', e.user_id, 'email', v_from_em, 'event_name', e.name,
                                  'subscriptions', to_jsonb(v_subs)),
               jsonb_build_object('user_id', v_to, 'email', v_to_em, 'roles_swapped', v_swap,
                                  'old_owner_kept', v_kept,
                                  'old_owner_not_kept', case when v_swap and not v_kept then 'shared_cap' end), p_note);
  return jsonb_build_object('to_user', v_to, 'to_email', v_to_em,
                            'subscriptions_moved', cardinality(v_subs), 'roles_swapped', v_swap,
                            'old_owner_kept', v_kept,
                            'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_transfer_event(uuid, text, text) from public, anon;
grant execute on function public.admin_transfer_event(uuid, text, text) to authenticated;

-- ── 5. A new second manager pings ───────────────────────────────────────────
-- Every way a row reaches event_managers (claim, the link, the swap, the
-- admin): the event's ping moves, with nobody named, so the owner's open app
-- (listening since the invitation, 1.) re-reads the event and its managers.
create or replace function public.event_managers_ping()
returns trigger language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  insert into public.event_sync_pings as p (event_id, version, updated_by, updated_at)
  select e.id, e.version, null, now() from public.events e
   where e.id = new.event_id and e.deleted_at is null
  on conflict (event_id) do update
    set version = excluded.version, updated_by = null, updated_at = excluded.updated_at;
  return null;
end $$;
revoke all on function public.event_managers_ping() from public, anon, authenticated;
drop trigger if exists trg_event_managers_ping on public.event_managers;
create trigger trg_event_managers_ping
  after insert on public.event_managers
  for each row execute function public.event_managers_ping();
