-- =============================================================================
-- Migration: 20261230100200_leads
-- WORKPLAN 195 — the owner's decisions 16c/16d (the support assistant) and 17
-- (leads), 30.12.
--
-- Depends on 20260524000002 (app_settings), 20261213000100_admin_panel
-- (admin_assert, admin_log, admin_clamp, admin_cursor_*),
-- 20261214100200_package_advisor (advisor_salt — the day's salt is shared),
-- 20261222100100_event_history (events.deleted_at),
-- 20261222100300_event_comanager (event_managers).
--
-- WHAT THIS IS
--   a. leads — "לידים", separate from "תקלות ופניות" (support for account
--      holders). Three sources:
--        form   — the /feedback form sent WITHOUT an account, with a way to
--                 reach the sender (before this it went to feedback);
--        bot    — the package-help chat on the home/pricing page, when the
--                 visitor asked us to call back and ticked the consent box;
--        signup — an account that signed up and did not finish: no event,
--                 an event with no guests, or no purchase, N days after
--                 signing up (app_settings.leads_stalled_days, default 3).
--      Status: new / in_progress / closed / irrelevant
--      ("חדש / בטיפול / נסגר / לא רלוונטי", owner 30.12), and do_not_contact
--      ("ביקש/ה לא לפנות", owner 30.12 — the owner does call signups and
--      the people who left details, Privacy §10): an account so marked, or
--      one whose address a lead so marked holds, is never made a "signup"
--      lead again. Moving the row back to another status lifts it.
--   b. submit_lead — the ONLY way in for anon (and the submit-lead edge
--      function, as service_role). Throttled per address (a salted hash, the
--      package chat's daily salt), and globally per day. A double tap returns
--      the existing row with fresh = false.
--      lead_mail_result — service role: what happened to the mail to plan@.
--   c. admin_list_leads / admin_set_lead_status — the panel's "לידים" screen.
--      The signup rows are materialised by leads_sync_stalled() at the top of
--      admin_list_leads (computed in SQL, owner: "נרשם ולא סיים"); where the
--      account stopped is computed live, so it moves on when the account does.
--   d. claim_support_turn — the support assistant's ceiling (16c/16d): per
--      account per Israel day (support_bot_user_daily_cap, 30) and for
--      everyone per day (support_bot_daily_global_cap, 300). Counts only —
--      nothing anyone wrote is stored. support_bot_daily keeps two numbers a
--      day.
--
-- PRIVACY. A lead holds what the person typed on purpose (a contact, the
-- message / the chat they asked us to see) and nothing else; signup rows hold
-- only the account id and are deleted with the account (on delete cascade).
-- The throttle keeps md5(salt ‖ address) for a day, salt thrown away daily.
--
-- GRANTS. Every function: revoke from public, anon (and authenticated where
-- the caller is the service role or nobody); explicit grants. anon gets
-- submit_lead only. The tables: RLS on, no policy, all revoked.
--
-- Safe to run more than once. Verified on PostgreSQL 16 by qa/leadsSql.mjs.
-- =============================================================================


-- ── settings ────────────────────────────────────────────────────────────────

alter table public.app_settings
  add column if not exists leads_stalled_days            integer not null default 3,
  add column if not exists lead_ip_hourly_cap            integer not null default 3,
  add column if not exists lead_ip_daily_cap             integer not null default 10,
  add column if not exists lead_daily_global_cap         integer not null default 100,
  add column if not exists support_bot_user_daily_cap    integer not null default 30,
  add column if not exists support_bot_daily_global_cap  integer not null default 300;


-- ── a. the table ────────────────────────────────────────────────────────────

create table if not exists public.leads (
  id         uuid        primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  source     text        not null check (source in ('form', 'bot', 'signup')),
  contact    text,
  message    text,
  context    jsonb       not null default '{}'::jsonb,
  consent    boolean     not null default false,
  user_id    uuid        references auth.users(id) on delete cascade,
  status     text        not null default 'new' check (status in ('new', 'in_progress', 'closed', 'irrelevant', 'do_not_contact')),
  status_at  timestamptz,
  mail       jsonb,
  -- form / bot: someone to call; signup: the account.
  constraint leads_shape check (
    (source = 'signup' and user_id is not null)
    or (source in ('form', 'bot') and user_id is null and contact is not null))
);
-- The fifth status on a table made before it (a second run): the check by name.
alter table public.leads drop constraint if exists leads_status_check;
alter table public.leads
  add constraint leads_status_check check (status in ('new', 'in_progress', 'closed', 'irrelevant', 'do_not_contact'));
create index if not exists leads_status_idx on public.leads (status, created_at desc);
create index if not exists leads_created_idx on public.leads (created_at desc);
create unique index if not exists leads_one_per_signup on public.leads (user_id) where source = 'signup';

alter table public.leads enable row level security;
revoke all on table public.leads from public, anon, authenticated;

create table if not exists public.lead_throttle (
  k          text        not null,
  created_at timestamptz not null default now()
);
create index if not exists lead_throttle_k on public.lead_throttle (k, created_at);
alter table public.lead_throttle enable row level security;
revoke all on table public.lead_throttle from public, anon, authenticated;

-- status_at follows status, whoever writes it.
create or replace function public.leads_status_stamp()
returns trigger
language plpgsql set search_path = public, pg_temp
as $$
begin
  if new.status is distinct from old.status then
    new.status_at := now();
  end if;
  return new;
end;
$$;
revoke all on function public.leads_status_stamp() from public, anon, authenticated;

drop trigger if exists trg_leads_status_stamp on public.leads;
create trigger trg_leads_status_stamp
  before update on public.leads
  for each row execute function public.leads_status_stamp();


-- ── b. the way in ───────────────────────────────────────────────────────────

-- p_ip is taken ONLY from the service role (the submit-lead edge function,
-- which reads it off the gateway); from anon it is ignored and the address
-- comes from PostgREST's request.headers, as guest_throttle does. A caller
-- who forges the header buys at most the global daily ceiling.
create or replace function public.submit_lead(
  p_source  text,
  p_contact text,
  p_message text default null,
  p_context jsonb default null,
  p_consent boolean default false,
  p_ip      text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  d        date := (now() at time zone 'Asia/Jerusalem')::date;
  v_source text := lower(btrim(coalesce(p_source, '')));
  v_contact text := nullif(left(btrim(coalesce(p_contact, '')), 200), '');
  v_message text := nullif(left(btrim(coalesce(p_message, '')), 4000), '');
  v_digits text;
  v_ctx    jsonb := '{}'::jsonb;
  v_role   text := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '');
  h        json;
  ip       text;
  salt     text;
  kip      text;
  cap_h    integer; cap_d integer; cap_g integer;
  l        public.leads%rowtype;
begin
  if v_source not in ('form', 'bot') then
    return jsonb_build_object('ok', false, 'reason', 'bad_source');
  end if;
  if v_contact is null then
    return jsonb_build_object('ok', false, 'reason', 'no_contact');
  end if;
  v_digits := regexp_replace(v_contact, '[^0-9]', '', 'g');
  -- An address or a phone — nothing else is a way to get back to someone.
  if not (v_contact ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_digits) between 9 and 15) then
    return jsonb_build_object('ok', false, 'reason', 'bad_contact');
  end if;
  -- The chat asks for a phone, and only with the box ticked (owner 30.12:
  -- "טלפון רק בהסכמה").
  if v_source = 'bot' and (not coalesce(p_consent, false) or length(v_digits) not between 9 and 15
                           or v_contact ~ '@') then
    return jsonb_build_object('ok', false, 'reason', 'no_consent');
  end if;
  if v_source = 'form' and v_message is null then
    return jsonb_build_object('ok', false, 'reason', 'empty');
  end if;

  -- What may ride along, each bounded; anything else is dropped.
  if jsonb_typeof(p_context) = 'object' then
    select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) into v_ctx
      from (
        select 'kind' as k, to_jsonb(left(p_context ->> 'kind', 20)) as v where p_context ? 'kind' and p_context ->> 'kind' in ('bug', 'idea', 'other')
        union all select 'route', to_jsonb(left(p_context ->> 'route', 200)) where p_context ? 'route'
        union all select 'type', to_jsonb(left(p_context ->> 'type', 40)) where p_context ? 'type'
        union all select 'records', to_jsonb(left(p_context ->> 'records', 10)) where p_context ? 'records'
        union all select 'transcript', to_jsonb(left(p_context ->> 'transcript', 6000)) where p_context ? 'transcript'
      ) x where v is not null and v <> '""'::jsonb;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('leads', 0));

  -- Double tap: the same contact and words inside 10 minutes.
  select * into l from public.leads x
   where x.source = v_source and x.contact = v_contact and x.message is not distinct from v_message
     and x.created_at > now() - interval '10 minutes'
   order by x.created_at desc limit 1;
  if found then
    return jsonb_build_object('ok', true, 'id', l.id, 'fresh', false);
  end if;

  select coalesce(s.lead_ip_hourly_cap, 3), coalesce(s.lead_ip_daily_cap, 10), coalesce(s.lead_daily_global_cap, 100)
    into cap_h, cap_d, cap_g
    from (select 1) one
    left join public.app_settings s on s.id = '00000000-0000-0000-0000-000000000001';

  if (select count(*) from public.leads x where x.source in ('form', 'bot')
        and x.created_at >= (d::timestamp at time zone 'Asia/Jerusalem')) >= cap_g then
    return jsonb_build_object('ok', false, 'reason', 'throttled');
  end if;

  if v_role = 'service_role' then
    ip := nullif(btrim(left(coalesce(p_ip, ''), 100)), '');
  else
    begin
      h := nullif(current_setting('request.headers', true), '')::json;
    exception when others then
      h := null;
    end;
    ip := nullif(btrim(left(coalesce(
            h ->> 'cf-connecting-ip',
            nullif(split_part(coalesce(h ->> 'x-forwarded-for', ''), ',', 1), ''),
            h ->> 'x-real-ip', ''), 100)), '');
  end if;
  if ip like '%:%' then
    begin
      ip := network(set_masklen(ip::inet, 64))::text;
    exception when others then
      null;
    end;
  end if;

  delete from public.lead_throttle where created_at < now() - interval '1 day';
  if ip is not null then
    insert into public.advisor_salt (day, salt) values (d, gen_random_uuid()::text)
      on conflict (day) do nothing;
    select a.salt into salt from public.advisor_salt a where a.day = d;
    kip := md5('lead:' || salt || ':' || ip);
    if (select count(*) from public.lead_throttle t where t.k = kip and t.created_at > now() - interval '1 hour') >= cap_h
       or (select count(*) from public.lead_throttle t where t.k = kip) >= cap_d then
      return jsonb_build_object('ok', false, 'reason', 'throttled');
    end if;
    insert into public.lead_throttle (k) values (kip);
  end if;

  insert into public.leads (source, contact, message, context, consent)
  values (v_source, v_contact, v_message, v_ctx, coalesce(p_consent, false))
  returning * into l;

  return jsonb_build_object('ok', true, 'id', l.id, 'fresh', true, 'source', l.source,
                            'contact', l.contact, 'message', l.message, 'context', l.context,
                            'created_at', l.created_at);
