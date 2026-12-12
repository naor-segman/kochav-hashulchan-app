-- 164 — the old per-user AI claim is gone (12.12).
--
-- claim_ai_call (10 an hour, 30 a day, per user) was kept only for clients
-- from before the per-event cap (20261210000000_ai_event_cap.sql). The app
-- has sent the event with every detection since 10.12; the last request
-- without one was on 9.12 (ai_usage, checked 12.12). detect-floor-plan v13
-- no longer calls it — a request with no event is answered "event not saved"
-- — and read-guest-sheet never did. claim_ai_event_call keeps the per-user
-- hourly and the global daily ceilings itself.
--
-- ai_usage rows written by the old path (event_id null) stay: they still
-- count toward the hourly and global ceilings and age out like the rest.
--
-- Safe to run more than once.

drop function if exists public.claim_ai_call(text, int, int);
