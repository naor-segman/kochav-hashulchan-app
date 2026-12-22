-- ─────────────────────────────────────────────────────────────────────────────
-- 195.7c — a second manager for an event (owner 22.12: "שתהיה להם את האופציה
-- להוסיף משתמש מנהל נוסף לאותו אירוע… הבן זוג… עד 2 מיילים, לא יותר").
--
-- WHAT
--
--   1. event_managers (event_id, user_id) — the second manager. The OWNER is
--      still events.user_id; this table holds the other one only, and a
--      unique index on event_id makes "at most 2 managers" structural: owner
--      + one row. Written only by the definer functions below.
--   2. event_manager_invites — the owner's invitation by email. The token is
--      random (two v4 uuids, 244 bits) and only its sha256 is stored; it is
--      shown once, to the owner, as a link. Single-use, 7 days, one open
--      invitation per event (a new one replaces the old). Accepting needs an
--      account whose CONFIRMED email is the invited one — by the link, or
--      from the app after signing in ("my_manager_invites"). Inviting never
--      looks at auth.users, so it cannot tell anyone whether an address has
--      an account.
--   3. RLS: the co-manager reads and updates the LIVE event (events policies
--      "co-managers read" / "co-managers update"), and everything that hangs
--      off it — RSVP answers, gifts, album, the family table, link views,
--      versions, and the event's files in storage — through my_event_ids()
--      (owner's live events + co-managed live events). The co-manager does NOT
--      delete the event or move it to the bin, and does not invite or remove:
--      only the owner. The co-manager can leave.
--      user_id of an event is never changed by a customer (it could not be
--      before either: the owner's WITH CHECK pinned it to themselves; the
--      co-manager's policy does not, so a trigger says it outright).
--   4. Account deletion: the co-manager's account → only their membership goes
--      (FK cascade). The owner's account → the event goes, as today, and its
--      membership and invitations with it (cascade from events).
--   5. Ceilings: a shared event stays the OWNER's — it does not count against
--      the co-manager's event cap (events_enforce_caps counts user_id = the
--      writer's own id) nor the co-manager's bin. A co-manager is in at most
--      20 events (so the app's read of "events shared with me" is never cut).
--   6. The admin panel: admin_event_managers() (read) and
--      admin_remove_event_manager() (write, admin_log). No direct-table
--      admin policy.
--
-- Idempotent — safe to run more than once. Verified by qa/eventComanagerSql.mjs.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1. Tables ────────────────────────────────────────────────────────────────
create table if not exists public.event_managers (
  event_id   uuid        not null references public.events(id) on delete cascade,
  user_id    uuid        not null references public.profiles(id) on delete cascade,
  added_at   timestamptz not null default now(),
  invited_by uuid        references public.profiles(id) on delete set null,
  primary key (event_id, user_id)
);
-- Owner + ONE: the second row for an event cannot exist.
create unique index if not exists event_managers_one_per_event on public.event_managers (event_id);
create index if not exists event_managers_user on public.event_managers (user_id);

alter table public.event_managers enable row level security;
revoke all on table public.event_managers from public, anon, authenticated;
grant select on table public.event_managers to authenticated;
grant select on table public.event_managers to service_role;
-- My own memberships only (the app reads them to fetch the shared events).
-- Who manages an event is read through event_managers_of(), with emails.
drop policy if exists event_managers_self_select on public.event_managers;
create policy event_managers_self_select on public.event_managers
  for select to authenticated
  using (user_id = (select auth.uid()));

create table if not exists public.event_manager_invites (
  id          uuid        primary key default gen_random_uuid(),
  event_id    uuid        not null references public.events(id) on delete cascade,
  email       text        not null check (char_length(email) between 3 and 254),
  token_hash  text        not null unique,
  invited_by  uuid        references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  accepted_by uuid        references public.profiles(id) on delete set null,
  revoked_at  timestamptz
);
-- One open invitation per event.
create unique index if not exists event_manager_invites_open on public.event_manager_invites (event_id)
  where accepted_at is null and revoked_at is null;
create index if not exists event_manager_invites_email on public.event_manager_invites (email)
  where accepted_at is null and revoked_at is null;

alter table public.event_manager_invites enable row level security;
-- Nobody reads it directly: the functions below are the only way in.
revoke all on table public.event_manager_invites from public, anon, authenticated;

-- ── 2. Helpers ───────────────────────────────────────────────────────────────
-- The events I manage, live only: mine, and the ones shared with me. Used by
-- the policies of everything that hangs off an event. A definer, so a policy
-- can use it without reading event_managers under its own RLS; it only ever
-- answers for the caller.
create or replace function public.my_event_ids()
returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  select e.id from public.events e
   where e.user_id = auth.uid() and e.deleted_at is null
  union all
  select e.id from public.event_managers m join public.events e on e.id = m.event_id
   where m.user_id = auth.uid() and e.deleted_at is null
$$;
revoke all on function public.my_event_ids() from public, anon;
grant execute on function public.my_event_ids() to authenticated;

create or replace function public.i_manage_event(p_event uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select auth.uid() is not null and exists (
    select 1 from public.events e
     where e.id = p_event and e.deleted_at is null
       and (e.user_id = auth.uid()
            or exists (select 1 from public.event_managers m where m.event_id = e.id and m.user_id = auth.uid())))
$$;
revoke all on function public.i_manage_event(uuid) from public, anon;
grant execute on function public.i_manage_event(uuid) to authenticated;

-- "d***@gmail.com": enough to recognise one's own address, not to read it.
create or replace function public.mask_email(p text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select case when p is null or position('@' in p) < 2 then null
              else left(p, 1) || '***' || substr(p, position('@' in p)) end
$$;
revoke all on function public.mask_email(text) from public, anon, authenticated;

-- ── 3. Policies ──────────────────────────────────────────────────────────────
-- The event itself: read and update, live rows only. Never insert (an event is
-- created by its owner) and never delete (only the owner bins it).
drop policy if exists "events: co-managers read" on public.events;
create policy "events: co-managers read" on public.events
  for select to authenticated
  using (deleted_at is null
         and id in (select m.event_id from public.event_managers m where m.user_id = (select auth.uid())));
drop policy if exists "events: co-managers update" on public.events;
create policy "events: co-managers update" on public.events
  for update to authenticated
  using (deleted_at is null
         and id in (select m.event_id from public.event_managers m where m.user_id = (select auth.uid())))
  with check (id in (select m.event_id from public.event_managers m where m.user_id = (select auth.uid())));

-- The owner stays the owner. A customer's write never moves an event to
-- another account (the admin's transfer, admin_transfer_event, is a definer
-- function: not `authenticated`). When an event DOES change hands, its second
-- manager and any open invitation go: the new owner did not choose them (and
-- a co-manager who receives the event is now its owner, not a second manager
-- of it). The new owner invites again if they want to.
create or replace function public.events_guard_owner()
returns trigger language plpgsql volatile set search_path = public, pg_temp as $$
begin
  if new.user_id is distinct from old.user_id then
    if current_user = 'authenticated' then
      raise exception 'an event''s owner cannot be changed here' using errcode = '42501';
    end if;
    delete from public.event_managers m where m.event_id = new.id;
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

-- Everything that hangs off the event: "I manage it" instead of "I own it".
-- Roles narrowed to authenticated where they were public: for anon these were
-- always false (auth.uid() is null), and anon has no business in my_event_ids.
alter policy album_photos_owner_select on public.album_photos
  using (event_id in (select public.my_event_ids()));
alter policy album_photos_owner_update on public.album_photos
  using (event_id in (select public.my_event_ids()))
  with check (event_id in (select public.my_event_ids()));
alter policy album_photos_owner_delete on public.album_photos
  using (event_id in (select public.my_event_ids()));

alter policy cg_owner_all on public.collab_guests to authenticated
  using (event_id in (select public.my_event_ids()))
  with check (event_id in (select public.my_event_ids()));

alter policy gifts_owner_select on public.gifts to authenticated
  using (event_id in (select public.my_event_ids()));
alter policy gifts_owner_update on public.gifts
  using (event_id in (select public.my_event_ids()))
  with check (event_id in (select public.my_event_ids()));
alter policy gifts_owner_delete on public.gifts
  using (event_id in (select public.my_event_ids()));

alter policy guest_link_views_owner_select on public.guest_link_views
  using (event_id in (select public.my_event_ids()));

alter policy gs_owner_select on public.guest_submissions to authenticated
  using (event_id in (select public.my_event_ids()));
alter policy gs_owner_update on public.guest_submissions to authenticated
  using (event_id in (select public.my_event_ids()))
  with check (event_id in (select public.my_event_ids()));

alter policy rsvp_owner_select on public.rsvp_responses to authenticated
  using (event_id in (select public.my_event_ids()));
alter policy rsvp_owner_delete on public.rsvp_responses to authenticated
  using (event_id in (select public.my_event_ids()));

-- Versions: through the event as before (a binned event's stay hidden).
alter policy event_versions_owner_select on public.event_versions
  using (event_id in (select public.my_event_ids()));

-- The event's files. The folder is the event's id.
alter policy event_site_objects_select on storage.objects
  using (bucket_id = 'event-site' and (storage.foldername(name))[1] in (select id::text from public.my_event_ids() id));
alter policy event_site_objects_update on storage.objects
  using (bucket_id = 'event-site' and (storage.foldername(name))[1] in (select id::text from public.my_event_ids() id));
alter policy event_site_objects_delete on storage.objects
  using (bucket_id = 'event-site' and (storage.foldername(name))[1] in (select id::text from public.my_event_ids() id));
alter policy event_site_objects_insert on storage.objects
  with check (bucket_id = 'event-site'
              and (storage.foldername(name))[1] in (select id::text from public.my_event_ids() id)
              and public.site_folder_has_room((storage.foldername(name))[1]));
alter policy album_objects_select on storage.objects
  using (bucket_id = 'event-album' and (storage.foldername(name))[1] in (select id::text from public.my_event_ids() id));
alter policy album_objects_owner_delete on storage.objects
  using (bucket_id = 'event-album' and (storage.foldername(name))[1] in (select id::text from public.my_event_ids() id));
alter policy vendor_files_select on storage.objects
  using (bucket_id = 'vendor-files' and (storage.foldername(name))[1] in (select id::text from public.my_event_ids() id));
alter policy vendor_files_delete on storage.objects
  using (bucket_id = 'vendor-files' and (storage.foldername(name))[1] in (select id::text from public.my_event_ids() id));
alter policy vendor_files_insert on storage.objects
  with check (bucket_id = 'vendor-files'
              and array_length(storage.foldername(name), 1) = 2
              and (storage.foldername(name))[1] in (select id::text from public.my_event_ids() id)
              and public.vendor_folder_has_room((storage.foldername(name))[1]));

-- ── 4. Host functions that asked "do I own it" ───────────────────────────────
-- Same bodies as before; the ownership test is now "do I manage it".
create or replace function public.restore_event_version(p_version bigint)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not exists (select 1 from public.event_versions v
                  where v.id = p_version and public.i_manage_event(v.event_id)) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  return public.event_apply_version(p_version, 'owner');
end $$;
revoke all on function public.restore_event_version(bigint) from public, anon;
grant execute on function public.restore_event_version(bigint) to authenticated;

create or replace function public.event_features(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not (public.i_manage_event(p_event) or (
       public.is_admin() and exists (select 1 from public.events e where e.id = p_event))) then
    return null;
  end if;
  return coalesce((
    select jsonb_object_agg(c.key, coalesce(f.value, c.default_value))
      from public.flag_catalog c
      left join public.event_flags f on f.event_id = p_event and f.key = c.key), '{}'::jsonb);
end $$;
revoke all on function public.event_features(uuid) from public, anon;
grant execute on function public.event_features(uuid) to authenticated;

create or replace function public.claim_ai_event_call(call_kind text, for_event uuid, per_hour integer default 10)
returns integer language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  uid         uuid := auth.uid();
  cap         int;
  used_event  int;
  used_hour   int;
  used_global int;
  global_cap  int;
begin
  if uid is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  if call_kind is null or char_length(call_kind) = 0 or char_length(call_kind) > 64 then
    raise exception 'call kind required';
  end if;
  if for_event is null or not public.i_manage_event(for_event) then
    raise exception 'event not found' using errcode = 'P0002';
  end if;

  per_hour := greatest(1, least(coalesce(per_hour, 10), 100));

  -- Always the same order — user, event, global — so two claims cannot deadlock.
  perform pg_advisory_xact_lock(hashtextextended('ai:' || uid::text || ':' || call_kind, 0));
  perform pg_advisory_xact_lock(hashtextextended('ai:event:' || for_event::text || ':' || call_kind, 0));
  perform pg_advisory_xact_lock(hashtextextended('ai:global', 0));

  select ai_daily_global into global_cap from public.usage_caps();
  select count(*) into used_global from public.ai_usage
   where created_at > now() - interval '1 day';
  if used_global >= global_cap then
    raise exception 'global ai limit reached' using errcode = '53400',
      hint = 'שירות הזיהוי האוטומטי עמוס היום.';
  end if;

  select coalesce((select s.ai_per_event_cap from public.app_settings s
                    where s.id = '00000000-0000-0000-0000-000000000001'), 30)
       + coalesce((select b.extra from public.ai_event_bonus b where b.event_id = for_event), 0)
    into cap;
  -- Per EVENT, whoever of its two managers asks: the event's allowance is one.
  select count(*) into used_event from public.ai_usage
   where event_id = for_event and kind = call_kind;
  if used_event >= cap then
    raise exception 'event ai limit reached' using errcode = '53400';
  end if;

  select count(*) into used_hour from public.ai_usage
   where user_id = uid and kind = call_kind and created_at > now() - interval '1 hour';
  if used_hour >= per_hour then
    raise exception 'rate limit reached' using errcode = '53400';
  end if;

  insert into public.ai_usage (user_id, kind, event_id) values (uid, call_kind, for_event);
  return cap - used_event - 1;
end $$;
revoke all on function public.claim_ai_event_call(text, uuid, integer) from public, anon;
grant execute on function public.claim_ai_event_call(text, uuid, integer) to authenticated;

create or replace function public.mark_personal_link_viewed(token_type text, token_value text, guest_token text)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  r record;
begin
  select * into r from public.personal_link_guest(token_type, token_value, guest_token);
  if r.event_id is null then return; end if;
  -- A manager checking the link they are about to send is not the guest.
  if auth.uid() is not null and (auth.uid() = r.owner_id or public.i_manage_event(r.event_id)) then return; end if;

  begin
    perform public.guest_throttle('view', r.event_id, 30, 600);
  exception when raise_exception then
    return;   -- rate limited: drop the stamp, never fail the page
  end;

  insert into public.guest_link_views as v (event_id, guest_id)
  values (r.event_id, left(r.guest_id, 64))
  on conflict (event_id, guest_id) do update
     set last_viewed_at = now(),
         views          = least(v.views + 1, 1000000)
   where v.last_viewed_at < now() - interval '1 minute';
end $$;
revoke all on function public.mark_personal_link_viewed(text, text, text) from public;
grant execute on function public.mark_personal_link_viewed(text, text, text) to anon, authenticated;

-- The package of an event shared with me — its plan only, never the owner's
-- payment details (subscriptions' own policy is the owner's rows).
create or replace function public.shared_event_plans()
returns table (event_id uuid, plan text, status text, expires_at timestamptz, started_at timestamptz, is_manually_managed boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select s.event_id, s.plan, s.status, s.expires_at, s.started_at, s.is_manually_managed
    from public.subscriptions s
    join public.event_managers m on m.event_id = s.event_id and m.user_id = auth.uid()
    join public.events e on e.id = s.event_id and e.deleted_at is null and e.user_id = s.user_id
   where s.status in ('active', 'trialing')
   order by s.started_at desc
$$;
revoke all on function public.shared_event_plans() from public, anon;
grant execute on function public.shared_event_plans() to authenticated;

-- ── 5. Inviting, accepting, leaving ──────────────────────────────────────────
-- The caller's address, and whether they proved it.
create or replace function public.my_confirmed_email()
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select lower(btrim(u.email)) from auth.users u
   where u.id = auth.uid() and u.email_confirmed_at is not null and coalesce(btrim(u.email), '') <> ''
$$;
revoke all on function public.my_confirmed_email() from public, anon, authenticated;

create or replace function public.invite_event_manager(p_event uuid, p_email text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  uid   uuid := auth.uid();
  e     public.events%rowtype;
  mail  text := lower(btrim(coalesce(p_email, '')));
  tok   text;
  inv   public.event_manager_invites%rowtype;
  n     integer;
begin
  if uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into e from public.events where id = p_event and user_id = uid and deleted_at is null for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if char_length(mail) > 254 or mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invite_bad_email' using errcode = '22023';
  end if;
  if exists (select 1 from public.event_managers m where m.event_id = e.id) then
    raise exception 'manager_limit — an event has at most 2 managers' using errcode = '23505',
      hint = 'לאירוע כבר יש שני מנהלים.';
  end if;
  -- The owner's own address: they already manage it. (Their own address only —
  -- nothing here looks up anyone else's account.)
  if mail = (select lower(btrim(u.email)) from auth.users u where u.id = uid) then
    raise exception 'invite_self' using errcode = '22023';
  end if;
  -- Ten a day per event: a typo is fixed by inviting again, a flood is not.
  select count(*) into n from public.event_manager_invites i
   where i.event_id = e.id and i.created_at > now() - interval '1 day';
  if n >= 10 then
    raise exception 'invite_rate — too many invitations today' using errcode = '53400';
  end if;

  update public.event_manager_invites i set revoked_at = now()
   where i.event_id = e.id and i.accepted_at is null and i.revoked_at is null;
  tok := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.event_manager_invites (event_id, email, token_hash, invited_by)
  values (e.id, mail, encode(sha256(convert_to(tok, 'UTF8')), 'hex'), uid)
  returning * into inv;
  return jsonb_build_object('invite_id', inv.id, 'email', inv.email, 'expires_at', inv.expires_at, 'token', tok);
end $$;
revoke all on function public.invite_event_manager(uuid, text) from public, anon;
grant execute on function public.invite_event_manager(uuid, text) to authenticated;

-- Who manages the event — for either of its managers.
create or replace function public.event_managers_of(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid();
  e   public.events%rowtype;
begin
  if uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into e from public.events where id = p_event and deleted_at is null;
  if not found or not public.i_manage_event(e.id) then raise exception 'not found' using errcode = 'P0002'; end if;
  return jsonb_build_object(
    'event_id', e.id,
    'i_am_owner', e.user_id = uid,
    'managers', (
      select coalesce(jsonb_agg(x.j order by x.ord), '[]'::jsonb) from (
        select 0 as ord, jsonb_build_object('role', 'owner', 'email', u.email, 'is_me', e.user_id = uid) as j
          from auth.users u where u.id = e.user_id
        union all
        select 1, jsonb_build_object('role', 'manager', 'email', u.email, 'is_me', m.user_id = uid, 'since', m.added_at)
          from public.event_managers m join auth.users u on u.id = m.user_id
         where m.event_id = e.id) x),
    -- The open invitation is the owner's business.
    'invite', case when e.user_id = uid then (
      select jsonb_build_object('id', i.id, 'email', i.email, 'created_at', i.created_at, 'expires_at', i.expires_at,
                                'expired', i.expires_at <= now())
        from public.event_manager_invites i
       where i.event_id = e.id and i.accepted_at is null and i.revoked_at is null) end);
end $$;
revoke all on function public.event_managers_of(uuid) from public, anon;
grant execute on function public.event_managers_of(uuid) to authenticated;

-- What an invitation link is about, for the person holding it, signed in.
create or replace function public.event_manager_invite_peek(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  i  public.event_manager_invites%rowtype;
  e  public.events%rowtype;
  me text := public.my_confirmed_email();
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_token is null or char_length(p_token) <> 64 then raise exception 'invite_not_found' using errcode = 'P0002'; end if;
  select * into i from public.event_manager_invites where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  if not found then raise exception 'invite_not_found' using errcode = 'P0002'; end if;
  select * into e from public.events where id = i.event_id and deleted_at is null;
  if not found then raise exception 'invite_not_found' using errcode = 'P0002'; end if;
  return jsonb_build_object(
    'event_name', e.name, 'event_type', e.type, 'event_date', e.date,
    'owner_email', (select public.mask_email(u.email) from auth.users u where u.id = e.user_id),
    'email_hint', public.mask_email(i.email),
    'state', case when i.accepted_at is not null then 'used'
                  when i.revoked_at is not null then 'revoked'
                  when i.expires_at <= now() then 'expired' else 'open' end,
    'email_matches', me is not null and me = i.email,
    'email_confirmed', me is not null,
    'already_manager', public.i_manage_event(e.id));
end $$;
revoke all on function public.event_manager_invite_peek(text) from public, anon;
grant execute on function public.event_manager_invite_peek(text) to authenticated;

-- The open invitations to MY confirmed address — offered in the app after
-- signing in, so a link is not even needed.
create or replace function public.my_manager_invites()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', i.id, 'event_name', e.name, 'event_type', e.type, 'event_date', e.date,
           'owner_email', (select u.email from auth.users u where u.id = e.user_id),
           'expires_at', i.expires_at) order by i.created_at desc), '[]'::jsonb)
    from public.event_manager_invites i
    join public.events e on e.id = i.event_id and e.deleted_at is null
   where auth.uid() is not null
     and i.email = public.my_confirmed_email()
     and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
     and e.user_id <> auth.uid()
     and not exists (select 1 from public.event_managers m where m.event_id = e.id)
$$;
revoke all on function public.my_manager_invites() from public, anon;
grant execute on function public.my_manager_invites() to authenticated;

-- Accept — by the link's token, or by the invitation's id from the app. Either
-- way the signed-in account's confirmed address must be the invited one.
create or replace function public.accept_event_manager_invite(p_token text default null, p_invite uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid();
  me  text := public.my_confirmed_email();
  i   public.event_manager_invites%rowtype;
  e   public.events%rowtype;
  n   integer;
begin
  if uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_token is not null then
    select * into i from public.event_manager_invites
     where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') for update;
  elsif p_invite is not null then
    select * into i from public.event_manager_invites where id = p_invite for update;
  end if;
  if not found or i.id is null then raise exception 'invite_not_found' using errcode = 'P0002'; end if;
  -- By id, only the invited address may even learn that it exists.
  if p_token is null and (me is null or me <> i.email) then raise exception 'invite_not_found' using errcode = 'P0002'; end if;

  select * into e from public.events where id = i.event_id and deleted_at is null for update;
  if not found then raise exception 'invite_not_found' using errcode = 'P0002'; end if;
  -- Already in: the link opened twice, or on a second device.
  if e.user_id = uid or exists (select 1 from public.event_managers m where m.event_id = e.id and m.user_id = uid) then
    return jsonb_build_object('event_id', e.id, 'local_id', e.payload ->> 'localId', 'name', e.name, 'already', true);
  end if;
  if i.accepted_at is not null or i.revoked_at is not null then
    raise exception 'invite_used' using errcode = 'P0001';
  end if;
  if i.expires_at <= now() then raise exception 'invite_expired' using errcode = 'P0001'; end if;
  if me is null then raise exception 'invite_unconfirmed' using errcode = 'P0001'; end if;
  if me <> i.email then raise exception 'invite_email_mismatch' using errcode = 'P0001'; end if;
  if exists (select 1 from public.event_managers m where m.event_id = e.id) then
    raise exception 'manager_limit — an event has at most 2 managers' using errcode = '23505',
      hint = 'לאירוע כבר יש שני מנהלים.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('event_managers:' || uid::text, 0));
  select count(*) into n from public.event_managers m where m.user_id = uid;
  if n >= 20 then raise exception 'manager_cap — at most 20 shared events per account' using errcode = '53400'; end if;

  insert into public.event_managers (event_id, user_id, invited_by) values (e.id, uid, i.invited_by);
  update public.event_manager_invites set accepted_at = now(), accepted_by = uid where id = i.id;
  return jsonb_build_object('event_id', e.id, 'local_id', e.payload ->> 'localId', 'name', e.name, 'already', false);
end $$;
revoke all on function public.accept_event_manager_invite(text, uuid) from public, anon;
grant execute on function public.accept_event_manager_invite(text, uuid) to authenticated;

-- "לא תודה" — by the invited address only.
create or replace function public.decline_event_manager_invite(p_invite uuid)
returns boolean language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  me text := public.my_confirmed_email();
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  update public.event_manager_invites i set revoked_at = now()
   where i.id = p_invite and me is not null and i.email = me
     and i.accepted_at is null and i.revoked_at is null;
  if not found then raise exception 'invite_not_found' using errcode = 'P0002'; end if;
  return true;
end $$;
revoke all on function public.decline_event_manager_invite(uuid) from public, anon;
grant execute on function public.decline_event_manager_invite(uuid) to authenticated;

-- The owner: remove the second manager, and cancel an open invitation.
create or replace function public.remove_event_manager(p_event uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  nm integer;
  ni integer;
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not exists (select 1 from public.events e where e.id = p_event and e.user_id = auth.uid() and e.deleted_at is null) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  delete from public.event_managers m where m.event_id = p_event;
  get diagnostics nm = row_count;
  update public.event_manager_invites i set revoked_at = now()
   where i.event_id = p_event and i.accepted_at is null and i.revoked_at is null;
  get diagnostics ni = row_count;
  return jsonb_build_object('removed', nm, 'invites_cancelled', ni);
end $$;
revoke all on function public.remove_event_manager(uuid) from public, anon;
grant execute on function public.remove_event_manager(uuid) to authenticated;

-- The co-manager: leave. The event stays with its owner, untouched.
create or replace function public.leave_managed_event(p_event uuid)
returns boolean language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  delete from public.event_managers m where m.event_id = p_event and m.user_id = auth.uid();
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  return true;
end $$;
revoke all on function public.leave_managed_event(uuid) from public, anon;
grant execute on function public.leave_managed_event(uuid) to authenticated;

-- ── 6. The admin panel ───────────────────────────────────────────────────────
create or replace function public.admin_event_managers(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  e public.events%rowtype;
begin
  perform public.admin_assert('read');
  select * into e from public.events where id = p_event;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  return jsonb_build_object(
    'event_id', e.id,
    'owner', (select jsonb_build_object('user_id', u.id, 'email', u.email) from auth.users u where u.id = e.user_id),
    'managers', coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'email', u.email, 'since', m.added_at))
                            from public.event_managers m left join auth.users u on u.id = m.user_id
                           where m.event_id = e.id), '[]'::jsonb),
    'invite', (select jsonb_build_object('email', i.email, 'created_at', i.created_at, 'expires_at', i.expires_at)
                 from public.event_manager_invites i
                where i.event_id = e.id and i.accepted_at is null and i.revoked_at is null));
end $$;
revoke all on function public.admin_event_managers(uuid) from public, anon;
grant execute on function public.admin_event_managers(uuid) to authenticated;

create or replace function public.admin_remove_event_manager(p_event uuid, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  before_ jsonb;
  nm      integer;
  ni      integer;
  v_audit bigint;
begin
  perform public.admin_assert('write');
  if not exists (select 1 from public.events e where e.id = p_event) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  select jsonb_build_object('managers', coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'email', u.email)), '[]'::jsonb))
    into before_
    from public.event_managers m left join auth.users u on u.id = m.user_id where m.event_id = p_event;
  delete from public.event_managers m where m.event_id = p_event;
  get diagnostics nm = row_count;
  update public.event_manager_invites i set revoked_at = now()
   where i.event_id = p_event and i.accepted_at is null and i.revoked_at is null;
  get diagnostics ni = row_count;
  v_audit := public.admin_log('event.remove_manager', 'event', p_event::text, before_,
                              jsonb_build_object('removed', nm, 'invites_cancelled', ni), p_note);
  return jsonb_build_object('removed', nm, 'invites_cancelled', ni, 'audit_id', v_audit);
end $$;
revoke all on function public.admin_remove_event_manager(uuid, text) from public, anon;
grant execute on function public.admin_remove_event_manager(uuid, text) to authenticated;
