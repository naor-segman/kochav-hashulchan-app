-- =============================================================================
-- Migration: 20261222100200_support_tools
-- WORKPLAN 195.7b — support for a customer: problem reports with three
-- statuses, the admin's remote tools, and deleting your own account.
--
-- Depends on 20260830000100_feedback (feedback, submit_feedback),
-- 20261222100100_event_history (events.deleted_at — the recycle bin),
-- 20261213000100_admin_panel (admin_assert, admin_log, admin_audit_log,
-- admin_clamp, admin_cursor_*, admin_notes, ai_event_bonus) and
-- 20261214200100_admin_ops_2 (admin_user_action_begin / _finish,
-- admin_storage_paths_for_user).
--
-- WHAT THIS IS
--   a. feedback gets a STATUS — open / in_progress / done ("לא טופלה · בטיפול
--      · טופלה", owner 22.12) — plus the event, the device and what happened
--      to the two emails. `seen` stays, kept equal to (status = 'done') by a
--      trigger, so everything that already reads it (admin_overview's queue
--      count, admin_user_detail, admin_mark_feedback and its undo) keeps
--      working unchanged. Existing rows: seen → done, unseen → open.
--   b. submit_problem_report — the signed-in customer's report. Per-user
--      ceilings (no spam relay), the event only when it is the caller's own.
--      problem_report_mail_result — service role, records the emails' fate.
--   c. admin_list_reports / admin_set_report_status — the "תקלות" screen.
--   d. admin_user_action_begin / _finish redefined: + confirm_email,
--      + change_email (ADMIN ONLY — owner 22.12), + user.self_delete.
--      account_delete_begin — the customer's own deletion, under their JWT.
--   e. admin_rotate_event_link — replace a leaked public link.
--      admin_transfer_event — move an event to another account.
--      admin_event_sync_status — when the cloud last heard from the event.
--      admin_event_guests_export — the guest list for a file, logged.
--
-- GRANTS. Every function: revoke from public, anon (and authenticated where
-- the caller is the service role); explicit grants. anon gets nothing here.
--
-- Safe to run more than once (IF NOT EXISTS, CREATE OR REPLACE, DROP … IF
-- EXISTS). Verified on PostgreSQL 16 by qa/supportToolsSql.mjs.
-- =============================================================================


-- ── a. feedback: status, event, device, mail ────────────────────────────────

alter table public.feedback add column if not exists status     text not null default 'open';
alter table public.feedback add column if not exists status_at  timestamptz;
alter table public.feedback add column if not exists event_id   uuid references public.events(id) on delete set null;
alter table public.feedback add column if not exists event_name text;
alter table public.feedback add column if not exists device     text;
alter table public.feedback add column if not exists mail       jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'feedback_status_check'
                    and conrelid = 'public.feedback'::regclass) then
    alter table public.feedback add constraint feedback_status_check
      check (status in ('open', 'in_progress', 'done'));
  end if;
end $$;

