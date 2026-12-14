-- ─────────────────────────────────────────────────────────────────────────────
-- 166 — the evening summary ALSO by email, as the host's own choice (owner
-- 14.12: "כן, עם אופציה לבחירה אם הם רוצים גם למייל").
--
-- WHAT
--
--   1. summary_prefs — one row per account: summary_email (default off). Its
--      own table, NOT a column on profiles: profiles' "users update own" policy
--      lets a customer write every column it does not pin by name, so a new
--      column there would be one more thing a customer writes directly. Here
--      the owner READS their row (RLS) and writes only through the function.
--   2. set_summary_email(p_on) — signed-in only; returns what is stored.
--   3. summary_email_available() — signed-in only: true when Vault holds the
--      email provider's key (resend_api_key). Never returns the key. The
--      account screen offers "גם במייל" only when this is true.
--   4. summary_email_key() / summary_email_hosts() — SERVICE ROLE only: the
--      key, and the accounts that asked for email with their (confirmed)
--      address, for the evening run (send-daily-summary).
--
-- THE KEY. Resend's API key goes into Vault by the owner, typed once in the
-- SQL editor — never in a file, never in chat:
--
--   select vault.create_secret('<the key>', 'resend_api_key');
--
-- Until it is there: the switch is not offered, and the run skips email and
-- counts it (emailUnconfigured). Push is unaffected either way.
--
-- Idempotent — safe to run more than once. Verified by qa/summaryEmailSql.mjs.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1. The preference ────────────────────────────────────────────────────────
create table if not exists public.summary_prefs (
  user_id       uuid        primary key references public.profiles(id) on delete cascade,
  summary_email boolean     not null default false,
  updated_at    timestamptz not null default now()
);

alter table public.summary_prefs enable row level security;
-- Supabase's default privileges grant every new table to anon; said outright.
revoke all on table public.summary_prefs from public, anon, authenticated;
grant select on table public.summary_prefs to authenticated;
grant select, insert, update, delete on table public.summary_prefs to service_role;

drop policy if exists summary_prefs_owner_select on public.summary_prefs;
create policy summary_prefs_owner_select on public.summary_prefs
  for select to authenticated
  using (user_id = (select auth.uid()));

-- ── 2. Turning it on and off ─────────────────────────────────────────────────
create or replace function public.set_summary_email(p_on boolean)
returns boolean language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_on is null then raise exception 'bad_value' using errcode = '22023'; end if;
  insert into public.summary_prefs (user_id, summary_email, updated_at)
  values (uid, p_on, now())
  on conflict (user_id) do update set summary_email = excluded.summary_email, updated_at = excluded.updated_at;
  return p_on;
end $$;
revoke all on function public.set_summary_email(boolean) from public, anon, authenticated;
grant execute on function public.set_summary_email(boolean) to authenticated;

-- ── 3. Is email on offer at all ──────────────────────────────────────────────
create or replace function public.summary_email_available()
returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v text;
begin
  if to_regnamespace('vault') is null then return false; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1' into v using 'resend_api_key';
  return coalesce(char_length(btrim(v)), 0) >= 10;
end $$;
revoke all on function public.summary_email_available() from public, anon, authenticated;
grant execute on function public.summary_email_available() to authenticated, service_role;

-- ── 4. For the evening run (service role only) ───────────────────────────────
create or replace function public.summary_email_key()
returns text language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v text;
begin
  if to_regnamespace('vault') is null then return null; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1' into v using 'resend_api_key';
  v := btrim(v);
  return case when coalesce(char_length(v), 0) >= 10 then v end;
end $$;
revoke all on function public.summary_email_key() from public, anon, authenticated;
grant execute on function public.summary_email_key() to service_role;

-- Only a CONFIRMED address, and not a banned account: an address someone typed
-- at sign-up and never proved is not one we write to every evening.
create or replace function public.summary_email_hosts()
returns table (user_id uuid, email text)
language sql stable security definer set search_path = public, pg_temp as $$
  select sp.user_id, u.email::text
    from public.summary_prefs sp
    join auth.users u on u.id = sp.user_id
   where sp.summary_email
     and u.email is not null and btrim(u.email) <> ''
     and u.email_confirmed_at is not null
     and (u.banned_until is null or u.banned_until < now())
   order by sp.user_id
$$;
revoke all on function public.summary_email_hosts() from public, anon, authenticated;
grant execute on function public.summary_email_hosts() to service_role;
