-- ─────────────────────────────────────────────────────────────────────────────
-- 138 — a personal link for every guest (owner 4.10: "חשוב מאד").
--
-- WHAT
--
-- The host sends each guest their own link. The guest's page greets them by
-- name and fills the RSVP form in advance; the answer lands on THAT guest's row
-- in the host's list instead of waiting to be matched by phone or name; and the
-- host sees who opened the link ("צפה בהזמנה") and who did not ("לא פתח").
--
-- SHAPE
--
--   /rsvp/<rsvp token>?p=<guest token>
--   /invitation/<invite token>?p=…   /save-the-date/…?p=…   /invite/…?p=…
--
-- The guest token is `linkToken` on the guest's row in events.payload.guests
-- (or one of its `linkTokenAliases`, after two rows were merged) —
-- 128 random bits from the host's browser (src/utils/guestLink.js), NOT the
-- guest id: ids travel in the entry-card link (?g=) and are no secret. A
-- personal link is only valid together with the event's own public token, so
-- a guest token from one event means nothing on another.
--
-- The generic links are untouched: no `p`, nothing below is called, and
-- submit_rsvp_by_token without guest_token behaves exactly as before.
--
-- WHAT A GUEST TOKEN SHOWS (personal_guest_by_token)
--
-- That guest's display name, party size, current answer, meal and companion
-- names — what the form is prefilled with — and the host's greeting line for
-- personal links (payload personalGreeting, owner 13.12). Never the phone,
-- never the table, never anything about another guest.
--
-- VIEWS (mark_personal_link_viewed → guest_link_views)
--
-- One row per guest id, written only by the definer function and only for a
-- token that resolves to a real guest at that moment. Rows are NOT removed
-- when a guest is deleted or merged away — they stay until the event is
-- deleted (on delete cascade), and there is no other retention on them. The
-- app reads a merged guest's old rows through `formerIds` on the kept row
-- (src/utils/guestLink.js). (The earlier "never more rows than the guest
-- list has guests" was wrong — review 13.12.) A row is touched at most once a minute; the
-- guest_throttle (20260930000000) bounds the calls per sender and per event,
-- and a throttled call is dropped silently — a view stamp is never worth an
-- error on the guest's screen. The host opening their own guest's link (signed
-- in as the event owner) is not counted.
-- The host reads the table through RLS (owner only). anon has no grant at all.
--
-- RSVP (submit_rsvp_by_token, new optional guest_token)
--
-- With a token that resolves, the response row carries guest_id — set by the
-- server from the token, never taken from the client. The host's screen then
-- applies it to that guest directly (src/utils/rsvpApply.js). A token that no
-- longer resolves (the guest was deleted) is not an error: the answer is kept
-- as an ordinary one, matched by phone or name as before. Each answer is still
-- its own row, as before: the host's screen keys "already applied" on row ids
-- and counts the latest answer per guest.
--
-- The old 8-argument function is DROPPED, not overloaded: PostgREST picks a
-- function by the named arguments, and with both present an old client's call
-- matches both and fails ("could not choose the best candidate function").
-- The new one's guest_token defaults to null, so the old call shape still works.
--
-- Idempotent — safe to run more than once. Verified by qa/guestLinkSql.mjs.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1. Resolving a personal link (internal) ──────────────────────────────────
create or replace function public.personal_link_guest(token_type text, token_value text, guest_token text)
returns table (event_id uuid, owner_id uuid, guest_id text, guest jsonb)
language sql stable security definer set search_path = public, pg_temp as $$
  select e.id, e.user_id, x.g->>'id', x.g
    from public.events e
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(e.payload->'guests') = 'array' then e.payload->'guests' else '[]'::jsonb end
    ) as x(g)
   where token_value is not null and char_length(token_value) >= 8
     and guest_token is not null and char_length(guest_token) between 16 and 64
     and case token_type
           when 'rsvp'   then e.rsvp_token   = token_value
           when 'invite' then e.invite_token = token_value
           else false end
     and jsonb_typeof(x.g) = 'object'
     -- linkTokenAliases: the tokens of rows merged into this one in the
     -- duplicates panel (src/utils/guestDuplicates.js) — links already sent
     -- under them keep resolving, to the guest that was kept.
     and (x.g->>'linkToken' = guest_token
          or (jsonb_typeof(x.g->'linkTokenAliases') = 'array' and (x.g->'linkTokenAliases') ? guest_token))
     and coalesce(x.g->>'id', '') <> ''
   order by (x.g->>'linkToken' = guest_token) desc nulls last
   limit 1;
