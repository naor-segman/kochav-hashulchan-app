-- =============================================================================
-- Migration: 20261214100200_package_advisor
-- Depends on: 20260524000000 (is_admin), 20260524000002 (app_settings)
--
-- WORKPLAN 181 part 2 — the package-help chat on the home and pricing pages.
-- Anonymous visitors call the edge function `package-advisor`, which spends
-- the project's Anthropic key. The ONE claim it makes before every model call
-- is claim_advisor_turn(), and it refuses:
--   • an address past advisor_ip_hourly_cap (20) in the last hour, or
--     advisor_ip_daily_cap (60) today;
--   • a conversation past advisor_session_cap (6) turns — the page stops at 6;
--   • everyone, past advisor_daily_global_cap (400) turns today (Israel time).
-- At ~₪0.005 a turn the global ceiling is a few shekels a day at most.
--
-- WHAT THE CEILINGS ARE NOT (review 14.12): every key below is salted with
-- the salt of the Israel calendar day, so at midnight Israel time ALL counts
-- start again from zero — "the last hour" and "today" are both counted within
-- the day. Around midnight one address can get up to 2 × the hourly cap in an
-- hour. (The session count restarts too, but a conversation still cannot
-- pass 6 visitor turns: the edge function refuses a longer one before it
-- claims — and a script picks its own conversation id anyway, so that count
-- serves the page, it is not a defence.) And
-- the address is whatever the edge function passes (clientIp in
-- package-advisor/index.ts) — if a client can choose it, only the global cap
-- holds. Acceptable for a cost ceiling of a few shekels; not a security line.
--
-- NOTHING PERSONAL IS KEPT. No message text ever reaches the database. The
-- address and the conversation id arrive as arguments and are stored only as
-- md5(kind ‖ salt ‖ value), where the salt is random per day and deleted the
-- next day — after that the rows cannot be tied to anyone, and they are
-- deleted once they are 24 hours old anyway. (Both deletes run inside the
-- claim, so they happen on the first question after midnight / after 24 h —
-- not by a timer. On a quiet day they wait for the next visitor; the privacy
-- page says "בדרך כלל תוך יום" for that reason.) What stays is advisor_daily: two counts a
-- day (turns answered, turns refused), service role only (an admin RPC later).
--
-- THE CEILINGS ARE SETTINGS — raise one with an UPDATE:
--   update public.app_settings set advisor_daily_global_cap = 800
--    where id = '00000000-0000-0000-0000-000000000001';
--
-- Only the edge function (service_role) may call the claim. Safe to run more
-- than once. Replayed by qa/packageAdvisorSql.mjs.
-- =============================================================================

alter table public.app_settings
  add column if not exists advisor_daily_global_cap integer not null default 400,
  add column if not exists advisor_ip_hourly_cap    integer not null default 20,
  add column if not exists advisor_ip_daily_cap     integer not null default 60,
  add column if not exists advisor_session_cap      integer not null default 6;

create table if not exists public.advisor_salt (
  day  date primary key,
  salt text not null
);

create table if not exists public.advisor_throttle (
  k          text        not null,
  created_at timestamptz not null default now()
);
create index if not exists advisor_throttle_k on public.advisor_throttle (k, created_at);

create table if not exists public.advisor_daily (
  day      date    primary key,
  answered integer not null default 0,
  refused  integer not null default 0
);

alter table public.advisor_salt     enable row level security;
alter table public.advisor_throttle enable row level security;
alter table public.advisor_daily    enable row level security;

-- Supabase grants every new table to anon and authenticated by default
-- privileges; RLS with no policy already denies them, the revoke says so twice.
revoke all on table public.advisor_salt     from public, anon, authenticated;
revoke all on table public.advisor_throttle from public, anon, authenticated;
revoke all on table public.advisor_daily    from public, anon, authenticated;

-- The two daily counts are for the admin panel — read through an admin RPC,
-- never a direct-table admin policy: migration C (20261214200300) removes every
-- such policy and asserts none is left (integration review 14.12). No RPC
-- reads them yet (WORKPLAN 181); until then only the service role sees them.
drop policy if exists advisor_daily_admin_read on public.advisor_daily;

create or replace function public.claim_advisor_turn(p_ip text, p_session text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  d     date := (now() at time zone 'Asia/Jerusalem')::date;
  cap_g integer; cap_h integer; cap_d integer; cap_s integer;
  salt  text;
  ip    text := nullif(btrim(left(coalesce(p_ip, ''), 100)), '');
  ses   text := nullif(btrim(left(coalesce(p_session, ''), 64)), '');
  kip   text;
  ks    text;
  used  integer;
  why   text;
begin
  -- One claim at a time: the counts below are only true under a lock.
  perform pg_advisory_xact_lock(hashtextextended('advisor', 0));

  -- A day of memory, no more; yesterday's salt goes with it.
  delete from public.advisor_throttle where created_at < now() - interval '1 day';
  delete from public.advisor_salt where day < d;

  select coalesce(s.advisor_daily_global_cap, 400), coalesce(s.advisor_ip_hourly_cap, 20),
         coalesce(s.advisor_ip_daily_cap, 60),      coalesce(s.advisor_session_cap, 6)
    into cap_g, cap_h, cap_d, cap_s
    from (select 1) one
    left join public.app_settings s on s.id = '00000000-0000-0000-0000-000000000001';

  insert into public.advisor_salt (day, salt) values (d, gen_random_uuid()::text)
    on conflict (day) do nothing;
  select a.salt into salt from public.advisor_salt a where a.day = d;

  -- One subscriber holds a whole IPv6 /64; keyed per address it is unlimited.
  if ip like '%:%' then
    begin
      ip := network(set_masklen(ip::inet, 64))::text;
    exception when others then
      null;
    end;
  end if;
  kip := case when ip  is null then null else md5('ip:' || salt || ':' || ip) end;
  ks  := case when ses is null then null else md5('s:'  || salt || ':' || ses) end;

  insert into public.advisor_daily (day) values (d) on conflict (day) do nothing;
  select a.answered into used from public.advisor_daily a where a.day = d;

  if used >= cap_g then
    why := 'global';
  elsif kip is not null and (select count(*) from public.advisor_throttle t
                              where t.k = kip and t.created_at > now() - interval '1 hour') >= cap_h then
    why := 'ip_hour';
  elsif kip is not null and (select count(*) from public.advisor_throttle t where t.k = kip) >= cap_d then
    why := 'ip_day';
  elsif ks is not null and (select count(*) from public.advisor_throttle t where t.k = ks) >= cap_s then
    why := 'session';
  end if;

  if why is not null then
    update public.advisor_daily set refused = refused + 1 where day = d;
    return jsonb_build_object('ok', false, 'reason', why);
  end if;

  insert into public.advisor_throttle (k)
    select x from unnest(array[kip, ks]) as x where x is not null;
  update public.advisor_daily set answered = answered + 1 where day = d returning answered into used;
  return jsonb_build_object('ok', true, 'remaining', greatest(cap_g - used, 0));
end; $$;

-- REVOKE from public does not undo Supabase's default grant to anon and
-- authenticated (the 164 lesson): both are named.
revoke all on function public.claim_advisor_turn(text, text) from public, anon, authenticated;
grant execute on function public.claim_advisor_turn(text, text) to service_role;
