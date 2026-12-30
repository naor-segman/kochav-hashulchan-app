-- =============================================================================
-- Migration: 20261230100500_followup_fixes
-- WORKPLAN 195 follow-up — the second review of the 30.12 tracks (findings
-- 1–3; 4 and 6 are fixed in place in 20261230100300, the paid half of 1 in
-- 20261230100100 — neither is in production yet).
-- Depends on 20261213000100_admin_panel, 20261222100100_event_history,
-- 20261222100200_support_tools, 20261222100400_package_records,
-- 20261222100500_bin_admin_fixes, 20261230100400_records_block.
--
-- 1. A package for ONE event never turns into a package for the whole account.
--    subscriptions.event_id is ON DELETE SET NULL (a purchase is an accounting
--    record and outlives its event), and "event_id null AND is_manually_managed"
--    was how every entitlement rule recognised an admin comp. So a package the
--    admin gave for one event (admin_grant_package with an event: manual,
--    event_id set) became an account-wide comp the night its event was purged
--    from the bin — every other event of the account went free → pro, 100 →
--    300 records. Measured on the code before this file (review scenario
--    purge.mjs).
--      a. subscriptions.scope 'event' | 'account' — what the row was granted
--         FOR, fixed at insert: 'account' only for a manual row with no event
--         (an admin comp), 'event' for everything else. Filled by a trigger
--         when the insert does not say; it cannot be changed afterwards, and a
--         check keeps 'account' to manual rows with no event. Backfilled: a
--         manual row with no event is 'account' unless the audit log shows it
--         was granted for an event.
--      b. subscriptions.event_deleted_at — when the row's event was deleted
--         for real (the FK set event_id null). The same trigger stamps it and
--         ENDS the row if it was still live (expires_at = now()), so it stops
--         granting at once, on every path a row loses its event: the bin's
--         purge, an account deletion, the service role. The row itself stays
--         — the record of the payment, for tax and refunds.
--      c. Every entitlement rule that read "event_id null and manual" reads
--         "event_id null and scope = 'account'" now: event_entitlement_plan,
--         account_best_plan, event_purchased_records, event_purchased_amount,
--         event_record_allowance, admin_list_purchases' "live". The client's
--         copy (src/utils/entitlement.js isAccountWide) the same.
--      d. admin_list_purchases and admin_user_detail answer scope and
--         event_deleted_at, so the panel says "האירוע נמחק" for such a row
--         and not "כל החשבון (ידני)".
--
-- 2. account_delete_begin (decision 13d: "מחיקת חשבון עם רכישה פעילה —
--    נשארת חסומה") blocked only provider purchases (is_manually_managed =
--    false) while event_paid_lock counts a package the admin gave for an event
--    as paid — until payments are live that is how a package is sold. Now any
--    live pro/enterprise row of the account with an event (manual or not), or
--    any live provider purchase, blocks it.
--
-- 3. restore_event_version (definer) wrote a version back past the records
--    cap (events_records_cap fires only for the `authenticated` role). Now
--    event_apply_version refuses, for the owner's path, a version whose
--    record count is above the event's allowance AND above what the list
--    holds now — the cap's own rule: a restore that does not grow the count
--    always passes. 'version_records' with a Hebrew hint the app shows. The
--    admin's restore stays exempt, as admins are from the cap.
--
-- Idempotent. Verified by qa/followupFixesSql.mjs (+ the 195 harnesses).
-- =============================================================================

-- ── 1a/1b. What a package was granted for, and when its event went ─────────────
alter table public.subscriptions add column if not exists scope text;
alter table public.subscriptions add column if not exists event_deleted_at timestamptz;

-- Backfill only rows that have no scope yet (a second run touches nothing).
update public.subscriptions s
   set scope = case
     when s.event_id is null and s.is_manually_managed
          and not exists (select 1 from public.admin_audit_log a
                           where a.action = 'package.grant'
                             and a.after ->> 'subscription_id' = s.id::text
                             and a.after ->> 'event_id' is not null)
       then 'account'
     else 'event' end
 where s.scope is null;
-- A manual row that lost its event before this file: it was a package for an
-- event, so it ends now, like the trigger below ends one from here on.
update public.subscriptions s
   set event_deleted_at = coalesce(s.event_deleted_at, now()),
       expires_at = now(), updated_at = now()
 where s.scope = 'event' and s.event_id is null and s.event_deleted_at is null
   and s.is_manually_managed
   and s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now());

alter table public.subscriptions alter column scope set not null;
alter table public.subscriptions drop constraint if exists subscriptions_scope_values;
alter table public.subscriptions
  add constraint subscriptions_scope_values check (scope in ('event', 'account'));
alter table public.subscriptions drop constraint if exists subscriptions_scope_account_shape;
alter table public.subscriptions
  add constraint subscriptions_scope_account_shape
  check (scope = 'event' or (event_id is null and is_manually_managed));
