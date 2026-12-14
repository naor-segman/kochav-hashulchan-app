-- =============================================================================
-- Migration: 20261214200100_admin_ops_2
-- WORKPLAN 176 (admin panel, round 2), spec night2/admin2-spec.md §3.1.
-- Depends on 20261213000100_admin_panel (admin_assert, admin_log,
-- admin_audit_log, admin_notes), 20260524000000 (templates, subscriptions),
-- 20261210000000 (ai_event_bonus), the guest-write throttle migration
-- (guest_write_throttle) and the pages migrations (feedback).
--
-- WHAT THIS IS
--   a. The site notice: one row an admin edits, one public reader.
--   b. Block / unblock / delete a customer and clean orphaned files: the SQL
--      half of the edge function `admin-user-action`. A begin RPC under the
--      admin's own JWT (admin_assert + guards + an audit row with a `before`
--      snapshot), a finish RPC under the service role (a `.done` / `.failed`
--      row with the same actor), and two service-role-only path listers.
--   c. The nightly photo purge's heartbeat (written by the function itself)
--      and admin_health(), one defensive read of everything "is it working".
--      admin_list_admins() gains `mfa_enrolled`.
--   d. Template RPCs, so the templates screen stops writing the table
--      directly and every template change is audited (and migration C can
--      drop 'templates: admins manage').
--
-- WHAT A CUSTOMER CAN SEE
--   Only site_notice(): the public fields of the notice row while it is
--   active, non-empty and inside its window. Never `updated_by`. Everything
--   else is admin-only (admin_assert first) or service-role-only.
--
-- NOT APPLIED BY THE NIGHT RUN. The lead applies it in the morning (spec §9),
-- before 20261214200200_advisor_hygiene and 20261214200300_admin_policies_c.
-- Replayed twice, on top of every earlier migration, by qa/adminOps2Sql.mjs
-- and qa/adminRpcSql.mjs (PostgreSQL 16).
--
-- Safe to run more than once: IF NOT EXISTS, CREATE OR REPLACE, DROP … IF
-- EXISTS. Supabase grants EXECUTE on a new function to anon by default, so
-- every function is followed by an explicit revoke and an explicit grant.
-- =============================================================================


-- ── a. The site notice ───────────────────────────────────────────────────────

create table if not exists public.site_notice (
  id         smallint primary key default 1 check (id = 1),
  active     boolean not null default false,
  kind       text not null default 'info' check (kind in ('info', 'warning', 'maintenance')),
  message    text not null default '' check (char_length(message) <= 240),
  link_url   text check (link_url is null
                         or link_url ~ '^https://plan\.unica-events\.co\.il/'
                         or link_url = 'mailto:plansupport@unica-events.co.il'),
  link_label text check (link_label is null or char_length(link_label) <= 40),
  starts_at  timestamptz,
  ends_at    timestamptz,
  version    integer not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint site_notice_window check (starts_at is null or ends_at is null or ends_at > starts_at)
);
alter table public.site_notice enable row level security;
-- No policies: read through site_notice() / admin_site_notice() only.
revoke all on table public.site_notice from public, anon, authenticated;
insert into public.site_notice (id) values (1) on conflict (id) do nothing;

-- The public reader. NULL unless the notice is on, has text and is inside its
-- window. The customer app fails open on anything else (spec D9).
create or replace function public.site_notice()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object('version', n.version, 'kind', n.kind, 'message', n.message,
                            'link_url', n.link_url, 'link_label', n.link_label, 'ends_at', n.ends_at)
    from public.site_notice n
   where n.id = 1 and n.active and btrim(n.message) <> ''
     and (n.starts_at is null or n.starts_at <= now())
     and (n.ends_at is null or n.ends_at > now());
$$;
revoke all on function public.site_notice() from public, anon;
grant execute on function public.site_notice() to anon, authenticated;

-- The admin read: the whole row, an inactive draft included, plus whether a
-- customer would see it right now.
create or replace function public.admin_site_notice()
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
begin
  perform public.admin_assert('read');
  return (select to_jsonb(n) || jsonb_build_object('shown_now', public.site_notice() is not null)
            from public.site_notice n where n.id = 1);
end;
$$;
revoke all on function public.admin_site_notice() from public, anon;
grant execute on function public.admin_site_notice() to authenticated;