$$;
-- Called only from the definer functions below.
revoke all on function public.personal_link_guest(text, text, text) from public, anon, authenticated;

-- ── 2. What the guest's page shows ───────────────────────────────────────────
create or replace function public.personal_guest_by_token(token_type text, token_value text, guest_token text)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'name',   left(btrim(coalesce(r.guest->>'name', '')), 200),
    'count',  case when (r.guest->>'count') ~ '^[0-9]{1,3}$'
                   then least(50, greatest(1, (r.guest->>'count')::int)) else 1 end,
    'status', case r.guest->>'rsvp'
                when 'confirmed' then 'yes'
                when 'declined'  then 'no'
                when 'maybe'     then 'maybe'
                else null end,
    'meal',   nullif(left(btrim(coalesce(r.guest->>'meal', '')), 40), ''),
    'companions', (
      select coalesce(jsonb_agg(left(c.v, 80) order by c.ord), '[]'::jsonb)
        from jsonb_array_elements_text(
               case when jsonb_typeof(r.guest->'companions') = 'array'
                    then r.guest->'companions' else '[]'::jsonb end
             ) with ordinality as c(v, ord)
       where c.ord <= 49 and btrim(c.v) <> ''),
    -- The host's own greeting line (owner 13.12), with {שם} where the name
    -- goes — event-level, so it only ever leaves with a resolved guest. null
    -- (none written, or blank): the page uses its default.
    'greeting', (
      select nullif(left(btrim(case when jsonb_typeof(e.payload->'personalGreeting') = 'string'
                                    then e.payload->>'personalGreeting' else '' end), 120), '')
        from public.events e where e.id = r.event_id))
  from public.personal_link_guest(token_type, token_value, guest_token) r;
$$;
revoke all on function public.personal_guest_by_token(text, text, text) from public;
grant execute on function public.personal_guest_by_token(text, text, text) to anon, authenticated;

-- ── 3. Who opened their link ─────────────────────────────────────────────────
create table if not exists public.guest_link_views (
  event_id        uuid        not null references public.events(id) on delete cascade,
  guest_id        text        not null check (char_length(guest_id) between 1 and 64),
  first_viewed_at timestamptz not null default now(),
  last_viewed_at  timestamptz not null default now(),
  views           integer     not null default 1 check (views >= 1),
  primary key (event_id, guest_id)
);
alter table public.guest_link_views enable row level security;
-- Supabase's default privileges grant every new table to anon; said outright.
revoke all on table public.guest_link_views from public, anon, authenticated;
grant select on table public.guest_link_views to authenticated;

drop policy if exists guest_link_views_owner_select on public.guest_link_views;
create policy guest_link_views_owner_select on public.guest_link_views
  for select to authenticated
  using (exists (
    select 1 from public.events e
     where e.id = guest_link_views.event_id and e.user_id = auth.uid()
  ));

create or replace function public.mark_personal_link_viewed(token_type text, token_value text, guest_token text)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  r record;
begin
  select * into r from public.personal_link_guest(token_type, token_value, guest_token);
  if r.event_id is null then return; end if;
  -- The host checking the link they are about to send is not the guest.
  if auth.uid() is not null and auth.uid() = r.owner_id then return; end if;

  begin
    perform public.guest_throttle('view', r.event_id, 30, 600);
  exception when raise_exception then
    return;   -- rate limited: drop the stamp, never fail the page
  end;

  insert into public.guest_link_views as v (event_id, guest_id)
  values (r.event_id, left(r.guest_id, 64))
  on conflict (event_id, guest_id) do update
     set last_viewed_at = now(),
         views          = least(v.views + 1, 1000000)
   where v.last_viewed_at < now() - interval '1 minute';
