-- =============================================================================
-- Migration: 20261213000100_admin_panel
-- WORKPLAN 176 (admin panel v2), spec §5. Depends on every migration before it:
--   profiles / events / subscriptions / is_admin   (20260524000000)
--   app_settings + the five caps                   (20260524000002, 20261004000000, 20261210000000)
--   ai_usage + ai_event_bonus                      (20260811040000, 20261210000000)
--   error_reports / feedback / rsvp_responses / gifts / album_photos /
--   guest_submissions / collab_guests              (earlier pages migrations)
--   safe_iso_date                                  (20260930000100)
--
-- WHAT THIS IS
--   The server layer of the new admin panel. Every admin read and every admin
--   write goes through an `admin_*` SECURITY DEFINER function that first calls
--   admin_assert() and, for a write, records one row in admin_audit_log in the
--   same transaction. The panel never writes a customer's `events` row or guest
--   data: per-event controls live in admin-only side tables (ai_event_bonus,
--   event_flags, admin_notes).
--
-- WHAT IT CHANGES FOR CUSTOMERS
--   Nothing they can see. It adds tables no customer can read, functions only
--   an admin can run (plus event_features(), which answers an event's owner
--   with `{}` while the catalog is empty), indexes, and drops two admin UPDATE
--   policies nothing uses (F1, F2 — names confirmed read-only against
--   production on 13.12 with a pg_policies select).
--
-- NOT APPLIED TO PRODUCTION BY THE NIGHT RUN. WORKPLAN 193: migrations are
-- written to files and run after the owner says yes. Replayed twice, on top of
-- every earlier migration, by qa/adminRpcSql.mjs (PostgreSQL 16).
--
-- Safe to run more than once: IF NOT EXISTS, CREATE OR REPLACE, DROP … IF
-- EXISTS throughout. Supabase grants EXECUTE on a new function to anon by
-- default (164 hit this once), so every function below is followed by an
-- explicit revoke.
-- =============================================================================


-- ── 1. Infrastructure ────────────────────────────────────────────────────────

-- Trigram search (spec D8). In `extensions`, where Supabase keeps extensions.
create extension if not exists pg_trgm with schema extensions;

-- 1a. The one gate. 42501 'admin only' unless profiles.role = 'admin' for the
-- caller. Once the caller has a VERIFIED MFA factor, a session that has not
-- passed it (aal1) is refused with 42501 'mfa required' (spec D15) — no factor
-- exists today and there is no screen to create one, so nothing can lock the
-- owner out tonight. p_need ('read' | 'write') is accepted for a future
-- read-only support role (D16); only 'admin' passes either today.
create or replace function public.admin_assert(p_need text default 'write')
returns void
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  uid uuid := auth.uid();
begin
  if p_need is null or p_need not in ('read', 'write') then
    raise exception 'admin_assert: bad need %', p_need using errcode = '22023';
  end if;
  if uid is null or not exists (
       select 1 from public.profiles p where p.id = uid and p.role = 'admin') then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2' and exists (
       select 1 from auth.mfa_factors f
        where f.user_id = uid and f.status::text = 'verified') then
    raise exception 'mfa required' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.admin_assert(text) from public, anon, authenticated;

-- 1b. The append-only audit log. No policies: nobody reads or writes it except
-- through the definer functions below.
create table if not exists public.admin_audit_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  actor       uuid not null,
  actor_email text,
  action      text not null,
  target_type text,
  target_id   text,
  before      jsonb,
  after       jsonb,
  note        text check (note is null or char_length(note) <= 500)
);
create index if not exists admin_audit_log_at on public.admin_audit_log (at desc);
create index if not exists admin_audit_log_target on public.admin_audit_log (target_type, target_id, at desc);
alter table public.admin_audit_log enable row level security;
revoke all on table public.admin_audit_log from public, anon, authenticated;

-- Internal: every write function calls it before returning. Not granted.
create or replace function public.admin_log(
  p_action text, p_target_type text, p_target_id text,
  p_before jsonb, p_after jsonb, p_note text)
returns bigint
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_id bigint;
begin
  insert into public.admin_audit_log (actor, actor_email, action, target_type, target_id, before, after, note)
  values (auth.uid(),
          (select p.email from public.profiles p where p.id = auth.uid()),
          p_action, p_target_type, p_target_id, p_before, p_after,
          nullif(left(btrim(coalesce(p_note, '')), 500), ''))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.admin_log(text, text, text, jsonb, jsonb, text) from public, anon, authenticated;

-- 1c. Internal notes on a customer or an event.
create table if not exists public.admin_notes (
  target_type text not null check (target_type in ('user', 'event')),
  target_id   uuid not null,
  body        text not null check (char_length(body) <= 2000),
  updated_by  uuid,
  updated_at  timestamptz not null default now(),
  primary key (target_type, target_id)
);
alter table public.admin_notes enable row level security;
revoke all on table public.admin_notes from public, anon, authenticated;

-- 1d. Per-event switches (spec D2, D3). The catalog holds the label, help text
-- and bounds, so the panel renders switches from data. It ships EMPTY: a switch
-- exists only together with the server code that reads it (186, and 59's
-- lesson). The harness inserts a test key.
create table if not exists public.flag_catalog (
  key           text primary key,
  kind          text not null check (kind in ('bool', 'int')),
  default_value jsonb not null,
  label_he      text,
  help_he       text,
  guest_visible boolean not null default false,
  min_int       integer,
  max_int       integer
);
alter table public.flag_catalog enable row level security;
revoke all on table public.flag_catalog from public, anon, authenticated;

create table if not exists public.event_flags (
  event_id uuid not null references public.events (id) on delete cascade,
  key      text not null references public.flag_catalog (key),
  value    jsonb not null,
  note     text check (note is null or char_length(note) <= 500),
  set_by   uuid not null,
  set_at   timestamptz not null default now(),
  primary key (event_id, key)
);
create index if not exists event_flags_key on public.event_flags (key);
alter table public.event_flags enable row level security;
revoke all on table public.event_flags from public, anon, authenticated;

