-- ─────────────────────────────────────────────────────────────────────────────
-- 195 / decisions 13b–13c (owner 29–30.12) — a paid event cannot be deleted
-- by the customer.
--
-- WHY. "אירוע ששולם (חבילה חיה) — הלקוח לא יכול למחוק, רק לערוך. נאכף גם
-- בשרת. אחרי החזר כספי → חינמי → אפשר למחוק. המנהל יכול למחוק מהפאנל."
-- Deleting is not cancelling: a cancellation goes by the refund policy and
-- through us (we cancel, refund, and delete). Until now the dashboard only
-- warned that the package goes with the event.
--
-- WHAT
--   1. event_paid_lock(event) — internal. True while the event has a LIVE
--      package of its own: a subscriptions row of the event's owner with
--      event_id = this event, status active/trialing, not expired, plan
--      pro/enterprise. That covers a purchase AND a package the admin gave
--      for THIS event (until payments are live that is how a package is
--      sold — by hand). It does NOT cover an account-wide admin comp
--      (event_id null): that is a gift to the account, not a purchase of
--      this event, and counting it would freeze every event the account
--      will ever hold. A refund sets expires_at, so the event is free — and
--      deletable — again at once. The client mirrors this rule in
--      src/utils/entitlement.js isEventDeleteLocked.
--   2. event_bin_move(event, owner) — internal. The body of the soft delete
--      (tokens aside, into the bin, the bin's own ceiling), unchanged, so the
--      customer's path and the admin's share it.
--   3. event_soft_delete_apply — the customer's soft delete (called by the
--      events_soft_delete trigger on a PostgREST DELETE, and callable
--      directly) refuses an own, live, paid event: raise 'paid_event_locked'
--      with a Hebrew hint the client shows. The DELETE fails; nothing moves.
--      An event that is not the caller's still returns false, as before —
--      the refusal tells nobody else that the event exists.
--   4. admin_delete_event(event, note) — the admin's delete from the panel:
--      admin_assert('write'), the same move into the owner's bin (30 days,
--      restorable with admin_restore_deleted_event), admin_log 'event.delete'
--      with whether the event had a package. The owner's flow is cancel →
--      refund → delete (13c), so the delete ENDS the event's own live
--      packages itself (status cancelled, expires_at now — what
--      admin_revoke_package does), one 'package.revoke' log row each: the
--      event comes back from the bin FREE, whoever restores it, and a
--      package for one event can never outlive it. The money is refunded
--      separately, through the payment provider; the purchase row stays.
--
-- Idempotent. Verified by qa/paidEventLockSql.mjs.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1. The rule ──────────────────────────────────────────────────────────────
create or replace function public.event_paid_lock(p_event uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1
      from public.events e
      join public.subscriptions s on s.user_id = e.user_id and s.event_id = e.id
     where e.id = p_event
       and s.status in ('active', 'trialing')
       and (s.expires_at is null or s.expires_at > now())
       and s.plan in ('pro', 'enterprise'));
$$;
revoke all on function public.event_paid_lock(uuid) from public, anon, authenticated;

-- ── 2. The move into the bin (shared) ────────────────────────────────────────
create or replace function public.event_bin_move(p_event uuid, p_user uuid)
returns boolean language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  c record;
begin
  if p_event is null or p_user is null then return false; end if;
  update public.events e
     set deleted_at = now(),
         deleted_tokens = jsonb_strip_nulls(jsonb_build_object(
           'rsvp', e.rsvp_token, 'invite', e.invite_token, 'gift', e.gift_token,
           'hostess', e.hostess_token, 'collab', e.collab_token, 'album', e.payload -> 'albumToken')),
         rsvp_token = null, invite_token = null, gift_token = null, hostess_token = null, collab_token = null,
         payload = e.payload - 'albumToken'
   where e.id = p_event and e.user_id = p_user and e.deleted_at is null;
  if not found then return false; end if;

  -- The bin's own ceiling (20261222100100, 195 review #3): the newest 30,
  -- within the account's byte ceiling; the oldest beyond it are made due for
  -- tonight's purge — files first, then the row.
  select * into c from public.usage_caps();
  update public.events d set deleted_at = now() - interval '30 days 1 minute'
   where d.id in (
     select x.id from (
       select e.id,
              row_number() over (order by e.deleted_at desc, e.id) as rn,
              sum(pg_column_size(e.payload)) over (order by e.deleted_at desc, e.id) as cum
         from public.events e
        where e.user_id = p_user and e.deleted_at is not null
          and e.deleted_at > now() - interval '30 days') x
      where x.rn > 30 or (x.rn > 1 and x.cum > c.max_user_bytes));
  return true;