end; $$;
revoke all on function public.mark_personal_link_viewed(text, text, text) from public;
grant execute on function public.mark_personal_link_viewed(text, text, text) to anon, authenticated;

-- ── 4. The answer lands on that guest ────────────────────────────────────────
alter table public.rsvp_responses
  add column if not exists guest_id text;
do $$ begin
  alter table public.rsvp_responses
    add constraint ck_rsvp_guest_id_len check (guest_id is null or char_length(guest_id) between 1 and 64);
exception when duplicate_object then null;
end $$;
create index if not exists idx_rsvp_responses_guest
  on public.rsvp_responses (event_id, guest_id) where guest_id is not null;

-- The body of 20260930000000 with one addition: guest_token → guest_id.
drop function if exists public.submit_rsvp_by_token(text, text, text, text, int, text[], text, text);
create or replace function public.submit_rsvp_by_token(
  token_value   text,
  guest_name    text,
  phone         text,
  status        text,
  guests_count  int,
  companions    text[],
  shuttle_id    text,
  meal          text,
  guest_token   text default null
) returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  ev_id uuid;
  n     int;
  comp  jsonb;
  gid   text;
begin
  if token_value is null or char_length(token_value) < 8 then
    raise exception 'invalid token';
  end if;

  select e.id into ev_id
    from public.events e
   where e.rsvp_token = token_value
   limit 1;

  if ev_id is null then raise exception 'invalid token'; end if;

  if coalesce(trim(guest_name), '') = '' then
    raise exception 'name required';
  end if;

  -- From the server's own lookup, never from the client. Unknown → null, and
  -- the answer is an ordinary one.
  if guest_token is not null then
    select p.guest_id into gid
      from public.personal_link_guest('rsvp', token_value, guest_token) p
     where p.event_id = ev_id;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('rsvp:' || ev_id::text, 0));

  select count(*) into n from public.rsvp_responses where event_id = ev_id;
  if n >= 5000 then raise exception 'limit reached'; end if;

  perform public.guest_throttle('rsvp', ev_id, 30, 300);

  comp := (
    select coalesce(jsonb_agg(left(coalesce(elem, ''), 80) order by ord), '[]'::jsonb)
    from unnest(coalesce(companions, '{}'::text[])) with ordinality as a(elem, ord)
    where ord <= 49
  );

  insert into public.rsvp_responses
    (event_id, guest_name, phone, attending, guests_count, status, companions, shuttle_id, meal, guest_id)
  values (
    ev_id,
    left(trim(guest_name), 200),
    nullif(left(trim(coalesce(phone, '')), 40), ''),
    status = 'yes',
    greatest(0, least(50, coalesce(guests_count, 1))),
    case when status in ('yes', 'no', 'maybe') then status else 'yes' end,
    comp,
    nullif(left(trim(coalesce(shuttle_id, '')), 64), ''),
    case when status = 'no' then null
         else nullif(left(trim(coalesce(meal, '')), 40), '') end,
    left(gid, 64)
  );
end; $$;

revoke all on function public.submit_rsvp_by_token(text, text, text, text, int, text[], text, text, text) from public;
grant execute on function public.submit_rsvp_by_token(text, text, text, text, int, text[], text, text, text) to anon, authenticated;

-- ── 5. 102d again — pg_temp last on every SECURITY DEFINER search_path ──────
-- 20261001000000 set it once, after the fact. A definer function dropped and
-- recreated since then (submit_rsvp_by_token above) or created without it
-- (vendor_folder_has_room, 20261212000169) loses it. Same loop, same effect:
-- it only ever ADDS pg_temp last. Verified by qa/guestLinkSql.mjs §7.
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as fn
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef
       and not exists (
         select 1 from unnest(coalesce(p.proconfig, '{}')) c
          where c like 'search_path=%pg_temp%')
  loop
    execute format('alter function %s set search_path = public, pg_temp', r.fn);
  end loop;
end $$;
