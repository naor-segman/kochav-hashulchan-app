-- ─────────────────────────────────────────────────────────────────────────────
-- 166 — the host's daily summary on their phone (owner 13.12: "לא לטלפון שלי,
-- לטלפון של המשתמש או לאפליקציה, אני רוצה שהוא יקבל סיכום יומי של מה שנעשה
-- וכמה אישורי הגעה או כל מידע חשוב").
--
-- WHAT
--
--   1. push_subscriptions — the host's devices that asked for the evening
--      summary (Web Push). One row per browser endpoint. The host reads their
--      own rows (RLS); writes go through two functions only.
--   2. save_push_subscription / delete_push_subscription — signed-in only.
--      Saving an endpoint that another account holds MOVES it: a phone signs
--      out of one account and into another, and the summary must follow the
--      phone, never reach the account that left it. At most 10 devices per
--      account (the oldest go first).
--   3. daily_summary_state — per host: the Israel date of the last summary
--      sent and what it said. Read and written by the edge function (service
--      role) only: "at most once a day" and "not the same words again".
--   4. daily_summary_tick() + the pg_cron job "daily-summary" — at 20:00 in
--      Israel, summer or winter. pg_cron runs in UTC, and 20:00 Israel is
--      17:00 UTC in summer and 18:00 UTC in winter, so the job fires at both
--      and the function goes on only when Israel's clock reads 20 — exactly
--      one of the two, every day of the year, with no date of the clock
--      change written anywhere.
--
-- THE CALL
--
-- daily_summary_tick POSTs to the function send-daily-summary with the header
-- x-summary-secret. The URL and the secret come from Supabase Vault at run
-- time — nothing secret is in this file (the job that purges photos carries
-- its secret inline in cron.job; this one does not repeat that):
--
--   select vault.create_secret('https://<project>.supabase.co/functions/v1/send-daily-summary', 'daily_summary_url');
--   select vault.create_secret('<the same value as the function''s DAILY_SUMMARY_SECRET>', 'daily_summary_secret');
--
-- Until both exist the tick returns 'not_configured' and calls nothing.
--
-- Idempotent — safe to run more than once. Verified by qa/dailySummarySql.mjs.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1. The host's devices ────────────────────────────────────────────────────
create table if not exists public.push_subscriptions (
  id          uuid        primary key default gen_random_uuid(),
  user_id     uuid        not null references public.profiles(id) on delete cascade,
  endpoint    text        not null unique
                          check (char_length(endpoint) between 12 and 1000 and endpoint like 'https://%'),
  -- keys.p256dh: a 65-byte point, base64url (87 characters); keys.auth: 16 bytes (22).
  p256dh      text        not null check (char_length(p256dh) between 80 and 100 and p256dh ~ '^[A-Za-z0-9_-]+=*$'),
  auth        text        not null check (char_length(auth) between 16 and 44 and auth ~ '^[A-Za-z0-9_-]+=*$'),
  user_agent  text        check (user_agent is null or char_length(user_agent) <= 300),
  created_at  timestamptz not null default now(),
  last_sent_at timestamptz
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
-- Supabase's default privileges grant every new table to anon; said outright.
revoke all on table public.push_subscriptions from public, anon, authenticated;
grant select on table public.push_subscriptions to authenticated;
grant select, insert, update, delete on table public.push_subscriptions to service_role;

drop policy if exists push_subscriptions_owner_select on public.push_subscriptions;
create policy push_subscriptions_owner_select on public.push_subscriptions
  for select to authenticated
  using (user_id = (select auth.uid()));  -- wrapped: once per query, not per row (migration C's rule)

-- ── 2. Saving and removing a device ──────────────────────────────────────────
create or replace function public.save_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_endpoint is null or char_length(p_endpoint) not between 12 and 1000 or p_endpoint not like 'https://%' then
    raise exception 'bad_endpoint' using errcode = '22023';
  end if;
  -- Only the push services browsers hand out (FCM, Mozilla, Apple, WNS) — the
  -- evening run POSTs to this address, so any other host would make our server
  -- a relay (review 14.12). Mirrors isPushEndpoint in _shared/webPush.js.
  if substring(p_endpoint from '^https://([^/:?#@]+)(/|$)') !~*
     '^([a-z0-9-]+\.)*(fcm\.googleapis\.com|android\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$'
     or substring(p_endpoint from '^https://([^/:?#@]+)(/|$)') is null then
    raise exception 'bad_endpoint' using errcode = '22023';
  end if;
  -- The device moves to this account (see the header): whoever held it lets go.
  delete from public.push_subscriptions where endpoint = p_endpoint;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (uid, p_endpoint, p_p256dh, p_auth, left(nullif(btrim(p_user_agent), ''), 300));
  -- Ten devices per account; the oldest go.
  delete from public.push_subscriptions
   where user_id = uid
     and id not in (select id from public.push_subscriptions where user_id = uid
                     order by created_at desc, id desc limit 10);
end $$;
revoke all on function public.save_push_subscription(text, text, text, text) from public, anon, authenticated;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;

create or replace function public.delete_push_subscription(p_endpoint text)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
end $$;
revoke all on function public.delete_push_subscription(text) from public, anon, authenticated;
grant execute on function public.delete_push_subscription(text) to authenticated;

-- ── 3. What was sent, per host (service role only) ───────────────────────────
create table if not exists public.daily_summary_state (
  user_id          uuid        primary key references public.profiles(id) on delete cascade,
  last_day         date,
  last_fingerprint text        check (last_fingerprint is null or char_length(last_fingerprint) <= 2000),
  last_sent_at     timestamptz
);
alter table public.daily_summary_state enable row level security;
revoke all on table public.daily_summary_state from public, anon, authenticated;
grant select, insert, update, delete on table public.daily_summary_state to service_role;
-- No policy: nobody but the service role (which bypasses RLS) reads it.

-- ── 4. 20:00 in Israel ───────────────────────────────────────────────────────
create or replace function public.daily_summary_tick(p_now timestamptz default now())
returns text language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_url    text;
  v_secret text;
begin
  if extract(hour from (p_now at time zone 'Asia/Jerusalem')) <> 20 then
    return 'not_the_hour';
  end if;
  if to_regnamespace('vault') is null or to_regnamespace('net') is null then
    return 'not_configured';
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
     into v_url using 'daily_summary_url';
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
     into v_secret using 'daily_summary_secret';
  if coalesce(btrim(v_url), '') = '' or coalesce(btrim(v_secret), '') = '' then
    return 'not_configured';
  end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 120000)'
    using v_url, '{}'::jsonb,
          jsonb_build_object('Content-Type', 'application/json', 'x-summary-secret', v_secret);
  return 'called';
end $$;
revoke all on function public.daily_summary_tick(timestamptz) from public, anon, authenticated;

do $$
begin
  if to_regnamespace('cron') is not null then
    -- cron.schedule with a job name replaces that job: re-running is harmless.
    perform cron.schedule('daily-summary', '0 17,18 * * *', 'select public.daily_summary_tick()');
  else
    raise notice 'pg_cron is not installed: the daily summary is not scheduled';
  end if;
end $$;