-- The admin write. Whitelisted keys, Hebrew refusals (22023), optimistic
-- concurrency on `version`, one 'notice.set' audit row. Undo (spec D10) is a
-- second call with the `before` snapshot and the new version.
create or replace function public.admin_set_site_notice(p jsonb, p_expected_version integer)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  n        public.site_notice%rowtype;
  k        text;
  v_active boolean;
  v_kind   text;
  v_msg    text;
  v_url    text;
  v_label  text;
  v_start  timestamptz;
  v_end    timestamptz;
  v_before jsonb;
  v_after  jsonb;
  v_audit  bigint;
begin
  perform public.admin_assert('write');
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'לא נשלחו ערכים' using errcode = '22023';
  end if;
  if p_expected_version is null then
    raise exception 'חסרה גרסת ההודעה — טענו מחדש' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p) loop
    if k not in ('active', 'kind', 'message', 'link_url', 'link_label', 'starts_at', 'ends_at') then
      raise exception 'שדה לא מוכר: %', k using errcode = '22023';
    end if;
  end loop;

  select * into n from public.site_notice where id = 1 for update;
  if not found then
    insert into public.site_notice (id) values (1) returning * into n;
  end if;
  if n.version <> p_expected_version then
    return jsonb_build_object('conflict', true, 'version', n.version);
  end if;

  v_active := n.active; v_kind := n.kind; v_msg := n.message; v_url := n.link_url;
  v_label := n.link_label; v_start := n.starts_at; v_end := n.ends_at;

  if p ? 'active' then
    if jsonb_typeof(p -> 'active') <> 'boolean' then
      raise exception 'פעילה: כן או לא' using errcode = '22023';
    end if;
    v_active := (p ->> 'active')::boolean;
  end if;
  if p ? 'kind' then
    v_kind := p ->> 'kind';
    if v_kind is null or v_kind not in ('info', 'warning', 'maintenance') then
      raise exception 'סוג ההודעה לא מוכר' using errcode = '22023';
    end if;
  end if;
  if p ? 'message' then
    v_msg := btrim(coalesce(p ->> 'message', ''));
    if char_length(v_msg) > 240 then
      raise exception 'ההודעה ארוכה מדי: עד 240 תווים' using errcode = '22023';
    end if;
  end if;
  if p ? 'link_url' then
    v_url := nullif(btrim(coalesce(p ->> 'link_url', '')), '');
    if v_url is not null and not (v_url ~ '^https://plan\.unica-events\.co\.il/'
                                  or v_url = 'mailto:plansupport@unica-events.co.il') then
      raise exception 'קישור רק לדף באתר או למייל התמיכה' using errcode = '22023';
    end if;
  end if;
  if p ? 'link_label' then
    v_label := nullif(btrim(coalesce(p ->> 'link_label', '')), '');
    if char_length(v_label) > 40 then
      raise exception 'טקסט הקישור: עד 40 תווים' using errcode = '22023';
    end if;
  end if;
  begin
    if p ? 'starts_at' then v_start := nullif(btrim(coalesce(p ->> 'starts_at', '')), '')::timestamptz; end if;
    if p ? 'ends_at'   then v_end   := nullif(btrim(coalesce(p ->> 'ends_at', '')), '')::timestamptz; end if;
  exception when invalid_datetime_format or datetime_field_overflow or invalid_text_representation then
    raise exception 'תאריך לא תקין' using errcode = '22023';
  end;
  if v_start is not null and v_end is not null and v_end <= v_start then
    raise exception 'מועד הסיום צריך להיות אחרי מועד ההתחלה' using errcode = '22023';
  end if;
  if v_url is null then v_label := null; end if;
  if v_active and v_msg = '' then
    raise exception 'הודעה פעילה צריכה טקסט' using errcode = '22023';
  end if;

  v_before := to_jsonb(n) - 'id' - 'updated_at' - 'updated_by';
  update public.site_notice set
    active = v_active, kind = v_kind, message = v_msg, link_url = v_url, link_label = v_label,
    starts_at = v_start, ends_at = v_end, version = n.version + 1,
    updated_at = now(), updated_by = auth.uid()
   where id = 1
  returning * into n;
  v_after := to_jsonb(n) - 'id' - 'updated_at' - 'updated_by';
  v_audit := public.admin_log('notice.set', 'notice', '1', v_before, v_after, null);

  return jsonb_build_object('conflict', false,
    'notice', to_jsonb(n) || jsonb_build_object('shown_now', public.site_notice() is not null),
    'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_set_site_notice(jsonb, integer) from public, anon;
grant execute on function public.admin_set_site_notice(jsonb, integer) to authenticated;


-- ── b. Block / unblock / delete a customer; orphaned files ───────────────────

-- The orphan predicate, ONE copy: an object in one of the three event buckets,
-- inside a folder (`<folder>/…`) whose name is no event's id, older than 24 h
-- (a fresh upload whose event row has not synced yet is never touched).
-- Read through dynamic SQL so a database without the storage schema (a bare
-- local harness) degrades to "no rows" instead of failing to create.
-- service_role only: the edge function deletes what it returns through the
-- Storage API. `bytes` is for admin_health's size line.
create or replace function public.admin_orphan_storage_paths()
returns table (bucket_id text, name text, bytes bigint)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if to_regclass('storage.objects') is null then
    return;
  end if;
  return query execute $q$
    select o.bucket_id::text, o.name::text,
           case when (o.metadata ->> 'size') ~ '^\d+$' then (o.metadata ->> 'size')::bigint else 0 end
      from storage.objects o
     where o.bucket_id in ('event-site', 'event-album', 'vendor-files')
       and (storage.foldername(o.name))[1] is not null
       and not exists (select 1 from public.events e where e.id::text = (storage.foldername(o.name))[1])
       and o.created_at < now() - interval '24 hours'
     order by o.bucket_id, o.name$q$;
end;
$$;
revoke all on function public.admin_orphan_storage_paths() from public, anon, authenticated;
grant execute on function public.admin_orphan_storage_paths() to service_role;

-- Every object under the user's events, across the three buckets. service_role
-- only; the edge function removes them BEFORE it deletes the account.
create or replace function public.admin_storage_paths_for_user(p_user uuid)
returns table (bucket_id text, name text)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if p_user is null or to_regclass('storage.objects') is null then
    return;
  end if;
  return query execute $q$
    select o.bucket_id::text, o.name::text
      from storage.objects o
     where o.bucket_id in ('event-site', 'event-album', 'vendor-files')
       and (storage.foldername(o.name))[1] in (select e.id::text from public.events e where e.user_id = $1)
     order by o.bucket_id, o.name$q$ using p_user;
end;
$$;
revoke all on function public.admin_storage_paths_for_user(uuid) from public, anon, authenticated;
grant execute on function public.admin_storage_paths_for_user(uuid) to service_role;

-- Begin: under the ADMIN's JWT (the edge function forwards it), so
-- admin_assert — and aal2 once he has a verified factor — gates the action and
-- he is the recorded actor. Granted to authenticated only: under the service
-- role auth.uid() is null and admin_assert refuses.
create or replace function public.admin_user_action_begin(
  p_action text, p_user uuid, p_confirm_email text, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_email   text;
  v_banned  timestamptz;
  v_created timestamptz;
  v_role    text;
  v_events  jsonb;
  v_ids     uuid[];
  v_fb      uuid[];
  v_files   bigint;
  v_rsvp    bigint;
  v_before  jsonb;
  v_audit   bigint;
  v_objects bigint;
  v_bytes   bigint;
begin
  perform public.admin_assert('write');
  if p_action is null or p_action not in ('ban', 'unban', 'delete', 'cleanup_orphans') then
    raise exception 'פעולה לא מוכרת' using errcode = '22023';
  end if;

  if p_action = 'cleanup_orphans' then
    if p_user is not null then
      raise exception 'ניקוי קבצים לא שייך ללקוח מסוים' using errcode = '22023';
    end if;
    select count(*), coalesce(sum(o.bytes), 0) into v_objects, v_bytes
      from public.admin_orphan_storage_paths() o;
    v_before := jsonb_build_object('objects', v_objects, 'bytes', v_bytes);
    v_audit := public.admin_log('storage.cleanup_orphans', 'storage', null, v_before, null, p_note);
    return jsonb_build_object('audit_id', v_audit, 'email', null,
                              'event_ids', '[]'::jsonb, 'feedback_ids', '[]'::jsonb);
  end if;

  if p_user is null then
    raise exception 'חסר הלקוח' using errcode = '22023';
  end if;
  select u.email, u.banned_until, u.created_at into v_email, v_banned, v_created
    from auth.users u where u.id = p_user;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if p_user = auth.uid() then
    raise exception 'לא ניתן לבצע את הפעולה על החשבון שלכם' using errcode = '22023';
  end if;
  select p.role into v_role from public.profiles p where p.id = p_user;
  if v_role = 'admin' then
    raise exception 'לא ניתן לחסום או למחוק מנהל — קודם מורידים אותו מניהול' using errcode = '22023';
  end if;
  if p_confirm_email is null or v_email is null
     or lower(btrim(p_confirm_email)) <> lower(btrim(v_email)) then
    raise exception 'האימייל שהוקלד לא תואם' using errcode = '22023';
  end if;
  if p_action = 'ban' and v_banned is not null and v_banned > now() then
    raise exception 'החשבון כבר חסום' using errcode = '22023';
  end if;
  if p_action = 'unban' and (v_banned is null or v_banned <= now()) then
    raise exception 'החשבון לא חסום' using errcode = '22023';
  end if;
  if p_action = 'delete' and exists (
       select 1 from public.subscriptions s
        where s.user_id = p_user and s.is_manually_managed = false
          and s.status in ('active', 'trialing')
          and (s.expires_at is null or s.expires_at > now())) then
    raise exception 'ללקוח יש רכישה פעילה בתשלום — לא מוחקים חשבון עם רכישה פעילה' using errcode = '22023';
  end if;

  -- The `before` snapshot (spec D4): who, the event names and dates, counts.
  -- No guest data is copied.
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'date', e.date)
                            order by e.created_at, e.id), '[]'::jsonb),
         coalesce(array_agg(e.id), '{}')
    into v_events, v_ids
    from public.events e where e.user_id = p_user;
  select coalesce(array_agg(f.id order by f.created_at, f.id), '{}') into v_fb
    from public.feedback f where f.user_id = p_user;
  select count(*) into v_rsvp from public.rsvp_responses r where r.event_id = any (v_ids);
  begin
    select count(*) into v_files from public.admin_storage_paths_for_user(p_user);
  exception when others then v_files := null;
  end;

  v_before := jsonb_build_object(
    'email', v_email, 'role', coalesce(v_role, 'user'), 'banned_until', v_banned, 'created_at', v_created,
    'events', v_events,
    'counts', jsonb_build_object('events', cardinality(v_ids), 'rsvp', v_rsvp, 'files', v_files),
    'feedback_count', cardinality(v_fb),
    'feedback_ids', to_jsonb(v_fb));
  v_audit := public.admin_log('user.' || p_action, 'user', p_user::text, v_before, null, p_note);

  return jsonb_build_object('audit_id', v_audit, 'email', v_email,
                            'event_ids', to_jsonb(v_ids), 'feedback_ids', to_jsonb(v_fb));
