-- =============================================================================
-- Migration: 20261230100700_support_bot_comanager
-- WORKPLAN 195 — the owner's answer of 31.12: the second manager of a PAID
-- event may use the support assistant too ("מנהל שותף באירוע ששולם: לפתוח גם
-- לו את בוט התמיכה?" → "כן").
-- Depends on 20261230100600_round3 (support_bot_access, support_bot_grants),
-- 20261230100500_followup_fixes (event_entitlement_plan),
-- 20261222100300_event_comanager (event_managers).
--
-- support_bot_access(user) answers one more value, 'manager': the account is
-- the second manager of a live event (not in the bin) whose package is live —
-- event_entitlement_plan, the same rule everything else reads. It ends by
-- itself when the package ends, the event goes to the bin, or the manager is
-- removed. The gate (claim_support_turn), the menu (my_support_bot_access) and
-- the panel (admin_user_detail) all read this function; none of them changes,
-- and the ceilings (30 a day per account, 300 for everyone) stay.
--
-- Idempotent. Verified by qa/round3Sql.mjs (section 4).
-- =============================================================================
create or replace function public.support_bot_access(p_user uuid)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select case
    when p_user is null then null
    when exists (select 1 from public.profiles p where p.id = p_user and p.role = 'admin') then 'admin'
    when public.account_best_plan(p_user) in ('pro', 'enterprise') then 'paid'
    when exists (select 1 from public.event_managers m
                   join public.events e on e.id = m.event_id and e.deleted_at is null
                  where m.user_id = p_user
                    and public.event_entitlement_plan(e.id) in ('pro', 'enterprise')) then 'manager'
    when exists (select 1 from public.support_bot_grants g where g.user_id = p_user) then 'granted'
  end;
$$;
revoke all on function public.support_bot_access(uuid) from public, anon, authenticated;
