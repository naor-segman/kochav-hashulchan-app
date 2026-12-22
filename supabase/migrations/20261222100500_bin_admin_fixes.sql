-- ─────────────────────────────────────────────────────────────────────────────
-- 195 review — fixes to the ADMIN functions that existed before 195 (the
-- functions 195.7a/b/c created were fixed in their own, not yet applied,
-- migrations). Each section names its review finding.
--
--   #4   the admin's counts and lists leave binned events out (and the
--        events list can show only them).
--   #13  events_enforce_caps measures the account ceiling over the event
--        OWNER's live events, so it holds for a co-manager's saves.
--   #11  admin_mark_feedback keeps each report's previous status; admin_undo
--        puts it back (an "in progress" report came back "open").
--
-- Every function keeps admin_assert first, admin_log for writes,
-- search_path = public, pg_temp, and its grants (revoke from public, anon;
-- grant to authenticated). Idempotent. Verified by qa/supportToolsSql.mjs,
-- qa/adminRpcSql.mjs and qa/eventHistorySql.mjs.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── #11 — the undo of "mark as handled" restores the status it had ──────────
create or replace function public.admin_mark_feedback(p_ids uuid[], p_seen boolean)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_ids    uuid[];
  v_audit  bigint;
  v_before jsonb;
begin
  perform public.admin_assert('write');
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 200 or p_seen is null then
    raise exception 'אפשר לסמן בין פנייה אחת ל־200 בבת אחת' using errcode = '22023';
  end if;
  -- Each row's status BEFORE, for the undo (195 review #11): seen is two
  -- states, status three — setting seen back turned "בטיפול" into "פתוח".
  select jsonb_object_agg(f.id::text, f.status) into v_before
    from public.feedback f where f.id = any (p_ids) and f.seen is distinct from p_seen;
  with u as (
    update public.feedback f set seen = p_seen
     where f.id = any (p_ids) and f.seen is distinct from p_seen
    returning f.id)
  select array_agg(id) into v_ids from u;

  if v_ids is not null then
    v_audit := public.admin_log('feedback.mark', 'feedback',
                 case when cardinality(v_ids) = 1 then v_ids[1]::text end,
                 jsonb_build_object('seen', not p_seen, 'status', coalesce(v_before, '{}'::jsonb)),
                 jsonb_build_object('seen', p_seen, 'count', cardinality(v_ids), 'ids', to_jsonb(v_ids)), null);
  end if;
  return jsonb_build_object('count', coalesce(cardinality(v_ids), 0), 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_mark_feedback(uuid[], boolean) from public, anon;
grant execute on function public.admin_mark_feedback(uuid[], boolean) to authenticated;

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
    elsif jsonb_typeof(a.before -> 'status') = 'object' then
      -- 195 review #11: each report back to the status it HAD ("בטיפול"
      -- stayed "בטיפול"); seen follows through feedback_status_sync.
      update public.feedback f set status = a.before -> 'status' ->> f.id::text
       where f.id = any (v_ids) and a.before -> 'status' ? f.id::text;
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

-- ── #4 — the admin's counts and lists leave the bin out ─────────────────────
-- A customer's DELETE is a soft delete since 195.7a, so every admin query
-- over public.events counted binned rows as live: the home screen's totals,
-- the events list and search, a customer's event count and "with / without
-- events", the grant-a-package choice, the ceilings screen and "near the
-- ceiling" (which the customer's own trigger measures over LIVE rows only).
-- Each now reads `deleted_at is null`. The events list says deleted_at on
-- every row and takes p_flag 'binned' ("בסל המחזור"); an exact id finds a
-- binned event too. A customer's binned events are in admin_deleted_events.
-- Co-managers (195.7c): every count here is of events the account OWNS
-- (events.user_id) — a shared event counts once, to its owner, as the
-- ceilings do.
--
-- The lists' first-page total ("select 1 … where <filters> limit 10001")
-- now carries deleted_at is null; with no other filter the planner reads it
-- as a Seq Scan under the Limit, which stops at 10,001 live rows — bounded
-- by the limit, not by the table (qa/adminRpcSql.mjs allows exactly that
-- shape). A partial index was tried and is not chosen reliably.

create or replace function public.admin_near_cap_users()
returns table (user_id uuid)
language sql stable security definer set search_path = public, pg_temp
as $$
  select e.user_id
    from public.events e
   cross join public.usage_caps() c
   where e.deleted_at is null
   group by e.user_id, c.max_events, c.max_user_bytes
  having count(*) >= ceil(c.max_events * 0.8)
      or sum(pg_column_size(e.payload)) >= c.max_user_bytes * 0.8;