end;
$$;
revoke all on function public.admin_user_action_begin(text, uuid, text, text) from public, anon, service_role;
grant execute on function public.admin_user_action_begin(text, uuid, text, text) to authenticated;

-- A begin row is finished exactly once. A replayed finish hits this index
-- (23505) and admin_user_action_finish answers {conflict: true}.
create unique index if not exists admin_audit_log_finish_once
  on public.admin_audit_log ((after ->> 'of'))
  where action ~ '\.(done|failed)$';

-- Finish: under the SERVICE ROLE, after the Auth / Storage call. auth.uid() is
-- null here, so it does not use admin_log: it copies the actor and target from
-- the begin row, so the admin stays the recorded actor of both rows.
create or replace function public.admin_user_action_finish(p_audit_id bigint, p_ok boolean, p_detail jsonb default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  b       public.admin_audit_log%rowtype;
  v_id    bigint;
  v_ids   uuid[];
  v_fb    uuid[];
  v_files bigint;
begin
  if p_audit_id is null or p_ok is null then
    raise exception 'חסרים פרטים' using errcode = '22023';
  end if;
  select * into b from public.admin_audit_log where id = p_audit_id for update;
  if not found
     or b.action not in ('user.ban', 'user.unban', 'user.delete', 'storage.cleanup_orphans')
     or b.at < now() - interval '15 minutes' then
    raise exception 'אין פעולה פתוחה כזאת' using errcode = '22023';
  end if;
  v_files := case when (p_detail ->> 'files_removed') ~ '^\d+$' then (p_detail ->> 'files_removed')::bigint end;

  begin
    insert into public.admin_audit_log (actor, actor_email, action, target_type, target_id, before, after, note)
    values (b.actor, b.actor_email, b.action || case when p_ok then '.done' else '.failed' end,
            b.target_type, b.target_id, null,
            jsonb_build_object('of', b.id, 'ok', p_ok, 'files_removed', v_files,
                               'error', left(nullif(p_detail ->> 'error', ''), 300)),
            null)
    returning id into v_id;
  exception when unique_violation then
    return jsonb_build_object('conflict', true);
  end;

  -- A deleted account: the rows with no FK to it (arch §0 cascade map). Only
  -- once the account is really gone, whatever the caller claims.
  if p_ok and b.action = 'user.delete'
     and not exists (select 1 from auth.users u where u.id::text = b.target_id) then
    select coalesce(array_agg((x ->> 'id')::uuid), '{}') into v_ids
      from jsonb_array_elements(coalesce(b.before -> 'events', '[]'::jsonb)) x;
    select coalesce(array_agg((x #>> '{}')::uuid), '{}') into v_fb
      from jsonb_array_elements(coalesce(b.before -> 'feedback_ids', '[]'::jsonb)) x;
    delete from public.ai_event_bonus where event_id = any (v_ids);
    delete from public.guest_write_throttle where event_id = any (v_ids);
    delete from public.admin_notes
     where (target_type = 'user' and target_id::text = b.target_id)
        or (target_type = 'event' and target_id = any (v_ids));
    delete from public.feedback where id = any (v_fb);
  end if;

  return jsonb_build_object('conflict', false, 'audit_id', v_id);
end;
$$;
revoke all on function public.admin_user_action_finish(bigint, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.admin_user_action_finish(bigint, boolean, jsonb) to service_role;


-- ── c. The purge heartbeat and admin_health() ────────────────────────────────

-- Written by purge-event-photos itself after an authenticated run (spec D14):
-- cron says "succeeded" the moment the request is queued, and pg_net forgets
-- the HTTP answer within hours. Only the function knows it really ran.
create table if not exists public.system_heartbeat (
  key    text primary key,
  ok     boolean not null,
  at     timestamptz not null default now(),
  detail jsonb
);
alter table public.system_heartbeat enable row level security;
revoke all on table public.system_heartbeat from public, anon, authenticated;
grant select, insert, update on table public.system_heartbeat to service_role;

create or replace function public.admin_health()
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_hb       jsonb;
  v_cron     jsonb;
  v_http     jsonb;
  v_storage  jsonb;
  v_orphans  jsonb;
  v_db       bigint;
  v_accounts jsonb;
  v_notice   jsonb;
begin
  perform public.admin_assert('read');

  -- Every external read is its own block: a missing schema, table or grant
  -- degrades that one key to null, never the whole screen to an error.
  begin
    select jsonb_build_object('ok', h.ok, 'at', h.at, 'detail', h.detail) into v_hb
      from public.system_heartbeat h where h.key = 'photo_purge';
  exception when others then v_hb := null;
  end;
  begin
    execute $q$select jsonb_build_object('at', d.start_time, 'status', d.status)
                 from cron.job_run_details d join cron.job j on j.jobid = d.jobid
                where j.jobname = 'purge-event-photos'
                order by d.start_time desc limit 1$q$ into v_cron;
  exception when others then v_cron := null;
  end;
  -- pg_net's answers within ten minutes after a purge run (pg_net keeps no
  -- request URL once the queue row is gone; time is the join).
  begin
    execute $q$select coalesce(jsonb_agg(jsonb_build_object('at', r.created, 'status_code', r.status_code,
                        'error', coalesce(left(r.error_msg, 300), case when r.timed_out then 'timeout' end))
                        order by r.created desc), '[]'::jsonb)
                 from (select x.created, x.status_code, x.error_msg, x.timed_out
                         from net._http_response x
                        where exists (select 1 from cron.job_run_details d join cron.job j on j.jobid = d.jobid
                                       where j.jobname = 'purge-event-photos'
                                         and x.created >= d.start_time
                                         and x.created < d.start_time + interval '10 minutes')
                        order by x.created desc limit 7) r$q$ into v_http;
  exception when others then v_http := null;
  end;
  begin
    execute $q$select coalesce(jsonb_agg(jsonb_build_object('bucket', b.id, 'objects', coalesce(s.objects, 0),
                        'bytes', coalesce(s.bytes, 0)) order by b.id), '[]'::jsonb)
                 from storage.buckets b
                 left join (select o.bucket_id, count(*) as objects,
                                   sum(case when (o.metadata ->> 'size') ~ '^\d+$' then (o.metadata ->> 'size')::bigint else 0 end) as bytes
                              from storage.objects o group by o.bucket_id) s on s.bucket_id = b.id$q$ into v_storage;
  exception when others then v_storage := null;
  end;
  begin
    select jsonb_build_object(
             'folders', count(distinct (o.bucket_id, split_part(o.name, '/', 1))),
             'objects', count(*), 'bytes', coalesce(sum(o.bytes), 0))
      into v_orphans from public.admin_orphan_storage_paths() o;
  exception when others then v_orphans := null;
  end;
  begin
    v_db := pg_database_size(current_database());
  exception when others then v_db := null;
  end;
  begin
    select jsonb_build_object(
             'unconfirmed_48h', count(*) filter (where u.email_confirmed_at is null
                                                   and u.created_at < now() - interval '48 hours'),
             'last_customer_sign_in', max(u.last_sign_in_at))
      into v_accounts
      from public.profiles p join auth.users u on u.id = p.id
     where coalesce(p.role, 'user') <> 'admin';
  exception when others then v_accounts := null;
  end;
  select jsonb_build_object('active_now', public.site_notice() is not null,
                            'kind', case when n.active then n.kind end,
                            'ends_at', case when n.active then n.ends_at end)
    into v_notice from public.site_notice n where n.id = 1;

  return jsonb_build_object(
    'purge', jsonb_build_object('heartbeat', v_hb, 'cron_last', v_cron, 'http', v_http),
    'storage', v_storage,
    'orphans', v_orphans,
    'db_bytes', v_db,
    'accounts', v_accounts,
    'notice', v_notice,
    'generated_at', now());
end;
$$;
revoke all on function public.admin_health() from public, anon;
grant execute on function public.admin_health() to authenticated;

-- admin_list_admins: the body of 20261213000100 UNCHANGED apart from one added
-- key per admin, `mfa_enrolled` (a verified factor exists), for the admins
-- screen's "כניסה בשני שלבים" column.
create or replace function public.admin_list_admins()
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
begin
  perform public.admin_assert('read');
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'email', p.email, 'full_name', p.full_name,
             'created_at', p.created_at, 'last_sign_in_at', u.last_sign_in_at,
             'is_me', p.id = auth.uid(),
             'mfa_enrolled', exists (select 1 from auth.mfa_factors f
                                      where f.user_id = p.id and f.status::text = 'verified'))
             order by p.created_at, p.id)
      from public.profiles p left join auth.users u on u.id = p.id
     where p.role = 'admin'), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_admins() from public, anon;
grant execute on function public.admin_list_admins() to authenticated;


-- ── d. Templates through RPCs ────────────────────────────────────────────────
-- Columns as in production (read-only check 14.12): id, name, type, icon,
-- description, payload, sort_order, is_active, created_at, updated_at. The
-- screen never edits `payload`; these functions leave it alone.

create or replace function public.admin_list_templates()
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
begin
  perform public.admin_assert('read');
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'type', t.type, 'icon', t.icon,
             'description', t.description, 'sort_order', t.sort_order, 'is_active', t.is_active,
             'created_at', t.created_at, 'updated_at', t.updated_at)
             order by t.sort_order, t.created_at, t.id)
      from public.templates t), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_templates() from public, anon;