-- 1e. The customer read path for the switches: the effective map
-- {key: override ?? default} for an event the caller owns (or any event, for
-- an admin); NULL for anyone else's event. Granted to authenticated, never to
-- anon. Guest pages will get the guest_visible subset inside
-- public_event_by_token when the first guest-visible key ships — that function
-- is not touched here. No customer hook reads this yet: there is no key.
create or replace function public.event_features(p_event uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not exists (
       select 1 from public.events e
        where e.id = p_event and (e.user_id = auth.uid() or public.is_admin())) then
    return null;
  end if;
  return coalesce((
    select jsonb_object_agg(c.key, coalesce(f.value, c.default_value))
      from public.flag_catalog c
      left join public.event_flags f on f.event_id = p_event and f.key = c.key), '{}'::jsonb);
end;
$$;
revoke all on function public.event_features(uuid) from public, anon;
grant execute on function public.event_features(uuid) to authenticated;

-- 1f. The entitlement rule in SQL — a port of src/utils/entitlement.js, so the
-- panel's lists can show a package without shipping every purchase to the
-- browser. Same rule: a row is live when status is active/trialing and
-- expires_at is null or in the future; it is account-wide only when
-- event_id is null AND is_manually_managed (an admin comp); an orphaned paid
-- row grants nothing; free < pro < enterprise. Only the owner's rows count
-- (the client only ever sees its own). qa/adminRpcSql.mjs compares both over a
-- fixture matrix. Internal: not granted.
create or replace function public.event_entitlement_plan(p_event uuid)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce((
    select s.plan
      from public.events e
      join public.subscriptions s on s.user_id = e.user_id
     where e.id = p_event
       and s.status in ('active', 'trialing')
       and (s.expires_at is null or s.expires_at > now())
       and (s.event_id = e.id or (s.event_id is null and s.is_manually_managed is true))
       and s.plan in ('pro', 'enterprise')
     order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc
     limit 1), 'free');
$$;
revoke all on function public.event_entitlement_plan(uuid) from public, anon, authenticated;

create or replace function public.account_best_plan(p_user uuid)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce((
    select s.plan
      from public.subscriptions s
     where s.user_id = p_user
       and s.status in ('active', 'trialing')
       and (s.expires_at is null or s.expires_at > now())
       and (s.event_id is not null or s.is_manually_managed is true)
       and s.plan in ('pro', 'enterprise')
     order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc
     limit 1), 'free');
$$;
revoke all on function public.account_best_plan(uuid) from public, anon, authenticated;

-- 1g. Small internal helpers. All definer + fixed search_path like the rest,
-- none granted.

-- A LIKE pattern for a search box: lower-cased, `\ % _` escaped so they match
-- themselves, wrapped in %…%. NULL for anything shorter than 2 characters.
create or replace function public.admin_like(p_q text)
returns text
language sql immutable security definer set search_path = public, pg_temp
as $$
  select case when char_length(btrim(coalesce(p_q, ''))) < 2 then null
              else '%' || replace(replace(replace(lower(btrim(p_q)), '\', '\\'), '%', '\%'), '_', '\_') || '%' end;
$$;
revoke all on function public.admin_like(text) from public, anon, authenticated;

-- A pasted id matches exactly; anything else is NULL.
create or replace function public.admin_uuid(p_q text)
returns uuid
language sql immutable security definer set search_path = public, pg_temp
as $$
  select case when btrim(coalesce(p_q, '')) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then btrim(p_q)::uuid end;
$$;
revoke all on function public.admin_uuid(text) from public, anon, authenticated;

-- The list contract: p_limit clamped to 1..100, default 50.
create or replace function public.admin_clamp(p_limit integer)
returns integer
language sql immutable security definer set search_path = public, pg_temp
as $$ select least(greatest(coalesce(p_limit, 50), 1), 100); $$;
revoke all on function public.admin_clamp(integer) from public, anon, authenticated;

-- Error grouping (spec §4.10): kind + the first line of the message (200
-- chars) + the route with ids, tokens and digits replaced by :id.
create or replace function public.admin_route_norm(p_route text)
returns text
language sql immutable security definer set search_path = public, pg_temp
as $$
  select regexp_replace(
           regexp_replace(
             regexp_replace(split_part(coalesce(p_route, ''), '?', 1),
               '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', ':id', 'gi'),
             '/[A-Za-z0-9_-]{16,}', '/:id', 'g'),
           '[0-9]+', ':id', 'g');
$$;
revoke all on function public.admin_route_norm(text) from public, anon, authenticated;

create or replace function public.admin_error_fp(p_kind text, p_message text, p_route text)
returns text
language sql immutable security definer set search_path = public, pg_temp
as $$
  select md5(coalesce(p_kind, '') || '|' ||
             left(split_part(coalesce(p_message, ''), E'\n', 1), 200) || '|' ||
             public.admin_route_norm(p_route));
$$;
revoke all on function public.admin_error_fp(text, text, text) from public, anon, authenticated;

-- Events that reached their AI cap for some kind (setting + bonus) and had a
-- call in the last p_days days. One definition for the overview's queue and
-- the events list's `ai_capped` filter, so the number and the list agree.
create or replace function public.admin_ai_capped_events(p_days integer)
returns table (event_id uuid)
language sql stable security definer set search_path = public, pg_temp
as $$
  with cap as (
    select coalesce((select s.ai_per_event_cap from public.app_settings s
                      where s.id = '00000000-0000-0000-0000-000000000001'), 30) as c
  ), recent as (
    select distinct u.event_id from public.ai_usage u
     where u.event_id is not null
       and u.created_at > now() - make_interval(days => greatest(coalesce(p_days, 7), 1))
  ), used as (
    select u.event_id, u.kind, count(*) as n
      from public.ai_usage u
     where u.event_id in (select r.event_id from recent r)
     group by u.event_id, u.kind
  )
  select distinct used.event_id
    from used
    cross join cap
    left join public.ai_event_bonus b on b.event_id = used.event_id
   where used.n >= cap.c + coalesce(b.extra, 0);
$$;
revoke all on function public.admin_ai_capped_events(integer) from public, anon, authenticated;

-- Accounts at 80% or more of max_events_per_user or of max_user_payload_bytes
-- (the same stored-size measure the abuse-caps trigger sums). This is the one
-- full pass over events in the panel; qa/adminRpcSql.mjs times it at 100k.
create or replace function public.admin_near_cap_users()
returns table (user_id uuid)
language sql stable security definer set search_path = public, pg_temp
as $$
  select e.user_id
    from public.events e
   cross join public.usage_caps() c
   group by e.user_id, c.max_events, c.max_user_bytes
  having count(*) >= ceil(c.max_events * 0.8)
      or sum(pg_column_size(e.payload)) >= c.max_user_bytes * 0.8;
$$;
revoke all on function public.admin_near_cap_users() from public, anon, authenticated;

-- A bad cursor is the caller's mistake, not a crash.
create or replace function public.admin_cursor_ts(p_cursor jsonb)
returns timestamptz
language plpgsql immutable security definer set search_path = public, pg_temp
as $$
begin
  return (p_cursor ->> 'k')::timestamptz;
exception when others then
  raise exception 'bad cursor' using errcode = '22023';
end;
$$;
revoke all on function public.admin_cursor_ts(jsonb) from public, anon, authenticated;

create or replace function public.admin_cursor_id(p_cursor jsonb)
returns text
language plpgsql immutable security definer set search_path = public, pg_temp
as $$
begin
  if p_cursor ->> 'id' is null then
    raise exception 'bad cursor' using errcode = '22023';
  end if;
  return p_cursor ->> 'id';
end;
$$;
revoke all on function public.admin_cursor_id(jsonb) from public, anon, authenticated;


-- ── 2. Read functions ────────────────────────────────────────────────────────
-- Each starts with admin_assert('read'). Lists take a cursor and a limit and
-- return {rows, next_cursor, total, total_capped}: keyset paging on
-- (sort key, id), the limit clamped to 1..100, `total` counted only on the
-- first page and only up to 10,001 rows. Sort keys are whitelisted; anything
-- else falls back to the default. events.payload never appears in a list.
-- Dates are compared in Jerusalem through safe_iso_date (bug class 2).

-- 2a. Who am I. The guard's first call.
create or replace function public.admin_whoami()
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
begin
  perform public.admin_assert('read');
  return (
    select jsonb_build_object(
      'user_id', p.id,
      'role', p.role,
      'email', p.email,
      'aal', coalesce(auth.jwt() ->> 'aal', 'aal1'),
      'mfa_enrolled', exists (select 1 from auth.mfa_factors f
                               where f.user_id = p.id and f.status::text = 'verified'))
      from public.profiles p where p.id = auth.uid());
end;
$$;
revoke all on function public.admin_whoami() from public, anon;
grant execute on function public.admin_whoami() to authenticated;

-- 2b. The home screen, in one call.
create or replace function public.admin_overview()
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_today  date := (now() at time zone 'Asia/Jerusalem')::date;
  v_month  timestamptz := date_trunc('month', now() at time zone 'Asia/Jerusalem') at time zone 'Asia/Jerusalem';
  v_cap    integer;
  v_storage jsonb;
  v_purge  jsonb;
begin
  perform public.admin_assert('read');
  select c.ai_daily_global into v_cap from public.usage_caps() c;

  -- Storage and the nightly photo purge are read defensively: a missing grant
  -- or schema degrades to null, never to an error on the home screen.
  begin
    execute $q$select jsonb_build_object('objects', count(*),
                 'bytes', coalesce(sum(case when (o.metadata ->> 'size') ~ '^\d+$'
                                            then (o.metadata ->> 'size')::bigint end), 0))
                 from storage.objects o$q$ into v_storage;
  exception when others then v_storage := null;
  end;
  begin
    execute $q$select jsonb_build_object('last_run_at', d.start_time, 'last_status', d.status)
                 from cron.job_run_details d join cron.job j on j.jobid = d.jobid
                where j.jobname = 'purge-event-photos'
                order by d.start_time desc limit 1$q$ into v_purge;
  exception when others then v_purge := null;
  end;

  return jsonb_build_object(
    'users', jsonb_build_object(
      'total', (select count(*) from public.profiles),
      'week',  (select count(*) from public.profiles where created_at >= now() - interval '7 days'),
      'month', (select count(*) from public.profiles where created_at >= v_month)),
    'events', jsonb_build_object(
      'total',     (select count(*) from public.events),
      'week_new',  (select count(*) from public.events where created_at >= now() - interval '7 days'),
      'next30',    (select count(*) from public.events where public.safe_iso_date(date) between v_today and v_today + 30),
      'this_week', (select count(*) from public.events where public.safe_iso_date(date) between v_today and v_today + 7)),
    -- A live purchase by the entitlement rule (entitlement.js, 20260928000200):
    -- active or trialing, unexpired, AND attached — to an event, or account-wide
    -- as an admin comp. A paid row whose event was deleted grants nothing and is
    -- not counted; the purchases screen's header leaves it out too, and the two
    -- disagreed when it was counted here (review 13.12).
    'purchases', jsonb_build_object(
      'live',     (select count(*) from public.subscriptions s
                    where s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now())
                      and (s.event_id is not null or s.is_manually_managed)),
      'month',    (select count(*) from public.subscriptions s
                    where s.created_at >= v_month
                      and s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now())
                      and (s.event_id is not null or s.is_manually_managed)),
      'past_due', (select count(*) from public.subscriptions s
                    where s.payment_past_due
                      and s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now())
                      and (s.event_id is not null or s.is_manually_managed))),
    'queue', jsonb_build_object(
      'errors_unseen_groups', (select count(distinct public.admin_error_fp(r.kind, r.message, r.route))
                                 from public.error_reports r where r.seen = false),
      'feedback_unseen',      (select count(*) from public.feedback f where f.seen = false),
      -- The same rolling 24 hours claim_ai_event_call compares with the cap.
      'ai_today',             (select count(*) from public.ai_usage u where u.created_at > now() - interval '1 day'),
      'ai_cap',               v_cap,
      'ai_capped_events_7d',  (select count(*) from public.admin_ai_capped_events(7)),
      'near_cap_accounts',    (select count(*) from public.admin_near_cap_users())),
    'upcoming', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'date', x.date, 'days', x.sd - v_today) order by x.sd, x.id)
        from (select e.id, e.name, e.date, public.safe_iso_date(e.date) as sd
                from public.events e
               where public.safe_iso_date(e.date) >= v_today
               order by public.safe_iso_date(e.date), e.id
               limit 5) x), '[]'::jsonb),
    'recent_users', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'email', x.email, 'created_at', x.created_at,
                         'events', (select count(*) from public.events e where e.user_id = x.id))
                       order by x.created_at desc, x.id desc)
        from (select p.id, p.email, p.created_at from public.profiles p
               order by p.created_at desc, p.id desc limit 5) x), '[]'::jsonb),
    'storage', v_storage,
    'photo_purge', v_purge,
    'generated_at', now());
end;
$$;
revoke all on function public.admin_overview() from public, anon;
grant execute on function public.admin_overview() to authenticated;

-- 2c. Customers.
create or replace function public.admin_list_users(
  p_q text default null, p_filter text default 'all', p_sort text default 'created',
  p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim   integer := public.admin_clamp(p_limit);
  v_pat   text := public.admin_like(p_q);
  v_id    uuid := public.admin_uuid(p_q);
  w       text[] := array['true'];
  v_where text;
  v_cur   text := 'true';
  v_rows  jsonb;
  v_last  jsonb;
  v_next  jsonb;
  v_total integer;
begin
  perform public.admin_assert('read');
  -- p_sort: 'created' only (the index is profiles(created_at desc, id desc)).

  if v_id is not null then
    w := w || format('p.id = %L::uuid', v_id);
  elsif v_pat is not null then
    w := w || format('(lower(p.email) like %1$L or lower(p.full_name) like %1$L)', v_pat);
  end if;

  w := w || case coalesce(p_filter, 'all')
    when 'week'        then $w$p.created_at >= now() - interval '7 days'$w$
    when 'with_events' then 'exists (select 1 from public.events e where e.user_id = p.id)'
    when 'no_events'   then 'not exists (select 1 from public.events e where e.user_id = p.id)'
    when 'paid'        then $w$exists (select 1 from public.subscriptions s
                                where s.user_id = p.id and s.status in ('active', 'trialing')
                                  and (s.expires_at is null or s.expires_at > now())
                                  and (s.event_id is not null or s.is_manually_managed is true)
                                  and s.plan in ('pro', 'enterprise'))$w$
    when 'admins'      then $w$p.role = 'admin'$w$
    when 'near_cap'    then 'p.id in (select n.user_id from public.admin_near_cap_users() n)'
    else 'true' end;
  v_where := array_to_string(w, ' and ');

  if p_cursor is not null then
    v_cur := format('(p.created_at, p.id) < (%L::timestamptz, %L::uuid)',
                    public.admin_cursor_ts(p_cursor), public.admin_cursor_id(p_cursor));
  end if;

  execute format($q$
    with page as (
      select p.id, p.created_at from public.profiles p
       where %1$s and %2$s
       order by p.created_at desc, p.id desc
       limit %3$s)
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', p.id, 'email', p.email, 'full_name', p.full_name, 'role', p.role,
             'created_at', p.created_at,
             'last_sign_in_at', u.last_sign_in_at,
             'email_confirmed_at', u.email_confirmed_at,
             'banned_until', u.banned_until,
             'event_count', (select count(*) from public.events e where e.user_id = p.id),
             'best_plan', public.account_best_plan(p.id))
           order by pg.created_at desc, pg.id desc), '[]'::jsonb)
      from page pg
      join public.profiles p on p.id = pg.id
      left join auth.users u on u.id = p.id
  $q$, v_where, v_cur, v_lim + 1) into v_rows;

  if jsonb_array_length(v_rows) > v_lim then
    v_last := v_rows -> (v_lim - 1);
    v_rows := v_rows - v_lim;
    v_next := jsonb_build_object('k', v_last -> 'created_at', 'id', v_last -> 'id');
  end if;

  if p_cursor is null then
    execute format('select count(*) from (select 1 from public.profiles p where %s limit 10001) t', v_where)
       into v_total;
  end if;

  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next,
    'total', least(v_total, 10000), 'total_capped', coalesce(v_total > 10000, false));
end;
$$;
revoke all on function public.admin_list_users(text, text, text, jsonb, integer) from public, anon;
grant execute on function public.admin_list_users(text, text, text, jsonb, integer) to authenticated;

-- 2d. One customer.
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
           'best_plan', public.account_best_plan(p.id))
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
        from (select * from public.events x where x.user_id = p_id
               order by x.updated_at desc, x.id desc limit 200) e), '[]'::jsonb),
    'purchases', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id, 'event_id', s.event_id,
               'event_name', (select e.name from public.events e where e.id = s.event_id),
               'plan', s.plan, 'status', s.status,
               'is_manually_managed', s.is_manually_managed, 'payment_past_due', s.payment_past_due,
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

