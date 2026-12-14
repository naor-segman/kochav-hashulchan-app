-- ─────────────────────────────────────────────────────────────────────────────
-- 166 — the evening summary's keys live in Supabase Vault, made by the server
-- itself (owner 14.12: the dashboard's secret form failed; "כן" to "השרת ייצר
-- את המפתחות בעצמו"). Nobody types, pastes or sees a secret:
--
--   * daily_summary_secret — the shared secret between pg_cron's tick and the
--     function. Created HERE, in SQL, from two random UUIDs (gen_random_uuid is
--     a strong RNG), only if Vault does not already hold one. The function
--     checks the header with daily_summary_secret_ok() instead of an env var
--     (an env var DAILY_SUMMARY_SECRET, if ever set, still wins there).
--   * vapid_public_key / vapid_private_key — the Web Push key pair. Postgres
--     cannot make a P-256 key, so the FUNCTION makes it (WebCrypto) on its
--     first run and stores it through push_store_vapid_keys(), which never
--     overwrites an existing pair (two racing runs: the first wins, both use it).
--   * push_public_key() — the public half, for anyone: it is public by design
--     (every browser that subscribes receives it). The app's build carries the
--     same value as VITE_VAPID_PUBLIC_KEY.
--
-- Everything but push_public_key() is service_role only. Idempotent.
-- Verified by qa/dailySummarySql.mjs (section 7).
-- ─────────────────────────────────────────────────────────────────────────────

-- The tick's secret, once. Never printed, never returned to a client.
do $$
begin
  if to_regnamespace('vault') is null then
    raise notice 'Vault is not installed: daily_summary_secret not created';
  elsif not exists (select 1 from vault.decrypted_secrets where name = 'daily_summary_secret') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'daily_summary_secret');
  end if;
end $$;

create or replace function public.daily_summary_secret_ok(p_secret text)
returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v text;
begin
  if to_regnamespace('vault') is null or p_secret is null then return false; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
     into v using 'daily_summary_secret';
  return coalesce(char_length(v), 0) >= 16 and v = p_secret;
end $$;
revoke all on function public.daily_summary_secret_ok(text) from public, anon, authenticated;
grant execute on function public.daily_summary_secret_ok(text) to service_role;

create or replace function public.push_vapid_keys()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_pub  text;
  v_priv text;
begin
  if to_regnamespace('vault') is null then return null; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1' into v_pub  using 'vapid_public_key';
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1' into v_priv using 'vapid_private_key';
  if v_pub is null or v_priv is null then return null; end if;
  return jsonb_build_object('public', v_pub, 'private', v_priv);
end $$;
revoke all on function public.push_vapid_keys() from public, anon, authenticated;
grant execute on function public.push_vapid_keys() to service_role;

-- Store a pair the function just made — unless one is already there, in which
-- case the stored pair is returned and the new one is thrown away.
create or replace function public.push_store_vapid_keys(p_public text, p_private text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v jsonb;
begin
  if to_regnamespace('vault') is null then raise exception 'vault_missing' using errcode = '55000'; end if;
  -- A P-256 public point is 65 bytes (87 base64url characters), the private
  -- scalar 32 (43).
  if p_public is null or p_public !~ '^[A-Za-z0-9_-]{87}$'
     or p_private is null or p_private !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'bad_keys' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('push_vapid_keys', 0));
  v := public.push_vapid_keys();
  if v is not null then return v; end if;
  perform vault.create_secret(p_public, 'vapid_public_key');
  perform vault.create_secret(p_private, 'vapid_private_key');
  return jsonb_build_object('public', p_public, 'private', p_private);
end $$;
revoke all on function public.push_store_vapid_keys(text, text) from public, anon, authenticated;
grant execute on function public.push_store_vapid_keys(text, text) to service_role;

create or replace function public.push_public_key()
returns text language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v text;
begin
  if to_regnamespace('vault') is null then return null; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1' into v using 'vapid_public_key';
  return v;
end $$;
revoke all on function public.push_public_key() from public;
grant execute on function public.push_public_key() to anon, authenticated, service_role;