grant execute on function public.admin_list_templates() to authenticated;

-- Insert when p.id is absent, otherwise update the keys given (the toggle sends
-- only is_active) with a conflict check on updated_at. Bounds match the
-- screen: name required (≤ 80), icon ≤ 4 (the input's maxLength), type free
-- text (admin-created types exist, constants.js), sort_order ≥ 0.
create or replace function public.admin_save_template(p jsonb, p_expected_updated_at timestamptz default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  t        public.templates%rowtype;
  k        text;
  v_id     uuid;
  v_name   text;
  v_type   text;
  v_icon   text;
  v_desc   text;
  v_sort   integer;
  v_active boolean;
  v_before jsonb;
  v_after  jsonb;
  v_audit  bigint;
  v_now    timestamptz := clock_timestamp();
begin
  perform public.admin_assert('write');
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'לא נשלחו ערכים' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p) loop
    if k not in ('id', 'name', 'type', 'icon', 'description', 'sort_order', 'is_active') then
      raise exception 'שדה לא מוכר: %', k using errcode = '22023';
    end if;
  end loop;
  begin
    v_id := nullif(p ->> 'id', '')::uuid;
  exception when invalid_text_representation then
    raise exception 'מזהה תבנית לא תקין' using errcode = '22023';
  end;

  if v_id is not null then
    select * into t from public.templates where id = v_id for update;
    if not found then
      raise exception 'not found' using errcode = 'P0002';
    end if;
    if p_expected_updated_at is null then
      raise exception 'חסר זמן העדכון האחרון — טענו מחדש' using errcode = '22023';
    end if;
    if t.updated_at is distinct from p_expected_updated_at then
      return jsonb_build_object('conflict', true, 'updated_at', t.updated_at);
    end if;
    v_before := to_jsonb(t) - 'payload';
    v_name := t.name; v_type := t.type; v_icon := t.icon; v_desc := t.description;
    v_sort := t.sort_order; v_active := t.is_active;
  else
    v_before := null;
    v_name := null; v_type := 'חתונה'; v_icon := null; v_desc := null; v_sort := 0; v_active := true;
  end if;

  if p ? 'name' then v_name := btrim(coalesce(p ->> 'name', '')); end if;
  if v_name is null or char_length(v_name) < 1 or char_length(v_name) > 80 then
    raise exception 'שם התבנית: בין 1 ל־80 תווים' using errcode = '22023';
  end if;
  if p ? 'type' then v_type := btrim(coalesce(p ->> 'type', '')); end if;
  if char_length(v_type) < 1 or char_length(v_type) > 40 then
    raise exception 'סוג האירוע: בין 1 ל־40 תווים' using errcode = '22023';
  end if;
  if p ? 'icon' then v_icon := nullif(btrim(coalesce(p ->> 'icon', '')), ''); end if;
  if char_length(v_icon) > 4 then
    raise exception 'סמל: עד 4 תווים' using errcode = '22023';
  end if;
  if p ? 'description' then v_desc := nullif(btrim(coalesce(p ->> 'description', '')), ''); end if;
  if char_length(v_desc) > 300 then
    raise exception 'תיאור: עד 300 תווים' using errcode = '22023';
  end if;
  if p ? 'sort_order' then
    if jsonb_typeof(p -> 'sort_order') <> 'number' or (p ->> 'sort_order')::numeric <> trunc((p ->> 'sort_order')::numeric)
       or (p ->> 'sort_order')::numeric < 0 or (p ->> 'sort_order')::numeric > 9999 then
      raise exception 'סדר הצגה: מספר שלם בין 0 ל־9999' using errcode = '22023';
    end if;
    v_sort := (p ->> 'sort_order')::integer;
  end if;
  if p ? 'is_active' then
    if jsonb_typeof(p -> 'is_active') <> 'boolean' then
      raise exception 'פעילה: כן או לא' using errcode = '22023';
    end if;
    v_active := (p ->> 'is_active')::boolean;
  end if;

  if v_id is null then
    insert into public.templates (name, type, icon, description, sort_order, is_active, created_at, updated_at)
    values (v_name, v_type, v_icon, v_desc, v_sort, v_active, v_now, v_now)
    returning * into t;
  else
    update public.templates set name = v_name, type = v_type, icon = v_icon, description = v_desc,
           sort_order = v_sort, is_active = v_active, updated_at = v_now
     where id = v_id
    returning * into t;
  end if;
  v_after := to_jsonb(t) - 'payload';
  v_audit := public.admin_log('template.save', 'template', t.id::text, v_before, v_after, null);

  return jsonb_build_object('conflict', false, 'template', v_after, 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_save_template(jsonb, timestamptz) from public, anon;
grant execute on function public.admin_save_template(jsonb, timestamptz) to authenticated;

-- Built for completeness (spec §3.1d); the screen offers no delete tonight.
create or replace function public.admin_delete_template(p_id uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  t       public.templates%rowtype;
  v_audit bigint;
begin
  perform public.admin_assert('write');
  select * into t from public.templates where id = p_id for update;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  delete from public.templates where id = p_id;
  v_audit := public.admin_log('template.delete', 'template', p_id::text, to_jsonb(t) - 'payload', null, null);
  return jsonb_build_object('audit_id', v_audit);
end;
$$;
revoke all on function public.admin_delete_template(uuid) from public, anon;
grant execute on function public.admin_delete_template(uuid) to authenticated;
