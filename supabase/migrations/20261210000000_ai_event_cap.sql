-- =============================================================================
-- Migration: 20261210000000_ai_event_cap
-- Depends on: 20261004000000_abuse_caps (usage_caps, the global AI ceiling),
--             20260811040000 (ai_usage), 20260524000000 (events, is_admin),
--             20260524000002 (app_settings)
--
-- WORKPLAN 164 (owner, 10.12): AI use is capped PER EVENT, for the whole life
-- of the event — never per day. "בוא נשאיר את זה במקסימום של 30… עד 9 שקלים
-- לאירוע זה בסדר. כמובן שלא ליום… אני מגביל פר אירוע."
--
--   • 30 of each kind per event (map detection, Excel import, "נסחו לי") —
--     ai_per_event_cap in app_settings, one number for every kind;
--   • a host who reaches it is stopped and told to write to us — never asked to
--     pay. We open more for that one event with a row in ai_event_bonus;
--   • the per-user hourly ceiling stays (a script in a loop, not a host), and so
--     does the global daily one (20261004000000_abuse_caps);
--   • free vs paid (3 / 3 / 10 for a free event) waits for the server to know an
--     event's package — purchase is not built (WORKPLAN 41, 42).
--
-- claim_ai_event_call is a NEW name, not an overload of claim_ai_call: an
-- overload with defaults would make the deployed function's one-argument call
-- ambiguous. claim_ai_call stays for clients from before this change and is
-- dropped once the app that sends the event is live (WORKPLAN 164).
--
-- Raises (all 53400 except the first):
--   'event not found'        P0002 — not this host's event (or not synced yet)
--   'event ai limit reached' 53400 — this event used its share of this kind
--   'rate limit reached'     53400 — this host, this kind, this hour
--   'global ai limit reached'53400 — every host, every kind, 24 hours
--
-- Safe to run more than once.
-- =============================================================================

alter table public.ai_usage add column if not exists event_id uuid;
create index if not exists ai_usage_event_kind on public.ai_usage (event_id, kind)
  where event_id is not null;

alter table public.app_settings
  add column if not exists ai_per_event_cap integer not null default 30;

-- More for one event, when a host writes to us. Admin-only; the claim reads it
-- as the definer. No FK: a deleted event's row is harmless and the claim checks
-- ownership on its own.
create table if not exists public.ai_event_bonus (
  event_id   uuid primary key,
  extra      integer not null default 0 check (extra between 0 and 1000),
  note       text,
  created_at timestamptz not null default now()
);
alter table public.ai_event_bonus enable row level security;
drop policy if exists ai_event_bonus_admin on public.ai_event_bonus;
create policy ai_event_bonus_admin on public.ai_event_bonus
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.ai_event_bonus from anon;

CREATE OR REPLACE FUNCTION public.claim_ai_event_call(
  call_kind  text,
  for_event  uuid,
  per_hour   int DEFAULT 10
)
RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  uid         uuid := auth.uid();
  cap         int;
  used_event  int;
  used_hour   int;
  used_global int;
  global_cap  int;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '28000';
  END IF;
  IF call_kind IS NULL OR char_length(call_kind) = 0 OR char_length(call_kind) > 64 THEN
    RAISE EXCEPTION 'call kind required';
  END IF;
  IF for_event IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.events e WHERE e.id = for_event AND e.user_id = uid) THEN
    RAISE EXCEPTION 'event not found' USING ERRCODE = 'P0002';
  END IF;

  per_hour := greatest(1, least(COALESCE(per_hour, 10), 100));

  -- Always the same order — user, event, global — so two claims cannot deadlock.
  PERFORM pg_advisory_xact_lock(hashtextextended('ai:' || uid::text || ':' || call_kind, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('ai:event:' || for_event::text || ':' || call_kind, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('ai:global', 0));

  SELECT ai_daily_global INTO global_cap FROM public.usage_caps();
  SELECT count(*) INTO used_global FROM public.ai_usage
   WHERE created_at > now() - interval '1 day';
  IF used_global >= global_cap THEN
    RAISE EXCEPTION 'global ai limit reached' USING ERRCODE = '53400',
      HINT = 'שירות הזיהוי האוטומטי עמוס היום.';
  END IF;

  SELECT COALESCE((SELECT s.ai_per_event_cap FROM public.app_settings s
                    WHERE s.id = '00000000-0000-0000-0000-000000000001'), 30)
       + COALESCE((SELECT b.extra FROM public.ai_event_bonus b WHERE b.event_id = for_event), 0)
    INTO cap;
  SELECT count(*) INTO used_event FROM public.ai_usage
   WHERE event_id = for_event AND kind = call_kind;
  IF used_event >= cap THEN
    RAISE EXCEPTION 'event ai limit reached' USING ERRCODE = '53400';
  END IF;

  SELECT count(*) INTO used_hour FROM public.ai_usage
   WHERE user_id = uid AND kind = call_kind AND created_at > now() - interval '1 hour';
  IF used_hour >= per_hour THEN
    RAISE EXCEPTION 'rate limit reached' USING ERRCODE = '53400';
  END IF;

  INSERT INTO public.ai_usage (user_id, kind, event_id) VALUES (uid, call_kind, for_event);
  RETURN cap - used_event - 1;
END;
$$;

-- From anon by name too: Supabase's default privileges grant every new function
-- in public to anon, and revoking from PUBLIC does not touch that grant
-- (measured on the live project 10.12 — anon had EXECUTE until this line).
REVOKE ALL ON FUNCTION public.claim_ai_event_call(text, uuid, int) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.claim_ai_event_call(text, uuid, int) TO authenticated;

-- The manual sweep deleted every row older than a week. An event's count is
-- for its whole life now, so a row that belongs to an event stays.
CREATE OR REPLACE FUNCTION public.prune_ai_usage()
RETURNS int
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  WITH gone AS (
    DELETE FROM public.ai_usage
     WHERE event_id IS NULL AND created_at < now() - interval '7 days'
    RETURNING 1
  ) SELECT count(*)::int FROM gone;
$$;
REVOKE ALL ON FUNCTION public.prune_ai_usage() FROM public, anon, authenticated;