end $$;
revoke all on function public.event_bin_move(uuid, uuid) from public, anon, authenticated;

-- ── 3. The customer's delete ─────────────────────────────────────────────────
create or replace function public.event_soft_delete_apply(p_event uuid)
returns boolean language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null or p_event is null then return false; end if;
  if exists (select 1 from public.events e
              where e.id = p_event and e.user_id = uid and e.deleted_at is null)
     and public.event_paid_lock(p_event) then
    raise exception 'paid_event_locked: an event with a live package is not deleted by the customer'
      using errcode = 'P0001',
            hint = 'לאירוע הזה נרכשה חבילה, ולכן אי אפשר למחוק אותו. אפשר לשנות בו הכל. רוצים לבטל את העסקה? כתבו לנו, ונטפל בזה לפי מדיניות הביטול.';
  end if;
  return public.event_bin_move(p_event, uid);
end $$;
revoke all on function public.event_soft_delete_apply(uuid) from public, anon;
grant execute on function public.event_soft_delete_apply(uuid) to authenticated;

-- ── 4. The admin's delete ────────────────────────────────────────────────────
create or replace function public.admin_delete_event(p_event uuid, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  e       public.events%rowtype;
  s       public.subscriptions%rowtype;
  v_paid  boolean;
  v_ended uuid[] := '{}';
  v_audit bigint;
begin
  perform public.admin_assert('write');
  select * into e from public.events where id = p_event and deleted_at is null for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  v_paid := public.event_paid_lock(e.id);
  if not public.event_bin_move(e.id, e.user_id) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  -- The event's own live packages end with it (13c: cancel → refund → delete).
  for s in
    select * from public.subscriptions x
     where x.event_id = e.id
       and x.status in ('active', 'trialing') and (x.expires_at is null or x.expires_at > now())
     order by x.created_at, x.id
       for update
  loop
    update public.subscriptions set status = 'cancelled', expires_at = now(), updated_at = now()
     where id = s.id;
    perform public.admin_log('package.revoke', 'event', e.id::text,
              jsonb_build_object('subscription_id', s.id, 'status', s.status, 'expires_at', s.expires_at,
                                 'plan', s.plan, 'is_manually_managed', s.is_manually_managed),
              jsonb_build_object('subscription_id', s.id, 'status', 'cancelled', 'expires_at', now(),
                                 'plan', s.plan, 'reason', 'event.delete'),
              coalesce(p_note, 'האירוע נמחק מהפאנל'));
    v_ended := v_ended || s.id;
  end loop;
  v_audit := public.admin_log('event.delete', 'event', e.id::text,
               jsonb_build_object('name', e.name, 'date', e.date, 'user_id', e.user_id, 'paid', v_paid),
               jsonb_build_object('deleted_at', now(), 'packages_cancelled', to_jsonb(v_ended)), p_note);
  return jsonb_build_object('event_id', e.id, 'paid', v_paid, 'packages_cancelled', cardinality(v_ended),
                            'audit_id', v_audit);
end $$;
revoke all on function public.admin_delete_event(uuid, text) from public, anon;
grant execute on function public.admin_delete_event(uuid, text) to authenticated;