end;
$$;
revoke all on function public.submit_lead(text, text, text, jsonb, boolean, text) from public;
grant execute on function public.submit_lead(text, text, text, jsonb, boolean, text) to anon, authenticated, service_role;

-- What happened to the mail to plan@ — once, by the edge function, within an
-- hour. sent | failed | skipped (no key).
create or replace function public.lead_mail_result(p_id uuid, p_mail text, p_reason text default null)
returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
begin
  if p_mail is null or p_mail not in ('sent', 'failed', 'skipped') then
    raise exception 'bad mail result' using errcode = '22023';
  end if;
  update public.leads
     set mail = jsonb_build_object('plan', p_mail, 'reason', nullif(left(btrim(coalesce(p_reason, '')), 60), ''), 'at', now())
   where id = p_id and mail is null and source in ('form', 'bot') and created_at > now() - interval '1 hour';
  return found;
end;
$$;
revoke all on function public.lead_mail_result(uuid, text, text) from public, anon, authenticated;
grant execute on function public.lead_mail_result(uuid, text, text) to service_role;


-- ── c. the panel ────────────────────────────────────────────────────────────

-- Where an account stopped, now. 'done' — it bought, or works on an event it
-- was added to as the second manager.
create or replace function public.lead_signup_stage(p_user uuid)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select case
    when exists (select 1 from public.subscriptions s where s.user_id = p_user and s.plan <> 'free') then 'done'
    when exists (select 1 from public.event_managers m where m.user_id = p_user) then 'done'
    when not exists (select 1 from public.events e where e.user_id = p_user and e.deleted_at is null) then 'no_event'
    when not exists (select 1 from public.events e where e.user_id = p_user and e.deleted_at is null and e.guest_count > 0) then 'no_guests'
    else 'no_purchase'
  end;
