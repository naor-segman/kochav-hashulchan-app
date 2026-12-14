-- =============================================================================
-- Migration: 20261214200300_admin_policies_c   ("migration C")
-- WORKPLAN 176, spec night2 §3.2, decisions D11 / D12. Depends on
-- 20261214200100_admin_ops_2 (the template RPCs that replace the last admin
-- direct-table use) and on every policy-creating migration before it.
--
-- WHAT THIS IS
--   After this, every admin access goes through an audited admin_* RPC: no
--   policy lets an admin read or write another customer's rows directly.
--   1. Drop the 12 admin policies (names as in production, pg_policies dump of
--      14.12, night2/prod-policies.json — identical, byte for byte, to the
--      local replay of every migration: md5 9157143c7b654efdc502a4c642801a85).
--   2. Merge templates "anon read active" + "authenticated read active" into
--      one "templates: read active" for anon, authenticated.
--   3. Drop collab_guests "collab_owner_delete": byte-identical to the DELETE
--      arm of "cg_owner_all" (same roles, same qual, read-only check 14.12).
--   4. ALTER POLICY 19 of the 20 remaining customer policies that call
--      auth.uid() to (select auth.uid()) — same predicate, evaluated once per
--      statement (an InitPlan) instead of once per row. Names unchanged, no
--      window without a policy. "profiles: users read own" is kept as it is:
--      rewriting it makes every customer profile update fail with 42P17
--      (see step 4 below; found by qa/migrationC.mjs).
--   5. Last, and guarded: revoke is_admin() from PUBLIC and anon, but only if
--      no policy reachable by anon or PUBLIC still mentions is_admin(.
--      authenticated keeps it (event_features, events_enforce_caps).
--
-- WHY CUSTOMERS SEE NO CHANGE (the proof, executed by qa/migrationC.mjs)
--   (a) Every dropped admin policy's predicate is is_admin() or
--       "profiles.role = 'admin' for auth.uid()": false for every non-admin.
--       Permissive policies OR together, so removing a branch that is false
--       for a role cannot change that role's rows.
--   (b) No views, and one SECURITY INVOKER function touching these tables:
--       events_enforce_caps, which reads only `user_id = new.user_id` rows
--       (covered by "users read own") and calls is_admin() directly.
--   (c) Every admin_* RPC is SECURITY DEFINER owned by postgres (BYPASSRLS),
--       no table is FORCE RLS: the RPCs do not depend on policies.
--   (d) Every customer query in src filters by user_id / id (cloudSync,
--       usePlan, useSubscription, templateHelpers). The admin app's one direct
--       read, its own profiles.role, is covered by "users read own".
--   (e) Edge functions use the service role (bypasses RLS) or definer RPCs.
--   The harness qa/migrationC.mjs is the proof: customers A and B and anon
--   get byte-identical results before and after, the admin M sees only his own
--   rows on direct tables, every admin_* read RPC answers M identically, role
--   escalation is still refused, the InitPlan is there, signup still works.
--
-- BEFORE APPLYING (spec §9.1): re-dump production pg_policies and diff it with
-- night2/prod-policies.json. If anything changed, do not apply.
-- The admin templates screen must already use admin_list_templates /
-- admin_save_template (track 2) — the old direct `.from("templates")` calls
-- see only active rows and cannot write once 'templates: admins manage' goes.
--
-- NOT APPLIED BY THE NIGHT RUN. Order: after 20261214200100_admin_ops_2 and
-- 20261214200200_advisor_hygiene, AND after the branch that moved the
-- templates screen to the RPCs is merged and BOTH builds that serve the panel
-- are live from main — the admin site (unica-plan-admin) and the customer
-- site's /admin route. Until then the deployed panel still calls
-- .from("templates") (origin/main, AdminTemplatesScreen.jsx, four calls) and
-- this file breaks its list and every save (review 14.12). Check first:
--   git grep -n '.from("templates")' origin/main -- src/admin   → nothing
-- Safe to run twice (DROP … IF EXISTS; ALTER POLICY to the same text; the
-- revoke block is idempotent).
-- =============================================================================


-- ── 1. The 12 admin policies ─────────────────────────────────────────────────
drop policy if exists "events: admins read all"        on public.events;
drop policy if exists "profiles: admins read all"      on public.profiles;
drop policy if exists "subscriptions: admins manage"   on public.subscriptions;
drop policy if exists "templates: admins manage"       on public.templates;
drop policy if exists "app_settings: admins only"      on public.app_settings;
drop policy if exists ai_event_bonus_admin             on public.ai_event_bonus;
drop policy if exists error_reports_admin_select       on public.error_reports;
drop policy if exists error_reports_admin_update       on public.error_reports;
drop policy if exists error_reports_admin_delete       on public.error_reports;
drop policy if exists feedback_admin_select            on public.feedback;
drop policy if exists feedback_admin_update            on public.feedback;
drop policy if exists feedback_admin_delete            on public.feedback;


-- ── 2. One "read active" policy on templates ─────────────────────────────────
-- Created first, then the two it replaces are dropped: there is no moment
-- with no read policy. "auth.uid() IS NOT NULL" added nothing — anon could
-- already read active rows.
drop policy if exists "templates: read active" on public.templates;
create policy "templates: read active" on public.templates
  for select to anon, authenticated using (is_active = true);
drop policy if exists "templates: anon read active"          on public.templates;
drop policy if exists "templates: authenticated read active" on public.templates;


-- ── 3. The duplicate DELETE policy on collab_guests ──────────────────────────
drop policy if exists collab_owner_delete on public.collab_guests;


-- ── 4. (select auth.uid()) — the same predicates, one evaluation per query ───
alter policy ai_usage_owner_read on public.ai_usage
  using (user_id = (select auth.uid()));

alter policy album_photos_owner_delete on public.album_photos
  using (exists (select 1 from public.events e where e.id = album_photos.event_id and e.user_id = (select auth.uid())));
alter policy album_photos_owner_select on public.album_photos
  using (exists (select 1 from public.events e where e.id = album_photos.event_id and e.user_id = (select auth.uid())));
alter policy album_photos_owner_update on public.album_photos
  using (exists (select 1 from public.events e where e.id = album_photos.event_id and e.user_id = (select auth.uid())))
  with check (exists (select 1 from public.events e where e.id = album_photos.event_id and e.user_id = (select auth.uid())));

alter policy cg_owner_all on public.collab_guests
  using (exists (select 1 from public.events e where e.id = collab_guests.event_id and e.user_id = (select auth.uid())))
  with check (exists (select 1 from public.events e where e.id = collab_guests.event_id and e.user_id = (select auth.uid())));

alter policy "events: users delete own" on public.events
  using (user_id = (select auth.uid()));
alter policy "events: users insert own" on public.events
  with check (user_id = (select auth.uid()));
alter policy "events: users read own" on public.events
  using (user_id = (select auth.uid()));
alter policy "events: users update own" on public.events
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter policy gifts_owner_delete on public.gifts
  using (exists (select 1 from public.events e where e.id = gifts.event_id and e.user_id = (select auth.uid())));
alter policy gifts_owner_select on public.gifts
  using (event_id in (select events.id from public.events where events.user_id = (select auth.uid())));
alter policy gifts_owner_update on public.gifts
  using (exists (select 1 from public.events e where e.id = gifts.event_id and e.user_id = (select auth.uid())))
  with check (exists (select 1 from public.events e where e.id = gifts.event_id and e.user_id = (select auth.uid())));

alter policy guest_link_views_owner_select on public.guest_link_views
  using (exists (select 1 from public.events e where e.id = guest_link_views.event_id and e.user_id = (select auth.uid())));

alter policy gs_owner_select on public.guest_submissions
  using (exists (select 1 from public.events e where e.id = guest_submissions.event_id and e.user_id = (select auth.uid())));
alter policy gs_owner_update on public.guest_submissions
  using (exists (select 1 from public.events e where e.id = guest_submissions.event_id and e.user_id = (select auth.uid())))
  with check (exists (select 1 from public.events e where e.id = guest_submissions.event_id and e.user_id = (select auth.uid())));

-- "profiles: users read own" is deliberately NOT rewritten. The WITH CHECK
-- of "users update own" below reads public.profiles in three subqueries, and
-- those subqueries get profiles' SELECT policies. If one of those policies
-- itself holds a sublink — and `(select auth.uid())` is a sublink — Postgres
-- refuses every customer UPDATE of profiles with 42P17 "infinite recursion
-- detected in policy for relation profiles". qa/migrationC.mjs caught exactly
-- that (the spec's list had this policy in it). It stays `id = auth.uid()`:
-- one auth_rls_initplan advisor line remains, on a one-row lookup by key.
--
-- role, stripe_customer_id and email stay unchangeable by the customer: the
-- subqueries compare with the stored row, now with the uid evaluated once.
alter policy "profiles: users update own" on public.profiles
  using (id = (select auth.uid()))
  with check (
        id = (select auth.uid())
    and role = (select p.role from public.profiles p where p.id = (select auth.uid()))
    and not (stripe_customer_id is distinct from (select p.stripe_customer_id from public.profiles p where p.id = (select auth.uid())))
    and not (email is distinct from (select p.email from public.profiles p where p.id = (select auth.uid()))));

alter policy rsvp_owner_delete on public.rsvp_responses
  using (exists (select 1 from public.events e where e.id = rsvp_responses.event_id and e.user_id = (select auth.uid())));
alter policy rsvp_owner_select on public.rsvp_responses
  using (event_id in (select events.id from public.events where events.user_id = (select auth.uid())));

alter policy "subscriptions: users read own" on public.subscriptions
  using (user_id = (select auth.uid()));


-- ── 5. is_admin() out of anon's reach — last, and only if nothing needs it ───
-- Revoking while a policy TO public/anon still calls is_admin() would make
-- anon's reads of that table fail with "permission denied for function
-- is_admin" (templates was exactly that until step 1). storage.objects is
-- checked in the same pass.
do $$
declare
  v_users text;
begin
  select string_agg(format('%I.%I %I', schemaname, tablename, policyname), ', ')
    into v_users
    from pg_policies
   where (roles && array['public', 'anon']::name[])
     and (coalesce(qual, '') ~ 'is_admin\(' or coalesce(with_check, '') ~ 'is_admin\(');
  if v_users is not null then
    raise notice 'is_admin() stays executable by anon: still used by %', v_users;
  else
    revoke execute on function public.is_admin() from public, anon;
    grant execute on function public.is_admin() to authenticated, service_role;
  end if;
end $$;
