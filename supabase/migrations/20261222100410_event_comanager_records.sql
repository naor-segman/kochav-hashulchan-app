-- ─────────────────────────────────────────────────────────────────────────────
-- 195.7c, after 195.8 — the event's records allowance for its second manager
-- too. event_records() (20261222100400_package_records) answers the event's
-- OWNER or an admin; an event shared with a second manager
-- (20261222100300_event_comanager) is theirs to manage as well, so they see
-- the same plan / purchased / override. Same body; the owner and the admin
-- keep exactly their test, and public.i_manage_event (co-manager, live event
-- only) is added beside it.
--
-- A separate file because 20261222100400 creates the function AFTER
-- 20261222100300 runs. Idempotent. Verified by qa/eventComanagerSql.mjs.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.event_records(p_event uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  -- The owner and the admin exactly as before (any row of theirs); the
  -- second manager while the event is live.
  if (select auth.uid()) is null or not (
       exists (select 1 from public.events e
                where e.id = p_event and (e.user_id = (select auth.uid()) or public.is_admin()))
       or public.i_manage_event(p_event)) then
    return null;
  end if;
  return jsonb_build_object(
    'plan',      public.event_entitlement_plan(p_event),
    'purchased', public.event_purchased_records(p_event),
    'override',  (select o.records from public.event_record_overrides o where o.event_id = p_event));
end;
$$;
revoke all on function public.event_records(uuid) from public, anon;
grant execute on function public.event_records(uuid) to authenticated;