-- 2e. Events. p_type takes the HEBREW event type (bug class 1).
create or replace function public.admin_list_events(
  p_q text default null, p_when text default 'all', p_type text default null,
  p_flag text default null, p_owner uuid default null, p_sort text default 'updated',
  p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim   integer := public.admin_clamp(p_limit);
  v_today date := (now() at time zone 'Asia/Jerusalem')::date;
  v_pat   text := public.admin_like(p_q);
  v_id    uuid := public.admin_uuid(p_q);
  v_sort  text := case when p_sort in ('updated', 'date', 'created') then p_sort else 'updated' end;
  v_desc  boolean := false;
  w       text[] := array['true'];
  v_where text;
  v_cur   text := 'true';
  v_ord   text;
  v_k     date;
  v_b     integer;
  v_c0    text;
  v_c1    text;
  v_c2    text;
  v_page  text;
  v_cid   text;
  v_rows  jsonb;
  v_last  jsonb;
  v_next  jsonb;
  v_total integer;
begin
  perform public.admin_assert('read');

  if v_id is not null then
    w := w || format('(e.id = %1$L::uuid or e.user_id = %1$L::uuid)', v_id);
  elsif v_pat is not null then
    -- A union of three index-backed matches, not one OR across a join.
    w := w || format($w$e.id in (
        select x.id from public.events x where lower(x.name) like %1$L
        union select x.id from public.events x where lower(x.venue) like %1$L
        union select x.id from public.events x join public.profiles o on o.id = x.user_id
               where lower(o.email) like %1$L)$w$, v_pat);
  end if;

  w := w || case coalesce(p_when, 'all')
    when 'week'   then format('public.safe_iso_date(e.date) between %L::date and %L::date', v_today, v_today + 7)
    when '30d'    then format('public.safe_iso_date(e.date) between %L::date and %L::date', v_today, v_today + 30)
    when 'past'   then format('public.safe_iso_date(e.date) < %L::date', v_today)
    when 'nodate' then 'public.safe_iso_date(e.date) is null'
    else 'true' end;
  if p_type is not null and p_type <> '' then
    w := w || format('e.type = %L', p_type);
  end if;
  w := w || case coalesce(p_flag, '')
    when 'has_override' then '(exists (select 1 from public.ai_event_bonus b where b.event_id = e.id)
                               or exists (select 1 from public.event_flags f where f.event_id = e.id))'
    when 'ai_capped'    then 'e.id in (select c.event_id from public.admin_ai_capped_events(7) c)'
    else 'true' end;
  if p_owner is not null then
    w := w || format('e.user_id = %L::uuid', p_owner);
  end if;
  v_where := array_to_string(w, ' and ');

  -- Sort and keyset. `date` is upcoming first (spec §4.4); in the `past` view
  -- it runs most-recent first. In `all` it is three runs: upcoming ascending
  -- from today, then the past most-recent first, then undated. It used to be
  -- one ascending run, so the dashboard's "לכל האירועים" beside "אירועים
  -- קרובים" opened on events from years ago (review 13.12).
  -- Each run is its own index-backed slice of events (safe_iso_date(date), id)
  -- — one ORDER BY over a bucket expression read all 100,000 rows (Seq Scan,
  -- 1.7 s in qa/adminRpcSql.mjs scale). The cursor carries the run: {b, k, id};
  -- runs before it are skipped, runs after it start from their beginning.
  if v_sort = 'date' and coalesce(p_when, 'all') = 'all' then
    v_ord := format('case when %%1$ssd >= %1$L::date then 0 when %%1$ssd < %1$L::date then 1 else 2 end, '
                 || 'case when %%1$ssd >= %1$L::date then %%1$ssd end asc, '
                 || 'case when %%1$ssd < %1$L::date then %%1$ssd end desc, '
                 || 'case when %%1$ssd < %1$L::date then null else %%1$sid end asc, '
                 || 'case when %%1$ssd < %1$L::date then %%1$sid end desc', v_today);
    v_c0 := 'true'; v_c1 := 'true'; v_c2 := 'true';
    if p_cursor is not null then
      v_cid := public.admin_cursor_id(p_cursor);
      begin
        v_b := (p_cursor ->> 'b')::integer;
        v_k := (p_cursor ->> 'k')::date;
      exception when others then
        raise exception 'bad cursor' using errcode = '22023';
      end;
      if v_b is null or v_b not in (0, 1, 2) or (v_b < 2 and v_k is null) then
        raise exception 'bad cursor' using errcode = '22023';
      end if;
      if v_b = 0 then
        v_c0 := format('(public.safe_iso_date(e.date) > %1$L::date or (public.safe_iso_date(e.date) = %1$L::date and e.id > %2$L::uuid))', v_k, v_cid);
      elsif v_b = 1 then
        v_c0 := 'false';
        v_c1 := format('(public.safe_iso_date(e.date) < %1$L::date or (public.safe_iso_date(e.date) = %1$L::date and e.id < %2$L::uuid))', v_k, v_cid);
      else
        v_c0 := 'false'; v_c1 := 'false';
        v_c2 := format('e.id > %L::uuid', v_cid);
      end if;
    end if;
    v_page := format($p$
      select x.* from (
        (select e.id, e.updated_at, e.created_at, public.safe_iso_date(e.date) as sd from public.events e
          where %1$s and public.safe_iso_date(e.date) >= %2$L::date and %3$s
          order by public.safe_iso_date(e.date) asc, e.id asc limit %6$s)
        union all
        (select e.id, e.updated_at, e.created_at, public.safe_iso_date(e.date) as sd from public.events e
          where %1$s and public.safe_iso_date(e.date) < %2$L::date and %4$s
          order by public.safe_iso_date(e.date) desc, e.id desc limit %6$s)
        union all
        (select e.id, e.updated_at, e.created_at, public.safe_iso_date(e.date) as sd from public.events e
          where %1$s and public.safe_iso_date(e.date) is null and %5$s
          order by e.id asc limit %6$s)) x
      order by %7$s
      limit %6$s$p$, v_where, v_today, v_c0, v_c1, v_c2, v_lim + 1, format(v_ord, 'x.'));
  elsif v_sort = 'date' then
    v_desc := coalesce(p_when, 'all') = 'past';
    v_ord := case when v_desc then '%1$ssd desc nulls first, %1$sid desc'
                  else '%1$ssd asc nulls last, %1$sid asc' end;
    if p_cursor is not null then
      v_cid := public.admin_cursor_id(p_cursor);
      begin
        v_k := (p_cursor ->> 'k')::date;
      exception when others then
        raise exception 'bad cursor' using errcode = '22023';
      end;
      if v_desc then
        v_cur := format('(public.safe_iso_date(e.date) < %1$L::date or (public.safe_iso_date(e.date) = %1$L::date and e.id < %2$L::uuid))', v_k, v_cid);
      elsif v_k is null then
        v_cur := format('(public.safe_iso_date(e.date) is null and e.id > %L::uuid)', v_cid);
      else
        v_cur := format('(public.safe_iso_date(e.date) > %1$L::date or (public.safe_iso_date(e.date) = %1$L::date and e.id > %2$L::uuid) or public.safe_iso_date(e.date) is null)', v_k, v_cid);
      end if;
    end if;
  else
    v_ord := format('%%1$s%1$s desc, %%1$sid desc', v_sort || '_at');
    if p_cursor is not null then
      v_cur := format('(e.%1$s, e.id) < (%2$L::timestamptz, %3$L::uuid)', v_sort || '_at',
                      public.admin_cursor_ts(p_cursor), public.admin_cursor_id(p_cursor));
    end if;
  end if;

  if v_page is null then
    v_page := format('select e.id, e.updated_at, e.created_at, public.safe_iso_date(e.date) as sd
                        from public.events e where %s and %s order by %s limit %s',
                     v_where, v_cur, format(v_ord, ''), v_lim + 1);
  end if;

  execute format($q$
    with page as (%1$s)
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date,
             'days', pg.sd - %6$L::date,
             'venue', e.venue, 'owner_id', e.user_id, 'owner_email', o.email,
             'guest_count', e.guest_count, 'table_count', e.table_count, 'seated_pct', e.seated_pct,
             'rsvp_count', (select count(*) from public.rsvp_responses r where r.event_id = e.id),
             'plan', public.event_entitlement_plan(e.id),
             'has_override', exists (select 1 from public.ai_event_bonus b where b.event_id = e.id)
                          or exists (select 1 from public.event_flags f where f.event_id = e.id),
             'updated_at', e.updated_at, 'created_at', e.created_at)
           order by %5$s), '[]'::jsonb)
      from page pg
      join public.events e on e.id = pg.id
      left join public.profiles o on o.id = e.user_id
  $q$, v_page, null, null, null, format(v_ord, 'pg.'), v_today) into v_rows;

  if jsonb_array_length(v_rows) > v_lim then
    v_last := v_rows -> (v_lim - 1);
    v_rows := v_rows - v_lim;
    v_next := jsonb_build_object(
      'k', case v_sort when 'date' then to_jsonb(public.safe_iso_date(v_last ->> 'date'))
                       when 'created' then v_last -> 'created_at'
                       else v_last -> 'updated_at' end,
      'id', v_last -> 'id');
    if v_sort = 'date' and coalesce(p_when, 'all') = 'all' then
      v_next := v_next || jsonb_build_object('b',
        case when public.safe_iso_date(v_last ->> 'date') is null then 2
             when public.safe_iso_date(v_last ->> 'date') >= v_today then 0 else 1 end);
    end if;
  end if;

  if p_cursor is null then
    execute format('select count(*) from (select 1 from public.events e where %s limit 10001) t', v_where)
       into v_total;
  end if;

  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next,
    'total', least(v_total, 10000), 'total_capped', coalesce(v_total > 10000, false));
end;
$$;
revoke all on function public.admin_list_events(text, text, text, text, uuid, text, jsonb, integer) from public, anon;
grant execute on function public.admin_list_events(text, text, text, text, uuid, text, jsonb, integer) to authenticated;