comment on column public.subscriptions.scope is
  'What the row was granted FOR, fixed at insert (195 follow-up): ''account'' = an admin comp for the whole account (manual, no event); ''event'' = a purchase or a package for one event. A row of scope ''event'' whose event was deleted grants nothing.';
comment on column public.subscriptions.event_deleted_at is
  'When the row''s event was deleted for real (event_id set null by the FK). The row is kept as the record of the payment; a live row is ended (expires_at) at that moment.';

create or replace function public.subscriptions_scope_guard()
returns trigger language plpgsql volatile set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    new.scope := coalesce(new.scope,
      case when new.event_id is null and new.is_manually_managed then 'account' else 'event' end);
    return new;
  end if;
  if new.scope is distinct from old.scope then
    raise exception 'subscriptions.scope is fixed when the row is written' using errcode = '22023';
  end if;
  -- The event went (ON DELETE SET NULL runs as this UPDATE): the row stops
  -- granting now, and says why.
  if old.event_id is not null and new.event_id is null then
    new.event_deleted_at := coalesce(new.event_deleted_at, now());
    if new.status in ('active', 'trialing') and (new.expires_at is null or new.expires_at > now()) then
      new.expires_at := now();
    end if;
    new.updated_at := now();
  end if;
  return new;
end $$;
revoke all on function public.subscriptions_scope_guard() from public, anon, authenticated;
drop trigger if exists trg_subscriptions_scope_guard on public.subscriptions;
create trigger trg_subscriptions_scope_guard
  before insert or update on public.subscriptions
  for each row execute function public.subscriptions_scope_guard();

-- ── 1c/1d. The rules read the scope ─────────────────────────────────────────
-- Same bodies as their last definitions; only the comp test (and, in the two
-- admin readers, two more keys) changed.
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
       and (s.event_id = e.id or (s.event_id is null and s.scope = 'account'))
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
       and (s.event_id is not null or s.scope = 'account')
       and s.plan in ('pro', 'enterprise')
     order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc
     limit 1), 'free');
$$;
revoke all on function public.account_best_plan(uuid) from public, anon, authenticated;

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
     and (s.event_id = e.id or (s.event_id is null and s.scope = 'account'))
     and s.plan in ('pro', 'enterprise')
   order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc,
            (s.event_id is not null) desc, s.created_at desc
   limit 1;
$$;
revoke all on function public.event_purchased_records(uuid) from public, anon, authenticated;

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
     and (s.event_id = e.id or (s.event_id is null and s.scope = 'account'))
     and s.plan in ('pro', 'enterprise')
   order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc,
            (s.event_id is not null) desc, s.created_at desc
   limit 1;
$$;
revoke all on function public.event_purchased_amount(uuid) from public, anon, authenticated;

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
     and (s.event_id = p_event or (s.event_id is null and s.scope = 'account'))
     and s.plan in ('pro', 'enterprise')
   order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc,
            (s.event_id is not null) desc, s.created_at desc
   limit 1;
  if found then return v_records; end if;
  return public.free_package_records();
end;
$$;
revoke all on function public.event_record_allowance(uuid, uuid) from public, anon, authenticated;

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
                      and (s.event_id is not null or s.scope = 'account'))$l$;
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
             'scope', s.scope, 'event_deleted_at', s.event_deleted_at,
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

-- ── 2. Account deletion with a live package stays blocked (13d) ────────────────
-- Same body as 20261222100200; only the purchase test changed.
create or replace function public.account_delete_begin(p_confirm text)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_email  text;
  v_created timestamptz;
  v_role   text;
  v_events jsonb;
  v_ids    uuid[];
  v_fb     uuid[];
  v_rsvp   bigint;
  v_files  bigint;
  v_audit  bigint;
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if p_confirm is null or btrim(p_confirm) <> 'מחיקה' then
    raise exception 'כדי למחוק, הקלידו את המילה: מחיקה' using errcode = '22023';
  end if;
  select u.email, u.created_at into v_email, v_created from auth.users u where u.id = v_uid;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  select p.role into v_role from public.profiles p where p.id = v_uid;
  if v_role = 'admin' then
    raise exception 'חשבון מנהל לא נמחק מכאן' using errcode = '22023';
  end if;
  -- A live package of the account: a provider purchase, or ANY live paid
  -- package for one of its events, the admin's included — event_paid_lock's
  -- rule (decision 13d; review of 30.12 #2). An account comp is a gift, not a
  -- purchase: it does not block.
  if exists (
       select 1 from public.subscriptions s
        where s.user_id = v_uid
          and (s.is_manually_managed = false
               or (s.event_id is not null and s.plan in ('pro', 'enterprise')))
          and s.status in ('active', 'trialing')
          and (s.expires_at is null or s.expires_at > now())) then
    raise exception 'יש בחשבון רכישה פעילה — כתבו לנו ונמחק את החשבון יחד איתכם' using errcode = '22023';
  end if;
  -- One open request at a time: a second tap while the first is running.
  if exists (select 1 from public.admin_audit_log a
              where a.action = 'user.self_delete' and a.target_id = v_uid::text
                and a.at > now() - interval '2 minutes'
                and not exists (select 1 from public.admin_audit_log d
                                 where d.after ->> 'of' = a.id::text)) then
    raise exception 'המחיקה כבר בתהליך — חכו רגע' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'date', e.date)
                            order by e.created_at, e.id), '[]'::jsonb),
         coalesce(array_agg(e.id), '{}')
    into v_events, v_ids
    from public.events e where e.user_id = v_uid;
  select coalesce(array_agg(f.id order by f.created_at, f.id), '{}') into v_fb
    from public.feedback f where f.user_id = v_uid;
  select count(*) into v_rsvp from public.rsvp_responses r where r.event_id = any (v_ids);
  begin
    select count(*) into v_files from public.admin_storage_paths_for_user(v_uid);
  exception when others then v_files := null;
  end;
  v_audit := public.admin_log('user.self_delete', 'user', v_uid::text,
               jsonb_build_object('email', v_email, 'created_at', v_created, 'events', v_events,
                 'counts', jsonb_build_object('events', cardinality(v_ids), 'rsvp', v_rsvp, 'files', v_files),
                 'feedback_count', cardinality(v_fb), 'feedback_ids', to_jsonb(v_fb)),
               null, 'הלקוח מחק את החשבון בעצמו');
  return jsonb_build_object('audit_id', v_audit);