$$;
revoke all on function public.admin_near_cap_users() from public, anon, authenticated;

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
      'total',     (select count(*) from public.events where deleted_at is null),
      'week_new',  (select count(*) from public.events where deleted_at is null and created_at >= now() - interval '7 days'),
      'next30',    (select count(*) from public.events where deleted_at is null and public.safe_iso_date(date) between v_today and v_today + 30),
      'this_week', (select count(*) from public.events where deleted_at is null and public.safe_iso_date(date) between v_today and v_today + 7)),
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
               where public.safe_iso_date(e.date) >= v_today and e.deleted_at is null
               order by public.safe_iso_date(e.date), e.id
               limit 5) x), '[]'::jsonb),
    'recent_users', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'email', x.email, 'created_at', x.created_at,
                         'events', (select count(*) from public.events e where e.user_id = x.id and e.deleted_at is null))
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
    when 'with_events' then 'exists (select 1 from public.events e where e.user_id = p.id and e.deleted_at is null)'
    when 'no_events'   then 'not exists (select 1 from public.events e where e.user_id = p.id and e.deleted_at is null)'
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
             'event_count', (select count(*) from public.events e where e.user_id = p.id and e.deleted_at is null),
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
        from (select * from public.events x where x.user_id = p_id and x.deleted_at is null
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
  -- The bin (195 review #4): an event a customer deleted is not one of the
  -- system's events any more. Out of every list by default; "בסל המחזור"
  -- (p_flag 'binned') shows only those; an exact id finds it either way, and
  -- every row says deleted_at.
  if coalesce(p_flag, '') = 'binned' then
    w := w || 'e.deleted_at is not null'::text;
  elsif v_id is null then
    w := w || 'e.deleted_at is null'::text;
  end if;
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
             'updated_at', e.updated_at, 'created_at', e.created_at, 'deleted_at', e.deleted_at)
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
               'owner_email', (select p.email from public.profiles p where p.id = x.user_id),
               'deleted_at', x.deleted_at)
             order by x.updated_at desc, x.id desc)
        from (select e.id, e.name, e.date, e.user_id, e.updated_at, e.deleted_at from public.events e
               where (v_id is not null and e.id = v_id)
                  or (v_id is null and e.deleted_at is null and (lower(e.name) like v_pat or lower(e.venue) like v_pat))
               order by e.updated_at desc, e.id desc limit 5) x), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_search(text) from public, anon;
grant execute on function public.admin_search(text) to authenticated;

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
        select e.user_id from public.events e where e.deleted_at is null group by e.user_id
        having count(*) >= (p_probe ->> 'max_events_per_user')::numeric) x;
      v_impact := v_impact || jsonb_build_object('max_events_per_user', v_n);
    end if;
    if jsonb_typeof(p_probe -> 'max_event_payload_bytes') = 'number' then
      select count(*) into v_n from public.events e
       where e.deleted_at is null and pg_column_size(e.payload) > (p_probe ->> 'max_event_payload_bytes')::numeric / 4
         and octet_length(e.payload::text) > (p_probe ->> 'max_event_payload_bytes')::numeric;
      v_impact := v_impact || jsonb_build_object('max_event_payload_bytes', v_n);
    end if;
    if jsonb_typeof(p_probe -> 'max_user_payload_bytes') = 'number' then
      select count(*) into v_n from (
        select e.user_id from public.events e where e.deleted_at is null group by e.user_id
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
                                         where e.deleted_at is null group by e.user_id) k), 0),
      -- The cap measures the payload as TEXT. Sizing every row as text would
      -- unpack every payload, so the 50 largest by stored size are measured.
      'largest_event_bytes', coalesce((select max(octet_length(x.payload::text)) from (
                                select e.payload from public.events e where e.deleted_at is null
                                 order by pg_column_size(e.payload) desc limit 50) x), 0),
      'largest_user_bytes', coalesce((select max(n) from (select sum(pg_column_size(e.payload)) as n
                                        from public.events e where e.deleted_at is null group by e.user_id) k), 0)),
    'impact', case when p_probe is null then null else v_impact end,
    'updated_at', s.updated_at);
end;
$$;
revoke all on function public.admin_caps(jsonb) from public, anon;
grant execute on function public.admin_caps(jsonb) to authenticated;