-- 2f. One event — no payload, no guest names or phones.
create or replace function public.admin_event_detail(p_id uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Jerusalem')::date;
  e public.events%rowtype;
  v_cap integer;
  v_plan text;
  v_source text;
  v_guests jsonb;
  v_seating jsonb;
  v_tables jsonb;
begin
  perform public.admin_assert('read');
  select * into e from public.events where id = p_id;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;

  v_plan := public.event_entitlement_plan(p_id);
  if v_plan <> 'free' then
    select case when s.event_id is null then 'manual_account'
                when s.is_manually_managed then 'manual' else 'paid' end
      into v_source
      from public.subscriptions s
     where s.user_id = e.user_id and s.plan = v_plan
       and s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now())
       and (s.event_id = e.id or (s.event_id is null and s.is_manually_managed is true))
     order by (s.event_id is not null) desc, s.created_at desc
     limit 1;
  end if;

  v_cap := coalesce((select s.ai_per_event_cap from public.app_settings s
                      where s.id = '00000000-0000-0000-0000-000000000001'), 30);

  -- Tables and seated counts from the payload, in SQL, without returning a name.
  v_guests  := case when jsonb_typeof(e.payload -> 'guests') = 'array' then e.payload -> 'guests' else '[]'::jsonb end;
  v_seating := case when jsonb_typeof(e.payload -> 'seating') = 'object' then e.payload -> 'seating' else '{}'::jsonb end;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.tid, 'name', t.tname, 'capacity', t.cap, 'shape', t.shape,
           'seated', coalesce((
             select sum(case when (g ->> 'count') ~ '^\d{1,3}$' then greatest((g ->> 'count')::int, 1) else 1 end)
               from jsonb_array_elements(v_guests) g
               join jsonb_each_text(v_seating) s on s.key = g ->> 'id'
              where s.value = t.tid), 0))
         order by t.ord), '[]'::jsonb)
    into v_tables
    from (select x ->> 'id' as tid, x ->> 'name' as tname, o as ord,
                 case when x ->> 'shape' in ('round', 'square', 'rect', 'oval') then x ->> 'shape' end as shape,
                 case when (x ->> 'capacity') ~ '^\d{1,3}$' then (x ->> 'capacity')::int else 0 end as cap
            from jsonb_array_elements(case when jsonb_typeof(e.payload -> 'tables') = 'array'
                                           then e.payload -> 'tables' else '[]'::jsonb end)
                 with ordinality as a(x, o)
           where jsonb_typeof(x) = 'object'
           limit 500) t;

  return jsonb_build_object(
    'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date,
    'days', public.safe_iso_date(e.date) - v_today,
    'venue', e.venue, 'guest_count', e.guest_count, 'table_count', e.table_count,
    'seated_pct', e.seated_pct, 'version', e.version,
    'created_at', e.created_at, 'updated_at', e.updated_at,
    'local_id', e.payload ->> 'localId',
    'owner', (select jsonb_build_object('id', p.id, 'email', p.email, 'full_name', p.full_name)
                from public.profiles p where p.id = e.user_id),
    'plan', jsonb_build_object('plan', v_plan, 'source', v_source),
    'tokens', jsonb_build_object(
      'rsvp', e.rsvp_token is not null, 'invite', e.invite_token is not null,
      'gift', e.gift_token is not null, 'hostess', e.hostess_token is not null,
      'collab', e.collab_token is not null, 'album', (e.payload ->> 'albumToken') is not null),
    -- The guest-facing links only (the staff links can write to the event and
    -- are not handed out here), so "פתיחה כמו אורח" can open the real page.
    'guest_tokens', jsonb_build_object(
      'invite', e.invite_token, 'rsvp', e.rsvp_token, 'gift', e.gift_token,
      'album', e.payload ->> 'albumToken'),
    'site_enabled', coalesce((e.payload -> 'eventSite' ->> 'enabled') = 'true', false),
    'counts', jsonb_build_object(
      'rsvp_yes', (select count(*) from public.rsvp_responses r where r.event_id = e.id
                     and coalesce(r.status, case when r.attending then 'yes' else 'no' end) = 'yes'),
      'rsvp_yes_guests', (select coalesce(sum(greatest(coalesce(r.guests_count, 1), 1)), 0)
                            from public.rsvp_responses r where r.event_id = e.id
                             and coalesce(r.status, case when r.attending then 'yes' else 'no' end) = 'yes'),
      'rsvp_no', (select count(*) from public.rsvp_responses r where r.event_id = e.id
                    and coalesce(r.status, case when r.attending then 'yes' else 'no' end) = 'no'),
      'rsvp_total', (select count(*) from public.rsvp_responses r where r.event_id = e.id),
      'submissions', (select count(*) from public.guest_submissions g where g.event_id = e.id),
      'gifts', (select count(*) from public.gifts g where g.event_id = e.id),
      'album_photos', (select count(*) from public.album_photos a where a.event_id = e.id),
      'collab_rows', (select count(*) from public.collab_guests c where c.event_id = e.id)),
    'ai', jsonb_build_object(
      'by_kind', coalesce((select jsonb_agg(jsonb_build_object('kind', k.kind, 'used', k.n) order by k.kind)
                             from (select u.kind, count(*) as n from public.ai_usage u
                                    where u.event_id = e.id group by u.kind) k), '[]'::jsonb),
      'cap', v_cap,
      'bonus', coalesce((select b.extra from public.ai_event_bonus b where b.event_id = e.id), 0),
      'bonus_note', (select b.note from public.ai_event_bonus b where b.event_id = e.id)),
    'tables', v_tables,
    'payload_bytes', octet_length(e.payload::text),
    'payload_cap', (select c.max_payload_bytes from public.usage_caps() c),
    'flags', coalesce((
      select jsonb_agg(jsonb_build_object(
               'key', c.key, 'label_he', c.label_he, 'help_he', c.help_he, 'kind', c.kind,
               'min_int', c.min_int, 'max_int', c.max_int,
               'default', c.default_value, 'value', f.value,
               'effective', coalesce(f.value, c.default_value),
               'note', f.note, 'set_at', f.set_at) order by c.key)
        from public.flag_catalog c
        left join public.event_flags f on f.event_id = e.id and f.key = c.key), '[]'::jsonb),
    'note', (select n.body from public.admin_notes n where n.target_type = 'event' and n.target_id = e.id),
    'audit', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.id desc)
        from (select * from public.admin_audit_log x
               where x.target_type = 'event' and x.target_id = e.id::text
               order by x.id desc limit 5) a), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_event_detail(uuid) from public, anon;
grant execute on function public.admin_event_detail(uuid) to authenticated;

-- 2g. The guest list of one event. Reading personal data is an act, so it
-- asserts 'write' and leaves a guests.view row in the audit log.
create or replace function public.admin_event_guests(p_id uuid, p_reason text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  e public.events%rowtype;
  v_guests jsonb;
  v_audit bigint;
begin
  perform public.admin_assert('write');
  select * into e from public.events where id = p_id;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;

  with t as (
    select x ->> 'id' as tid, coalesce(nullif(x ->> 'name', ''), x ->> 'id') as tname
      from jsonb_array_elements(case when jsonb_typeof(e.payload -> 'tables') = 'array'
                                     then e.payload -> 'tables' else '[]'::jsonb end) x
     where jsonb_typeof(x) = 'object'
  ), s as (
    select key as gid, value as tid
      from jsonb_each_text(case when jsonb_typeof(e.payload -> 'seating') = 'object'
                                then e.payload -> 'seating' else '{}'::jsonb end)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'name', g ->> 'name',
           'count', case when (g ->> 'count') ~ '^\d{1,3}$' then greatest((g ->> 'count')::int, 1) else 1 end,
           'side', g ->> 'side', 'group', g ->> 'group', 'phone', g ->> 'phone',
           'table', (select t.tname from s join t on t.tid = s.tid where s.gid = g ->> 'id' limit 1))
         order by o), '[]'::jsonb)
    into v_guests
    from jsonb_array_elements(case when jsonb_typeof(e.payload -> 'guests') = 'array'
                                   then e.payload -> 'guests' else '[]'::jsonb end) with ordinality as a(g, o)
   where jsonb_typeof(g) = 'object';

  v_audit := public.admin_log('guests.view', 'event', p_id::text, null,
               jsonb_build_object('guests', jsonb_array_length(v_guests)), p_reason);
  -- What getSideLabels() (src/utils/eventHelpers.js) needs to name the two
  -- sides in the event's own words: "משפחת האם", "צד דנה", a host's own
  -- labels. Without it the panel could only print "bride" / "groom".
  return jsonb_build_object('guests', v_guests, 'audit_id', v_audit,
    'labels', jsonb_build_object(
      'type', e.type,
      'sideLabels', case when jsonb_typeof(e.payload -> 'sideLabels') = 'object' then e.payload -> 'sideLabels' end,
      'coupleType', e.payload ->> 'coupleType', 'parentsType', e.payload ->> 'parentsType',
      'brideName', e.payload ->> 'brideName', 'groomName', e.payload ->> 'groomName'));
end;
$$;
revoke all on function public.admin_event_guests(uuid, text) from public, anon;
grant execute on function public.admin_event_guests(uuid, text) to authenticated;

-- 2h. Purchases.
create or replace function public.admin_list_purchases(
  p_filter text default 'all', p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim   integer := public.admin_clamp(p_limit);
  -- `live` is the entitlement rule, as in admin_overview and the summary below:
  -- status and expiry, AND attached (an event, or an admin comp). `ended` is
  -- the status/expiry half only, so an orphan — a paid row whose event was
  -- deleted, still marked active — sits in neither chip: it is not a live
  -- package, and it did not end (review 13.12). "הכל" shows it.
  v_open  text := $l$(s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now()))$l$;
  v_live  text := $l$(s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now())
                      and (s.event_id is not null or s.is_manually_managed))$l$;
  v_where text;
  v_cur   text := 'true';
  v_rows  jsonb;
  v_last  jsonb;
  v_next  jsonb;
  v_total integer;
  v_sum   jsonb;
begin
  perform public.admin_assert('read');
  v_where := case coalesce(p_filter, 'all')
    when 'live'     then v_live
    when 'manual'   then 's.is_manually_managed'
    when 'past_due' then 's.payment_past_due and ' || v_live
    when 'ended'    then 'not ' || v_open
    else 'true' end;
  if p_cursor is not null then
    v_cur := format('(s.created_at, s.id) < (%L::timestamptz, %L::uuid)',
                    public.admin_cursor_ts(p_cursor), public.admin_cursor_id(p_cursor));
  end if;

  execute format($q$
    with page as (
      select s.id, s.created_at from public.subscriptions s
       where %1$s and %2$s
       order by s.created_at desc, s.id desc
       limit %3$s)
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', s.id, 'user_id', s.user_id, 'email', p.email,
             'event_id', s.event_id, 'event_name', e.name,
             'plan', s.plan, 'status', s.status,
             'display_status', case when s.status = 'cancelled' then 'cancelled'
                                    when s.status = 'expired' or (s.expires_at is not null and s.expires_at <= now()) then 'expired'
                                    when s.payment_past_due then 'past_due'
                                    else s.status end,
             'is_manually_managed', s.is_manually_managed, 'payment_past_due', s.payment_past_due,
             'created_at', s.created_at, 'expires_at', s.expires_at)
           order by pg.created_at desc, pg.id desc), '[]'::jsonb)
      from page pg
      join public.subscriptions s on s.id = pg.id
      left join public.profiles p on p.id = s.user_id
      left join public.events e on e.id = s.event_id
  $q$, v_where, v_cur, v_lim + 1) into v_rows;

  if jsonb_array_length(v_rows) > v_lim then
    v_last := v_rows -> (v_lim - 1);
    v_rows := v_rows - v_lim;
    v_next := jsonb_build_object('k', v_last -> 'created_at', 'id', v_last -> 'id');
  end if;

  if p_cursor is null then
    execute format('select count(*) from (select 1 from public.subscriptions s where %s limit 10001) t', v_where)
       into v_total;
    -- Counted by the entitlement rule (entitlement.js): a row whose event was
    -- deleted (event_id null, not an admin comp) grants nothing, so it is not
    -- a live package (20260928000200).
    execute format($q$select jsonb_build_object(
        'pro_live', count(*) filter (where s.plan = 'pro'),
        'enterprise_live', count(*) filter (where s.plan = 'enterprise'))
        from public.subscriptions s
       where %s$q$, v_live) into v_sum;
  end if;

  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next,
    'total', least(v_total, 10000), 'total_capped', coalesce(v_total > 10000, false),
    'summary', v_sum);