$$;
revoke all on function public.lead_signup_stage(uuid) from public, anon, authenticated;

-- The accounts that signed up N days ago or more (and at most 90 — an
-- account untouched for a quarter is not a lead any more) and have not
-- finished, as rows. Admins are not leads. A row, once made, stays (its
-- status is the admin's); its stage is computed when listed.
create or replace function public.leads_sync_stalled()
returns integer
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  n_days integer;
  v_n    integer;
begin
  select greatest(coalesce(s.leads_stalled_days, 3), 1) into n_days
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

-- p_status: new | in_progress | closed | irrelevant | do_not_contact |
-- active (new + in_progress) | all. p_source: form | bot | signup | all. `summary` (counts
-- per status) comes with the first page.
create or replace function public.admin_list_leads(
  p_status text default 'active', p_source text default 'all',
  p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim   integer := public.admin_clamp(p_limit);
  v_st    text[];
  v_src   text[];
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
            when 'active' then array['new', 'in_progress']
            when 'all' then array['new', 'in_progress', 'closed', 'irrelevant', 'do_not_contact']
            when 'new' then array['new']
            when 'in_progress' then array['in_progress']
            when 'closed' then array['closed']
            when 'irrelevant' then array['irrelevant']
            when 'do_not_contact' then array['do_not_contact']
          end;
  v_src := case coalesce(p_source, 'all')
             when 'all' then array['form', 'bot', 'signup']
             when 'form' then array['form']
             when 'bot' then array['bot']
             when 'signup' then array['signup']
           end;
  if v_st is null or v_src is null then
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

  -- Only on the first page: a later page must see the rows the first one did.
  if p_cursor is null then
    perform public.leads_sync_stalled();
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'created_at', x.created_at, 'source', x.source,
           'contact', x.contact, 'message', x.message, 'context', x.context,
           'consent', x.consent, 'status', x.status, 'status_at', x.status_at, 'mail', x.mail,
           'user_id', x.user_id, 'user_email', p.email, 'signed_up_at', p.created_at,
           'stage', case when x.source = 'signup' then public.lead_signup_stage(x.user_id) end)
         order by x.created_at desc, x.id desc), '[]'::jsonb)
    into v_rows
    from (select * from public.leads l
           where l.status = any (v_st) and l.source = any (v_src)
             and (p_cursor is null or (l.created_at, l.id) < (v_k, v_kid))
           order by l.created_at desc, l.id desc
           limit v_lim + 1) x
    left join public.profiles p on p.id = x.user_id;

  if jsonb_array_length(v_rows) > v_lim then
    v_last := v_rows -> (v_lim - 1);
    v_rows := v_rows - v_lim;
    v_next := jsonb_build_object('k', v_last -> 'created_at', 'id', v_last -> 'id');
  end if;
  if p_cursor is null then
    select count(*) into v_total from (select 1 from public.leads l
      where l.status = any (v_st) and l.source = any (v_src) limit 10001) t;
    select jsonb_build_object(
             'new', count(*) filter (where l.status = 'new'),
             'in_progress', count(*) filter (where l.status = 'in_progress'),
             'closed', count(*) filter (where l.status = 'closed'),
             'irrelevant', count(*) filter (where l.status = 'irrelevant'),
             'do_not_contact', count(*) filter (where l.status = 'do_not_contact'))
      into v_summary from public.leads l where l.source = any (v_src);
  end if;
  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next, 'summary', v_summary,
    'total', least(v_total, 10000), 'total_capped', coalesce(v_total > 10000, false));
