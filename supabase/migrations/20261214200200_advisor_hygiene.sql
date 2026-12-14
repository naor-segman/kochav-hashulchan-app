-- =============================================================================
-- Migration: 20261214200200_advisor_hygiene
-- WORKPLAN 176, spec night2 §3.3 / decision D13 (arch (e) "safe micro-migration").
--
-- WHAT THIS IS
--   Five statements the Supabase security advisor asks for, independent of
--   migration C, so the lead can apply it even if C is held back:
--   * function_search_path_mutable (4): pin search_path on four one-line
--     INVOKER helpers. Signatures checked read-only against production on
--     14.12: collab_is_active(events), hostess_writes_active(events),
--     photo_retention_days(), photo_retention_today() — all proconfig NULL.
--     (A SET clause stops SQL-function inlining; negligible for these.)
--   * handle_new_user(): the signup trigger function was EXECUTE-granted to
--     PUBLIC, anon and authenticated (ACL read on production). A trigger
--     function is not checked for EXECUTE when it fires, so revoking changes
--     nothing for signup — qa/migrationC.mjs inserts into auth.users after this
--     migration and checks the profile row still appears.
--
-- WHAT IT CHANGES FOR CUSTOMERS: nothing.
--
-- NOT APPLIED BY THE NIGHT RUN. Order: after 20261214200100_admin_ops_2,
-- before 20261214200300_admin_policies_c. Idempotent (ALTER … SET and REVOKE
-- can run any number of times).
-- =============================================================================

alter function public.collab_is_active(public.events)      set search_path = public, pg_temp;
alter function public.hostess_writes_active(public.events) set search_path = public, pg_temp;
alter function public.photo_retention_days()               set search_path = public, pg_temp;
alter function public.photo_retention_today()              set search_path = public, pg_temp;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