end;
$$;
revoke all on function public.admin_list_purchases(text, jsonb, integer) from public, anon;
grant execute on function public.admin_list_purchases(text, jsonb, integer) to authenticated;

-- 2i. The five caps and the notes, with live usage beside them. p_probe (an
-- object of proposed values) adds `impact`: how many events or accounts are
-- already above each proposed value, for the "lowering below usage" dialog.
create or replace function public.admin_caps(p_probe jsonb default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  s public.app_settings%rowtype;
  v_impact jsonb := '{}'::jsonb;
  v_n bigint;
begin
  perform public.admin_assert('read');
  select * into s from public.app_settings where id = '00000000-0000-0000-0000-000000000001';

  if p_probe is not null and jsonb_typeof(p_probe) = 'object' then
    if jsonb_typeof(p_probe -> 'ai_per_event_cap') = 'number' then
      select count(distinct u.event_id) into v_n from (
        select u.event_id from public.ai_usage u where u.event_id is not null
         group by u.event_id, u.kind having count(*) >= (p_probe ->> 'ai_per_event_cap')::numeric) u;
      v_impact := v_impact || jsonb_build_object('ai_per_event_cap', v_n);
    end if;
    if jsonb_typeof(p_probe -> 'max_events_per_user') = 'number' then
      select count(*) into v_n from (
        select e.user_id from public.events e group by e.user_id
        having count(*) >= (p_probe ->> 'max_events_per_user')::numeric) x;
      v_impact := v_impact || jsonb_build_object('max_events_per_user', v_n);
    end if;
    if jsonb_typeof(p_probe -> 'max_event_payload_bytes') = 'number' then
      select count(*) into v_n from public.events e
       where pg_column_size(e.payload) > (p_probe ->> 'max_event_payload_bytes')::numeric / 4
         and octet_length(e.payload::text) > (p_probe ->> 'max_event_payload_bytes')::numeric;
      v_impact := v_impact || jsonb_build_object('max_event_payload_bytes', v_n);
    end if;
    if jsonb_typeof(p_probe -> 'max_user_payload_bytes') = 'number' then
      select count(*) into v_n from (
        select e.user_id from public.events e group by e.user_id
        having sum(pg_column_size(e.payload)) > (p_probe ->> 'max_user_payload_bytes')::numeric) x;
      v_impact := v_impact || jsonb_build_object('max_user_payload_bytes', v_n);
    end if;
    if jsonb_typeof(p_probe -> 'ai_daily_global_cap') = 'number' then
      v_impact := v_impact || jsonb_build_object('ai_daily_global_cap',
        case when (select count(*) from public.ai_usage u where u.created_at > now() - interval '1 day')
                  >= (p_probe ->> 'ai_daily_global_cap')::numeric then 1 else 0 end);
    end if;
  end if;

  return jsonb_build_object(
    'values', jsonb_build_object(
      'ai_daily_global_cap', s.ai_daily_global_cap,
      'ai_per_event_cap', s.ai_per_event_cap,
      'max_events_per_user', s.max_events_per_user,
      'max_event_payload_bytes', s.max_event_payload_bytes,
      'max_user_payload_bytes', s.max_user_payload_bytes,
      'system_notes', s.system_notes),
    'usage', jsonb_build_object(
      'ai_today', (select count(*) from public.ai_usage u where u.created_at > now() - interval '1 day'),
      'max_event_ai', coalesce((select max(n) from (select count(*) as n from public.ai_usage u
                                  where u.event_id is not null group by u.event_id, u.kind) k), 0),
      'max_events_one_user', coalesce((select max(n) from (select count(*) as n from public.events e
                                         group by e.user_id) k), 0),
      -- The cap measures the payload as TEXT. Sizing every row as text would
      -- unpack every payload, so the 50 largest by stored size are measured.
      'largest_event_bytes', coalesce((select max(octet_length(x.payload::text)) from (
                                select e.payload from public.events e
                                 order by pg_column_size(e.payload) desc limit 50) x), 0),
      'largest_user_bytes', coalesce((select max(n) from (select sum(pg_column_size(e.payload)) as n
                                        from public.events e group by e.user_id) k), 0)),
    'impact', case when p_probe is null then null else v_impact end,
    'updated_at', s.updated_at);
end;
$$;
revoke all on function public.admin_caps(jsonb) from public, anon;
grant execute on function public.admin_caps(jsonb) to authenticated;

-- 2j. Every per-event exception in one list: AI bonuses and switch overrides.
create or replace function public.admin_list_overrides(p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim  integer := public.admin_clamp(p_limit);
  v_k    timestamptz;
  v_kid  text;
  v_rows jsonb;
  v_last jsonb;
  v_next jsonb;
begin
  perform public.admin_assert('read');
  if p_cursor is not null then
    v_k := public.admin_cursor_ts(p_cursor);
    v_kid := public.admin_cursor_id(p_cursor);
  end if;

  with o as (
    select b.event_id, 'ai_bonus'::text as key, 'זיהויי AI נוספים'::text as label,
           to_jsonb(b.extra) as value, b.note, b.created_at as set_at,
           (select a.actor_email from public.admin_audit_log a
             where a.action = 'ai_bonus.set' and a.target_type = 'event' and a.target_id = b.event_id::text
             order by a.id desc limit 1) as set_by_email
      from public.ai_event_bonus b
    union all
    select f.event_id, f.key, c.label_he, f.value, f.note, f.set_at,
           (select p.email from public.profiles p where p.id = f.set_by)
      from public.event_flags f join public.flag_catalog c on c.key = f.key
  ), page as (
    select o.*, o.event_id::text || ':' || o.key as rid from o
     where p_cursor is null or (o.set_at, o.event_id::text || ':' || o.key) < (v_k, v_kid)
     order by o.set_at desc, rid desc
     limit v_lim + 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', pg.rid, 'event_id', pg.event_id, 'event_name', e.name,
           'owner_id', e.user_id, 'owner_email', p.email,
           'key', pg.key, 'label', pg.label, 'value', pg.value, 'note', pg.note,
           'set_by_email', pg.set_by_email, 'set_at', pg.set_at)
         order by pg.set_at desc, pg.rid desc), '[]'::jsonb)
    into v_rows
    from page pg
    left join public.events e on e.id = pg.event_id
    left join public.profiles p on p.id = e.user_id;

  if jsonb_array_length(v_rows) > v_lim then
    v_last := v_rows -> (v_lim - 1);
    v_rows := v_rows - v_lim;
    v_next := jsonb_build_object('k', v_last -> 'set_at', 'id', v_last -> 'id');
  end if;
  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next, 'total', null, 'total_capped', false);
end;
$$;
revoke all on function public.admin_list_overrides(jsonb, integer) from public, anon;
grant execute on function public.admin_list_overrides(jsonb, integer) to authenticated;

-- 2k. Errors, grouped (spec §4.10). p_seen: null = all groups, false = groups
-- with at least one unseen report ("חדשות"), true = fully handled groups.
create or replace function public.admin_error_groups(
  p_seen boolean default false, p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim   integer := public.admin_clamp(p_limit);
  v_k     timestamptz;
  v_kid   text;
  v_rows  jsonb;
  v_last  jsonb;
  v_next  jsonb;
  v_total integer;
begin
  perform public.admin_assert('read');
  if p_cursor is not null then
    v_k := public.admin_cursor_ts(p_cursor);
    v_kid := public.admin_cursor_id(p_cursor);
  end if;

  with g as (
    select public.admin_error_fp(r.kind, r.message, r.route) as fp, r.*
      from public.error_reports r
  ), agg as (
    select g.fp,
           min(g.kind) as kind,
           (array_agg(left(split_part(coalesce(g.message, ''), E'\n', 1), 200) order by g.created_at desc))[1] as message,
           min(public.admin_route_norm(g.route)) as route_norm,
           count(*) as n,
           count(distinct g.user_id) as users,
           min(g.created_at) as first_at,
           max(g.created_at) as last_at,
           count(*) filter (where not g.seen) as unseen,
           (array_agg(left(g.stack, 4000) order by g.created_at desc))[1] as sample_stack,
           (array_agg(g.user_agent order by g.created_at desc))[1] as sample_agent,
           (array_agg(distinct g.route))[1:5] as routes
      from g group by g.fp
  ), f as (
    select * from agg
     where p_seen is null or (p_seen = false and agg.unseen > 0) or (p_seen = true and agg.unseen = 0)
  ), page as (
    select * from f
     where p_cursor is null or (f.last_at, f.fp) < (v_k, v_kid)
     order by f.last_at desc, f.fp desc
     limit v_lim + 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           -- id = the fingerprint: the list contract every admin list keeps
           -- (the panel's load-more de-duplicates by id).
           'id', pg.fp, 'fingerprint', pg.fp, 'message', pg.message, 'kind', pg.kind, 'route_norm', pg.route_norm,
           'count', pg.n, 'users', pg.users, 'first_at', pg.first_at, 'last_at', pg.last_at,
           'unseen', pg.unseen, 'sample_stack', pg.sample_stack, 'sample_agent', pg.sample_agent,
           'routes', to_jsonb(pg.routes))
         order by pg.last_at desc, pg.fp desc), '[]'::jsonb),
         (select count(*) from f)
    into v_rows, v_total
    from page pg;

  if jsonb_array_length(v_rows) > v_lim then
    v_last := v_rows -> (v_lim - 1);
    v_rows := v_rows - v_lim;
    v_next := jsonb_build_object('k', v_last -> 'last_at', 'id', v_last -> 'fingerprint');
  end if;
  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next,
    'total', case when p_cursor is null then least(v_total, 10000) end,
    'total_capped', coalesce(p_cursor is null and v_total > 10000, false));
end;
$$;
revoke all on function public.admin_error_groups(boolean, jsonb, integer) from public, anon;
grant execute on function public.admin_error_groups(boolean, jsonb, integer) to authenticated;

-- 2l. Feedback. p_seen: null = all, false = unseen, true = handled.
create or replace function public.admin_list_feedback(
  p_seen boolean default false, p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim   integer := public.admin_clamp(p_limit);
  v_k     timestamptz;
  v_kid   uuid;
  v_rows  jsonb;
  v_last  jsonb;
  v_next  jsonb;
  v_total integer;
begin
  perform public.admin_assert('read');
  if p_cursor is not null then
    v_k := public.admin_cursor_ts(p_cursor);
    begin
      v_kid := public.admin_cursor_id(p_cursor)::uuid;
    exception when invalid_text_representation then
      raise exception 'bad cursor' using errcode = '22023';
    end;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', f.id, 'kind', f.kind, 'message', f.message, 'contact', f.contact,
           'route', f.route, 'created_at', f.created_at, 'seen', f.seen,
           'user_id', f.user_id, 'user_email', p.email)
         order by f.created_at desc, f.id desc), '[]'::jsonb)
    into v_rows
    from (select * from public.feedback x
           where (p_seen is null or x.seen = p_seen)
             and (p_cursor is null or (x.created_at, x.id) < (v_k, v_kid))
           order by x.created_at desc, x.id desc
           limit v_lim + 1) f
    left join public.profiles p on p.id = f.user_id;

  if jsonb_array_length(v_rows) > v_lim then
    v_last := v_rows -> (v_lim - 1);
    v_rows := v_rows - v_lim;
    v_next := jsonb_build_object('k', v_last -> 'created_at', 'id', v_last -> 'id');
  end if;
  if p_cursor is null then
    select count(*) into v_total from (select 1 from public.feedback x
      where p_seen is null or x.seen = p_seen limit 10001) t;
  end if;
  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next,
    'total', least(v_total, 10000), 'total_capped', coalesce(v_total > 10000, false));