end;
$$;
revoke all on function public.account_delete_begin(text) from public, anon, service_role;
grant execute on function public.account_delete_begin(text) to authenticated;

-- ── 3. A restored version keeps to the records cap ─────────────────────────
-- Same body as 20261222100100, with the payload built first and checked.
create or replace function public.event_apply_version(p_version bigint, p_actor text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v      public.event_versions%rowtype;
  e      public.events%rowtype;
  now_ms bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  new_v  integer;
  v_pay  jsonb;
  v_new  integer;
  v_old  integer;
  v_allow integer;
begin
  select * into v from public.event_versions where id = p_version;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  select * into e from public.events where id = v.event_id for update;
  if not found or e.deleted_at is not null then raise exception 'not found' using errcode = 'P0002'; end if;

  -- What the row will hold: the version, with the links as they are NOW,
  -- never as they were (one replaced because it leaked must not come back
  -- with an old copy).
  v_pay := (v.payload - 'tokens' - 'albumToken' - 'tokensRotatedAt' - 'tokenRotations' - 'localId')
           || jsonb_strip_nulls(jsonb_build_object(
                'localId',         coalesce(e.payload -> 'localId', v.payload -> 'localId'),
                'tokens',          e.payload -> 'tokens',
                'albumToken',      e.payload -> 'albumToken',
                'tokensRotatedAt', e.payload -> 'tokensRotatedAt',
                'tokenRotations',  e.payload -> 'tokenRotations'))
           || jsonb_build_object(
                'deletedRows', public.event_tombstones_after_restore(v.payload, e.payload, now_ms),
                'restoredAt',  now_ms,
                'updatedAt',   now_ms,
                'version',     e.version + 1);

  -- The records cap (20261230100400) holds for the host's restore too: this
  -- function is a definer, so trg_events_records_cap does not see it. Its
  -- own rule: a restore that does not grow the count always passes; one
  -- that does may not end above the allowance. The admin is exempt, as from
  -- the cap.
  if p_actor is distinct from 'admin' then
    v_allow := public.event_record_allowance(e.id, e.user_id);
    if v_allow is not null then
      v_new := public.event_records_count(e.id, v_pay);
      v_old := public.event_records_count(e.id, e.payload);
      if v_new > v_old and v_new > v_allow then
        raise exception 'version_records: the version holds % records, the package %', v_new, v_allow
          using errcode = 'P0001',
                hint = format('הגרסה הזו מכילה %s רשומות, יותר מהחבילה של האירוע (%s). כדי לשחזר אותה — מגדילים קודם את החבילה.', v_new, v_allow);
      end if;
    end if;
  end if;

  perform public.event_version_capture(e, 'before_restore', p_actor, v.payload);

  perform set_config('app.event_restore', 'on', true);
  update public.events
     set name = coalesce(v.name, e.name), type = coalesce(v.type, e.type), date = v.date, venue = v.venue,
         guest_count = v.guest_count, table_count = v.table_count, seated_pct = coalesce(v.seated_pct, 0),
         updated_at = now(),
         payload = v_pay
   where id = e.id
   returning version into new_v;
  perform set_config('app.event_restore', 'off', true);

  return jsonb_build_object('event_id', e.id, 'version', new_v, 'restored_from', v.created_at, 'restored_at', now_ms);
end $$;
revoke all on function public.event_apply_version(bigint, text) from public, anon, authenticated;