-- Existing rows, once: "נקרא" was "handled" (admin_mark_feedback: "Mark
-- feedback handled or reopen it"), so seen → done. A row reopened later is
-- open + unseen and is not touched by a second run.
update public.feedback set status = 'done', status_at = coalesce(status_at, created_at)
 where seen and status = 'open';

create index if not exists feedback_status_idx on public.feedback (status, created_at desc);
create index if not exists feedback_user_created_idx on public.feedback (user_id, created_at desc);

-- seen ⇔ status = 'done'. Whichever one a writer changed wins; the other
-- follows. The old seen-only writers (admin_mark_feedback, its undo) stay
-- correct: seen := true → done, seen := false → open.
create or replace function public.feedback_status_sync()
returns trigger
language plpgsql set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    new.seen := (new.status = 'done');
    return new;
  end if;
  if new.status is distinct from old.status then
    new.seen := (new.status = 'done');
    new.status_at := now();
  elsif new.seen is distinct from old.seen then
    new.status := case when new.seen then 'done' else 'open' end;
    new.status_at := now();
  end if;
  return new;
end;
$$;
revoke all on function public.feedback_status_sync() from public, anon, authenticated;

drop trigger if exists trg_feedback_status_sync on public.feedback;
create trigger trg_feedback_status_sync
  before insert or update on public.feedback
  for each row execute function public.feedback_status_sync();


-- ── b. The customer's problem report ────────────────────────────────────────

-- Per user: at most 5 reports an hour and 20 a day; the global 100 an hour of
-- submit_feedback holds too. The same text inside 10 minutes is a double tap:
-- the existing row is returned with fresh = false, and nothing is emailed
-- twice. `reply_ok`: the automatic "קיבלנו" goes out for at most 3 reports a
-- day per account — the address is the account's own (the edge function reads
-- it from Auth), but an auto-reply loop must still be finite.
create or replace function public.submit_problem_report(
  p_kind       text,
  p_message    text,
  p_contact    text default null,
  p_route      text default null,
  p_user_agent text default null,
  p_device     text default null,
  p_event      uuid default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_uid     uuid := auth.uid();
  v_message text := nullif(btrim(coalesce(p_message, '')), '');
  v_kind    text := lower(btrim(coalesce(p_kind, '')));
  v_event   uuid;
  v_ename   text;
  v_id      uuid;
  v_hour    integer;
  v_day     integer;
  f         public.feedback%rowtype;
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if v_message is null then
    return jsonb_build_object('ok', false, 'reason', 'empty');
  end if;
  v_message := left(v_message, 4000);
  if v_kind not in ('bug', 'idea', 'other') then v_kind := 'other'; end if;

  select * into f from public.feedback x
   where x.user_id = v_uid and x.message = v_message
     and x.created_at > now() - interval '10 minutes'
   order by x.created_at desc limit 1;
  if found then
    return jsonb_build_object('ok', true, 'id', f.id, 'fresh', false, 'reply_ok', false,
                              'kind', f.kind, 'message', f.message, 'event_name', f.event_name,
                              'route', f.route, 'device', f.device, 'created_at', f.created_at);
  end if;

  select count(*) filter (where x.created_at > now() - interval '1 hour'), count(*)
    into v_hour, v_day
    from public.feedback x where x.user_id = v_uid and x.created_at > now() - interval '1 day';
  if v_hour >= 5 or v_day >= 20 then
    return jsonb_build_object('ok', false, 'reason', 'throttled');
  end if;
  if (select count(*) from public.feedback where created_at > now() - interval '1 hour') >= 100 then
    return jsonb_build_object('ok', false, 'reason', 'throttled');
  end if;

  -- The event only when it is the caller's own; anything else is dropped,
  -- not refused — the report matters more than the link.
  if p_event is not null then
    select e.id, left(e.name, 200) into v_event, v_ename
      from public.events e where e.id = p_event and e.user_id = v_uid and e.deleted_at is null;
  end if;

  insert into public.feedback (user_id, kind, message, contact, route, user_agent, device, event_id, event_name, status)
  values (v_uid, v_kind, v_message,
          nullif(left(btrim(coalesce(p_contact, '')), 200), ''),
          left(coalesce(p_route, ''), 200),
          left(coalesce(p_user_agent, ''), 300),
          nullif(left(btrim(coalesce(p_device, '')), 120), ''),
          v_event, v_ename, 'open')
  returning * into f;

  return jsonb_build_object('ok', true, 'id', f.id, 'fresh', true, 'reply_ok', v_day < 3,
                            'kind', f.kind, 'message', f.message, 'event_name', f.event_name,
                            'route', f.route, 'device', f.device, 'created_at', f.created_at);
end;
$$;
revoke all on function public.submit_problem_report(text, text, text, text, text, text, uuid) from public, anon;
grant execute on function public.submit_problem_report(text, text, text, text, text, text, uuid) to authenticated;

-- What happened to the two emails — written once, by the edge function, within
-- an hour of the report. Values: sent | failed | skipped (no key, or no
-- confirmed address, or the day's auto-replies used up).
create or replace function public.problem_report_mail_result(p_id uuid, p_support text, p_customer text, p_reason text default null)
returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_ok text[] := array['sent', 'failed', 'skipped'];
begin
  if p_support is null or p_customer is null
     or not (p_support = any (v_ok)) or not (p_customer = any (v_ok)) then
    raise exception 'bad mail result' using errcode = '22023';
  end if;
  update public.feedback
     set mail = jsonb_build_object('support', p_support, 'customer', p_customer,
                                   'reason', nullif(left(btrim(coalesce(p_reason, '')), 60), ''), 'at', now())
   where id = p_id and mail is null and created_at > now() - interval '1 hour';
  return found;
end;
$$;
revoke all on function public.problem_report_mail_result(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.problem_report_mail_result(uuid, text, text, text) to service_role;


-- ── c. The "תקלות" screen ───────────────────────────────────────────────────

-- p_status: open | in_progress | done | active (open + in_progress) | all.
-- `summary` (the three counts) comes with the first page, for the chips —
-- useAdminList keeps a first-page `summary` (src/admin/lib/useAdminList.js).
create or replace function public.admin_list_reports(
  p_status text default 'active', p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim   integer := public.admin_clamp(p_limit);
  v_st    text[];
  v_k     timestamptz;
  v_kid   uuid;
  v_rows  jsonb;
  v_last  jsonb;
  v_next  jsonb;
  v_total integer;
  v_summary jsonb;
begin
  perform public.admin_assert('read');
  v_st := case coalesce(p_status, 'active')
            when 'active' then array['open', 'in_progress']
            when 'all' then array['open', 'in_progress', 'done']
            when 'open' then array['open']
            when 'in_progress' then array['in_progress']
            when 'done' then array['done']
          end;
  if v_st is null then
    raise exception 'מצב לא מוכר' using errcode = '22023';
  end if;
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
           'route', f.route, 'user_agent', f.user_agent, 'device', f.device,
           'created_at', f.created_at, 'status', f.status, 'status_at', f.status_at,
           'event_id', f.event_id, 'event_name', f.event_name,
           -- event_id is set null when the row is really deleted; a row in
           -- the bin still exists, and says so (195 review #11).
           'event_exists', exists (select 1 from public.events ev where ev.id = f.event_id and ev.deleted_at is null),
           'event_in_bin', exists (select 1 from public.events ev where ev.id = f.event_id and ev.deleted_at is not null),
           'mail', f.mail, 'user_id', f.user_id, 'user_email', p.email)
         order by f.created_at desc, f.id desc), '[]'::jsonb)
    into v_rows
    from (select * from public.feedback x
           where x.status = any (v_st)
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
    select count(*) into v_total from (select 1 from public.feedback x where x.status = any (v_st) limit 10001) t;
    select jsonb_build_object(
             'open', count(*) filter (where x.status = 'open'),
             'in_progress', count(*) filter (where x.status = 'in_progress'),
             'done', count(*) filter (where x.status = 'done'))
      into v_summary from public.feedback x;
  end if;
  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next, 'summary', v_summary,
    'total', least(v_total, 10000), 'total_capped', coalesce(v_total > 10000, false));
end;
$$;
revoke all on function public.admin_list_reports(text, jsonb, integer) from public, anon;
grant execute on function public.admin_list_reports(text, jsonb, integer) to authenticated;

-- Up to 200 at a time. `before` keeps each row's previous status, so the log
-- says what every one was; setting the status back is the way to undo.
create or replace function public.admin_set_report_status(p_ids uuid[], p_status text, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_before jsonb;
  v_ids    uuid[];
  v_audit  bigint;
begin
  perform public.admin_assert('write');
  if p_status is null or p_status not in ('open', 'in_progress', 'done') then
    raise exception 'מצב לא מוכר' using errcode = '22023';
  end if;
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 200 then
    raise exception 'אפשר לעדכן בין פנייה אחת ל־200 בבת אחת' using errcode = '22023';
  end if;
  select jsonb_object_agg(f.id::text, f.status), array_agg(f.id)
    into v_before, v_ids
    from public.feedback f where f.id = any (p_ids) and f.status is distinct from p_status;
  if v_ids is null then
    return jsonb_build_object('count', 0, 'audit_id', null);
  end if;
  update public.feedback set status = p_status where id = any (v_ids);
  v_audit := public.admin_log('feedback.status', 'feedback',
               case when cardinality(v_ids) = 1 then v_ids[1]::text end,
               jsonb_build_object('status', v_before),
               jsonb_build_object('status', p_status, 'count', cardinality(v_ids), 'ids', to_jsonb(v_ids)), p_note);
  return jsonb_build_object('count', cardinality(v_ids), 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_set_report_status(uuid[], text, text) from public, anon;
grant execute on function public.admin_set_report_status(uuid[], text, text) to authenticated;


-- ── d. Account actions: confirm / change email, self-delete ─────────────────

-- A fifth argument (the new address) — so the four-argument version is
-- dropped first; two overloads with defaults would make PostgREST's named
-- call ambiguous. The deployed function's call (four named arguments) still
-- resolves to this one.
drop function if exists public.admin_user_action_begin(text, uuid, text, text);

create or replace function public.admin_user_action_begin(
  p_action text, p_user uuid, p_confirm_email text, p_note text default null, p_new_email text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_email     text;
  v_banned    timestamptz;
  v_created   timestamptz;
  v_confirmed timestamptz;
  v_role      text;
  v_events    jsonb;
  v_ids       uuid[];
  v_fb        uuid[];
  v_files     bigint;
  v_rsvp      bigint;
  v_before    jsonb;
  v_audit     bigint;
  v_objects   bigint;
  v_bytes     bigint;
  v_new       text;
begin
  perform public.admin_assert('write');
  if p_action is null or p_action not in ('ban', 'unban', 'delete', 'cleanup_orphans', 'confirm_email', 'change_email') then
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
  select u.email, u.banned_until, u.created_at, u.email_confirmed_at
    into v_email, v_banned, v_created, v_confirmed
    from auth.users u where u.id = p_user;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if p_user = auth.uid() then
    raise exception 'לא ניתן לבצע את הפעולה על החשבון שלכם' using errcode = '22023';
  end if;
  select p.role into v_role from public.profiles p where p.id = p_user;
  if v_role = 'admin' and p_action <> 'confirm_email' then
    raise exception 'לא ניתן לבצע את הפעולה על מנהל — קודם מורידים אותו מניהול' using errcode = '22023';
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
  if p_action = 'confirm_email' then
    if v_confirmed is not null then
      raise exception 'האימייל כבר מאושר' using errcode = '22023';
    end if;
    v_audit := public.admin_log('user.confirm_email', 'user', p_user::text,
                 jsonb_build_object('email', v_email, 'email_confirmed_at', null), null, p_note);
    return jsonb_build_object('audit_id', v_audit, 'email', v_email,
                              'event_ids', '[]'::jsonb, 'feedback_ids', '[]'::jsonb);
  end if;
  if p_action = 'change_email' then
    v_new := lower(btrim(coalesce(p_new_email, '')));
    if char_length(v_new) > 254 or v_new !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception 'כתובת המייל החדשה לא תקינה' using errcode = '22023';
    end if;
    if v_new = lower(btrim(v_email)) then
      raise exception 'זו כבר הכתובת של הלקוח' using errcode = '22023';
    end if;
    if exists (select 1 from auth.users u where lower(u.email) = v_new and u.id <> p_user) then
      raise exception 'כבר יש חשבון עם המייל הזה' using errcode = '22023';
    end if;
    v_audit := public.admin_log('user.change_email', 'user', p_user::text,
                 jsonb_build_object('email', v_email, 'new_email', v_new), null, p_note);
    return jsonb_build_object('audit_id', v_audit, 'email', v_email, 'new_email', v_new,
                              'event_ids', '[]'::jsonb, 'feedback_ids', '[]'::jsonb);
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
revoke all on function public.admin_user_action_begin(text, uuid, text, text, text) from public, anon, service_role;
grant execute on function public.admin_user_action_begin(text, uuid, text, text, text) to authenticated;

-- The customer deletes their own account (owner 22.12: "שיוכל לעשות בעצמו").
-- Under THEIR JWT, from the account-delete edge function. They type a word
-- ("מחיקה") — a slip of the thumb cannot get here. The guards are the
-- admin delete's: never an admin account, never with an active PAID purchase
-- (that goes through us — refunds and the law's records). The audit row is
-- written with the customer as the actor, so the owner sees who deleted
-- what and when, after the account is gone.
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
  if exists (
       select 1 from public.subscriptions s
        where s.user_id = v_uid and s.is_manually_managed = false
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

-- Finish: + the three new actions. user.change_email copies the address into
-- profiles only once Auth really holds it (no trigger keeps the two in step);
-- user.self_delete cleans what user.delete cleans.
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
     or b.action not in ('user.ban', 'user.unban', 'user.delete', 'storage.cleanup_orphans',
                         'user.confirm_email', 'user.change_email', 'user.self_delete')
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

  if p_ok and b.action in ('user.delete', 'user.self_delete')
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

  if p_ok and b.action = 'user.change_email'
     and exists (select 1 from auth.users u where u.id::text = b.target_id
                    and lower(u.email) = lower(b.before ->> 'new_email')) then
    update public.profiles set email = lower(b.before ->> 'new_email') where id::text = b.target_id;
  end if;

  return jsonb_build_object('conflict', false, 'audit_id', v_id);
end;
$$;
revoke all on function public.admin_user_action_finish(bigint, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.admin_user_action_finish(bigint, boolean, jsonb) to service_role;


-- ── e. Event tools ──────────────────────────────────────────────────────────

-- Replace one public link (rsvp | invite | gift | hostess | collab | album):
-- a new token in its column (album: payload.albumToken), and in the payload
-- the same marks the host's own "החלפת קישור" leaves (rotateEventToken in
-- src/utils/eventHelpers.js): tokens[k], tokenRotations[k] and
-- tokensRotatedAt, in milliseconds. The hydration merge (mergeTokens,
-- src/hooks/useEvents.js) lets the side with the later rotation win that
-- link, so the host's device takes the new token instead of pushing the old
-- one back; the version trigger raises the row's version, so a device that
-- pushes before it has read is refused and re-reads first.
-- The tokens are never written to the audit log — the new one is a key.
create or replace function public.admin_rotate_event_link(p_event uuid, p_key text, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  e        public.events%rowtype;
  v_tok    text := gen_random_uuid()::text;
  v_ms     bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_p      jsonb;
  v_tokens jsonb;
  v_rot    jsonb;
  v_had    boolean;
  v_audit  bigint;
begin
  perform public.admin_assert('write');
  if p_key is null or p_key not in ('rsvp', 'invite', 'gift', 'hostess', 'collab', 'album') then
    raise exception 'קישור לא מוכר' using errcode = '22023';
  end if;
  select * into e from public.events where id = p_event for update;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  -- In the bin (195.7a) the links are already off — moved aside into
  -- deleted_tokens, and restored from there when the event comes back. A new
  -- token written now would be thrown away by that restore.
  if e.deleted_at is not null then
    raise exception 'האירוע בסל המחזור, והקישורים שלו כבויים. מחזירים אותו קודם (דף הלקוח ← אירועים שנמחקו), ואז מחליפים' using errcode = '22023';
  end if;
  v_had := case p_key
             when 'rsvp' then e.rsvp_token is not null
             when 'invite' then e.invite_token is not null
             when 'gift' then e.gift_token is not null
             when 'hostess' then e.hostess_token is not null
             when 'collab' then e.collab_token is not null
             else (e.payload ->> 'albumToken') is not null
           end;
  if not v_had then
    raise exception 'לאירוע הזה עוד אין קישור כזה — אין מה להחליף' using errcode = '22023';
  end if;

  v_p := case when jsonb_typeof(e.payload) = 'object' then e.payload else '{}'::jsonb end;
  v_tokens := case when jsonb_typeof(v_p -> 'tokens') = 'object' then v_p -> 'tokens' else '{}'::jsonb end;
  v_rot := case when jsonb_typeof(v_p -> 'tokenRotations') = 'object' then v_p -> 'tokenRotations' else '{}'::jsonb end;
  v_p := v_p || jsonb_build_object(
           'tokens', v_tokens || jsonb_build_object(p_key, v_tok),
           'tokenRotations', v_rot || jsonb_build_object(p_key, v_ms),
           'tokensRotatedAt', v_ms);
  if p_key = 'album' then
    v_p := v_p || jsonb_build_object('albumToken', v_tok);
  end if;

  update public.events set
    payload       = v_p,
    rsvp_token    = case when p_key = 'rsvp'    then v_tok else rsvp_token end,
    invite_token  = case when p_key = 'invite'  then v_tok else invite_token end,
    gift_token    = case when p_key = 'gift'    then v_tok else gift_token end,
    hostess_token = case when p_key = 'hostess' then v_tok else hostess_token end,
    collab_token  = case when p_key = 'collab'  then v_tok else collab_token end
   where id = p_event
  returning * into e;

  v_audit := public.admin_log('event.rotate_link', 'event', p_event::text,
               jsonb_build_object('key', p_key), jsonb_build_object('key', p_key, 'rotated_at_ms', v_ms), p_note);
  return jsonb_build_object('key', p_key, 'version', e.version, 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_rotate_event_link(uuid, text, text) from public, anon;
grant execute on function public.admin_rotate_event_link(uuid, text, text) to authenticated;

-- Move an event to another account (owner 22.12, "העברת אירוע לחשבון אחר").
-- The purchases attached to THIS event move with it — the entitlement joins
-- on the event's owner (event_entitlement_plan), so leaving them behind
-- would turn a paid event free. Account-wide grants stay where they are.
-- Refused: an unknown address, the same owner, an admin target, and an event
-- in the bin (195.7a) — it would land in the new account's bin, not its list.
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
  -- The recipient's ceilings (195 review #9). The admin is not held to them
  -- elsewhere, but here the CUSTOMER would be: an account past
  -- max_events_per_user reads back a full page from fetchCloudEvents (limit
  -- max + 1) and the app says "older events were not loaded" — wrongly, and
  -- forever. Live events only, as events_enforce_caps counts them.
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

  select coalesce(array_agg(s.id order by s.created_at, s.id), '{}') into v_subs
    from public.subscriptions s where s.event_id = p_event;
  update public.subscriptions set user_id = v_to where id = any (v_subs);
  update public.events set user_id = v_to where id = p_event;

  v_audit := public.admin_log('event.transfer', 'event', p_event::text,
               jsonb_build_object('user_id', e.user_id, 'email', v_from_em, 'event_name', e.name,
                                  'subscriptions', to_jsonb(v_subs)),
               jsonb_build_object('user_id', v_to, 'email', v_to_em), p_note);
  return jsonb_build_object('to_user', v_to, 'to_email', v_to_em,
                            'subscriptions_moved', cardinality(v_subs), 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_transfer_event(uuid, text, text) from public, anon;
grant execute on function public.admin_transfer_event(uuid, text, text) to authenticated;

-- Read-only: when the cloud last heard from this event, and what the host's
-- device said the time was then. No guest data.
create or replace function public.admin_event_sync_status(p_id uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  e          public.events%rowtype;
  v_dev_ms   numeric;
  v_applied  jsonb;
begin
  perform public.admin_assert('read');
  select * into e from public.events where id = p_id;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  v_dev_ms := case when (e.payload ->> 'updatedAt') ~ '^\d{10,15}$' then (e.payload ->> 'updatedAt')::numeric end;
  v_applied := case when jsonb_typeof(e.payload -> 'rsvpApplied') = 'array' then e.payload -> 'rsvpApplied' else '[]'::jsonb end;
  return jsonb_build_object(
    'cloud_updated_at', e.updated_at,
    'deleted_at', e.deleted_at,
    'device_updated_at', case when v_dev_ms is not null then to_timestamp(v_dev_ms / 1000) end,
    'version', e.version,
    'created_at', e.created_at,
    'payload_bytes', octet_length(e.payload::text),
    'guest_rows', case when jsonb_typeof(e.payload -> 'guests') = 'array' then jsonb_array_length(e.payload -> 'guests') else 0 end,
    'table_rows', case when jsonb_typeof(e.payload -> 'tables') = 'array' then jsonb_array_length(e.payload -> 'tables') else 0 end,
    'owner_last_sign_in', (select u.last_sign_in_at from auth.users u where u.id = e.user_id),
    'rsvp_last_at', (select max(r.created_at) from public.rsvp_responses r where r.event_id = e.id),
    'rsvp_not_applied', (select count(*) from public.rsvp_responses r where r.event_id = e.id
                           and not (v_applied ? r.id::text)),
    'generated_at', now());
end;
$$;
revoke all on function public.admin_event_sync_status(uuid) from public, anon;
grant execute on function public.admin_event_sync_status(uuid) to authenticated;

-- The guest list for a file the owner sends the customer — admin_event_guests'
-- rows plus the RSVP answer, and a 'guests.export' row in the log.
create or replace function public.admin_event_guests_export(p_id uuid, p_reason text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  e        public.events%rowtype;
  v_guests jsonb;
  v_audit  bigint;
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
           'side', g ->> 'side', 'group', g ->> 'group', 'phone', g ->> 'phone', 'rsvp', g ->> 'rsvp',
           'table', (select t.tname from s join t on t.tid = s.tid where s.gid = g ->> 'id' limit 1))
         order by o), '[]'::jsonb)
    into v_guests
    from jsonb_array_elements(case when jsonb_typeof(e.payload -> 'guests') = 'array'
                                   then e.payload -> 'guests' else '[]'::jsonb end) with ordinality as a(g, o)
   where jsonb_typeof(g) = 'object';

  v_audit := public.admin_log('guests.export', 'event', p_id::text, null,
               jsonb_build_object('guests', jsonb_array_length(v_guests)), p_reason);
  -- A binned event exports too ("נמחק לי האירוע, תשלחו לי את הרשימה").
  return jsonb_build_object('guests', v_guests, 'audit_id', v_audit, 'event_name', e.name, 'deleted_at', e.deleted_at,
    'labels', jsonb_build_object(
      'type', e.type,
      'sideLabels', case when jsonb_typeof(e.payload -> 'sideLabels') = 'object' then e.payload -> 'sideLabels' end,
      'coupleType', e.payload ->> 'coupleType', 'parentsType', e.payload ->> 'parentsType',
      'brideName', e.payload ->> 'brideName', 'groomName', e.payload ->> 'groomName'));
end;
$$;
revoke all on function public.admin_event_guests_export(uuid, text) from public, anon;
grant execute on function public.admin_event_guests_export(uuid, text) to authenticated;