end;
$$;
revoke all on function public.admin_list_feedback(boolean, jsonb, integer) from public, anon;
grant execute on function public.admin_list_feedback(boolean, jsonb, integer) to authenticated;

-- 2m. AI usage: per Jerusalem day and kind, and the top events and accounts
-- over 30 days.
create or replace function public.admin_ai_usage(p_days integer default 14)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_days integer := least(greatest(coalesce(p_days, 14), 1), 90);
  v_from timestamptz := (((now() at time zone 'Asia/Jerusalem')::date - (v_days - 1))::timestamp) at time zone 'Asia/Jerusalem';
begin
  perform public.admin_assert('read');
  return jsonb_build_object(
    'days', v_days,
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day, 'kind', d.kind, 'calls', d.n) order by d.day desc, d.kind)
        from (select (u.created_at at time zone 'Asia/Jerusalem')::date as day, u.kind, count(*) as n
                from public.ai_usage u where u.created_at >= v_from
               group by 1, 2) d), '[]'::jsonb),
    'top_events', coalesce((
      select jsonb_agg(jsonb_build_object('event_id', t.event_id, 'name', e.name,
               'owner_id', e.user_id, 'owner_email', p.email, 'calls', t.n) order by t.n desc, t.event_id)
        from (select u.event_id, count(*) as n from public.ai_usage u
               where u.event_id is not null and u.created_at > now() - interval '30 days'
               group by u.event_id order by count(*) desc, u.event_id limit 10) t
        left join public.events e on e.id = t.event_id
        left join public.profiles p on p.id = e.user_id), '[]'::jsonb),
    'top_users', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', t.user_id, 'email', p.email, 'calls', t.n) order by t.n desc, t.user_id)
        from (select u.user_id, count(*) as n from public.ai_usage u
               where u.created_at > now() - interval '30 days'
               group by u.user_id order by count(*) desc, u.user_id limit 10) t
        left join public.profiles p on p.id = t.user_id), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_ai_usage(integer) from public, anon;
grant execute on function public.admin_ai_usage(integer) to authenticated;

-- 2n. The audit log. p_action_prefix may hold several prefixes separated by
-- commas ("errors.,feedback.").
create or replace function public.admin_list_audit(
  p_action_prefix text default null, p_target_type text default null, p_target_id text default null,
  p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim    integer := public.admin_clamp(p_limit);
  v_kid    bigint;
  v_pref   text[];
  v_rows   jsonb;
  v_next   jsonb;
begin
  perform public.admin_assert('read');
  if p_cursor is not null then
    begin
      v_kid := public.admin_cursor_id(p_cursor)::bigint;
    exception when invalid_text_representation then
      raise exception 'bad cursor' using errcode = '22023';
    end;
  end if;
  if coalesce(btrim(p_action_prefix), '') <> '' then
    select array_agg(replace(replace(replace(btrim(x), '\', '\\'), '%', '\%'), '_', '\_') || '%')
      into v_pref
      from unnest(string_to_array(p_action_prefix, ',')) x where btrim(x) <> '';
  end if;

  select coalesce(jsonb_agg(to_jsonb(a) order by a.id desc), '[]'::jsonb)
    into v_rows
    from (select * from public.admin_audit_log x
           where (v_pref is null or x.action like any (v_pref))
             and (p_target_type is null or x.target_type = p_target_type)
             and (p_target_id is null or x.target_id = p_target_id)
             and (v_kid is null or x.id < v_kid)
           order by x.id desc
           limit v_lim + 1) a;

  if jsonb_array_length(v_rows) > v_lim then
    v_rows := v_rows - v_lim;
    v_next := jsonb_build_object('id', v_rows -> (v_lim - 1) -> 'id');
  end if;
  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next, 'total', null, 'total_capped', false);
end;
$$;
revoke all on function public.admin_list_audit(text, text, text, jsonb, integer) from public, anon;
grant execute on function public.admin_list_audit(text, text, text, jsonb, integer) to authenticated;

-- 2o. The admins.
create or replace function public.admin_list_admins()
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
begin
  perform public.admin_assert('read');
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'email', p.email, 'full_name', p.full_name,
             'created_at', p.created_at, 'last_sign_in_at', u.last_sign_in_at,
             'is_me', p.id = auth.uid()) order by p.created_at, p.id)
      from public.profiles p left join auth.users u on u.id = p.id
     where p.role = 'admin'), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_admins() from public, anon;
grant execute on function public.admin_list_admins() to authenticated;

-- 2p. The top-bar search: five customers and five events.
create or replace function public.admin_search(p_q text)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_pat text := public.admin_like(p_q);
  v_id  uuid := public.admin_uuid(p_q);
begin
  perform public.admin_assert('read');
  if v_pat is null and v_id is null then
    return jsonb_build_object('users', '[]'::jsonb, 'events', '[]'::jsonb);
  end if;
  return jsonb_build_object(
    'users', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'email', x.email, 'full_name', x.full_name) order by x.created_at desc, x.id desc)
        from (select p.id, p.email, p.full_name, p.created_at from public.profiles p
               where (v_id is not null and p.id = v_id)
                  or (v_id is null and (lower(p.email) like v_pat or lower(p.full_name) like v_pat))
               order by p.created_at desc, p.id desc limit 5) x), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'date', x.date,
               'owner_email', (select p.email from public.profiles p where p.id = x.user_id))
             order by x.updated_at desc, x.id desc)
        from (select e.id, e.name, e.date, e.user_id, e.updated_at from public.events e
               where (v_id is not null and e.id = v_id)
                  or (v_id is null and (lower(e.name) like v_pat or lower(e.venue) like v_pat))
               order by e.updated_at desc, e.id desc limit 5) x), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_search(text) from public, anon;
grant execute on function public.admin_search(text) to authenticated;


-- ── 3. Write functions ───────────────────────────────────────────────────────
-- Each starts with admin_assert('write'), writes exactly one admin_audit_log
-- row (through admin_log) for a real change, and returns its id as audit_id —
-- which the panel's undo toast hands to admin_undo. Out-of-bounds input
-- raises 22023 with a Hebrew message the panel shows as is.

-- 3a. Extra AI calls for one event. 0 removes the bonus.
create or replace function public.admin_set_ai_bonus(p_event uuid, p_extra integer, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_before jsonb;
  v_after  jsonb;
  v_audit  bigint;
  v_cap    integer;
begin
  perform public.admin_assert('write');
  if p_extra is null or p_extra < 0 or p_extra > 1000 then
    raise exception 'התוספת צריכה להיות בין 0 ל־1000' using errcode = '22023';
  end if;
  if not exists (select 1 from public.events e where e.id = p_event) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('admin:ai_bonus:' || p_event::text, 0));

  select jsonb_build_object('extra', b.extra, 'note', b.note) into v_before
    from public.ai_event_bonus b where b.event_id = p_event;
  v_before := coalesce(v_before, jsonb_build_object('extra', 0, 'note', null));

  if p_extra = 0 then
    delete from public.ai_event_bonus where event_id = p_event;
    v_after := jsonb_build_object('extra', 0, 'note', null);
  else
    -- created_at doubles as "set at": it is refreshed on every change.
    insert into public.ai_event_bonus as b (event_id, extra, note, created_at)
    values (p_event, p_extra, nullif(btrim(coalesce(p_note, '')), ''), now())
    on conflict (event_id) do update
      set extra = excluded.extra, note = excluded.note, created_at = now();
    v_after := jsonb_build_object('extra', p_extra, 'note', nullif(btrim(coalesce(p_note, '')), ''));
  end if;

  v_cap := coalesce((select s.ai_per_event_cap from public.app_settings s
                      where s.id = '00000000-0000-0000-0000-000000000001'), 30);
  if v_before is distinct from v_after then
    v_audit := public.admin_log('ai_bonus.set', 'event', p_event::text, v_before, v_after, p_note);
  end if;
  return jsonb_build_object(
    'extra', p_extra,
    'used', coalesce((select max(n) from (select count(*) as n from public.ai_usage u
                       where u.event_id = p_event group by u.kind) k), 0),
    'cap', v_cap + p_extra,
    'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_set_ai_bonus(uuid, integer, text) from public, anon;
grant execute on function public.admin_set_ai_bonus(uuid, integer, text) to authenticated;

-- 3b. The caps and the notes. Optimistic concurrency: a tab that read
-- updated_at X and writes after someone else changed the row gets
-- {conflict: true} and nothing is written.
create or replace function public.admin_set_caps(p_values jsonb, p_expected_updated_at timestamptz)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  s        public.app_settings%rowtype;
  k        text;
  v        jsonb;
  n        numeric;
  v_before jsonb := '{}'::jsonb;
  v_after  jsonb := '{}'::jsonb;
  v_audit  bigint;
  v_now    timestamptz := now();
  bounds   constant jsonb := '{
    "ai_daily_global_cap":     [1, 5000,       "זיהויי AI ביום: בין 1 ל־5000"],
    "ai_per_event_cap":        [1, 1000,       "זיהויי AI לאירוע: בין 1 ל־1000"],
    "max_events_per_user":     [1, 10000,      "אירועים לחשבון: בין 1 ל־10000"],
    "max_event_payload_bytes": [1000000, 32000000,     "גודל אירוע: בין 1 ל־32 MB"],
    "max_user_payload_bytes":  [10000000, 2000000000,  "נפח לחשבון: בין 10 ל־2000 MB"]
  }';