end;
$$;
revoke all on function public.admin_list_leads(text, text, jsonb, integer) from public, anon;
grant execute on function public.admin_list_leads(text, text, jsonb, integer) to authenticated;

-- Up to 200 at a time; `before` keeps each row's previous status in the log.
create or replace function public.admin_set_lead_status(p_ids uuid[], p_status text, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_before jsonb;
  v_ids    uuid[];
  v_audit  bigint;
begin
  perform public.admin_assert('write');
  if p_status is null or p_status not in ('new', 'in_progress', 'closed', 'irrelevant', 'do_not_contact') then
    raise exception 'מצב לא מוכר' using errcode = '22023';
  end if;
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 200 then
    raise exception 'אפשר לעדכן בין ליד אחד ל־200 בבת אחת' using errcode = '22023';
  end if;
  select jsonb_object_agg(l.id::text, l.status), array_agg(l.id)
    into v_before, v_ids
    from public.leads l where l.id = any (p_ids) and l.status is distinct from p_status;
  if v_ids is null then
    return jsonb_build_object('count', 0, 'audit_id', null);
  end if;
  update public.leads set status = p_status where id = any (v_ids);
  v_audit := public.admin_log('lead.status', 'lead',
               case when cardinality(v_ids) = 1 then v_ids[1]::text end,
               jsonb_build_object('status', v_before),
               jsonb_build_object('status', p_status, 'count', cardinality(v_ids), 'ids', to_jsonb(v_ids)), p_note);
  return jsonb_build_object('count', cardinality(v_ids), 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_set_lead_status(uuid[], text, text) from public, anon;
grant execute on function public.admin_set_lead_status(uuid[], text, text) to authenticated;


-- ── d. the support assistant's ceiling ──────────────────────────────────────

create table if not exists public.support_bot_turns (
  user_id    uuid        not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists support_bot_turns_user on public.support_bot_turns (user_id, created_at);
create table if not exists public.support_bot_daily (
  day      date    primary key,
  answered integer not null default 0,
  refused  integer not null default 0
);
alter table public.support_bot_turns enable row level security;
alter table public.support_bot_daily enable row level security;
revoke all on table public.support_bot_turns from public, anon, authenticated;
revoke all on table public.support_bot_daily from public, anon, authenticated;

-- Under the caller's own JWT (the support-bot edge function passes it
-- through): the account is auth.uid(), never an argument.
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
