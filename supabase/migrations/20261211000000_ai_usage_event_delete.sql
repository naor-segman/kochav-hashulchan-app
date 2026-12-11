-- =============================================================================
-- Migration: 20261211000000_ai_usage_event_delete
-- Depends on: 20261210000000_ai_event_cap (ai_usage.event_id)
--
-- An event's AI-use rows go when the event goes (WORKPLAN 153/164).
--
-- Since the per-event cap, a row in ai_usage that names an event is kept for
-- the event's whole life — the sweep no longer deletes it. The privacy page
-- (§2, 11.12) now says those rows are "נמחק יחד עם האירוע", and nothing made
-- that true: the column has no foreign key (so a claim never depends on the
-- event row's lifecycle) and a host cannot delete ai_usage rows under RLS. A
-- trigger on the event's delete, as the table's owner, does it.
--
-- Safe to run more than once.
-- =============================================================================

create or replace function public.ai_usage_forget_event()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from public.ai_usage where event_id = old.id;
  delete from public.ai_event_bonus where event_id = old.id;
  return old;
end; $$;
revoke all on function public.ai_usage_forget_event() from public, anon, authenticated;

drop trigger if exists trg_ai_usage_forget_event on public.events;
create trigger trg_ai_usage_forget_event
  after delete on public.events
  for each row execute function public.ai_usage_forget_event();