begin
  perform public.admin_assert('write');
  if p_values is null or jsonb_typeof(p_values) <> 'object' then
    raise exception 'לא נשלחו ערכים' using errcode = '22023';
  end if;
  if p_expected_updated_at is null then
    raise exception 'חסר זמן העדכון האחרון — טענו מחדש' using errcode = '22023';
  end if;

  select * into s from public.app_settings where id = '00000000-0000-0000-0000-000000000001' for update;
  if not found then
    raise exception 'settings row missing' using errcode = 'P0002';
  end if;
  if s.updated_at is distinct from p_expected_updated_at then
    return jsonb_build_object('conflict', true, 'updated_at', s.updated_at);
  end if;

  for k, v in select * from jsonb_each(p_values) loop
    if k = 'system_notes' then
      if jsonb_typeof(v) not in ('string', 'null') or char_length(coalesce(v #>> '{}', '')) > 5000 then
        raise exception 'הערות: עד 5000 תווים' using errcode = '22023';
      end if;
      if (to_jsonb(s) -> k) is distinct from (case when coalesce(v #>> '{}', '') = '' then 'null'::jsonb else v end) then
        v_before := v_before || jsonb_build_object(k, to_jsonb(s) -> k);
        v_after  := v_after  || jsonb_build_object(k, case when coalesce(v #>> '{}', '') = '' then 'null'::jsonb else v end);
      end if;
    elsif bounds ? k then
      if jsonb_typeof(v) <> 'number' then
        raise exception '%', bounds -> k ->> 2 using errcode = '22023';
      end if;
      n := (v #>> '{}')::numeric;
      if n <> trunc(n) or n < (bounds -> k ->> 0)::numeric or n > (bounds -> k ->> 1)::numeric then
        raise exception '%', bounds -> k ->> 2 using errcode = '22023';
      end if;
      if (to_jsonb(s) -> k) is distinct from to_jsonb(n::bigint) then
        v_before := v_before || jsonb_build_object(k, to_jsonb(s) -> k);
        v_after  := v_after  || jsonb_build_object(k, n::bigint);
      end if;
    else
      raise exception 'הגדרה לא מוכרת: %', k using errcode = '22023';
    end if;
  end loop;

  if v_after <> '{}'::jsonb then
    update public.app_settings set
      ai_daily_global_cap     = coalesce((v_after ->> 'ai_daily_global_cap')::integer, ai_daily_global_cap),
      ai_per_event_cap        = coalesce((v_after ->> 'ai_per_event_cap')::integer, ai_per_event_cap),
      max_events_per_user     = coalesce((v_after ->> 'max_events_per_user')::integer, max_events_per_user),
      max_event_payload_bytes = coalesce((v_after ->> 'max_event_payload_bytes')::bigint, max_event_payload_bytes),
      max_user_payload_bytes  = coalesce((v_after ->> 'max_user_payload_bytes')::bigint, max_user_payload_bytes),
      system_notes            = case when v_after ? 'system_notes' then v_after ->> 'system_notes' else system_notes end,
      updated_at              = v_now
     where id = s.id;
    v_audit := public.admin_log('caps.update', 'settings', 'app_settings', v_before, v_after, null);
  else
    v_now := s.updated_at;
  end if;

  return jsonb_build_object('conflict', false, 'changed', v_after, 'updated_at', v_now, 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_set_caps(jsonb, timestamptz) from public, anon;
grant execute on function public.admin_set_caps(jsonb, timestamptz) to authenticated;

-- 3c. An internal note on a customer or an event. An empty body deletes it.
create or replace function public.admin_set_note(p_type text, p_id uuid, p_body text)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_body   text := nullif(btrim(coalesce(p_body, '')), '');
  v_before text;
  v_audit  bigint;
begin
  perform public.admin_assert('write');
  if p_type is null or p_type not in ('user', 'event') then
    raise exception 'סוג יעד לא מוכר' using errcode = '22023';
  end if;
  if char_length(coalesce(v_body, '')) > 2000 then
    raise exception 'הערה: עד 2000 תווים' using errcode = '22023';
  end if;
  if (p_type = 'user' and not exists (select 1 from public.profiles p where p.id = p_id))
     or (p_type = 'event' and not exists (select 1 from public.events e where e.id = p_id)) then
    raise exception 'not found' using errcode = 'P0002';
  end if;

  select n.body into v_before from public.admin_notes n
   where n.target_type = p_type and n.target_id = p_id for update;
  if v_body is null then
    delete from public.admin_notes where target_type = p_type and target_id = p_id;
  else
    insert into public.admin_notes (target_type, target_id, body, updated_by, updated_at)
    values (p_type, p_id, v_body, auth.uid(), now())
    on conflict (target_type, target_id) do update
      set body = excluded.body, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  end if;
  if v_before is distinct from v_body then
    v_audit := public.admin_log('note.set', p_type, p_id::text,
                 jsonb_build_object('body', v_before), jsonb_build_object('body', v_body), null);
  end if;
  return jsonb_build_object('body', v_body, 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_set_note(text, uuid, text) from public, anon;
grant execute on function public.admin_set_note(text, uuid, text) to authenticated;

-- 3d. A per-event switch from the catalog. p_value null returns the event to
-- the default.
create or replace function public.admin_set_event_flag(p_event uuid, p_key text, p_value jsonb, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  c        public.flag_catalog%rowtype;
  v_value  jsonb := case when p_value = 'null'::jsonb then null else p_value end;
  v_before jsonb;
  v_audit  bigint;
  n        numeric;
begin
  perform public.admin_assert('write');
  select * into c from public.flag_catalog where key = p_key;
  if not found then
    raise exception 'מתג לא מוכר' using errcode = '22023';
  end if;
  if not exists (select 1 from public.events e where e.id = p_event) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if v_value is not null then
    if c.kind = 'bool' and jsonb_typeof(v_value) <> 'boolean' then
      raise exception 'ערך לא תקין למתג הזה' using errcode = '22023';
    end if;
    if c.kind = 'int' then
      if jsonb_typeof(v_value) <> 'number' then
        raise exception 'ערך לא תקין למתג הזה' using errcode = '22023';
      end if;
      n := (v_value #>> '{}')::numeric;
      if n <> trunc(n) or (c.min_int is not null and n < c.min_int) or (c.max_int is not null and n > c.max_int) then
        raise exception 'הערך מחוץ לטווח (% עד %)', coalesce(c.min_int::text, '…'), coalesce(c.max_int::text, '…')
          using errcode = '22023';
      end if;
    end if;
  end if;

  select f.value into v_before from public.event_flags f
   where f.event_id = p_event and f.key = p_key for update;
  if v_value is null then
    delete from public.event_flags where event_id = p_event and key = p_key;
  else
    insert into public.event_flags (event_id, key, value, note, set_by, set_at)
    values (p_event, p_key, v_value, nullif(btrim(coalesce(p_note, '')), ''), auth.uid(), now())
    on conflict (event_id, key) do update
      set value = excluded.value, note = excluded.note, set_by = excluded.set_by, set_at = excluded.set_at;
  end if;
  if v_before is distinct from v_value then
    v_audit := public.admin_log('event_flag.set', 'event', p_event::text,
                 jsonb_build_object('key', p_key, 'value', v_before),
                 jsonb_build_object('key', p_key, 'value', v_value), p_note);
  end if;
  return jsonb_build_object('key', p_key, 'value', v_value,
    'effective', coalesce(v_value, c.default_value), 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_set_event_flag(uuid, text, jsonb, text) from public, anon;
grant execute on function public.admin_set_event_flag(uuid, text, jsonb, text) to authenticated;

-- 3e. Give a customer a package (176: "תן חבילה ללקוח"). A purchases row of an
-- EXISTING plan key, marked manual — not a change to any tier (the split is
-- frozen, WORKPLAN 42). Without an event it is account-wide (an admin comp).
create or replace function public.admin_grant_package(
  p_user uuid, p_event uuid, p_plan text, p_expires_at timestamptz default null, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_id    uuid;
  v_audit bigint;
begin
  perform public.admin_assert('write');
  if p_plan is null or p_plan not in ('pro', 'enterprise') then
    raise exception 'אפשר לתת רק את החבילות בתשלום' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if p_event is not null and not exists (
       select 1 from public.events e where e.id = p_event and e.user_id = p_user) then
    raise exception 'האירוע לא שייך ללקוח הזה' using errcode = '22023';
  end if;
  if p_expires_at is not null and p_expires_at <= now() then
    raise exception 'תאריך הסיום כבר עבר' using errcode = '22023';
  end if;

  insert into public.subscriptions (user_id, event_id, plan, status, started_at, expires_at, is_manually_managed)
  values (p_user, p_event, p_plan, 'active', now(), p_expires_at, true)
  returning id into v_id;

  v_audit := public.admin_log('package.grant',
               case when p_event is null then 'user' else 'event' end,
               coalesce(p_event, p_user)::text, null,
               jsonb_build_object('subscription_id', v_id, 'user_id', p_user, 'event_id', p_event,
                                  'plan', p_plan, 'expires_at', p_expires_at),
               p_note);
  return jsonb_build_object('id', v_id, 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_grant_package(uuid, uuid, text, timestamptz, text) from public, anon;
grant execute on function public.admin_grant_package(uuid, uuid, text, timestamptz, text) to authenticated;

-- 3f. Take back a package that was GIVEN. A paid purchase is refunded through
-- the payment provider (41), never here.
create or replace function public.admin_revoke_package(p_subscription uuid, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  s       public.subscriptions%rowtype;
  v_audit bigint;
begin
  perform public.admin_assert('write');
  select * into s from public.subscriptions where id = p_subscription for update;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if not s.is_manually_managed then
    raise exception 'paid purchases are refunded through the provider' using errcode = '42501';
  end if;
  if s.status not in ('active', 'trialing') or (s.expires_at is not null and s.expires_at <= now()) then
    raise exception 'החבילה כבר לא פעילה' using errcode = '22023';
  end if;

  update public.subscriptions
     set status = 'cancelled', expires_at = now(), updated_at = now()
   where id = s.id;

  v_audit := public.admin_log('package.revoke',
               case when s.event_id is null then 'user' else 'event' end,
               coalesce(s.event_id, s.user_id)::text,
               jsonb_build_object('subscription_id', s.id, 'status', s.status, 'expires_at', s.expires_at, 'plan', s.plan),
               jsonb_build_object('subscription_id', s.id, 'status', 'cancelled', 'expires_at', now(), 'plan', s.plan),
               p_note);
  return jsonb_build_object('id', s.id, 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_revoke_package(uuid, text) from public, anon;
grant execute on function public.admin_revoke_package(uuid, text) to authenticated;

-- 3g. Mark a whole error group seen or unseen.
create or replace function public.admin_mark_errors(p_fingerprint text, p_seen boolean)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_ids   uuid[];
  v_audit bigint;
begin
  perform public.admin_assert('write');
  if p_fingerprint is null or p_seen is null then
    raise exception 'חסרים פרטים' using errcode = '22023';
  end if;
  with u as (
    update public.error_reports r set seen = p_seen
     where public.admin_error_fp(r.kind, r.message, r.route) = p_fingerprint
       and r.seen is distinct from p_seen
    returning r.id)
  select array_agg(id) into v_ids from u;

  if v_ids is not null then
    v_audit := public.admin_log('errors.mark', 'error_group', p_fingerprint,
                 jsonb_build_object('seen', not p_seen),
                 jsonb_build_object('seen', p_seen, 'count', cardinality(v_ids), 'ids', to_jsonb(v_ids)), null);
  end if;
  return jsonb_build_object('count', coalesce(cardinality(v_ids), 0), 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_mark_errors(text, boolean) from public, anon;
grant execute on function public.admin_mark_errors(text, boolean) to authenticated;

-- 3h. Mark feedback handled or reopen it (at most 200 at a time).
create or replace function public.admin_mark_feedback(p_ids uuid[], p_seen boolean)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_ids   uuid[];
  v_audit bigint;
begin
  perform public.admin_assert('write');
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 200 or p_seen is null then
    raise exception 'אפשר לסמן בין פנייה אחת ל־200 בבת אחת' using errcode = '22023';
  end if;
  with u as (
    update public.feedback f set seen = p_seen
     where f.id = any (p_ids) and f.seen is distinct from p_seen
    returning f.id)
  select array_agg(id) into v_ids from u;

  if v_ids is not null then
    v_audit := public.admin_log('feedback.mark', 'feedback',
                 case when cardinality(v_ids) = 1 then v_ids[1]::text end,
                 jsonb_build_object('seen', not p_seen),
                 jsonb_build_object('seen', p_seen, 'count', cardinality(v_ids), 'ids', to_jsonb(v_ids)), null);
  end if;
  return jsonb_build_object('count', coalesce(cardinality(v_ids), 0), 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_mark_feedback(uuid[], boolean) from public, anon;
grant execute on function public.admin_mark_feedback(uuid[], boolean) to authenticated;

-- 3i. Make someone an admin, or remove one. Replaces the 'profiles: admins
-- update all' policy (dropped below). Refuses demoting yourself and removing
-- the last admin; serialised so two removals at once cannot both pass.
create or replace function public.admin_set_role(p_email text, p_role text, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  p       public.profiles%rowtype;
  v_audit bigint;
begin
  perform public.admin_assert('write');
  if p_role is null or p_role not in ('user', 'admin') then
    raise exception 'תפקיד לא מוכר' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('admin:roles', 0));

  select * into p from public.profiles x
   where lower(x.email) = lower(btrim(coalesce(p_email, '')))
   order by x.created_at limit 1
   for update;
  if not found then
    raise exception 'אין חשבון עם המייל הזה — הם צריכים להירשם קודם' using errcode = '22023';
  end if;
  if p.role = p_role then
    return jsonb_build_object('id', p.id, 'role', p.role, 'changed', false, 'audit_id', null);
  end if;
  if p_role = 'user' then
    if p.id = auth.uid() then
      raise exception 'אי אפשר להסיר את עצמכם מהניהול' using errcode = '42501';
    end if;
    if (select count(*) from public.profiles x where x.role = 'admin') <= 1 then
      raise exception 'זה המנהל האחרון — אי אפשר להסיר אותו' using errcode = '42501';
    end if;
  end if;

  update public.profiles set role = p_role, updated_at = now() where id = p.id;
  v_audit := public.admin_log('role.set', 'user', p.id::text,
               jsonb_build_object('role', p.role, 'email', p.email),
               jsonb_build_object('role', p_role, 'email', p.email), p_note);
  return jsonb_build_object('id', p.id, 'role', p_role, 'changed', true, 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_set_role(text, text, text) from public, anon;
grant execute on function public.admin_set_role(text, text, text) to authenticated;

-- 3j. Recorded BEFORE the panel sends one of the two auth emails from the
-- browser (password reset, resend confirmation). Only those two actions.
create or replace function public.admin_record_action(
  p_action text, p_target_type text, p_target_id text, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_audit bigint;
begin
  perform public.admin_assert('write');
  if p_action is null or p_action not in ('user.reset_email', 'user.resend_confirm') then
    raise exception 'פעולה לא מוכרת' using errcode = '22023';
  end if;
  if p_target_type is distinct from 'user' or public.admin_uuid(p_target_id) is null
     or not exists (select 1 from public.profiles p where p.id = public.admin_uuid(p_target_id)) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  v_audit := public.admin_log(p_action, 'user', p_target_id, null, null, p_note);
  return jsonb_build_object('audit_id', v_audit);
end;
$$;
revoke all on function public.admin_record_action(text, text, text, text) from public, anon;
grant execute on function public.admin_record_action(text, text, text, text) to authenticated;

-- 3k. Undo, for the reversible actions only, within 15 minutes, once, and only
-- while the value is still what that action set. Otherwise {conflict: true}
-- with a reason, and nothing changes.
create or replace function public.admin_undo(p_audit_id bigint)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  a       public.admin_audit_log%rowtype;
  v_cur   jsonb;
  v_ids   uuid[];
  v_n     integer;
  v_audit bigint;
  k       text;
begin
  perform public.admin_assert('write');
  select * into a from public.admin_audit_log where id = p_audit_id for update;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if a.action not in ('ai_bonus.set', 'note.set', 'event_flag.set', 'caps.update', 'errors.mark', 'feedback.mark') then
    raise exception 'את הפעולה הזאת אי אפשר לבטל' using errcode = '22023';
  end if;
  if a.at < now() - interval '15 minutes' then
    return jsonb_build_object('conflict', true, 'reason', 'expired');
  end if;
  if exists (select 1 from public.admin_audit_log x
              where x.action = 'undo' and x.after ->> 'of' = a.id::text) then
    return jsonb_build_object('conflict', true, 'reason', 'already_undone');
  end if;

  if a.action = 'ai_bonus.set' then
    select jsonb_build_object('extra', b.extra, 'note', b.note) into v_cur
      from public.ai_event_bonus b where b.event_id = a.target_id::uuid for update;
    v_cur := coalesce(v_cur, jsonb_build_object('extra', 0, 'note', null));
    if (v_cur -> 'extra') is distinct from (a.after -> 'extra') then
      return jsonb_build_object('conflict', true, 'reason', 'changed');
    end if;
    if coalesce((a.before ->> 'extra')::int, 0) = 0 then
      delete from public.ai_event_bonus where event_id = a.target_id::uuid;
    else
      insert into public.ai_event_bonus (event_id, extra, note, created_at)
      values (a.target_id::uuid, (a.before ->> 'extra')::int, a.before ->> 'note', now())
      on conflict (event_id) do update set extra = excluded.extra, note = excluded.note, created_at = now();
    end if;

  elsif a.action = 'note.set' then
    select to_jsonb(n.body) into v_cur from public.admin_notes n
     where n.target_type = a.target_type and n.target_id = a.target_id::uuid for update;
    if coalesce(v_cur, 'null'::jsonb) is distinct from coalesce(a.after -> 'body', 'null'::jsonb) then
      return jsonb_build_object('conflict', true, 'reason', 'changed');
    end if;
    if a.before ->> 'body' is null then
      delete from public.admin_notes where target_type = a.target_type and target_id = a.target_id::uuid;
    else
      insert into public.admin_notes (target_type, target_id, body, updated_by, updated_at)
      values (a.target_type, a.target_id::uuid, a.before ->> 'body', auth.uid(), now())
      on conflict (target_type, target_id) do update
        set body = excluded.body, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
    end if;

  elsif a.action = 'event_flag.set' then
    select f.value into v_cur from public.event_flags f
     where f.event_id = a.target_id::uuid and f.key = a.after ->> 'key' for update;
    if coalesce(v_cur, 'null'::jsonb) is distinct from coalesce(a.after -> 'value', 'null'::jsonb) then
      return jsonb_build_object('conflict', true, 'reason', 'changed');
    end if;
    if coalesce(a.before -> 'value', 'null'::jsonb) = 'null'::jsonb then
      delete from public.event_flags where event_id = a.target_id::uuid and key = a.after ->> 'key';
    else
      insert into public.event_flags (event_id, key, value, set_by, set_at)
      values (a.target_id::uuid, a.after ->> 'key', a.before -> 'value', auth.uid(), now())
      on conflict (event_id, key) do update
        set value = excluded.value, set_by = excluded.set_by, set_at = excluded.set_at;
    end if;

  elsif a.action = 'caps.update' then
    select to_jsonb(s) into v_cur from public.app_settings s
     where s.id = '00000000-0000-0000-0000-000000000001' for update;
    for k in select jsonb_object_keys(a.after) loop
      if coalesce(v_cur -> k, 'null'::jsonb) is distinct from coalesce(a.after -> k, 'null'::jsonb) then
        return jsonb_build_object('conflict', true, 'reason', 'changed');
      end if;
    end loop;
    update public.app_settings set
      ai_daily_global_cap     = case when a.before ? 'ai_daily_global_cap' then (a.before ->> 'ai_daily_global_cap')::integer else ai_daily_global_cap end,
      ai_per_event_cap        = case when a.before ? 'ai_per_event_cap' then (a.before ->> 'ai_per_event_cap')::integer else ai_per_event_cap end,
      max_events_per_user     = case when a.before ? 'max_events_per_user' then (a.before ->> 'max_events_per_user')::integer else max_events_per_user end,
      max_event_payload_bytes = case when a.before ? 'max_event_payload_bytes' then (a.before ->> 'max_event_payload_bytes')::bigint else max_event_payload_bytes end,
      max_user_payload_bytes  = case when a.before ? 'max_user_payload_bytes' then (a.before ->> 'max_user_payload_bytes')::bigint else max_user_payload_bytes end,
      system_notes            = case when a.before ? 'system_notes' then a.before ->> 'system_notes' else system_notes end,
      updated_at              = now()
     where id = '00000000-0000-0000-0000-000000000001';

  elsif a.action in ('errors.mark', 'feedback.mark') then
    select array_agg(x::uuid) into v_ids from jsonb_array_elements_text(a.after -> 'ids') x;
    if a.action = 'errors.mark' then
      select count(*) into v_n from public.error_reports r
       where r.id = any (v_ids) and r.seen is distinct from (a.after ->> 'seen')::boolean;
    else
      select count(*) into v_n from public.feedback f
       where f.id = any (v_ids) and f.seen is distinct from (a.after ->> 'seen')::boolean;
    end if;
    if v_n > 0 then
      return jsonb_build_object('conflict', true, 'reason', 'changed');
    end if;
    if a.action = 'errors.mark' then
      update public.error_reports set seen = (a.before ->> 'seen')::boolean where id = any (v_ids);
    else
      update public.feedback set seen = (a.before ->> 'seen')::boolean where id = any (v_ids);
    end if;
  end if;

  v_audit := public.admin_log('undo', a.target_type, a.target_id, a.after,
               jsonb_build_object('of', a.id, 'action', a.action, 'restored', a.before), null);
  return jsonb_build_object('conflict', false, 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_undo(bigint) from public, anon;
grant execute on function public.admin_undo(bigint) to authenticated;


-- ── 4. Hardening ─────────────────────────────────────────────────────────────
-- F1: no screen updates someone else's event; the panel writes side tables.
drop policy if exists "events: admins update all" on public.events;
-- F2: role changes go through admin_set_role (last-admin and self guards).
drop policy if exists "profiles: admins update all" on public.profiles;
-- Not touched here (a later, separately reviewed migration "C"): the admin
-- SELECT policies, 'subscriptions: admins manage', 'templates: admins manage',
-- 'app_settings: admins only', ai_event_bonus_admin, and the (select auth.uid())
-- rewrite of the customer policies. Today's panel keeps working on them.


-- ── 5. Indexes (spec §5.4) ───────────────────────────────────────────────────
-- events_date_id indexes safe_iso_date(date). An index expression is evaluated
-- AS THE WRITER, with an EXECUTE check, on every insert and every non-HOT
-- update — and 20260930000100 revoked safe_iso_date from authenticated. Without
-- this grant every host's event write that touched an indexed column failed
-- with "permission denied for function safe_iso_date" (caught by
-- qa/guestWriteHardeningSql.mjs on the first run of this migration). It is a
-- pure function that never raises; nothing about it needs hiding.
grant execute on function public.safe_iso_date(text) to authenticated, service_role;
create index if not exists profiles_created_id on public.profiles (created_at desc, id desc);
create index if not exists events_updated_id   on public.events (updated_at desc, id desc);
create index if not exists events_created_id   on public.events (created_at desc, id desc);
create index if not exists events_date_id      on public.events (public.safe_iso_date(date), id);
create index if not exists profiles_email_trgm on public.profiles using gin (lower(email) extensions.gin_trgm_ops);
create index if not exists profiles_name_trgm  on public.profiles using gin (lower(full_name) extensions.gin_trgm_ops);
create index if not exists events_name_trgm    on public.events using gin (lower(name) extensions.gin_trgm_ops);
create index if not exists events_venue_trgm   on public.events using gin (lower(venue) extensions.gin_trgm_ops);
create index if not exists subscriptions_status_expires on public.subscriptions (status, expires_at);
-- Not in the spec's list: the purchases screen pages on (created_at, id).
create index if not exists subscriptions_created_id on public.subscriptions (created_at desc, id desc);
create index if not exists rsvp_responses_event_created on public.rsvp_responses (event_id, created_at desc);
create index if not exists error_reports_user on public.error_reports (user_id);
create index if not exists feedback_user on public.feedback (user_id);
create index if not exists ai_usage_user_created on public.ai_usage (user_id, created_at);