-- ── #13 — the account ceiling holds for a co-manager's saves too ─────────────
-- events_enforce_caps is SECURITY INVOKER on purpose (current_user must be
-- the writer), so its sum of the account's stored bytes ran under the
-- WRITER's RLS. For the owner that is their live events — right. For the
-- second manager (195.7c) it is the shared event only: the owner's other
-- events counted as zero, and the owner's ceiling was never reached by
-- the partner's saves. The sum is now read by a definer helper, over the
-- OWNER's live events (exactly what the owner's RLS shows), and it answers
-- only for the caller's own account or the owner of an event the caller
-- co-manages (0 for anyone else) — it is not a way to read anyone's usage.
create or replace function public.event_owner_live_bytes(p_owner uuid, p_except uuid)
returns bigint language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  -- Anyone else gets 0: it tells them nothing, and the write it would have
  -- measured is refused by RLS anyway — with RLS's own error, as before
  -- (qa/migrationC.mjs: "insert for another user" byte-identical).
  if auth.uid() is null or (p_owner is distinct from auth.uid() and not exists (
       select 1 from public.events e join public.event_managers m on m.event_id = e.id
        where e.id = p_except and e.user_id = p_owner and m.user_id = auth.uid())) then
    return 0;
  end if;
  return (select coalesce(sum(pg_column_size(e.payload)), 0) from public.events e
           where e.user_id = p_owner and e.deleted_at is null and e.id is distinct from p_except);
end $$;
revoke all on function public.event_owner_live_bytes(uuid, uuid) from public, anon;
grant execute on function public.event_owner_live_bytes(uuid, uuid) to authenticated;

-- The body of 20261004000000_abuse_caps with (c) through the helper; (a) and
-- (b) unchanged.
create or replace function public.events_enforce_caps()
returns trigger language plpgsql volatile set search_path = public, pg_temp as $$
declare
  c        record;
  n        integer;
  new_size bigint;
  old_size bigint;
  stored   bigint;
begin
  if current_user <> 'authenticated' then
    return new;
  end if;

  select * into c from public.usage_caps();

  -- (a) How many events. Serialised per account, or two creates at 499 both
  -- pass. Under READ COMMITTED the count below is a new statement, so after
  -- the lock it sees the other create's committed row.
  if tg_op = 'INSERT' or new.user_id is distinct from old.user_id then
    perform pg_advisory_xact_lock(hashtextextended('events:' || coalesce(new.user_id::text, ''), 0));
    select count(*) into n from public.events
     where user_id = new.user_id and id is distinct from new.id;
    if n >= c.max_events and not public.is_admin() then
      raise exception 'event_quota:count — at most % events per account', c.max_events
        using hint = format('הגעתם למספר האירועים המרבי בחשבון (%s).', c.max_events);
    end if;
  end if;

  -- (b) One event's size — the text the client sent, as the preflight measures.
  new_size := coalesce(octet_length(new.payload::text), 0);
  if new_size > c.max_payload_bytes then
    if tg_op = 'UPDATE' then old_size := coalesce(octet_length(old.payload::text), 0); end if;
    if (tg_op = 'INSERT' or new_size > old_size) and not public.is_admin() then
      raise exception 'event_quota:size — payload is % bytes, the ceiling is %', new_size, c.max_payload_bytes
        using hint = 'האירוע גדול מכדי להישמר בענן.';
    end if;
  end if;

  -- (c) The account's total, as stored on disk (pg_column_size reads the
  -- stored, compressed size without unpacking any row) — the OWNER's account
  -- (195 review #13): read under the writer's RLS, a co-manager saw only the
  -- shared event itself, so the owner's other events summed to nothing and
  -- the ceiling never held for the second manager's saves.
  stored := public.event_owner_live_bytes(new.user_id, new.id);
  if stored + new_size > c.max_user_bytes then
    if tg_op = 'UPDATE' and old_size is null then old_size := coalesce(octet_length(old.payload::text), 0); end if;
    if (tg_op = 'INSERT' or new_size > old_size) and not public.is_admin() then
      raise exception 'event_quota:total — the account holds % bytes, the ceiling is %', stored + new_size, c.max_user_bytes
        using hint = case when new.user_id = auth.uid() then 'נגמר מקום האחסון בענן בחשבון.'
                          else 'נגמר מקום האחסון בענן בחשבון של מי שיצר את האירוע.' end;
    end if;
  end if;

  return new;
end; $$;
revoke all on function public.events_enforce_caps() from public, anon, authenticated;

drop trigger if exists trg_events_enforce_caps on public.events;
create trigger trg_events_enforce_caps
  before insert or update on public.events
  for each row execute function public.events_enforce_caps();
