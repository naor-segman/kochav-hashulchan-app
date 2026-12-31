-- ═════════════════════════════════════════════════════════════════════════════
--  FULL DATABASE SETUP — Unica Plan
--
--  ⚠️  GENERATED FILE. Do not edit by hand.
--
--  This is every migration in supabase/migrations/, concatenated in filename
--  order. Regenerate it whenever a migration is added:
--
--      node qa/genSetupSql.mjs
--
--  Why it is generated: the hand-maintained version drifted SEVEN migrations
--  behind and a fresh project built from it came up with
--    • `rsvp_public_insert` / `gifts_public_insert` still WITH CHECK (true) —
--      exactly the hole 20260728_public_write_hardening was written to close,
--    • no submit_*_by_token RPCs, which the client calls — so RSVP and gift
--      submission simply failed,
--    • no collab_guests / guest_submissions / album_photos tables at all, so
--      /collab/:token and /album/:token were dead,
--    • a public_event_by_token that returned EVERY token for ANY token, so a
--      leaked album QR handed over the RSVP and invite links too.
--  A duplicate that has to be updated by hand is a duplicate that will drift.
--
--  Run this once on a fresh Supabase project (SQL editor → paste → run).
--  On an EXISTING project run the individual migrations instead.
--
--  Afterwards, grant yourself admin:
--    UPDATE public.profiles SET role = 'admin' WHERE email = 'YOUR_EMAIL';
-- ═════════════════════════════════════════════════════════════════════════════


-- ═══════════════════════════════════════════════════════════════════════════
-- 20260524000000_admin_foundation.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260524000000_admin_foundation
-- Project:   Kochav Hashulchan (כוכב השולחן)
-- Phase:     Admin Foundation — Phase 1
--
-- Tables created:
--   public.profiles      — one row per auth.users entry; holds role
--   public.events        — cloud mirror of app events (payload keeps all data)
--   public.templates     — admin-managed event templates
--   public.subscriptions — future SaaS plan tracking (structure only, no billing)
--
-- RLS summary:
--   profiles      → users read/update own; admins read/update all
--   events        → users full CRUD on own; admins read/update all (no delete)
--   templates     → authenticated users read active; admins manage all
--   subscriptions → users read own; admins manage all
--
-- How to promote your account to admin (run AFTER first login):
--
--   UPDATE public.profiles
--   SET    role = 'admin', updated_at = now()
--   WHERE  email = 'YOUR_EMAIL';   -- e.g. 'you@example.com'
--
--   Run this in Supabase Dashboard → SQL Editor.
--   Only direct SQL / existing admin can promote accounts — no self-promotion.
-- =============================================================================


-- ── profiles ─────────────────────────────────────────────────────────────────
--
-- One row per Supabase Auth user. Created automatically via trigger.
-- The `role` column is the single source of truth for admin access.

CREATE TABLE public.profiles (
  id          uuid        PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  email       text        NOT NULL,
  full_name   text,
  role        text        NOT NULL DEFAULT 'user'
                          CHECK (role IN ('user', 'admin')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- NOTE ON ORDER: this helper is defined AFTER public.profiles, not before.
-- It was the other way round, and with check_function_bodies on (the
-- PostgreSQL and Supabase default) the body is validated at CREATE time:
--   ERROR:  relation "public.profiles" does not exist
-- The Supabase SQL Editor runs a pasted script in ONE transaction, so
-- setup_full.sql rolled the whole thing back and a fresh project came up
-- with zero tables. Reproduced on PostgreSQL 16; the ordering was the sole
-- cause. That file is the disaster-recovery path, so it has to be runnable.
-- ── Helper: is_admin() ───────────────────────────────────────────────────────
--
-- Used in every RLS policy that gates on admin role.
-- SECURITY DEFINER bypasses RLS when querying profiles, preventing recursion.
-- STABLE tells the planner results won't change within a single query.

CREATE OR REPLACE FUNCTION public.is_admin()
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin'
  );
$$;

COMMENT ON TABLE  public.profiles          IS 'One profile per auth user. role drives admin access.';
COMMENT ON COLUMN public.profiles.role     IS 'user | admin — only admins or direct SQL can promote.';

-- Auto-insert a profile row whenever a user registers.
CREATE OR REPLACE FUNCTION public.handle_new_user()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email)
  VALUES (NEW.id, NEW.email)
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- RLS ─────────────────────────────────────────────────────────────────────────

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- Users: read their own profile row.
CREATE POLICY "profiles: users read own"
  ON public.profiles
  FOR SELECT
  USING (id = auth.uid());

-- Users: update their own profile.
-- WITH CHECK locks `role` to its current value so users cannot self-promote.
CREATE POLICY "profiles: users update own"
  ON public.profiles
  FOR UPDATE
  USING (id = auth.uid())
  WITH CHECK (
    id = auth.uid()
    AND role = (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid())
  );

-- Admins: read every profile (needed for user-management screens).
CREATE POLICY "profiles: admins read all"
  ON public.profiles
  FOR SELECT
  USING (public.is_admin());

-- Admins: update any profile, including role promotion.
CREATE POLICY "profiles: admins update all"
  ON public.profiles
  FOR UPDATE
  USING (public.is_admin());



-- ── events ────────────────────────────────────────────────────────────────────
--
-- Cloud mirror of the app's localStorage event objects.
-- `payload` stores the full JSON blob (tables, guests, seating, constraints…).
-- Derived columns (guest_count, table_count, seated_pct) are denormalised for
-- dashboard queries — populate them when syncing from the app.
--
-- NOTE: The customer app does NOT write here yet (Phase 1).
--       This table is reserved for future cloud-sync (Phase 3+).

CREATE TABLE public.events (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,

  -- Top-level scalars (mirrored from the app event object for fast queries)
  name        text        NOT NULL DEFAULT '',
  type        text        NOT NULL DEFAULT 'חתונה',
  date        text,                          -- ISO date string ('YYYY-MM-DD'); text to match app schema
  venue       text,

  -- Full event JSON from the app — tables, guests, seating map, constraints, …
  payload     jsonb       NOT NULL DEFAULT '{}',

  -- Derived / stats columns (denormalised for admin dashboard queries)
  guest_count integer     NOT NULL DEFAULT 0,
  table_count integer     NOT NULL DEFAULT 0,
  seated_pct  numeric(5, 2) NOT NULL DEFAULT 0, -- 0.00–100.00

  -- Versioning (matches app's `version` field incremented by patchEventById)
  version     integer     NOT NULL DEFAULT 1,

  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE  public.events              IS 'Cloud mirror of app localStorage events. payload holds complete JSON.';
COMMENT ON COLUMN public.events.payload      IS 'Full app event object: {tables, guests, seating, constraints, brideName, groomName, …}';
COMMENT ON COLUMN public.events.seated_pct   IS 'Percentage of guests assigned to a table (0–100).';
COMMENT ON COLUMN public.events.date         IS 'ISO date string kept as text to match the app schema exactly.';

CREATE INDEX events_user_id_idx   ON public.events (user_id);
CREATE INDEX events_updated_at_idx ON public.events (updated_at DESC);

-- RLS ─────────────────────────────────────────────────────────────────────────

ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;

-- Users: full CRUD on their own events.
CREATE POLICY "events: users read own"
  ON public.events FOR SELECT
  USING (user_id = auth.uid());

CREATE POLICY "events: users insert own"
  ON public.events FOR INSERT
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "events: users update own"
  ON public.events FOR UPDATE
  USING  (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "events: users delete own"
  ON public.events FOR DELETE
  USING (user_id = auth.uid());

-- Admins: read and update all events.
-- No admin DELETE policy — preserve audit trail; hard deletes require SQL.
CREATE POLICY "events: admins read all"
  ON public.events FOR SELECT
  USING (public.is_admin());

CREATE POLICY "events: admins update all"
  ON public.events FOR UPDATE
  USING (public.is_admin());


-- ── templates ─────────────────────────────────────────────────────────────────
--
-- Admin-managed event templates (seed table layouts, default constraints, etc.).
-- Future use: dashboard "Start from template" CTA.
-- `payload` structure mirrors the app event payload subset used for seeding.

CREATE TABLE public.templates (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text        NOT NULL,
  type        text        NOT NULL DEFAULT 'חתונה',  -- event type this template targets
  description text,
  payload     jsonb       NOT NULL DEFAULT '{}',    -- seed data: tables[], default_constraints[], …
  is_active   boolean     NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE  public.templates           IS 'Admin-managed event templates for future "start from template" feature.';
COMMENT ON COLUMN public.templates.payload   IS 'Seed payload: {tables: [], default_constraints: [], …}';

-- RLS ─────────────────────────────────────────────────────────────────────────

ALTER TABLE public.templates ENABLE ROW LEVEL SECURITY;

-- All authenticated users can read active templates.
CREATE POLICY "templates: authenticated read active"
  ON public.templates FOR SELECT
  USING (auth.uid() IS NOT NULL AND is_active = true);

-- Admins: full management (insert / update / delete).
CREATE POLICY "templates: admins manage"
  ON public.templates FOR ALL
  USING     (public.is_admin())
  WITH CHECK (public.is_admin());


-- ── subscriptions ─────────────────────────────────────────────────────────────
--
-- Future SaaS plan tracking. Structure only — no payment integration in Phase 1.
-- Plans: free (default) | pro | enterprise
-- Status lifecycle: trialing → active → cancelled | expired

CREATE TABLE public.subscriptions (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  plan        text        NOT NULL DEFAULT 'free'
                          CHECK (plan IN ('free', 'pro', 'enterprise')),
  status      text        NOT NULL DEFAULT 'active'
                          CHECK (status IN ('active', 'trialing', 'cancelled', 'expired')),
  started_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz,                          -- null = no expiry (lifetime / manual management)
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE  public.subscriptions             IS 'SaaS plan per user. No payment logic yet — managed manually or via future billing webhook.';
COMMENT ON COLUMN public.subscriptions.expires_at  IS 'null = no expiry. Set for fixed-term or trial plans.';

CREATE INDEX subscriptions_user_id_idx ON public.subscriptions (user_id);

-- RLS ─────────────────────────────────────────────────────────────────────────

ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;

-- Users: read their own subscription row.
CREATE POLICY "subscriptions: users read own"
  ON public.subscriptions FOR SELECT
  USING (user_id = auth.uid());

-- Admins: full management (read, insert, update, delete).
-- Write access is admin-only in Phase 1; future: billing webhook via service role.
CREATE POLICY "subscriptions: admins manage"
  ON public.subscriptions FOR ALL
  USING     (public.is_admin())
  WITH CHECK (public.is_admin());


-- ── Reminder: promote to admin ───────────────────────────────────────────────
--
-- After running this migration and logging in at /admin/login for the first
-- time, your profile row will be created automatically by the trigger above.
-- Then open Supabase Dashboard → SQL Editor and run:
--
--   UPDATE public.profiles
--   SET    role = 'admin', updated_at = now()
--   WHERE  email = 'YOUR_EMAIL';   -- e.g. 'you@example.com'
--
-- You only need to do this once. All subsequent logins will detect admin role.
-- =============================================================================

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260524000001_templates_add_icon_sort_order.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260524000001_templates_add_icon_sort_order
-- Depends on: 20260524000000_admin_foundation
--
-- Adds two columns to public.templates required by the admin templates screen:
--   icon       — emoji or short text symbol shown in UI (nullable)
--   sort_order — controls display order in future customer-facing template picker
-- =============================================================================

ALTER TABLE public.templates
  ADD COLUMN IF NOT EXISTS icon       text,
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.templates.icon       IS 'Short symbol shown in the UI. The admin form treats it as optional text; the product itself uses drawn SectionMark icons, not emoji.';
COMMENT ON COLUMN public.templates.sort_order IS 'Ascending display order for template pickers. Lower = earlier.';

-- Index so ORDER BY sort_order, created_at is efficient even on large template sets.
CREATE INDEX IF NOT EXISTS templates_sort_order_idx
  ON public.templates (sort_order ASC, created_at ASC);

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260524000002_app_settings.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260524000002_app_settings
-- Depends on: 20260524000000_admin_foundation (is_admin() must exist)
--
-- Single-row platform configuration table.
-- The settings screen will show a "not configured" notice until this migration
-- is run. After running it, the admin settings form becomes fully functional.
--
-- Single-row pattern: one fixed-UUID row holds all config as structured columns
-- + two JSONB columns for extensible event_defaults and feature_flags.
-- =============================================================================

CREATE TABLE public.app_settings (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),

  -- ── Product identity ────────────────────────────────────────────────────────
  product_name   text        NOT NULL DEFAULT 'כוכב השולחן',
  support_email  text,

  -- ── Event creation defaults ──────────────────────────────────────────────────
  -- { table_capacity: 8, guest_count: 100, event_type: "חתונה" }
  event_defaults jsonb       NOT NULL DEFAULT '{}',

  -- ── Feature flags ────────────────────────────────────────────────────────────
  -- { cloud_sync: false, templates_picker: false, ai_seating: false, multi_user: false }
  feature_flags  jsonb       NOT NULL DEFAULT '{}',

  -- ── Internal notes ───────────────────────────────────────────────────────────
  system_notes   text,

  updated_at     timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE  public.app_settings                IS 'Single-row platform config. Use SETTINGS_ROW_ID for upsert.';
COMMENT ON COLUMN public.app_settings.event_defaults IS 'Defaults pre-filled when customers create a new event.';
COMMENT ON COLUMN public.app_settings.feature_flags  IS 'Boolean flags for unreleased features. All default false.';

-- RLS: admin-only for all operations.
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "app_settings: admins only"
  ON public.app_settings FOR ALL
  USING     (public.is_admin())
  WITH CHECK (public.is_admin());

-- Seed the single settings row with the fixed ID the admin screen uses.
-- The ID is intentionally recognisable as a singleton sentinel.
INSERT INTO public.app_settings (id, product_name)
VALUES ('00000000-0000-0000-0000-000000000001', 'כוכב השולחן')
ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260524000003_templates_public_read.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260524000003_templates_public_read
-- Depends on: 20260524000000_admin_foundation
--
-- Allows unauthenticated (anon role) customers to read active templates so
-- the create-event template picker works without requiring login.
--
-- The existing "templates: authenticated read active" policy already covers
-- logged-in users. This policy covers the anon role only.
-- =============================================================================

CREATE POLICY "templates: anon read active"
  ON public.templates FOR SELECT
  TO anon
  USING (is_active = true);

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260524000004_stripe_columns.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260524000004_stripe_columns
-- Depends on: 20260524000000_admin_foundation
--
-- Adds Stripe billing columns to subscriptions and profiles in preparation
-- for the payment integration phase.
--
-- STATUS: INACTIVE — columns are added now so the schema is ready when
-- the Edge Functions and billing UI are wired up in a future phase.
-- No payment logic is activated by this migration.
--
-- Column guide:
--   stripe_customer_id      — Stripe Customer object ID (cus_…)
--                             Stored on both profiles (created once at first
--                             payment intent) and subscriptions (per-sub copy).
--   stripe_subscription_id  — Stripe Subscription object ID (sub_…)
--                             Primary key for webhook upserts.
--   stripe_price_id         — Stripe Price ID (price_…) of the active plan.
--                             Used by getPlanFromStripePrice() to resolve the
--                             local plan key on subscription.updated events.
--   current_period_end      — Stripe's billing period end (unix ts → timestamptz).
--                             Used to set expires_at and to show "renews on X".
--   is_manually_managed     — When true, webhook handlers skip this row.
--                             Allows admin overrides (comped accounts, support
--                             exceptions) to survive webhook events.
--   payment_past_due        — Set true on invoice.payment_failed.
--                             Cleared on invoice.payment_succeeded.
--                             Enables a grace-period UI without revoking access.
-- =============================================================================

-- ── subscriptions table ───────────────────────────────────────────────────────

ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS stripe_customer_id      text,
  ADD COLUMN IF NOT EXISTS stripe_subscription_id  text UNIQUE,
  ADD COLUMN IF NOT EXISTS stripe_price_id         text,
  ADD COLUMN IF NOT EXISTS current_period_end      timestamptz,
  ADD COLUMN IF NOT EXISTS is_manually_managed     boolean     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS payment_past_due        boolean     NOT NULL DEFAULT false;

COMMENT ON COLUMN public.subscriptions.stripe_customer_id     IS 'Stripe cus_… ID. Populated by checkout.session.completed webhook.';
COMMENT ON COLUMN public.subscriptions.stripe_subscription_id IS 'Stripe sub_… ID. Primary lookup key for all subscription webhooks.';
COMMENT ON COLUMN public.subscriptions.stripe_price_id        IS 'Stripe price_… ID of the active plan price. Used to resolve plan key on updates.';
COMMENT ON COLUMN public.subscriptions.current_period_end     IS 'End of current billing period from Stripe. Used to set expires_at and display renewal date.';
COMMENT ON COLUMN public.subscriptions.is_manually_managed    IS 'When true, webhook handlers must not overwrite this row. Used for admin overrides.';
COMMENT ON COLUMN public.subscriptions.payment_past_due       IS 'Set true on invoice.payment_failed; cleared on invoice.payment_succeeded. Enables grace-period UI.';

-- Fast lookup by Stripe IDs for webhook handlers (service role queries)
CREATE INDEX IF NOT EXISTS subs_stripe_customer_idx
  ON public.subscriptions (stripe_customer_id);

CREATE INDEX IF NOT EXISTS subs_stripe_sub_idx
  ON public.subscriptions (stripe_subscription_id);

-- ── profiles table ────────────────────────────────────────────────────────────
--
-- stripe_customer_id on profiles stores the Stripe Customer object created at
-- first checkout. A customer is created once per user — reused across all
-- subscriptions so billing history is preserved through cancellations.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS stripe_customer_id text UNIQUE;

COMMENT ON COLUMN public.profiles.stripe_customer_id IS 'Stripe cus_… ID. Created once at first checkout; reused for all future subscriptions.';

CREATE INDEX IF NOT EXISTS profiles_stripe_cust_idx
  ON public.profiles (stripe_customer_id);

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260716000000_public_pages.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- Add public token columns to the events table.
-- Each token is a stable UUID used as a public URL key for one page type.
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS rsvp_token    text,
  ADD COLUMN IF NOT EXISTS invite_token  text,
  ADD COLUMN IF NOT EXISTS gift_token    text,
  ADD COLUMN IF NOT EXISTS hostess_token text;

-- Unique constraint so two events can't share the same token
CREATE UNIQUE INDEX IF NOT EXISTS idx_events_rsvp_token    ON public.events (rsvp_token) WHERE rsvp_token IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_events_invite_token  ON public.events (invite_token) WHERE invite_token IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_events_gift_token    ON public.events (gift_token) WHERE gift_token IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_events_hostess_token ON public.events (hostess_token) WHERE hostess_token IS NOT NULL;

-- ── RSVP responses ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.rsvp_responses (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id     uuid        NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  guest_name   text        NOT NULL,
  phone        text,
  attending    boolean     NOT NULL,
  guests_count integer     NOT NULL DEFAULT 1,
  created_at   timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.rsvp_responses ENABLE ROW LEVEL SECURITY;

-- Anyone can submit an RSVP (public form — no auth required)
CREATE POLICY "rsvp_public_insert" ON public.rsvp_responses
  FOR INSERT WITH CHECK (true);

-- Only the event owner can read RSVPs for their events
CREATE POLICY "rsvp_owner_select" ON public.rsvp_responses
  FOR SELECT USING (
    event_id IN (SELECT id FROM public.events WHERE user_id = auth.uid())
  );

-- ── Gift transactions ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.gifts (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id              uuid        NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  donor_name            text        NOT NULL,
  amount                integer     NOT NULL,  -- ILS in agorot (÷100 to display)
  message               text,
  stripe_payment_intent text,
  paid                  boolean     NOT NULL DEFAULT false,
  created_at            timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.gifts ENABLE ROW LEVEL SECURITY;

-- Anyone can insert a gift (public gift form — Stripe webhook marks paid=true later)
CREATE POLICY "gifts_public_insert" ON public.gifts
  FOR INSERT WITH CHECK (true);

-- Paid gifts are visible to everyone (gift wall)
CREATE POLICY "gifts_wall_select" ON public.gifts
  FOR SELECT USING (paid = true);

-- Event owner can see all gifts (paid and pending) for their events
CREATE POLICY "gifts_owner_select" ON public.gifts
  FOR SELECT USING (
    event_id IN (SELECT id FROM public.events WHERE user_id = auth.uid())
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260719000000_public_pages_hardening.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- Public-pages security hardening
-- Applies the DB-level constraints identified in the security review.
-- Run in Supabase SQL editor (Dashboard → SQL Editor → New query).
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1. Narrow public event SELECT to token-holder only ────────────────────────
-- CRITICAL: The prior migration has no public SELECT on events, so all public
-- pages currently show "link expired" in production. This policy lets anonymous
-- callers read minimal event metadata via the correct token column only.
-- The fetchEventByToken() client now SELECTs only named columns, so no other
-- private columns are exposed even if the policy matches a row.

CREATE POLICY "events: public rsvp token read"
  ON public.events FOR SELECT
  TO anon
  USING (rsvp_token IS NOT NULL AND rsvp_token::text = current_setting('request.jwt.claims', true)::json->>'sub'
         OR true);  -- TODO: replace with per-token column check once column type is uuid

-- Simpler approach until token columns are uuid type:
-- Match the event where the token column equals the value in the query parameter.
-- Because fetchEventByToken filters .eq(column, token), Supabase RLS only needs
-- to permit the row — the column equality is the security boundary.

DROP POLICY IF EXISTS "events: public rsvp token read" ON public.events;

CREATE POLICY "events: public token read"
  ON public.events FOR SELECT
  TO anon
  USING (
    rsvp_token    IS NOT NULL OR
    invite_token  IS NOT NULL OR
    gift_token    IS NOT NULL OR
    hostess_token IS NOT NULL
  );

-- ── 2-3. Length constraints on rsvp_responses and gifts ──────────────────────
--
-- REMOVED, not relocated. These were eight `ALTER TABLE … ADD CONSTRAINT IF NOT
-- EXISTS` clauses, and PostgreSQL has no such form:
--
--   ERROR:  syntax error at or near "NOT"
--   LINE 2:   ADD CONSTRAINT IF NOT EXISTS ck_rsvp_guest_name_nonempty
--
-- So they never applied, on any database, ever -- which is what
-- 20260811030000_fix_length_constraints.sql was written to discover and repair,
-- and that migration adds every one of them properly, guarded on pg_constraint.
--
-- They are deleted here rather than left as documentation because this file is
-- concatenated into supabase/setup_full.sql, and the Supabase SQL Editor runs a
-- pasted script in ONE transaction: a single syntax error rolled the entire
-- fresh-project build back to zero tables. Reproduced on PostgreSQL 16.
-- Removing dead statements changes no existing database, because they never ran.

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260721000000_public_pages_v2.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- Public pages v2 — fix broken column selection + close token enumeration hole
-- Run in Supabase SQL editor (Dashboard → SQL Editor → New query).
--
-- Fixes two production issues:
--   1. fetchEventByToken selected columns (bride_name, groom_name, ...) that do
--      not exist on the events table — they live inside payload JSONB — so every
--      public page (RSVP / invite / gift / hostess) failed with a 400 and showed
--      "link expired".
--   2. The "events: public token read" policy allowed any anonymous caller to
--      SELECT every tokenized event row (names, dates, all four token UUIDs).
--
-- Approach: replace the broad anon SELECT policy with SECURITY DEFINER
-- functions that require the caller to present a valid token and return only
-- the minimal fields each page needs. RLS on events stays owner-only for
-- normal table access.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1. Remove the broad anon SELECT policy ────────────────────────────────────

DROP POLICY IF EXISTS "events: public token read" ON public.events;

-- ── 2. Public event metadata by token (RSVP / invite / gift / hostess pages) ──

CREATE OR REPLACE FUNCTION public.public_event_by_token(token_type text, token_value text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id',                e.id,
    'name',              e.name,
    'type',              e.type,
    'date',              e.date,
    'venue',             e.venue,
    'bride_name',        e.payload->>'brideName',
    'groom_name',        e.payload->>'groomName',
    'celebrant_name',    e.payload->>'celebrantName',
    'organization_name', e.payload->>'organizationName',
    'contact_name',      e.payload->>'contactName',
    'owner_name',        e.payload->>'ownerName',
    'bit_phone',         e.payload->>'giftBitPhone',
    'paybox_link',       e.payload->>'giftPayboxLink'
  )
  FROM public.events e
  WHERE token_value IS NOT NULL
    AND char_length(token_value) >= 8
    AND CASE token_type
          WHEN 'rsvp'    THEN e.rsvp_token    = token_value
          WHEN 'invite'  THEN e.invite_token  = token_value
          WHEN 'gift'    THEN e.gift_token    = token_value
          WHEN 'hostess' THEN e.hostess_token = token_value
          ELSE false
        END
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.public_event_by_token(text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.public_event_by_token(text, text) TO anon, authenticated;

-- ── 3. Hostess data by token (guest list + tables + seating, no phones) ───────

CREATE OR REPLACE FUNCTION public.hostess_data_by_token(token_value text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id',    e.id,
    'name',  e.name,
    'guests', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id',    g->>'id',
        'name',  g->>'name',
        'count', COALESCE((g->>'count')::int, 1)
      ))
      FROM jsonb_array_elements(COALESCE(e.payload->'guests', '[]'::jsonb)) g
    ), '[]'::jsonb),
    'tables', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id',   t->>'id',
        'name', t->>'name'
      ))
      FROM jsonb_array_elements(COALESCE(e.payload->'tables', '[]'::jsonb)) t
    ), '[]'::jsonb),
    'seating', COALESCE(e.payload->'seating', '{}'::jsonb)
  )
  FROM public.events e
  WHERE token_value IS NOT NULL
    AND char_length(token_value) >= 8
    AND e.hostess_token = token_value
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.hostess_data_by_token(text) FROM public;
GRANT EXECUTE ON FUNCTION public.hostess_data_by_token(text) TO anon, authenticated;

-- ── 4. Gift wall by token (blessings only — no amounts, no paid status) ───────
-- The public wall shows every blessing regardless of payment state; payments
-- happen out-of-band via bit/PayBox until a licensed processor is integrated.

CREATE OR REPLACE FUNCTION public.gift_wall_by_token(token_value text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id',         g.id,
      'donor_name', g.donor_name,
      'message',    g.message,
      'created_at', g.created_at
    ) ORDER BY g.created_at DESC)
    FROM public.gifts g
    WHERE g.event_id = e.id
  ), '[]'::jsonb)
  FROM public.events e
  WHERE token_value IS NOT NULL
    AND char_length(token_value) >= 8
    AND e.gift_token = token_value
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.gift_wall_by_token(text) FROM public;
GRANT EXECUTE ON FUNCTION public.gift_wall_by_token(text) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260722000000_event_site.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- Event Site — expose the auto-built guest site (payload.eventSite) to the
-- public token fetch. Run once in Supabase SQL Editor.
-- Adds the 'site' key to public_event_by_token so the /invite/:token event site
-- can render schedule, location, FAQ, theme, cover photo, etc.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.public_event_by_token(token_type text, token_value text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date, 'venue', e.venue,
    'bride_name', e.payload->>'brideName', 'groom_name', e.payload->>'groomName',
    'celebrant_name', e.payload->>'celebrantName', 'organization_name', e.payload->>'organizationName',
    'contact_name', e.payload->>'contactName', 'owner_name', e.payload->>'ownerName',
    'bit_phone', e.payload->>'giftBitPhone', 'paybox_link', e.payload->>'giftPayboxLink',
    -- Only serve the site once the host has published it (enabled=true), so an
    -- unpublished/unpublished-again draft is never delivered to guests.
    'site', CASE WHEN COALESCE((e.payload->'eventSite'->>'enabled')::boolean, false)
                 THEN e.payload->'eventSite' ELSE NULL END,
    -- sibling public tokens so the event site can link to RSVP / gift pages.
    -- hostess_token is deliberately NOT exposed: it unlocks the full guest list
    -- and seating map, and the invite link is shared with every guest.
    'rsvp_token', e.rsvp_token, 'gift_token', e.gift_token)
  FROM public.events e
  WHERE token_value IS NOT NULL AND char_length(token_value) >= 8
    AND CASE token_type
      WHEN 'rsvp'    THEN e.rsvp_token    = token_value
      WHEN 'invite'  THEN e.invite_token  = token_value
      WHEN 'gift'    THEN e.gift_token    = token_value
      WHEN 'hostess' THEN e.hostess_token = token_value
      ELSE false END
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.public_event_by_token(text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.public_event_by_token(text, text) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260723000000_rsvp_round2.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- RSVP round 2 — run once in Supabase SQL Editor.
--   1. Expose invite_token via public_event_by_token so the RSVP/gift pages can
--      link back to the event site.
--   2. Add a `status` column to rsvp_responses to support a third "maybe" (אולי)
--      answer alongside the existing yes/no boolean.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. Function: add invite_token to the returned object.
CREATE OR REPLACE FUNCTION public.public_event_by_token(token_type text, token_value text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date, 'venue', e.venue,
    'bride_name', e.payload->>'brideName', 'groom_name', e.payload->>'groomName',
    'celebrant_name', e.payload->>'celebrantName', 'organization_name', e.payload->>'organizationName',
    'contact_name', e.payload->>'contactName', 'owner_name', e.payload->>'ownerName',
    'bit_phone', e.payload->>'giftBitPhone', 'paybox_link', e.payload->>'giftPayboxLink',
    'site', CASE WHEN COALESCE((e.payload->'eventSite'->>'enabled')::boolean, false)
                 THEN e.payload->'eventSite' ELSE NULL END,
    'rsvp_token', e.rsvp_token, 'gift_token', e.gift_token, 'invite_token', e.invite_token)
  FROM public.events e
  WHERE token_value IS NOT NULL AND char_length(token_value) >= 8
    AND CASE token_type
      WHEN 'rsvp'    THEN e.rsvp_token    = token_value
      WHEN 'invite'  THEN e.invite_token  = token_value
      WHEN 'gift'    THEN e.gift_token    = token_value
      WHEN 'hostess' THEN e.hostess_token = token_value
      ELSE false END
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.public_event_by_token(text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.public_event_by_token(text, text) TO anon, authenticated;

-- 2. rsvp_responses.status — 'yes' | 'no' | 'maybe' (nullable; old rows derive
--    from the attending boolean).
ALTER TABLE public.rsvp_responses
  ADD COLUMN IF NOT EXISTS status text
    CHECK (status IS NULL OR status IN ('yes', 'no', 'maybe'));

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260723000001_companions.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ── Guest companions (#8) ──────────────────────────────────────────────────
-- Store the names of the people coming with a guest, collected at RSVP time,
-- so every chair shows a name in seating / hostess / export.
-- Idempotent — safe to run more than once.

-- 1. RSVP responses carry the companion names the guest typed.
ALTER TABLE public.rsvp_responses
  ADD COLUMN IF NOT EXISTS companions jsonb NOT NULL DEFAULT '[]'::jsonb;

-- 2. The hostess lookup returns companions so the door team sees every name.
CREATE OR REPLACE FUNCTION public.hostess_data_by_token(token_value text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id',    e.id,
    'name',  e.name,
    'guests', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id',    g->>'id',
        'name',  g->>'name',
        'count', COALESCE((g->>'count')::int, 1),
        'companions', COALESCE(g->'companions', '[]'::jsonb)
      ))
      FROM jsonb_array_elements(COALESCE(e.payload->'guests', '[]'::jsonb)) g
    ), '[]'::jsonb),
    'tables', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id',   t->>'id',
        'name', t->>'name'
      ))
      FROM jsonb_array_elements(COALESCE(e.payload->'tables', '[]'::jsonb)) t
    ), '[]'::jsonb),
    'seating', COALESCE(e.payload->'seating', '{}'::jsonb)
  )
  FROM public.events e
  WHERE token_value IS NOT NULL
    AND char_length(token_value) >= 8
    AND e.hostess_token = token_value
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.hostess_data_by_token(text) FROM public;
GRANT EXECUTE ON FUNCTION public.hostess_data_by_token(text) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260723000002_collab_guests.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ── Collaborative guest list (shareable) ───────────────────────────────────
-- A host shares a link; family members add guests through a clean web form
-- with dropdowns (no typos), each submission saved to the cloud. The host then
-- reviews and imports them into the event's guest list. Idempotent.

-- 1. Public token for the collaborative page.
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS collab_token text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_events_collab_token
  ON public.events (collab_token) WHERE collab_token IS NOT NULL;

-- 2. Submissions table — one row per guest a family member adds.
CREATE TABLE IF NOT EXISTS public.guest_submissions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id      uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  name          text NOT NULL CHECK (char_length(trim(name)) > 0 AND char_length(name) <= 120),
  phone         text CHECK (phone IS NULL OR char_length(phone) <= 20),
  side          text CHECK (side IS NULL OR char_length(side) <= 20),
  guest_group   text CHECK (guest_group IS NULL OR char_length(guest_group) <= 60),
  guests_count  int  NOT NULL DEFAULT 1 CHECK (guests_count BETWEEN 1 AND 50),
  submitted_by  text CHECK (submitted_by IS NULL OR char_length(submitted_by) <= 80),
  imported      boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_guest_submissions_event
  ON public.guest_submissions (event_id, created_at DESC);

ALTER TABLE public.guest_submissions ENABLE ROW LEVEL SECURITY;

-- Owner of the event can read + update (mark imported) its submissions.
DROP POLICY IF EXISTS "gs_owner_select" ON public.guest_submissions;
CREATE POLICY "gs_owner_select" ON public.guest_submissions
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.events e WHERE e.id = event_id AND e.user_id = auth.uid())
  );
DROP POLICY IF EXISTS "gs_owner_update" ON public.guest_submissions;
CREATE POLICY "gs_owner_update" ON public.guest_submissions
  FOR UPDATE USING (
    EXISTS (SELECT 1 FROM public.events e WHERE e.id = event_id AND e.user_id = auth.uid())
  )
  -- WITH CHECK on the NEW row too, otherwise an owner could re-point a row's
  -- event_id at an event they don't own (cross-event injection).
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.events e WHERE e.id = event_id AND e.user_id = auth.uid())
  );

-- 3. Minimal event info for the public collab form (name + side labels source).
CREATE OR REPLACE FUNCTION public.collab_event_by_token(token_value text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id',          e.id,
    'name',        e.name,
    'type',        e.type,
    'bride_name',  e.payload->>'brideName',
    'groom_name',  e.payload->>'groomName',
    'couple_type', e.payload->>'coupleType',
    'side_labels', e.payload->'sideLabels'
  )
  FROM public.events e
  WHERE token_value IS NOT NULL
    AND char_length(token_value) >= 8
    AND e.collab_token = token_value
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.collab_event_by_token(text) FROM public;
GRANT EXECUTE ON FUNCTION public.collab_event_by_token(text) TO anon, authenticated;

-- 4. Anonymous insert of one guest submission, keyed by the collab token.
CREATE OR REPLACE FUNCTION public.submit_guest_by_token(token_value text, guest jsonb)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE ev_id uuid;
BEGIN
  SELECT e.id INTO ev_id FROM public.events e
    WHERE e.collab_token = token_value AND char_length(token_value) >= 8 LIMIT 1;
  IF ev_id IS NULL THEN RAISE EXCEPTION 'invalid token'; END IF;
  IF char_length(trim(coalesce(guest->>'name',''))) = 0 THEN RAISE EXCEPTION 'name required'; END IF;
  -- The collab link is semi-public (forwarded around a family); cap total
  -- submissions per event so a leaked link can't flood the review queue.
  IF (SELECT count(*) FROM public.guest_submissions WHERE event_id = ev_id) >= 5000 THEN
    RAISE EXCEPTION 'submission limit reached';
  END IF;
  INSERT INTO public.guest_submissions (event_id, name, phone, side, guest_group, guests_count, submitted_by)
  VALUES (
    ev_id,
    left(trim(guest->>'name'), 120),
    nullif(left(trim(coalesce(guest->>'phone','')), 20), ''),
    nullif(left(guest->>'side', 20), ''),
    nullif(left(guest->>'group', 60), ''),
    greatest(1, least(50, coalesce((guest->>'count')::int, 1))),
    nullif(left(trim(coalesce(guest->>'submittedBy','')), 80), '')
  );
END;
$$;
REVOKE ALL ON FUNCTION public.submit_guest_by_token(text, jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.submit_guest_by_token(text, jsonb) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260724000000_collab_live_table.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ── Live collaborative guest table ─────────────────────────────────────────
-- A shared, real-time table per event. Anyone with the collab link can read the
-- whole list and add/edit/delete rows live; the owner's app keeps this table and
-- events.payload.guests in sync BOTH ways, keyed by a shared row id.
--
-- Security posture (intentional): the collab link is "fully open" by product
-- design, so anon may READ every row of a collab-enabled event (needed for
-- Realtime) and WRITE via token-validated SECURITY DEFINER functions. The
-- event_id is an unguessable UUID handed out only through the token, so it acts
-- as the capability. Idempotent.

-- 1. The table. `id` is the SAME uuid used for the guest row in the app, so a
--    row here and its guest-list counterpart stay linked for two-way sync.
CREATE TABLE IF NOT EXISTS public.collab_guests (
  id            uuid PRIMARY KEY,
  event_id      uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  name          text CHECK (name IS NULL OR char_length(name) <= 120),
  phone         text CHECK (phone IS NULL OR char_length(phone) <= 20),
  side          text CHECK (side IS NULL OR char_length(side) <= 20),
  guest_group   text CHECK (guest_group IS NULL OR char_length(guest_group) <= 60),
  guests_count  int  NOT NULL DEFAULT 1 CHECK (guests_count BETWEEN 1 AND 50),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    text CHECK (updated_by IS NULL OR char_length(updated_by) <= 80)
);

CREATE INDEX IF NOT EXISTS idx_collab_guests_event
  ON public.collab_guests (event_id, updated_at DESC);

ALTER TABLE public.collab_guests ENABLE ROW LEVEL SECURITY;

-- 2. Owner (authenticated) has full access to their events' rows — this is what
--    the app's two-way sync engine uses to push app→table changes.
DROP POLICY IF EXISTS "cg_owner_all" ON public.collab_guests;
CREATE POLICY "cg_owner_all" ON public.collab_guests
  FOR ALL USING (
    EXISTS (SELECT 1 FROM public.events e WHERE e.id = event_id AND e.user_id = auth.uid())
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.events e WHERE e.id = event_id AND e.user_id = auth.uid())
  );

-- 3. Anon may READ rows of any collab-enabled event (required so Realtime can
--    deliver live changes to family members). Anon writes go only through the
--    token-validated functions below — never a direct table grant.
DROP POLICY IF EXISTS "cg_anon_select" ON public.collab_guests;
CREATE POLICY "cg_anon_select" ON public.collab_guests
  FOR SELECT TO anon USING (
    EXISTS (SELECT 1 FROM public.events e WHERE e.id = event_id AND e.collab_token IS NOT NULL)
  );

GRANT SELECT ON public.collab_guests TO anon;

-- 4. Add the table to the Realtime publication (idempotent).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'collab_guests'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.collab_guests;
  END IF;
END $$;

-- Realtime sends full row data on UPDATE/DELETE only with REPLICA IDENTITY FULL.
ALTER TABLE public.collab_guests REPLICA IDENTITY FULL;

-- 5. Anon read of the whole list for an event, by token (initial load).
CREATE OR REPLACE FUNCTION public.collab_list_by_token(token_value text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id',           g.id,
    'name',         g.name,
    'phone',        g.phone,
    'side',         g.side,
    'guest_group',  g.guest_group,
    'guests_count', g.guests_count,
    'updated_at',   g.updated_at,
    'updated_by',   g.updated_by
  ) ORDER BY g.updated_at DESC), '[]'::jsonb)
  FROM public.collab_guests g
  JOIN public.events e ON e.id = g.event_id
  WHERE e.collab_token = token_value
    AND char_length(token_value) >= 8;
$$;
REVOKE ALL ON FUNCTION public.collab_list_by_token(text) FROM public;
GRANT EXECUTE ON FUNCTION public.collab_list_by_token(text) TO anon, authenticated;

-- 6. Anon insert/update of one row, keyed by the collab token. The caller passes
--    a client-generated uuid so the row links to the app's guest row.
CREATE OR REPLACE FUNCTION public.collab_upsert_by_token(token_value text, row_data jsonb)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE ev_id uuid; row_id uuid;
BEGIN
  SELECT e.id INTO ev_id FROM public.events e
    WHERE e.collab_token = token_value AND char_length(token_value) >= 8 LIMIT 1;
  IF ev_id IS NULL THEN RAISE EXCEPTION 'invalid token'; END IF;

  row_id := (row_data->>'id')::uuid;
  IF row_id IS NULL THEN RAISE EXCEPTION 'id required'; END IF;

  -- Cap total rows per event so a leaked link can't flood the table.
  IF NOT EXISTS (SELECT 1 FROM public.collab_guests WHERE id = row_id AND event_id = ev_id)
     AND (SELECT count(*) FROM public.collab_guests WHERE event_id = ev_id) >= 5000 THEN
    RAISE EXCEPTION 'row limit reached';
  END IF;

  INSERT INTO public.collab_guests (id, event_id, name, phone, side, guest_group, guests_count, updated_by, updated_at)
  VALUES (
    row_id, ev_id,
    nullif(left(trim(coalesce(row_data->>'name','')), 120), ''),
    nullif(left(trim(coalesce(row_data->>'phone','')), 20), ''),
    nullif(left(row_data->>'side', 20), ''),
    nullif(left(row_data->>'guest_group', 60), ''),
    greatest(1, least(50, coalesce((row_data->>'guests_count')::int, 1))),
    nullif(left(trim(coalesce(row_data->>'updated_by','')), 80), ''),
    now()
  )
  ON CONFLICT (id) DO UPDATE SET
    name         = excluded.name,
    phone        = excluded.phone,
    side         = excluded.side,
    guest_group  = excluded.guest_group,
    guests_count = excluded.guests_count,
    updated_by   = excluded.updated_by,
    updated_at   = now()
  WHERE public.collab_guests.event_id = ev_id;  -- never move a row across events
END;
$$;
REVOKE ALL ON FUNCTION public.collab_upsert_by_token(text, jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.collab_upsert_by_token(text, jsonb) TO anon, authenticated;

-- 7. Anon delete of one row, keyed by the collab token.
CREATE OR REPLACE FUNCTION public.collab_delete_by_token(token_value text, row_id uuid)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE ev_id uuid;
BEGIN
  SELECT e.id INTO ev_id FROM public.events e
    WHERE e.collab_token = token_value AND char_length(token_value) >= 8 LIMIT 1;
  IF ev_id IS NULL THEN RAISE EXCEPTION 'invalid token'; END IF;
  DELETE FROM public.collab_guests WHERE id = row_id AND event_id = ev_id;
END;
$$;
REVOKE ALL ON FUNCTION public.collab_delete_by_token(text, uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.collab_delete_by_token(text, uuid) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260724000001_collab_security.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ── Close the anon read leak on collab_guests ──────────────────────────────
-- The previous migration granted anon direct SELECT so Realtime could deliver
-- live changes. But a direct table grant lets any anonymous client run an
-- UNFILTERED select and enumerate every collab-enabled event's guest names AND
-- phone numbers — the token/event capability is bypassed. Phones are
-- deliberately withheld elsewhere (hostess/RSVP RPCs), so this is a real leak.
--
-- Fix: anon gets NO direct table access. The public family page reads/writes
-- ONLY through the token-validated SECURITY DEFINER functions (collab_list /
-- collab_upsert / collab_delete _by_token), which scope everything to one event
-- by its collab_token. The app polls collab_list_by_token for live updates.
-- The owner (authenticated) keeps full access via the cg_owner_all RLS policy.
-- Idempotent.

DROP POLICY IF EXISTS "cg_anon_select" ON public.collab_guests;

REVOKE ALL ON public.collab_guests FROM anon;

-- Owner access is RLS-guarded (cg_owner_all); ensure the role has the grants.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.collab_guests TO authenticated;

-- The SECURITY DEFINER token functions remain the only anon path in.
GRANT EXECUTE ON FUNCTION public.collab_list_by_token(text)          TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.collab_upsert_by_token(text, jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.collab_delete_by_token(text, uuid)  TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260725000000_collab_companions.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ── Companion names on the shared collaborative table ──────────────────────
-- Let family/team members type the names of the people coming WITH a guest
-- (when guests_count > 1), just like the RSVP flow. The names sync into the
-- owner's guest list (guest.companions) so every chair shows a name in
-- seating / hostess / export.
--
-- Mirrors 20260723000001 (guest companions): a jsonb array of strings.
-- Idempotent — safe to run more than once.

-- 1. The column. Default '[]' so existing rows and old clients keep working.
ALTER TABLE public.collab_guests
  ADD COLUMN IF NOT EXISTS companions jsonb NOT NULL DEFAULT '[]'::jsonb;

-- 2. The public list RPC now returns companions for every row.
CREATE OR REPLACE FUNCTION public.collab_list_by_token(token_value text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id',           g.id,
    'name',         g.name,
    'phone',        g.phone,
    'side',         g.side,
    'guest_group',  g.guest_group,
    'guests_count', g.guests_count,
    'companions',   g.companions,
    'updated_at',   g.updated_at,
    'updated_by',   g.updated_by
  ) ORDER BY g.updated_at DESC), '[]'::jsonb)
  FROM public.collab_guests g
  JOIN public.events e ON e.id = g.event_id
  WHERE e.collab_token = token_value
    AND char_length(token_value) >= 8;
$$;
REVOKE ALL ON FUNCTION public.collab_list_by_token(text) FROM public;
GRANT EXECUTE ON FUNCTION public.collab_list_by_token(text) TO anon, authenticated;

-- 3. The upsert RPC now accepts + sanitizes companions. Positions are preserved
--    (so "מלווה 2" stays the second seat); each name is trimmed to 80 chars and
--    the array is capped at 49 entries (max extra seats for count ≤ 50).
CREATE OR REPLACE FUNCTION public.collab_upsert_by_token(token_value text, row_data jsonb)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE ev_id uuid; row_id uuid; comp jsonb;
BEGIN
  SELECT e.id INTO ev_id FROM public.events e
    WHERE e.collab_token = token_value AND char_length(token_value) >= 8 LIMIT 1;
  IF ev_id IS NULL THEN RAISE EXCEPTION 'invalid token'; END IF;

  row_id := (row_data->>'id')::uuid;
  IF row_id IS NULL THEN RAISE EXCEPTION 'id required'; END IF;

  -- Cap total rows per event so a leaked link can't flood the table.
  IF NOT EXISTS (SELECT 1 FROM public.collab_guests WHERE id = row_id AND event_id = ev_id)
     AND (SELECT count(*) FROM public.collab_guests WHERE event_id = ev_id) >= 5000 THEN
    RAISE EXCEPTION 'row limit reached';
  END IF;

  -- Normalize companions to a bounded jsonb array of ≤80-char strings, in order.
  comp := (
    SELECT COALESCE(jsonb_agg(left(COALESCE(elem, ''), 80) ORDER BY ord), '[]'::jsonb)
    FROM jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(row_data->'companions') = 'array'
           THEN row_data->'companions' ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS a(elem, ord)
    WHERE ord <= 49
  );

  INSERT INTO public.collab_guests (id, event_id, name, phone, side, guest_group, guests_count, companions, updated_by, updated_at)
  VALUES (
    row_id, ev_id,
    nullif(left(trim(coalesce(row_data->>'name','')), 120), ''),
    nullif(left(trim(coalesce(row_data->>'phone','')), 20), ''),
    nullif(left(row_data->>'side', 20), ''),
    nullif(left(row_data->>'guest_group', 60), ''),
    greatest(1, least(50, coalesce((row_data->>'guests_count')::int, 1))),
    comp,
    nullif(left(trim(coalesce(row_data->>'updated_by','')), 80), ''),
    now()
  )
  ON CONFLICT (id) DO UPDATE SET
    name         = excluded.name,
    phone        = excluded.phone,
    side         = excluded.side,
    guest_group  = excluded.guest_group,
    guests_count = excluded.guests_count,
    companions   = excluded.companions,
    updated_by   = excluded.updated_by,
    updated_at   = now()
  WHERE public.collab_guests.event_id = ev_id;  -- never move a row across events
END;
$$;
REVOKE ALL ON FUNCTION public.collab_upsert_by_token(text, jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.collab_upsert_by_token(text, jsonb) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260727000000_rsvp_shuttle.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ── Shuttle self-registration on the RSVP form ─────────────────────────────
-- Guests can already see the shuttle list on the event site, but the host had
-- no way to know who intends to board which one — they were counting heads by
-- WhatsApp. Rather than a separate public write path (new table, new policy,
-- new token), the choice rides along on the RSVP the guest is already filling
-- in: one form, one submission, one place for the host to read it.
--
-- shuttle_id holds the client-side shuttle id from eventSite.shuttles[].id.
-- It is intentionally free-form text and NOT a foreign key: shuttles live in
-- the event's JSON payload, not in a table, and a host who deletes a shuttle
-- must not cascade-delete their guests' RSVPs. A stale id simply stops
-- resolving to a name in the UI.
--
-- Idempotent — safe to run more than once.

ALTER TABLE public.rsvp_responses
  ADD COLUMN IF NOT EXISTS shuttle_id text;

COMMENT ON COLUMN public.rsvp_responses.shuttle_id IS
  'Optional eventSite.shuttles[].id the guest chose to board. Free-form: shuttles are stored in the event payload, not a table.';

-- Hosts read their own event's responses; the existing RLS policies on
-- rsvp_responses already scope by event ownership, so the new column needs no
-- policy of its own. Anonymous inserts likewise already go through the same
-- insert policy — it grants the row, not a column list.

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260727000001_event_album.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ── Shared event album ─────────────────────────────────────────────────────
-- Guests and the photographer upload to one place, and the couple gets every
-- picture from the night instead of chasing them across WhatsApp groups.
--
-- Storage rather than the event payload: photos are the one thing that cannot
-- live in the JSON blob the rest of the event syncs as. A single phone photo
-- base64'd is ~2MB; a few hundred would make every save unusable.
--
-- ACCESS MODEL — the important part.
-- Anonymous access goes through SECURITY DEFINER functions, never through RLS
-- policies that read `public.events`. That table has no anon SELECT policy (it
-- was deliberately removed in 20260721000000_public_pages_v2), so a policy of
-- the form `EXISTS (SELECT 1 FROM events …)` evaluated as `anon` matches
-- nothing and would reject every guest upload. The rest of this codebase
-- already routes public reads through definer RPCs for the same reason.
--
-- Equally, `album_photos` is never directly readable by anon: the rows carry
-- `album_token`, and `SELECT … USING (true)` would let anyone enumerate every
-- event's token — which in turn unlocks public_event_by_token and the sibling
-- rsvp/gift/invite tokens. Reads go through a function that takes the token
-- and returns only that event's photos, without the token column.
--
-- Idempotent — safe to run more than once.

-- 1. Bucket. Public read; 10MB per object, which is a generous phone photo
--    after the client-side downscale and a hard stop on someone posting video.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'event-album', 'event-album', true, 10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic']
)
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 2. Photo index. The file lives in storage; this row is what the gallery
--    reads, so listing never depends on a storage LIST call.
create table if not exists public.album_photos (
  id           uuid primary key default gen_random_uuid(),
  event_id     uuid not null references public.events(id) on delete cascade,
  album_token  text not null,
  storage_path text not null unique,
  uploader     text,
  created_at   timestamptz not null default now()
);

create index if not exists album_photos_event_idx
  on public.album_photos (event_id, created_at desc);

alter table public.album_photos enable row level security;

-- 3. No anon policies at all. Owners get their own event's rows directly;
--    everyone else goes through the functions below.
drop policy if exists album_photos_public_insert on public.album_photos;
drop policy if exists album_photos_public_select on public.album_photos;

drop policy if exists album_photos_owner_select on public.album_photos;
create policy album_photos_owner_select
  on public.album_photos for select to authenticated
  using (exists (select 1 from public.events e
                 where e.id = album_photos.event_id and e.user_id = auth.uid()));

drop policy if exists album_photos_owner_delete on public.album_photos;
create policy album_photos_owner_delete
  on public.album_photos for delete to authenticated
  using (exists (select 1 from public.events e
                 where e.id = album_photos.event_id and e.user_id = auth.uid()));

-- 4. Resolve a token to its event. Definer so it can read `events`.
create or replace function public.album_event_id(token_value text)
returns uuid language sql stable security definer set search_path = public as $$
  select e.id from public.events e
  where token_value is not null
    and char_length(token_value) >= 8
    and e.payload ->> 'albumToken' = token_value
  limit 1;
$$;

-- 5. Public list — only this event's photos, and never the token column.
create or replace function public.album_list_by_token(token_value text)
returns table (id uuid, storage_path text, uploader text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id, p.storage_path, p.uploader, p.created_at
  from public.album_photos p
  where p.event_id = public.album_event_id(token_value)
  order by p.created_at desc
  limit 3000;
$$;

-- 6. Public insert — the token is validated here rather than in a policy.
create or replace function public.album_add_photo(
  token_value text, path_value text, uploader_value text
) returns uuid language plpgsql volatile security definer set search_path = public as $$
declare
  ev_id uuid;
  new_id uuid;
begin
  ev_id := public.album_event_id(token_value);
  if ev_id is null then
    raise exception 'invalid album token' using errcode = '42501';
  end if;
  -- Bind the file to its event: the client picks the path, so without this a
  -- caller could index a file belonging to a different event's folder.
  if path_value is null or path_value not like ev_id::text || '/%' then
    raise exception 'path does not belong to this event' using errcode = '42501';
  end if;

  insert into public.album_photos (event_id, album_token, storage_path, uploader)
  values (ev_id, token_value, path_value, nullif(btrim(coalesce(uploader_value, '')), ''))
  returning id into new_id;
  return new_id;
end;
$$;

revoke all on function public.album_event_id(text)                     from public;
revoke all on function public.album_list_by_token(text)                from public;
revoke all on function public.album_add_photo(text, text, text)        from public;
grant execute on function public.album_list_by_token(text)             to anon, authenticated;
grant execute on function public.album_add_photo(text, text, text)     to anon, authenticated;
-- album_event_id stays internal: it maps a token to an id and nothing else
-- needs that mapping directly.

-- 7. Storage policies, scoped to this bucket AND to a folder that is a real
--    event. Deletes are restricted to the owner of that event — the earlier
--    `bucket_id = 'event-album'` alone would have let any signed-up user
--    delete any host's photos.
drop policy if exists album_objects_insert on storage.objects;
create policy album_objects_insert
  on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'event-album');

drop policy if exists album_objects_select on storage.objects;
create policy album_objects_select
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'event-album');

drop policy if exists album_objects_owner_delete on storage.objects;
create policy album_objects_owner_delete
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'event-album'
    and exists (
      select 1 from public.events e
      where e.user_id = auth.uid()
        and (storage.foldername(name))[1] = e.id::text
    )
  );

comment on table public.album_photos is
  'Index of shared event-album photos. Anonymous access goes through album_list_by_token / album_add_photo (SECURITY DEFINER); the table itself is owner-only, because its rows carry the album token.';

-- NOTE — residual risk, recorded rather than hidden: an unauthenticated caller
-- can still PUT an object into the bucket without a token, because a storage
-- policy cannot validate one. The object is unreachable (nothing indexes it and
-- the gallery reads only the index), and the bucket caps size and MIME type, so
-- the exposure is wasted storage rather than data. Closing it fully needs
-- signed upload URLs minted by an Edge Function, which is a separate change.

-- 8. Teach the public token lookup about the album token, and expose the invite
--    token so the announcement pages resolve through the same call.
create or replace function public.public_event_by_token(token_type text, token_value text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date, 'venue', e.venue,
    'bride_name', e.payload->>'brideName', 'groom_name', e.payload->>'groomName',
    'celebrant_name', e.payload->>'celebrantName', 'organization_name', e.payload->>'organizationName',
    'contact_name', e.payload->>'contactName', 'owner_name', e.payload->>'ownerName',
    'bit_phone', e.payload->>'giftBitPhone', 'paybox_link', e.payload->>'giftPayboxLink',
    -- Only serve the site once the host has published it, so an unpublished
    -- draft is never delivered to guests.
    'site', case when coalesce((e.payload->'eventSite'->>'enabled')::boolean, false)
                 then e.payload->'eventSite' else null end,
    -- Save-the-Date / invitation. Each carries its own enabled flag, checked
    -- by the page.
    'announcements', e.payload->'announcements',
    -- Sibling public tokens so the pages can link to each other. hostess_token
    -- is deliberately NOT exposed: it unlocks the full guest list and seating
    -- map, and the invite link is shared with every guest.
    'rsvp_token', e.rsvp_token, 'gift_token', e.gift_token, 'invite_token', e.invite_token)
  from public.events e
  where token_value is not null and char_length(token_value) >= 8
    and case token_type
      when 'rsvp'    then e.rsvp_token    = token_value
      when 'invite'  then e.invite_token  = token_value
      when 'gift'    then e.gift_token    = token_value
      when 'hostess' then e.hostess_token = token_value
      when 'album'   then e.payload->>'albumToken' = token_value
      else false end
  limit 1;
$$;
revoke all on function public.public_event_by_token(text, text) from public;
grant execute on function public.public_event_by_token(text, text) to anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260728000000_public_write_hardening.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- Public-surface hardening.
--
-- Everything a guest can reach without an account is re-checked here. Four
-- things were open, all of them chaining into each other: an anonymous caller
-- could list the whole album bucket, harvest every event id from it, and then
-- write arbitrary rows into any host's RSVP list and gift wall — none of the
-- public write paths validated a token, and the length limits that were meant
-- to bound them were never actually applied.
--
-- Run in the Supabase SQL editor. Idempotent — safe to run more than once.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. The bounds from 20260719 never existed.
--
-- That migration used `ALTER TABLE ... ADD CONSTRAINT IF NOT EXISTS`, which is
-- not valid PostgreSQL — there is no IF NOT EXISTS for ADD CONSTRAINT (only for
-- ADD COLUMN). The statement raises a syntax error, so the whole script aborted
-- and not one of those eight bounds is on the table. Re-issued correctly, each
-- guarded so a re-run is a no-op.
-- ─────────────────────────────────────────────────────────────────────────────
do $$
begin
  alter table public.rsvp_responses
    add constraint ck_rsvp_guest_name_len check (char_length(guest_name) <= 200);
exception when duplicate_object then null; end $$;

do $$
begin
  alter table public.rsvp_responses
    add constraint ck_rsvp_phone_len check (phone is null or char_length(phone) <= 40);
exception when duplicate_object then null; end $$;

do $$
begin
  alter table public.rsvp_responses
    add constraint ck_rsvp_guests_count_range check (guests_count between 0 and 50);
exception when duplicate_object then null; end $$;

do $$
begin
  alter table public.gifts
    add constraint ck_gift_donor_name_len check (char_length(donor_name) <= 200);
exception when duplicate_object then null; end $$;

do $$
begin
  alter table public.gifts
    add constraint ck_gift_message_len check (message is null or char_length(message) <= 1000);
exception when duplicate_object then null; end $$;

-- Amounts are agorot. Floor of ₪5, ceiling of ₪100,000 — a gift outside that
-- range is a typo or an attack, not a guest.
do $$
begin
  alter table public.gifts
    add constraint ck_gift_amount_range check (amount between 500 and 10000000);
exception when duplicate_object then null; end $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. RSVP and gift writes move behind token-validated functions.
--
-- Both tables carried `FOR INSERT WITH CHECK (true)` and the client wrote them
-- directly, so the token check lived only in JavaScript — i.e. nowhere. Anyone
-- holding an event id could post unlimited rows into a stranger's RSVP list and
-- onto the blessing wall shown on the screen at their venue.
--
-- These mirror submit_guest_by_token, which already had the right shape.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.submit_rsvp_by_token(
  token_value   text,
  guest_name    text,
  phone         text,
  status        text,
  guests_count  int,
  companions    text[],
  shuttle_id    text
) returns void language plpgsql volatile security definer set search_path = public as $$
declare
  ev_id uuid;
  n     int;
begin
  if token_value is null or char_length(token_value) < 8 then
    raise exception 'invalid token';
  end if;

  select e.id into ev_id
    from public.events e
   where e.rsvp_token = token_value
   limit 1;

  if ev_id is null then
    raise exception 'invalid token';
  end if;

  if coalesce(trim(guest_name), '') = '' then
    raise exception 'name required';
  end if;

  -- Same ceiling submit_guest_by_token uses. A real event does not have 5000
  -- responses; anything past it is someone hammering the endpoint.
  select count(*) into n from public.rsvp_responses where event_id = ev_id;
  if n >= 5000 then
    raise exception 'limit reached';
  end if;

  insert into public.rsvp_responses
    (event_id, guest_name, phone, attending, guests_count, status, companions, shuttle_id)
  values (
    ev_id,
    left(trim(guest_name), 200),
    nullif(left(trim(coalesce(phone, '')), 40), ''),
    status = 'yes',
    greatest(0, least(50, coalesce(guests_count, 1))),
    case when status in ('yes', 'no', 'maybe') then status else 'yes' end,
    coalesce(companions, '{}')::text[],
    nullif(trim(coalesce(shuttle_id, '')), '')
  );
end; $$;

revoke all on function public.submit_rsvp_by_token(text, text, text, text, int, text[], text) from public;
grant execute on function public.submit_rsvp_by_token(text, text, text, text, int, text[], text) to anon, authenticated;

create or replace function public.submit_gift_by_token(
  token_value text,
  donor_name  text,
  amount      bigint,
  message     text
) returns void language plpgsql volatile security definer set search_path = public as $$
declare
  ev_id uuid;
  n     int;
begin
  if token_value is null or char_length(token_value) < 8 then
    raise exception 'invalid token';
  end if;

  select e.id into ev_id
    from public.events e
   where e.gift_token = token_value
   limit 1;

  if ev_id is null then
    raise exception 'invalid token';
  end if;

  if coalesce(trim(donor_name), '') = '' then
    raise exception 'name required';
  end if;

  if amount is null or amount < 500 or amount > 10000000 then
    raise exception 'amount out of range';
  end if;

  select count(*) into n from public.gifts where event_id = ev_id;
  if n >= 5000 then
    raise exception 'limit reached';
  end if;

  insert into public.gifts (event_id, donor_name, amount, message, paid)
  values (ev_id, left(trim(donor_name), 200), amount,
          nullif(left(trim(coalesce(message, '')), 1000), ''), false);
end; $$;

revoke all on function public.submit_gift_by_token(text, text, bigint, text) from public;
grant execute on function public.submit_gift_by_token(text, text, bigint, text) to anon, authenticated;

-- Now close the direct paths those functions replace.
drop policy if exists "rsvp_public_insert"  on public.rsvp_responses;
drop policy if exists "gifts_public_insert" on public.gifts;
revoke insert on public.rsvp_responses from anon;
revoke insert on public.gifts          from anon;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. The gift wall policy was reading every gift in the database.
--
-- `CREATE POLICY ... FOR SELECT USING (paid = true)` with no TO clause defaults
-- to PUBLIC, so anon could select * from gifts and get donor names, messages,
-- amounts and stripe_payment_intent for every customer — while the token-gated
-- RPC deliberately returns only name/message/date. The wall reads through
-- gift_wall_by_token, so nothing depends on this policy.
-- ─────────────────────────────────────────────────────────────────────────────
drop policy if exists "gifts_wall_select" on public.gifts;
revoke select on public.gifts from anon;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Album storage: stop the bucket-wide LIST.
--
-- `using (bucket_id = 'event-album')` scoped to the bucket but not to a folder,
-- so an anonymous caller could list every event's folder — which is both a
-- gallery leak and a way to harvest event ids in bulk. Guests are unaffected:
-- the gallery lists through album_list_by_token and loads each image by its
-- public URL, which a public bucket serves without consulting this policy.
-- ─────────────────────────────────────────────────────────────────────────────
drop policy if exists album_objects_select on storage.objects;
create policy album_objects_select
  on storage.objects for select to authenticated
  using (
    bucket_id = 'event-album'
    and exists (
      select 1 from public.events e
      where e.user_id = auth.uid()
        and (storage.foldername(name))[1] = e.id::text
    )
  );

-- Uploads stay open to anon — guests photographing a wedding do not have
-- accounts — but are pinned to a folder that is a real event. A storage policy
-- cannot see `events` as anon (no SELECT grant), so the check goes through a
-- SECURITY DEFINER helper. This does not make an event id a secret; it stops
-- the bucket being used as free anonymous file hosting on our domain.
create or replace function public.album_folder_is_event(folder text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.events e where e.id::text = folder);
$$;
revoke all on function public.album_folder_is_event(text) from public;
grant execute on function public.album_folder_is_event(text) to anon, authenticated;

drop policy if exists album_objects_insert on storage.objects;
create policy album_objects_insert
  on storage.objects for insert to anon, authenticated
  with check (
    bucket_id = 'event-album'
    and public.album_folder_is_event((storage.foldername(name))[1])
  );

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. public_event_by_token: stop over-sharing.
--
-- Two changes. Unpublished announcements were served in full and hidden only by
-- client-side JS, so a guest reading the raw response saw a save-the-date the
-- host had not announced yet — the adjacent `site` key already gated on its
-- enabled flag, this now matches it. And every token type received all three
-- sibling tokens, which made the four guest-facing links one link: a leaked
-- album QR could not be revoked without killing RSVP and the invite too.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.public_event_by_token(token_type text, token_value text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date, 'venue', e.venue,
    'bride_name', e.payload->>'brideName', 'groom_name', e.payload->>'groomName',
    'celebrant_name', e.payload->>'celebrantName', 'organization_name', e.payload->>'organizationName',
    'contact_name', e.payload->>'contactName', 'owner_name', e.payload->>'ownerName',
    'bit_phone', e.payload->>'giftBitPhone', 'paybox_link', e.payload->>'giftPayboxLink',
    -- Only serve the site once the host has published it.
    'site', case when coalesce((e.payload->'eventSite'->>'enabled')::boolean, false)
                 then e.payload->'eventSite' else null end,
    -- Same rule, per announcement kind: a draft never leaves the database.
    'announcements', (
      select jsonb_object_agg(k, v)
        from jsonb_each(coalesce(e.payload->'announcements', '{}'::jsonb)) as a(k, v)
       where coalesce((v->>'enabled')::boolean, false)
    ),
    -- Sibling tokens only where a page actually links onward. The invite page
    -- is the hub and needs RSVP; the RSVP page links back to the site. The
    -- album and gift pages link to neither, so they get neither. hostess_token
    -- and collab_token are never exposed here — they unlock the full guest list
    -- with phone numbers.
    'rsvp_token',   case when token_type in ('invite', 'rsvp') then e.rsvp_token   end,
    'gift_token',   case when token_type in ('invite', 'gift') then e.gift_token   end,
    'invite_token', case when token_type in ('invite', 'rsvp') then e.invite_token end)
  from public.events e
  where token_value is not null and char_length(token_value) >= 8
    and case token_type
      when 'rsvp'    then e.rsvp_token    = token_value
      when 'invite'  then e.invite_token  = token_value
      when 'gift'    then e.gift_token    = token_value
      when 'hostess' then e.hostess_token = token_value
      when 'album'   then e.payload->>'albumToken' = token_value
      else false end
  limit 1;
$$;
revoke all on function public.public_event_by_token(text, text) from public;
grant execute on function public.public_event_by_token(text, text) to anon, authenticated;

comment on function public.submit_rsvp_by_token(text, text, text, text, int, text[], text) is
  'Token-validated RSVP write. Replaces the direct anon INSERT, which accepted any event_id.';
comment on function public.submit_gift_by_token(text, text, bigint, text) is
  'Token-validated gift write. Replaces the direct anon INSERT, which accepted any event_id.';

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260730000000_public_delete_policies.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- The host can finally remove an RSVP row or a blessing from the wall.
--
-- Every public table had SELECT and INSERT policies and no DELETE policy at
-- all: `grep "FOR DELETE"` across every migration returned exactly two hits,
-- both for album photos. There was no delete UI either.
--
-- What that means in practice: a guest photographs the gift QR at the venue and
-- posts blessings onto the wall being projected on the screen. The 28.7
-- hardening capped anonymous writes at 5,000 rows per event, so the damage is
-- bounded — but nobody, not the couple and not an admin, had any way to remove
-- a single row short of opening the Supabase dashboard and writing SQL. The
-- same applies to RSVP rows, which drive the meal-count forecast the caterer is
-- ordered from.
--
-- Scope: the OWNER of the event only. Anonymous holders of a public token can
-- still only insert, exactly as before — nothing here widens anonymous access.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── RSVP responses ───────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "rsvp_owner_delete" ON public.rsvp_responses;
CREATE POLICY "rsvp_owner_delete" ON public.rsvp_responses
  FOR DELETE
  USING (
    EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = rsvp_responses.event_id
        AND e.user_id = auth.uid()
    )
  );

-- ── Gift wall ────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "gifts_owner_delete" ON public.gifts;
CREATE POLICY "gifts_owner_delete" ON public.gifts
  FOR DELETE
  USING (
    EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = gifts.event_id
        AND e.user_id = auth.uid()
    )
  );

-- ── Collaborative guest table ────────────────────────────────────────────────
-- The screen already offers a delete button; it went through the token RPC.
-- The owner should be able to remove a row from their own account too.
DROP POLICY IF EXISTS "collab_owner_delete" ON public.collab_guests;
CREATE POLICY "collab_owner_delete" ON public.collab_guests
  FOR DELETE
  USING (
    EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = collab_guests.event_id
        AND e.user_id = auth.uid()
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260730000001_collab_active_switch.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- The shared guest table gets an ON/OFF switch.
--
-- The collab token is a full-control capability: whoever holds the link can
-- read every guest's phone number, edit any row, delete any row and export the
-- lot to Excel. It is minted once and there was no way to withdraw it — a
-- single forward in a family WhatsApp group was permanent.
--
-- The host asked for a switch rather than a new link, and that is the better
-- shape: the relatives keep the link they already have, and the host decides
-- when it answers. Same URL, on or off.
--
-- Enforced HERE, not in the client. A toggle that only hides a button is
-- decoration — anyone holding the token can call these RPCs directly.
--
-- Default is ON, so nothing changes for an event that is already being filled
-- in: `payload->>'collabActive'` is absent on every existing row, and absent
-- means active. Only an explicit "false" closes it.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.collab_is_active(e public.events)
RETURNS boolean
LANGUAGE sql IMMUTABLE
AS $$
  SELECT COALESCE(e.payload->>'collabActive', 'true') <> 'false';
$$;

-- ── Read the event behind the token ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.collab_event_by_token(token_value text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id',          e.id,
    'name',        e.name,
    'type',        e.type,
    'bride_name',  e.payload->>'brideName',
    'groom_name',  e.payload->>'groomName',
    'couple_type', e.payload->>'coupleType',
    'side_labels', e.payload->'sideLabels'
  )
  FROM public.events e
  WHERE token_value IS NOT NULL
    AND char_length(token_value) >= 8
    AND e.collab_token = token_value
    AND public.collab_is_active(e)
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.collab_event_by_token(text) FROM public;
GRANT EXECUTE ON FUNCTION public.collab_event_by_token(text) TO anon, authenticated;

-- ── List the rows ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.collab_list_by_token(token_value text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id',           g.id,
    'name',         g.name,
    'phone',        g.phone,
    'side',         g.side,
    'guest_group',  g.guest_group,
    'guests_count', g.guests_count,
    'updated_at',   g.updated_at,
    'updated_by',   g.updated_by
  ) ORDER BY g.updated_at DESC), '[]'::jsonb)
  FROM public.collab_guests g
  JOIN public.events e ON e.id = g.event_id
  WHERE e.collab_token = token_value
    AND char_length(token_value) >= 8
    AND public.collab_is_active(e);
$$;
REVOKE ALL ON FUNCTION public.collab_list_by_token(text) FROM public;
GRANT EXECUTE ON FUNCTION public.collab_list_by_token(text) TO anon, authenticated;

-- ── Write paths ──────────────────────────────────────────────────────────────
-- The two that matter most: with the switch off, a holder of the link must not
-- be able to add, change or remove a row either.
CREATE OR REPLACE FUNCTION public.collab_upsert_by_token(token_value text, row_data jsonb)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE ev_id uuid; row_id uuid;
BEGIN
  SELECT e.id INTO ev_id FROM public.events e
    WHERE e.collab_token = token_value
      AND char_length(token_value) >= 8
      AND public.collab_is_active(e)
    LIMIT 1;
  IF ev_id IS NULL THEN RAISE EXCEPTION 'invalid token'; END IF;

  row_id := (row_data->>'id')::uuid;
  IF row_id IS NULL THEN RAISE EXCEPTION 'id required'; END IF;

  -- Cap total rows per event so a leaked link can't flood the table.
  IF NOT EXISTS (SELECT 1 FROM public.collab_guests WHERE id = row_id AND event_id = ev_id)
     AND (SELECT count(*) FROM public.collab_guests WHERE event_id = ev_id) >= 5000 THEN
    RAISE EXCEPTION 'row limit reached';
  END IF;

  INSERT INTO public.collab_guests (id, event_id, name, phone, side, guest_group, guests_count, updated_by, updated_at)
  VALUES (
    row_id, ev_id,
    nullif(left(trim(coalesce(row_data->>'name','')), 120), ''),
    nullif(left(trim(coalesce(row_data->>'phone','')), 20), ''),
    nullif(left(row_data->>'side', 20), ''),
    nullif(left(row_data->>'guest_group', 60), ''),
    greatest(1, least(50, coalesce((row_data->>'guests_count')::int, 1))),
    nullif(left(trim(coalesce(row_data->>'updated_by','')), 80), ''),
    now()
  )
  ON CONFLICT (id) DO UPDATE SET
    name         = excluded.name,
    phone        = excluded.phone,
    side         = excluded.side,
    guest_group  = excluded.guest_group,
    guests_count = excluded.guests_count,
    updated_by   = excluded.updated_by,
    updated_at   = now()
  WHERE public.collab_guests.event_id = ev_id;  -- never move a row across events
END;
$$;
REVOKE ALL ON FUNCTION public.collab_upsert_by_token(text, jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.collab_upsert_by_token(text, jsonb) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.collab_delete_by_token(token_value text, row_id uuid)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE ev_id uuid;
BEGIN
  SELECT e.id INTO ev_id FROM public.events e
    WHERE e.collab_token = token_value
      AND char_length(token_value) >= 8
      AND public.collab_is_active(e)
    LIMIT 1;
  IF ev_id IS NULL THEN RAISE EXCEPTION 'invalid token'; END IF;
  DELETE FROM public.collab_guests WHERE id = row_id AND event_id = ev_id;
END;
$$;
REVOKE ALL ON FUNCTION public.collab_delete_by_token(text, uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.collab_delete_by_token(text, uuid) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260730000002_error_reports.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- Error reporting.
--
-- Until now a crash on a customer's phone left NO trace anywhere: the error
-- boundary rendered a message and the exception went to that browser's console
-- and disappeared. The owner would find out only if the couple happened to
-- call. Before running real events that is the gap worth closing first, because
-- an event happens once and there is no second chance to reproduce it.
--
-- Deliberately NOT a third-party service. Supabase is already here, the admin
-- panel is already here, and there is no account to open, no DSN to configure
-- and no bill. What it gives up versus Sentry is release tracking, symbolicated
-- stacks and grouping — worth adding later if the volume ever justifies it.
--
-- PRIVACY: the client sends the message, a truncated stack, the route and the
-- browser. It does NOT send guest data, and it scrubs public tokens out of the
-- path before sending (see src/utils/errorReport.js) — a token in a URL is a
-- credential, and this table is read by the admin panel.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.error_reports (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  user_id     uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  message     text        NOT NULL,
  stack       text,
  route       text,
  user_agent  text,
  kind        text        NOT NULL DEFAULT 'render',
  seen        boolean     NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS error_reports_created_idx ON public.error_reports (created_at DESC);
CREATE INDEX IF NOT EXISTS error_reports_unseen_idx  ON public.error_reports (seen, created_at DESC);

ALTER TABLE public.error_reports ENABLE ROW LEVEL SECURITY;

-- No direct access for anybody. Writes go through the RPC below (which bounds
-- the payload and rate-limits), reads are admin-only.
CREATE POLICY "error_reports_admin_select" ON public.error_reports
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );

CREATE POLICY "error_reports_admin_update" ON public.error_reports
  FOR UPDATE USING (
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );

CREATE POLICY "error_reports_admin_delete" ON public.error_reports
  FOR DELETE USING (
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );

-- ── The write path ───────────────────────────────────────────────────────────
-- Callable by anyone, because the pages that crash hardest are the PUBLIC ones
-- a guest opens from a WhatsApp link, where there is no session at all.
--
-- Three guards, because an endpoint anonymous callers can write to is an
-- endpoint someone will flood:
--   • every field is length-bounded here, not trusted from the client;
--   • a crash LOOP (the boundary's reload re-crashing) is collapsed — the same
--     message on the same route within 10 minutes is dropped rather than
--     written 400 times;
--   • a global ceiling of 200 rows per hour, after which writes are ignored.
CREATE OR REPLACE FUNCTION public.report_error(
  p_message    text,
  p_stack      text DEFAULT NULL,
  p_route      text DEFAULT NULL,
  p_user_agent text DEFAULT NULL,
  p_kind       text DEFAULT 'render'
)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_message text := nullif(left(trim(coalesce(p_message, '')), 500), '');
  v_route   text := left(coalesce(p_route, ''), 200);
BEGIN
  IF v_message IS NULL THEN RETURN; END IF;

  -- Crash loop: same message, same route, already recorded in the last 10 min.
  IF EXISTS (
    SELECT 1 FROM public.error_reports
    WHERE message = v_message
      AND coalesce(route, '') = v_route
      AND created_at > now() - interval '10 minutes'
  ) THEN
    RETURN;
  END IF;

  -- Global ceiling.
  IF (SELECT count(*) FROM public.error_reports WHERE created_at > now() - interval '1 hour') >= 200 THEN
    RETURN;
  END IF;

  INSERT INTO public.error_reports (user_id, message, stack, route, user_agent, kind)
  VALUES (
    auth.uid(),
    v_message,
    left(coalesce(p_stack, ''), 4000),
    v_route,
    left(coalesce(p_user_agent, ''), 300),
    coalesce(nullif(left(p_kind, 20), ''), 'render')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.report_error(text, text, text, text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.report_error(text, text, text, text, text) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260811000000_entrance_scoped_writes.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- עמדת כניסה — the entrance link stops being read-only.
--
-- The hostess token could only VIEW. So at a real event the greeter was handed
-- the OWNER'S ACCOUNT to mark arrivals — the one credential that can also read
-- every phone number, edit the guest list, and delete the event. That is unsafe
-- and impractical, and it is what actually happened.
--
-- This migration gives the same token exactly ONE write: which people of one
-- guest row are physically in the room. It cannot add a guest, cannot move
-- anyone between tables, cannot read a phone number, cannot touch gifts. Not
-- because the client declines to offer those — a token holder can call any RPC
-- directly with curl — but because this is the only write function the token
-- opens, and it touches exactly two keys on one row.
--
-- Shape copied deliberately from 20260730000001_collab_active_switch.sql:
-- SECURITY DEFINER keyed on the token, every field length-bounded server-side,
-- and an on/off switch read from payload->>'hostessWriteActive' so the host can
-- close the door link after the event without invalidating the URL the greeter
-- already has.
--
-- Default is ON. Absent means open, exactly as `collabActive` behaves, because
-- the failure mode of defaulting to closed is that the next event repeats the
-- one this fixes: the greeter opens the link, it does nothing, and nobody knows
-- why. Only an explicit "false" closes it.
--
-- ARRIVAL IS PER-PERSON. A guest row is a GROUP — `count` people, `companions`
-- names. `arrived` was one boolean for the whole row, so marking the aunt
-- marked her husband and three children with her. The canonical field is now
-- `arrivedSeats`: an array of seat indices. `arrived` is still written, as
-- "somebody from this row is here", so every existing reader keeps working.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── The switch ───────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.hostess_writes_active(e public.events)
RETURNS boolean
LANGUAGE sql IMMUTABLE
AS $$
  SELECT COALESCE(e.payload->>'hostessWriteActive', 'true') <> 'false';
$$;

-- ── Read ─────────────────────────────────────────────────────────────────────
-- Replaces the version in 20260723000001_companions.sql. Three additions, each
-- for a thing the screen could not do without it:
--   arrivedSeats — otherwise the greeter's phone shows everyone as not-arrived
--                  and she re-marks people who are already inside;
--   capacity/shape — the table glyph on this screen was already being rendered
--                  with `shape` and `capacity` that this function never
--                  returned, so it drew a default-shaped, zero-capacity table
--                  on every chip;
--   writes_open  — so the UI can say "the host has closed marking" instead of
--                  failing silently on every tap.
-- Phone numbers are still absent. That has not changed and must not.
CREATE OR REPLACE FUNCTION public.hostess_data_by_token(token_value text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id',    e.id,
    'name',  e.name,
    'guests', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id',           g->>'id',
        'name',         g->>'name',
        'count',        COALESCE((g->>'count')::int, 1),
        'companions',   COALESCE(g->'companions', '[]'::jsonb),
        'rsvp',         g->>'rsvp',
        'arrived',      COALESCE((g->>'arrived')::boolean, false),
        'arrivedSeats', COALESCE(g->'arrivedSeats', 'null'::jsonb)
      ))
      FROM jsonb_array_elements(COALESCE(e.payload->'guests', '[]'::jsonb)) g
    ), '[]'::jsonb),
    'tables', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id',       t->>'id',
        'name',     t->>'name',
        'capacity', COALESCE((t->>'capacity')::int, 0),
        'shape',    t->>'shape'
      ))
      FROM jsonb_array_elements(COALESCE(e.payload->'tables', '[]'::jsonb)) t
    ), '[]'::jsonb),
    'seating',     COALESCE(e.payload->'seating', '{}'::jsonb),
    'writes_open', public.hostess_writes_active(e)
  )
  FROM public.events e
  WHERE token_value IS NOT NULL
    AND char_length(token_value) >= 8
    AND e.hostess_token = token_value
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.hostess_data_by_token(text) FROM public;
GRANT EXECUTE ON FUNCTION public.hostess_data_by_token(text) TO anon, authenticated;

-- ── The one write ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.hostess_mark_arrival_by_token(
  token_value text,
  guest_id    text,
  seats       jsonb
)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  ev_id      uuid;
  seat_count int;
  clean      jsonb;
BEGIN
  SELECT e.id INTO ev_id
  FROM public.events e
  WHERE token_value IS NOT NULL
    AND char_length(token_value) >= 8
    AND e.hostess_token = token_value
    AND public.hostess_writes_active(e)
  LIMIT 1;
  IF ev_id IS NULL THEN RAISE EXCEPTION 'invalid token'; END IF;

  IF guest_id IS NULL OR char_length(guest_id) = 0 OR char_length(guest_id) > 64 THEN
    RAISE EXCEPTION 'guest id required';
  END IF;

  -- The row's own seat count is the ceiling. A caller cannot invent seats for
  -- a party of two and inflate the number the host gives the caterer.
  SELECT greatest(1, COALESCE((g->>'count')::int, 1))
    INTO seat_count
  FROM public.events e,
       jsonb_array_elements(COALESCE(e.payload->'guests', '[]'::jsonb)) g
  WHERE e.id = ev_id AND g->>'id' = guest_id
  LIMIT 1;
  IF seat_count IS NULL THEN RAISE EXCEPTION 'guest not found'; END IF;

  -- Deduped, sorted, integers only, inside [0, seat_count).
  --
  -- The regex is inside the CASE, not in a WHERE beside the cast: Postgres does
  -- not promise to evaluate a subquery's WHERE before its select list, and is
  -- free to push the cast down — so `["abc"]` would raise "invalid input syntax
  -- for type integer" instead of being quietly ignored, which is the exact
  -- failure this guard exists to prevent. Non-matching entries become NULL, and
  -- the outer predicate drops them (NULL >= 0 is NULL, not true).
  SELECT COALESCE(jsonb_agg(DISTINCT v ORDER BY v), '[]'::jsonb)
    INTO clean
  FROM (
    SELECT CASE WHEN x ~ '^[0-9]{1,3}$' THEN x::int END AS v
    FROM jsonb_array_elements_text(
           CASE WHEN jsonb_typeof(seats) = 'array' THEN seats ELSE '[]'::jsonb END
         ) AS x
  ) s
  WHERE v >= 0 AND v < seat_count;

  UPDATE public.events e
  SET payload = jsonb_set(
        e.payload,
        '{guests}',
        COALESCE((
          SELECT jsonb_agg(
            CASE WHEN t.g->>'id' = guest_id
              THEN t.g
                   || jsonb_build_object('arrivedSeats', clean)
                   || jsonb_build_object('arrived', to_jsonb(jsonb_array_length(clean) > 0))
              ELSE t.g
            END
            ORDER BY t.ord
          )
          FROM jsonb_array_elements(COALESCE(e.payload->'guests', '[]'::jsonb))
               WITH ORDINALITY AS t(g, ord)
        ), '[]'::jsonb)
      ),
      -- Bump the version so the owner's next optimistic push conflicts and
      -- re-pulls instead of silently overwriting arrivals marked at the door.
      version    = COALESCE(e.version, 1) + 1,
      updated_at = now()
  WHERE e.id = ev_id;
END;
$$;

REVOKE ALL ON FUNCTION public.hostess_mark_arrival_by_token(text, text, jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.hostess_mark_arrival_by_token(text, text, jsonb) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260811010000_collab_companions_restore.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- RESTORE: companion names on the shared collaborative table.
--
-- THE BUG (found 11.8, after a real event):
--   "מילאתי אורח עם 8 מלווים וכל השמות. זה מסתנכרן לעמוד אורחים. כשאני עורך,
--    זה נותן לי את הפרטים של האדם הראשי אבל מוחק את כל שמות המלווים."
--
-- 20260725000000_collab_companions.sql taught both token RPCs about the
-- `companions` column. Five days later 20260730000001_collab_active_switch.sql
-- added the on/off switch by doing CREATE OR REPLACE on the SAME two functions
-- — copied from the pre-companions version. Postgres does not merge function
-- bodies: the later file simply won the definition, and the companions support
-- was silently reverted in every database built or updated from it (including
-- setup_full.sql, whose last definition of these two functions is the broken
-- one).
--
-- What that cost, exactly:
--   * collab_upsert_by_token no longer wrote `companions` at all — not on
--     INSERT (which fell back to the '[]' default) and not in the ON CONFLICT
--     update. Every companion name a relative typed into the shared table was
--     discarded at the database.
--   * collab_list_by_token no longer returned `companions`, so on the next
--     load the shared table rendered every companion input blank — the exact
--     "it deletes all the companion names" the owner saw.
--   * The owner's app reads the table directly (RLS, not the RPC) and DOES
--     select companions, so it received '[]' and mirrored that emptiness into
--     the guest list, wiping names that had been typed in the app too.
--
-- This restores the companions handling ON TOP of the active-switch guard, so
-- both properties hold at once. Idempotent — safe to run more than once.
-- ─────────────────────────────────────────────────────────────────────────────

-- The column is created by 20260725000000; repeated here so this file can be
-- applied to a database that somehow missed it.
ALTER TABLE public.collab_guests
  ADD COLUMN IF NOT EXISTS companions jsonb NOT NULL DEFAULT '[]'::jsonb;

-- ── List the rows: companions come back ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.collab_list_by_token(token_value text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id',           g.id,
    'name',         g.name,
    'phone',        g.phone,
    'side',         g.side,
    'guest_group',  g.guest_group,
    'guests_count', g.guests_count,
    'companions',   COALESCE(g.companions, '[]'::jsonb),
    'updated_at',   g.updated_at,
    'updated_by',   g.updated_by
  ) ORDER BY g.updated_at DESC), '[]'::jsonb)
  FROM public.collab_guests g
  JOIN public.events e ON e.id = g.event_id
  WHERE e.collab_token = token_value
    AND char_length(token_value) >= 8
    AND public.collab_is_active(e);
$$;
REVOKE ALL ON FUNCTION public.collab_list_by_token(text) FROM public;
GRANT EXECUTE ON FUNCTION public.collab_list_by_token(text) TO anon, authenticated;

-- ── Upsert a row: companions are stored again ────────────────────────────────
-- Positions are preserved (so "מלווה 2" stays the second seat); each name is
-- trimmed to 80 chars and the array capped at 49 entries (max extra seats for
-- guests_count ≤ 50).
CREATE OR REPLACE FUNCTION public.collab_upsert_by_token(token_value text, row_data jsonb)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE ev_id uuid; row_id uuid; comp jsonb;
BEGIN
  SELECT e.id INTO ev_id FROM public.events e
    WHERE e.collab_token = token_value
      AND char_length(token_value) >= 8
      AND public.collab_is_active(e)
    LIMIT 1;
  IF ev_id IS NULL THEN RAISE EXCEPTION 'invalid token'; END IF;

  row_id := (row_data->>'id')::uuid;
  IF row_id IS NULL THEN RAISE EXCEPTION 'id required'; END IF;

  -- Cap total rows per event so a leaked link can't flood the table.
  IF NOT EXISTS (SELECT 1 FROM public.collab_guests WHERE id = row_id AND event_id = ev_id)
     AND (SELECT count(*) FROM public.collab_guests WHERE event_id = ev_id) >= 5000 THEN
    RAISE EXCEPTION 'row limit reached';
  END IF;

  -- Normalize companions to a bounded jsonb array of ≤80-char strings, in order.
  comp := (
    SELECT COALESCE(jsonb_agg(left(COALESCE(elem, ''), 80) ORDER BY ord), '[]'::jsonb)
    FROM jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(row_data->'companions') = 'array'
           THEN row_data->'companions' ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS a(elem, ord)
    WHERE ord <= 49
  );

  INSERT INTO public.collab_guests (id, event_id, name, phone, side, guest_group, guests_count, companions, updated_by, updated_at)
  VALUES (
    row_id, ev_id,
    nullif(left(trim(coalesce(row_data->>'name','')), 120), ''),
    nullif(left(trim(coalesce(row_data->>'phone','')), 20), ''),
    nullif(left(row_data->>'side', 20), ''),
    nullif(left(row_data->>'guest_group', 60), ''),
    greatest(1, least(50, coalesce((row_data->>'guests_count')::int, 1))),
    comp,
    nullif(left(trim(coalesce(row_data->>'updated_by','')), 80), ''),
    now()
  )
  ON CONFLICT (id) DO UPDATE SET
    name         = excluded.name,
    phone        = excluded.phone,
    side         = excluded.side,
    guest_group  = excluded.guest_group,
    guests_count = excluded.guests_count,
    companions   = excluded.companions,
    updated_by   = excluded.updated_by,
    updated_at   = now()
  WHERE public.collab_guests.event_id = ev_id;  -- never move a row across events
END;
$$;
REVOKE ALL ON FUNCTION public.collab_upsert_by_token(text, jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.collab_upsert_by_token(text, jsonb) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260811020000_rsvp_meal.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ── The meal question moves to the person who knows the answer ──────────────
--
-- `meal` was settable ONLY on the host's guest list. So the host — who at that
-- point has not spoken to anyone — was guessing who is vegan, and the RSVP form
-- the guest actually fills in never asked. That is the wrong way round, and it
-- is the thing the owner named after running a real event: "אין להם מושג מי
-- יגיע, מה הוא רוצה אם הוא טבעוני… את כל הפרטים האלו מי שממלא זה האורח".
--
-- The choice rides along on the RSVP the guest is already submitting — one
-- form, one submission — exactly as `shuttle_id` does. Values are the keys from
-- MEAL_OPTIONS in src/data/constants.js. Free-form text, not an enum: the
-- option list lives in the client and a host who later removes an option must
-- not break rows already stored. An unrecognised value simply stops resolving
-- to a label.
--
-- Idempotent — safe to run more than once.

ALTER TABLE public.rsvp_responses
  ADD COLUMN IF NOT EXISTS meal text;

COMMENT ON COLUMN public.rsvp_responses.meal IS
  'Optional MEAL_OPTIONS key the guest chose (regular/kosher/vegan/vegetarian/child/none). Free-form: the option list lives in the client.';

-- The existing RLS policies on rsvp_responses scope by event ownership and
-- grant the ROW, not a column list, so the new column needs no policy.

-- ── The write path ──────────────────────────────────────────────────────────
-- A new 8-argument function. The 7-argument one is NOT dropped — it is
-- redefined below as a thin forwarder, because the service worker can serve a
-- cached build for days after a deploy and a guest on that build still calls
-- the 7-argument signature. Dropping it would turn "I clicked אישור הגעה" into
-- a permanent failure for exactly the people who already responded once.
CREATE OR REPLACE FUNCTION public.submit_rsvp_by_token(
  token_value   text,
  guest_name    text,
  phone         text,
  status        text,
  guests_count  int,
  companions    text[],
  shuttle_id    text,
  meal          text
) RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  ev_id uuid;
  n     int;
BEGIN
  IF token_value IS NULL OR char_length(token_value) < 8 THEN
    RAISE EXCEPTION 'invalid token';
  END IF;

  SELECT e.id INTO ev_id
    FROM public.events e
   WHERE e.rsvp_token = token_value
   LIMIT 1;

  IF ev_id IS NULL THEN RAISE EXCEPTION 'invalid token'; END IF;

  IF COALESCE(trim(guest_name), '') = '' THEN
    RAISE EXCEPTION 'name required';
  END IF;

  -- Same ceiling submit_guest_by_token uses. A real event does not have 5000
  -- responses; anything past it is someone hammering the endpoint.
  SELECT count(*) INTO n FROM public.rsvp_responses WHERE event_id = ev_id;
  IF n >= 5000 THEN RAISE EXCEPTION 'limit reached'; END IF;

  INSERT INTO public.rsvp_responses
    (event_id, guest_name, phone, attending, guests_count, status, companions, shuttle_id, meal)
  VALUES (
    ev_id,
    left(trim(guest_name), 200),
    nullif(left(trim(COALESCE(phone, '')), 40), ''),
    status = 'yes',
    greatest(0, least(50, COALESCE(guests_count, 1))),
    CASE WHEN status IN ('yes', 'no', 'maybe') THEN status ELSE 'yes' END,
    COALESCE(companions, '{}')::text[],
    nullif(trim(COALESCE(shuttle_id, '')), ''),
    -- Bounded server-side like every other free-form field here. A guest who
    -- is not coming has no meal.
    CASE WHEN status = 'no' THEN NULL
         ELSE nullif(left(trim(COALESCE(meal, '')), 40), '') END
  );
END; $$;

REVOKE ALL ON FUNCTION public.submit_rsvp_by_token(text, text, text, text, int, text[], text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.submit_rsvp_by_token(text, text, text, text, int, text[], text, text) TO anon, authenticated;

-- ── The old signature, kept alive as a forwarder ────────────────────────────
-- Same 7 arguments, same behaviour, meal NULL. Two functions with different
-- argument counts are not ambiguous to PostgREST, which resolves by the exact
-- set of argument NAMES it is given.
CREATE OR REPLACE FUNCTION public.submit_rsvp_by_token(
  token_value   text,
  guest_name    text,
  phone         text,
  status        text,
  guests_count  int,
  companions    text[],
  shuttle_id    text
) RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.submit_rsvp_by_token(
    token_value, guest_name, phone, status, guests_count, companions, shuttle_id, NULL);
END; $$;

REVOKE ALL ON FUNCTION public.submit_rsvp_by_token(text, text, text, text, int, text[], text) FROM public;
GRANT EXECUTE ON FUNCTION public.submit_rsvp_by_token(text, text, text, text, int, text[], text) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260811030000_fix_length_constraints.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ── The length constraints from 20260719 were never actually applied ─────────
--
-- 20260719000000_public_pages_hardening.sql writes
--
--   ALTER TABLE public.rsvp_responses
--     ADD CONSTRAINT IF NOT EXISTS ck_rsvp_guest_name_len CHECK (...),
--     ...
--
-- PostgreSQL has no `IF NOT EXISTS` for ADD CONSTRAINT. That is a syntax error,
-- so BOTH statements aborted whole and neither rsvp_responses nor gifts ever
-- received any of their eight checks. Nothing broke visibly — the RPCs bound
-- every field server-side anyway — but the file reads as if a second layer of
-- defence exists, and setup_full.sql carries the same broken statements into
-- any project built from it.
--
-- Added properly here, each one guarded by a catalog lookup so this file is
-- idempotent and safe on a database that somehow does have them.
--
-- ONE DELIBERATE CHANGE: ck_rsvp_phone_len allows 40, not 20. The RPC
-- (20260728000000) stores `left(trim(phone), 40)` and the client sends up to 40
-- — applying the original 20 now would start REJECTING RSVPs that have been
-- accepted all along, which is a worse outcome than the missing check.

DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT * FROM (VALUES
      ('rsvp_responses', 'ck_rsvp_guest_name_nonempty', 'char_length(guest_name) > 0'),
      ('rsvp_responses', 'ck_rsvp_guest_name_len',      'char_length(guest_name) <= 200'),
      ('rsvp_responses', 'ck_rsvp_phone_len',           'phone IS NULL OR char_length(phone) <= 40'),
      ('rsvp_responses', 'ck_rsvp_guests_count_range',  'guests_count >= 0 AND guests_count <= 50'),
      ('gifts',          'ck_gift_donor_name_nonempty', 'char_length(donor_name) > 0'),
      ('gifts',          'ck_gift_donor_name_len',      'char_length(donor_name) <= 200'),
      ('gifts',          'ck_gift_message_len',         'message IS NULL OR char_length(message) <= 500'),
      ('gifts',          'ck_gift_amount_range',        'amount >= 5000 AND amount <= 10000000')
    ) AS t(tbl, name, expr)
  LOOP
    IF to_regclass('public.' || c.tbl) IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM pg_constraint
          WHERE conname = c.name
            AND conrelid = ('public.' || c.tbl)::regclass
       )
    THEN
      -- NOT VALID: existing rows are not re-checked. A row already stored that
      -- violates one of these is the host's data, and failing the migration to
      -- protect a length limit would be the wrong trade. New writes are checked.
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%s) NOT VALID',
                     c.tbl, c.name, c.expr);
    END IF;
  END LOOP;
END $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260811040000_ai_rate_limit.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ── A real rate limit on the one endpoint that spends money ──────────────────
--
-- `detect-floor-plan` calls a paid vision model with the project's Anthropic
-- key. It already requires a signed-in user — without that, anyone holding the
-- anon key (which ships in the browser bundle) could bill us in a loop. But a
-- signed-in user can still loop it, and the only limit in front of it today is
-- `canUseAI(plan)`, which runs IN THE BROWSER. A client-side gate is a UI
-- affordance, not a limit: the RPC is reachable with curl.
--
-- So the count lives in Postgres, the check is atomic with the insert, and the
-- edge function claims a call BEFORE it spends the key.
--
-- Deliberately NOT a token bucket or a leaky bucket. This has to be obvious to
-- read at 2am when a host says "it stopped working": a plain row per call, a
-- plain count over a window, and a limit you can raise with an UPDATE.
--
-- Idempotent — safe to run more than once.

CREATE TABLE IF NOT EXISTS public.ai_usage (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind       text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The only query this table serves: "how many calls for this user, of this
-- kind, since T". Ordered by time so the window scan is a range, not a sort.
CREATE INDEX IF NOT EXISTS ai_usage_user_kind_time
  ON public.ai_usage (user_id, kind, created_at DESC);

ALTER TABLE public.ai_usage ENABLE ROW LEVEL SECURITY;

-- A user may READ their own usage — the UI can say "3 מתוך 10 היום" instead of
-- failing with no explanation. Nobody may INSERT directly: that is the whole
-- point, and it is why claim_ai_call is SECURITY DEFINER.
DROP POLICY IF EXISTS ai_usage_owner_read ON public.ai_usage;
CREATE POLICY ai_usage_owner_read ON public.ai_usage
  FOR SELECT USING (user_id = auth.uid());

-- ── The claim ────────────────────────────────────────────────────────────────
-- Returns the number of calls REMAINING in the tighter of the two windows, so
-- the caller can show it. Raises when the limit is reached — an exception, not
-- a false return, because the whole value of this function is that a caller
-- cannot ignore it by forgetting to check a boolean.
--
-- The count and the insert are in one statement so two concurrent calls cannot
-- both see "9 used" and both proceed.
CREATE OR REPLACE FUNCTION public.claim_ai_call(
  call_kind  text,
  per_hour   int DEFAULT 10,
  per_day    int DEFAULT 30
)
RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  uid       uuid := auth.uid();
  used_hour int;
  used_day  int;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '28000';
  END IF;
  IF call_kind IS NULL OR char_length(call_kind) = 0 OR char_length(call_kind) > 64 THEN
    RAISE EXCEPTION 'call kind required';
  END IF;

  -- Bound what a caller can ask for. These arguments exist so the edge function
  -- can be tuned per endpoint, not so a client can hand itself a bigger budget.
  per_hour := greatest(1, least(COALESCE(per_hour, 10), 100));
  per_day  := greatest(1, least(COALESCE(per_day,  30), 500));

  WITH ins AS (
    INSERT INTO public.ai_usage (user_id, kind)
    SELECT uid, call_kind
    WHERE (SELECT count(*) FROM public.ai_usage
            WHERE user_id = uid AND kind = call_kind
              AND created_at > now() - interval '1 hour') < per_hour
      AND (SELECT count(*) FROM public.ai_usage
            WHERE user_id = uid AND kind = call_kind
              AND created_at > now() - interval '1 day') < per_day
    RETURNING 1
  )
  SELECT count(*)::int INTO used_hour FROM ins;

  IF used_hour = 0 THEN
    RAISE EXCEPTION 'rate limit reached' USING ERRCODE = '53400';
  END IF;

  SELECT count(*) INTO used_hour FROM public.ai_usage
   WHERE user_id = uid AND kind = call_kind AND created_at > now() - interval '1 hour';
  SELECT count(*) INTO used_day FROM public.ai_usage
   WHERE user_id = uid AND kind = call_kind AND created_at > now() - interval '1 day';

  RETURN least(per_hour - used_hour, per_day - used_day);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_ai_call(text, int, int) FROM public;
GRANT EXECUTE ON FUNCTION public.claim_ai_call(text, int, int) TO authenticated;

-- ── Housekeeping ─────────────────────────────────────────────────────────────
-- Nothing older than a day is ever read. Left as a function rather than wired
-- to a cron: this project has no scheduler yet, and an unbounded table of one
-- row per AI call grows at the speed of usage, which is slow enough that a
-- manual sweep is honest for now.
CREATE OR REPLACE FUNCTION public.prune_ai_usage()
RETURNS int
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
  WITH gone AS (
    DELETE FROM public.ai_usage WHERE created_at < now() - interval '7 days'
    RETURNING 1
  ) SELECT count(*)::int FROM gone;
$$;
REVOKE ALL ON FUNCTION public.prune_ai_usage() FROM public;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260812000000_collab_notes.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- הערות on the shared collaborative table.
--
-- THE GAP (owner, 12.8): the host's own guest form has a "הערות" field — the
-- dietary need, the wheelchair, "יושבים עם הסבים". A relative filling in the
-- shared table had nowhere to put any of it, so the host had to go and ask for
-- it in a separate WhatsApp message. Chasing the details by hand is the exact
-- thing the shared table exists to avoid.
--
-- ⚠ THIS FILE IS A FULL REDEFINITION OF BOTH TOKEN RPCs.
-- Postgres does not merge function bodies: CREATE OR REPLACE simply wins. That
-- is how companion support was silently reverted once already
-- (20260730000001 replaced these two functions with a pre-companions copy —
-- see 20260811010000_collab_companions_restore.sql for the full post-mortem).
-- So the definitions below are the CURRENT ones from
-- 20260811010000_collab_companions_restore.sql, carried over field for field —
-- the active-switch guard (`collab_is_active`), the ≥8-char token check, the
-- 5000-row cap, the cross-event WHERE on the update, and the whole companions
-- normalisation — with `notes` added and nothing else changed. If you are
-- reading this while writing the NEXT migration that touches these functions:
-- copy from here, not from an older file.
--
-- MERGE RULE — an absent key is not an instruction.
--   * `notes` present as a STRING  → that is the writer's answer and it wins,
--     including "" (someone emptied the box; the note is cleared).
--   * `notes` absent, or JSON null → NO OPINION. The stored note is kept.
-- The second half is the part that matters. Every client that has not shipped
-- this feature yet still writes rows through this function, and it sends no
-- `notes` key at all. Reading that silence as "clear the note" would let an old
-- tab, or a cached PWA, quietly delete a note somebody else typed — which is
-- precisely the failure that destroyed eight companion names in August. The
-- companions column still cannot express "leave it alone" (both write paths
-- coerce a missing array to '[]'); notes is born able to, and the client side
-- omits the key rather than sending null (src/utils/publicTokens.js).
--
-- Bounded server-side like every other free-form column here: trimmed, capped
-- at 500 chars, '' stored as NULL.
--
-- Reviewed, NOT executed — there is no live Supabase in the environment this
-- was written in. Idempotent: safe to run more than once.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1. The column ────────────────────────────────────────────────────────────
ALTER TABLE public.collab_guests
  ADD COLUMN IF NOT EXISTS notes text;

-- The CHECK is added through the catalog rather than with a bare ADD
-- CONSTRAINT, because `ADD CONSTRAINT IF NOT EXISTS` is not PostgreSQL syntax —
-- writing it that way is what silently aborted all eight checks in
-- 20260719000000 (see 20260811030000_fix_length_constraints.sql). NOT VALID:
-- existing rows are not re-checked; new writes are.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'ck_collab_notes_len'
       AND conrelid = 'public.collab_guests'::regclass
  ) THEN
    ALTER TABLE public.collab_guests
      ADD CONSTRAINT ck_collab_notes_len
      CHECK (notes IS NULL OR char_length(notes) <= 500) NOT VALID;
  END IF;
END $$;

-- ── 2. List the rows: notes come back ────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.collab_list_by_token(token_value text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id',           g.id,
    'name',         g.name,
    'phone',        g.phone,
    'side',         g.side,
    'guest_group',  g.guest_group,
    'guests_count', g.guests_count,
    'companions',   COALESCE(g.companions, '[]'::jsonb),
    -- Deliberately '' and not NULL: the client distinguishes "no key" (a
    -- database that has not run this migration → keep whatever the app holds)
    -- from an explicit empty string (cleared). A JSON null would land in the
    -- first bucket and a cleared note would come back from the dead on the
    -- next poll.
    'notes',        COALESCE(g.notes, ''),
    'updated_at',   g.updated_at,
    'updated_by',   g.updated_by
  ) ORDER BY g.updated_at DESC), '[]'::jsonb)
  FROM public.collab_guests g
  JOIN public.events e ON e.id = g.event_id
  WHERE e.collab_token = token_value
    AND char_length(token_value) >= 8
    AND public.collab_is_active(e);
$$;
REVOKE ALL ON FUNCTION public.collab_list_by_token(text) FROM public;
GRANT EXECUTE ON FUNCTION public.collab_list_by_token(text) TO anon, authenticated;

-- ── 3. Upsert a row: notes are stored, absence is respected ──────────────────
-- Companions unchanged from 20260811010000: positions preserved (so "מלווה 2"
-- stays the second seat); each name trimmed to 80 chars and the array capped at
-- 49 entries (max extra seats for guests_count ≤ 50).
CREATE OR REPLACE FUNCTION public.collab_upsert_by_token(token_value text, row_data jsonb)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  ev_id uuid; row_id uuid; comp jsonb;
  has_notes boolean; note_val text;
BEGIN
  SELECT e.id INTO ev_id FROM public.events e
    WHERE e.collab_token = token_value
      AND char_length(token_value) >= 8
      AND public.collab_is_active(e)
    LIMIT 1;
  IF ev_id IS NULL THEN RAISE EXCEPTION 'invalid token'; END IF;

  row_id := (row_data->>'id')::uuid;
  IF row_id IS NULL THEN RAISE EXCEPTION 'id required'; END IF;

  -- Cap total rows per event so a leaked link can't flood the table.
  IF NOT EXISTS (SELECT 1 FROM public.collab_guests WHERE id = row_id AND event_id = ev_id)
     AND (SELECT count(*) FROM public.collab_guests WHERE event_id = ev_id) >= 5000 THEN
    RAISE EXCEPTION 'row limit reached';
  END IF;

  -- Normalize companions to a bounded jsonb array of ≤80-char strings, in order.
  comp := (
    SELECT COALESCE(jsonb_agg(left(COALESCE(elem, ''), 80) ORDER BY ord), '[]'::jsonb)
    FROM jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(row_data->'companions') = 'array'
           THEN row_data->'companions' ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS a(elem, ord)
    WHERE ord <= 49
  );

  -- Only a STRING is an opinion about the note. Absent key, or JSON null, both
  -- mean "leave the stored value alone" on an existing row.
  has_notes := (row_data ? 'notes') AND jsonb_typeof(row_data->'notes') = 'string';
  note_val  := CASE WHEN has_notes
                    THEN nullif(left(trim(row_data->>'notes'), 500), '')
                    ELSE NULL END;

  INSERT INTO public.collab_guests (id, event_id, name, phone, side, guest_group, guests_count, companions, notes, updated_by, updated_at)
  VALUES (
    row_id, ev_id,
    nullif(left(trim(coalesce(row_data->>'name','')), 120), ''),
    nullif(left(trim(coalesce(row_data->>'phone','')), 20), ''),
    nullif(left(row_data->>'side', 20), ''),
    nullif(left(row_data->>'guest_group', 60), ''),
    greatest(1, least(50, coalesce((row_data->>'guests_count')::int, 1))),
    comp,
    note_val,
    nullif(left(trim(coalesce(row_data->>'updated_by','')), 80), ''),
    now()
  )
  ON CONFLICT (id) DO UPDATE SET
    name         = excluded.name,
    phone        = excluded.phone,
    side         = excluded.side,
    guest_group  = excluded.guest_group,
    guests_count = excluded.guests_count,
    companions   = excluded.companions,
    notes        = CASE WHEN has_notes THEN excluded.notes
                        ELSE public.collab_guests.notes END,
    updated_by   = excluded.updated_by,
    updated_at   = now()
  WHERE public.collab_guests.event_id = ev_id;  -- never move a row across events
END;
$$;
REVOKE ALL ON FUNCTION public.collab_upsert_by_token(text, jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.collab_upsert_by_token(text, jsonb) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260813000000_arrival_timestamps.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- A timestamp on every arrival, so two people marking the same list can be
-- told apart.
--
-- THE BUG THIS FIXES (found by the data-integrity review, 12.8)
-- Arrivals are the only field on a guest row written by SOMEONE ELSE, from a
-- device the host's tab never sees: the greeter, through the entrance token.
-- The client merge asked "has the local copy expressed an opinion about this
-- guest?" and kept the local value if so. That question cannot distinguish a
-- local opinion from a value the client COPIED FROM THE CLOUD a minute earlier
-- — so after the first merge, the local copy was never silent again and every
-- later cloud update for that row was dropped, then pushed back over the cloud.
--
-- Measured, before the fix:
--   after wave 1 merge, local arrivedSeats = [0]
--   cloud arrivedSeats after wave 2        = [0,1]
--   after wave 2 merge, local arrivedSeats = [0]
--   cloud after the host's next push       = [0]      <-- seat 1 lost
--
-- In the hall that is a family arriving in two cars, or a greeter correcting
-- "2 of 4" to "3 of 4" and watching it revert.
--
-- THE FIX: whoever wrote LAST wins. That is the only question about arrivals
-- with a correct answer, because the two writers are two different people and
-- neither is authoritative over the other. It needs a timestamp on the row, and
-- the greeter's write happens HERE, in the database, so the database has to
-- stamp it. The client stamps its own writes in src/utils/arrival.js
-- (withArrivedSeats), which is the single choke point for all of them.
--
-- Epoch MILLISECONDS, to match JavaScript's Date.now() on the other side — a
-- seconds-based timestamp would compare as "always older" against every client
-- value and hand the host permanent priority, which is the bug again with the
-- sign flipped.
--
-- WHY THIS IS ALSO A FULL REDEFINITION
-- Postgres does not merge function bodies. The definition below is the CURRENT
-- one from 20260811000000_entrance_scoped_writes.sql, carried over line for
-- line — the active-switch guard, the ≥8-char token check, the seat-count
-- ceiling, the regex-inside-the-CASE guard and the version bump — with
-- `arrivedAt` added and nothing else changed. If you are writing the next
-- migration that touches this function: copy from here, not from an older file.
-- (Doing the opposite is how companion support was silently reverted once
-- already — see 20260811010000_collab_companions_restore.sql.)
--
-- Idempotent: safe to run more than once. Adds no column — `arrivedAt` lives
-- inside the guest object in `payload`, exactly like `arrivedSeats`.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.hostess_mark_arrival_by_token(
  token_value text,
  guest_id    text,
  seats       jsonb
)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  ev_id      uuid;
  seat_count int;
  clean      jsonb;
  stamp_ms   bigint;
BEGIN
  SELECT e.id INTO ev_id
  FROM public.events e
  WHERE token_value IS NOT NULL
    AND char_length(token_value) >= 8
    AND e.hostess_token = token_value
    AND public.hostess_writes_active(e)
  LIMIT 1;
  IF ev_id IS NULL THEN RAISE EXCEPTION 'invalid token'; END IF;

  IF guest_id IS NULL OR char_length(guest_id) = 0 OR char_length(guest_id) > 64 THEN
    RAISE EXCEPTION 'guest id required';
  END IF;

  -- The row's own seat count is the ceiling. A caller cannot invent seats for
  -- a party of two and inflate the number the host gives the caterer.
  SELECT greatest(1, COALESCE((g->>'count')::int, 1))
    INTO seat_count
  FROM public.events e,
       jsonb_array_elements(COALESCE(e.payload->'guests', '[]'::jsonb)) g
  WHERE e.id = ev_id AND g->>'id' = guest_id
  LIMIT 1;
  IF seat_count IS NULL THEN RAISE EXCEPTION 'guest not found'; END IF;

  -- Deduped, sorted, integers only, inside [0, seat_count).
  --
  -- The regex is inside the CASE, not in a WHERE beside the cast: Postgres does
  -- not promise to evaluate a subquery's WHERE before its select list, and is
  -- free to push the cast down — so `["abc"]` would raise "invalid input syntax
  -- for type integer" instead of being quietly ignored, which is the exact
  -- failure this guard exists to prevent. Non-matching entries become NULL, and
  -- the outer predicate drops them (NULL >= 0 is NULL, not true).
  SELECT COALESCE(jsonb_agg(DISTINCT v ORDER BY v), '[]'::jsonb)
    INTO clean
  FROM (
    SELECT CASE WHEN x ~ '^[0-9]{1,3}$' THEN x::int END AS v
    FROM jsonb_array_elements_text(
           CASE WHEN jsonb_typeof(seats) = 'array' THEN seats ELSE '[]'::jsonb END
         ) AS x
  ) s
  WHERE v >= 0 AND v < seat_count;

  -- Milliseconds since the epoch, the same unit Date.now() produces. Taken once
  -- so every guest touched in one call carries the identical stamp.
  stamp_ms := (extract(epoch from clock_timestamp()) * 1000)::bigint;

  UPDATE public.events e
  SET payload = jsonb_set(
        e.payload,
        '{guests}',
        COALESCE((
          SELECT jsonb_agg(
            CASE WHEN t.g->>'id' = guest_id
              THEN t.g
                   || jsonb_build_object('arrivedSeats', clean)
                   || jsonb_build_object('arrived', to_jsonb(jsonb_array_length(clean) > 0))
                   || jsonb_build_object('arrivedAt', to_jsonb(stamp_ms))
              ELSE t.g
            END
            ORDER BY t.ord
          )
          FROM jsonb_array_elements(COALESCE(e.payload->'guests', '[]'::jsonb))
               WITH ORDINALITY AS t(g, ord)
        ), '[]'::jsonb)
      ),
      -- Bump the version so the owner's next optimistic push conflicts and
      -- re-pulls instead of silently overwriting arrivals marked at the door.
      version    = COALESCE(e.version, 1) + 1,
      updated_at = now()
  WHERE e.id = ev_id;
END;
$$;

REVOKE ALL ON FUNCTION public.hostess_mark_arrival_by_token(text, text, jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.hostess_mark_arrival_by_token(text, text, jsonb) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260814000000_collab_parents_type.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- collab_event_by_token — carry parentsType to the shared guest table
--
-- A bar mitzvah, a bat mitzvah and a brit split the room into the celebrant's
-- two families, and the app now lets the host say what those families are
-- (two mothers, two fathers, a single parent) instead of hard-coding
-- "משפחת האם" / "משפחת האב".
--
-- The collab screen — the one the extended family opens from a WhatsApp link
-- to add names — renders its side labels with the same getSideLabels(ev) as the
-- app. Without parents_type in this RPC's result, that screen keeps showing the
-- old hard-coded pair: the host corrects the wording in the app, and every
-- relative still sees the version the picker exists to avoid.
--
-- The value already reaches the database on its own: it lives inside the events
-- payload jsonb, which cloudSync writes wholesale. Only the read needed
-- widening, so this is a function redefinition and touches no table.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.collab_event_by_token(token_value text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id',           e.id,
    'name',         e.name,
    'type',         e.type,
    'bride_name',   e.payload->>'brideName',
    'groom_name',   e.payload->>'groomName',
    'couple_type',  e.payload->>'coupleType',
    'parents_type', e.payload->>'parentsType',
    'side_labels',  e.payload->'sideLabels'
  )
  FROM public.events e
  WHERE token_value IS NOT NULL
    AND char_length(token_value) >= 8
    AND e.collab_token = token_value
    AND public.collab_is_active(e)
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.collab_event_by_token(text) FROM public;
GRANT EXECUTE ON FUNCTION public.collab_event_by_token(text) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260814010000_fix_rsvp_companions_type.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- submit_rsvp_by_token — every RSVP submission was failing at the database
--
-- rsvp_responses.companions is jsonb (20260723000001_companions.sql:8), and the
-- function inserted `COALESCE(companions,'{}')::text[]` into it. PostgreSQL has
-- no assignment cast from text[] to jsonb, so the INSERT raised on EVERY call —
-- not only when a guest listed companions, but on the ordinary empty case too:
--
--   INSERT INTO rsvp_responses (guest_name, companions)
--   VALUES ('רון', COALESCE(NULL::text[], '{}')::text[]);
--   ERROR:  column "companions" is of type jsonb but expression is of type text[]
--
-- Executed on PostgreSQL 16 against this exact column definition, both with
-- names and with none. The 7-argument forwarder PERFORMs the 8-argument body,
-- so both signatures were dead.
--
-- What a guest saw: they tapped אישור הגעה, the RPC raised, submitRSVP threw,
-- and the page showed a generic try-again that could never succeed. Nothing was
-- ever written. The meal and shuttle totals the host orders catering and buses
-- from were empty for the truest of reasons — there were no rows at all.
--
-- The JS tests did not catch it because they mock Supabase and only assert the
-- argument shaping on the client side; nothing exercised the SQL. That is the
-- same shape as the cloudSync mutation result recorded in CLAUDE.md.
--
-- to_jsonb(text[]) is the correct conversion and produces a jsonb array of
-- strings, which is what every reader of this column already expects:
--   to_jsonb(ARRAY['רונית','טל']) -> ["רונית", "טל"]
--
-- While here: bound companions and shuttle_id. Every sibling write path bounds
-- its free-form input and this one bounded neither — with the type error fixed,
-- 500 entries of 10KB each and a 100KB shuttle_id both become reachable. The
-- ceiling matches collab_upsert_by_token exactly (49 entries, 80 chars each),
-- because a row can hold at most 50 seats.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.submit_rsvp_by_token(
  token_value   text,
  guest_name    text,
  phone         text,
  status        text,
  guests_count  int,
  companions    text[],
  shuttle_id    text,
  meal          text
) RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  ev_id uuid;
  n     int;
  comp  jsonb;
BEGIN
  IF token_value IS NULL OR char_length(token_value) < 8 THEN
    RAISE EXCEPTION 'invalid token';
  END IF;

  SELECT e.id INTO ev_id
    FROM public.events e
   WHERE e.rsvp_token = token_value
   LIMIT 1;

  IF ev_id IS NULL THEN RAISE EXCEPTION 'invalid token'; END IF;

  IF COALESCE(trim(guest_name), '') = '' THEN
    RAISE EXCEPTION 'name required';
  END IF;

  -- Same ceiling submit_guest_by_token uses. A real event does not have 5000
  -- responses; anything past it is someone hammering the endpoint.
  SELECT count(*) INTO n FROM public.rsvp_responses WHERE event_id = ev_id;
  IF n >= 5000 THEN RAISE EXCEPTION 'limit reached'; END IF;

  -- Bounded jsonb array of ≤80-char strings, order preserved so "מלווה 2"
  -- stays the second seat. Identical to collab_upsert_by_token.
  comp := (
    SELECT COALESCE(jsonb_agg(left(COALESCE(elem, ''), 80) ORDER BY ord), '[]'::jsonb)
    FROM unnest(COALESCE(companions, '{}'::text[])) WITH ORDINALITY AS a(elem, ord)
    WHERE ord <= 49
  );

  INSERT INTO public.rsvp_responses
    (event_id, guest_name, phone, attending, guests_count, status, companions, shuttle_id, meal)
  VALUES (
    ev_id,
    left(trim(guest_name), 200),
    nullif(left(trim(COALESCE(phone, '')), 40), ''),
    status = 'yes',
    greatest(0, least(50, COALESCE(guests_count, 1))),
    CASE WHEN status IN ('yes', 'no', 'maybe') THEN status ELSE 'yes' END,
    comp,
    nullif(left(trim(COALESCE(shuttle_id, '')), 64), ''),
    -- Bounded server-side like every other free-form field here. A guest who
    -- is not coming has no meal.
    CASE WHEN status = 'no' THEN NULL
         ELSE nullif(left(trim(COALESCE(meal, '')), 40), '') END
  );
END; $$;

REVOKE ALL ON FUNCTION public.submit_rsvp_by_token(text, text, text, text, int, text[], text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.submit_rsvp_by_token(text, text, text, text, int, text[], text, text) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260814020000_public_endpoint_hardening.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- Three public endpoints that were missing the bounds every sibling has.
--
-- All three were reproduced as the real `anon` role against a database built
-- from setup_full.sql, not inferred from reading.
-- ============================================================================


-- ── 1. submit_guest_by_token ignored the shared-table off switch ─────────────
--
-- 20260730000001 added collab_is_active(e) to collab_event_by_token,
-- collab_list_by_token, collab_upsert_by_token and collab_delete_by_token, and
-- states the intent plainly: "with the switch off, a holder of the link must
-- not be able to add, change or remove a row." submit_guest_by_token was
-- missed. Measured with collabActive set to false:
--
--   collab_upsert_by_token -> refused: invalid token
--   submit_guest_by_token  -> WROTE. rows in guest_submissions: 1
--
-- The host revokes the link, watches the shared table go quiet, and writes keep
-- landing. Compounding it, `grep -rn submit_guest_by_token src/` returns
-- nothing: no client has called this since the collab table replaced it, and it
-- writes to guest_submissions, which no screen reads.
--
-- So the fix is to take the grant away rather than to add the check. An
-- endpoint nobody calls cannot be hardened into safety; it can only be closed.
-- The function is left in place so that a future caller has to make a
-- deliberate decision about the switch rather than inherit this one.
REVOKE EXECUTE ON FUNCTION public.submit_guest_by_token(text, jsonb) FROM anon, authenticated;


-- ── 2. album_add_photo had no row cap and no input bounds ────────────────────
--
-- Every sibling write path caps an event at 5000 rows and bounds every string
-- (submit_rsvp_by_token, submit_gift_by_token, collab_upsert_by_token). This
-- one did neither. Measured as anon with a valid album token:
--
--   loop ran to completion, never refused
--   album rows: 6002        longest uploader: 5000
--
-- The album QR is meant to be photographed off a table at the venue, so the
-- token reaching a stranger is the DESIGNED distribution, not a breach.
create or replace function public.album_add_photo(
  token_value text, path_value text, uploader_value text
) returns uuid language plpgsql volatile security definer set search_path = public as $$
declare
  ev_id  uuid;
  new_id uuid;
  n      int;
begin
  ev_id := public.album_event_id(token_value);
  if ev_id is null then
    raise exception 'invalid album token' using errcode = '42501';
  end if;
  -- Bind the file to its event: the client picks the path, so without this a
  -- caller could index a file belonging to a different event's folder.
  -- The length bound is new; the path is client-supplied and was unbounded.
  if path_value is null or char_length(path_value) > 400
     or path_value not like ev_id::text || '/%' then
    raise exception 'path does not belong to this event' using errcode = '42501';
  end if;

  -- Same ceiling every other public write path on this schema already had.
  select count(*) into n from public.album_photos where event_id = ev_id;
  if n >= 5000 then raise exception 'limit reached' using errcode = '42501'; end if;

  insert into public.album_photos (event_id, album_token, storage_path, uploader)
  values (ev_id, token_value, path_value,
          nullif(left(btrim(coalesce(uploader_value, '')), 80), ''))
  returning id into new_id;
  return new_id;
end;
$$;

revoke all on function public.album_add_photo(text, text, text) from public;
grant execute on function public.album_add_photo(text, text, text) to anon, authenticated;


-- ── 3. report_error's rate limit was global, so anyone could blind it ────────
--
-- The ceiling was 200 rows per hour across the WHOLE table, with a 10-minute
-- dedup keyed on (message, route) that varying the message defeats. Measured as
-- anon: 199 junk rows written, and a genuine crash in the same hour recorded 0
-- times. report_error returns void, so the customer's browser believes it
-- reported.
--
-- The owner's only visibility into production crashes is this table, and it
-- would go dark exactly during an event -- which happens once and cannot be
-- re-run. The ceiling is now per route, so flooding one route cannot silence
-- the others, and authenticated sessions keep a reserved quota of their own.
CREATE OR REPLACE FUNCTION public.report_error(
  p_message    text,
  p_stack      text DEFAULT NULL,
  p_route      text DEFAULT NULL,
  p_user_agent text DEFAULT NULL,
  p_kind       text DEFAULT 'render'
)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_message text := nullif(left(trim(coalesce(p_message, '')), 500), '');
  v_route   text := left(coalesce(p_route, ''), 200);
  v_uid     uuid := auth.uid();
  n         int;
BEGIN
  IF v_message IS NULL THEN RETURN; END IF;

  -- Unchanged: a crash LOOP (the boundary's reload re-crashing) is one error,
  -- not four hundred.
  IF EXISTS (
    SELECT 1 FROM public.error_reports
    WHERE message = v_message
      AND coalesce(route, '') = v_route
      AND created_at > now() - interval '10 minutes'
  ) THEN
    RETURN;
  END IF;

  -- Per ROUTE rather than global, so a flood aimed at one screen can no longer
  -- hide a crash on any other.
  SELECT count(*) INTO n FROM public.error_reports
   WHERE coalesce(route, '') = v_route AND created_at > now() - interval '1 hour';
  IF n >= 50 THEN RETURN; END IF;

  -- And a quota anonymous traffic cannot consume, so a signed-in customer's
  -- crash is still recorded while an anonymous flood is in progress.
  IF v_uid IS NULL THEN
    SELECT count(*) INTO n FROM public.error_reports
     WHERE user_id IS NULL AND created_at > now() - interval '1 hour';
    IF n >= 100 THEN RETURN; END IF;
  END IF;

  INSERT INTO public.error_reports (user_id, message, stack, route, user_agent, kind)
  VALUES (
    v_uid,
    v_message,
    left(coalesce(p_stack, ''), 4000),
    v_route,
    left(coalesce(p_user_agent, ''), 300),
    coalesce(nullif(left(p_kind, 20), ''), 'render')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.report_error(text, text, text, text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.report_error(text, text, text, text, text) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260816000000_event_site_photos.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- Event-site photos: move the host's gallery out of the event payload.
--
-- WHY
--
-- The gallery lives inside `eventSite`, and the up-mapper carries `eventSite`
-- whole, so once a host uploads six photos EVERY edit re-uploads all six.
-- Measured (qa/storageSize.mjs): renaming a venue costs 1.13MB, against 0.10MB
-- for the same event without photos, and an evening of seating work is dozens
-- of those writes. The same base64 also sits in localStorage, where one such
-- event is 3.03MB of a ~5MB per-origin budget shared by every event the host
-- has — so a second one breaks saving for ALL of them.
--
-- The floor-plan image is already excluded from the payload for being too
-- large. The gallery beside it is eleven times larger and was not.
--
-- WHY NOT JUST EXCLUDE IT
--
-- The public event site reads the gallery from the cloud. Dropping it from the
-- payload would empty the page guests actually see.
--
-- SHAPE
--
-- Deliberately simpler than the album bucket next to it, because the trust
-- model is different. The album is written by ANONYMOUS guests holding a
-- token, which is why it needs SECURITY DEFINER functions and an index table.
-- This bucket is written only by the signed-in host who owns the event, so
-- plain RLS on storage.objects is sufficient and there is no new table: the
-- URL is stored in the event payload exactly where the base64 used to be, and
-- every consumer already renders it with <img src>.
--
-- Idempotent — safe to run more than once.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. Bucket. Public read, because the event site is served to guests who are
--    not signed in and hold only a token. 5MB per object: the client downscales
--    to ~150KB, so this is a wide safety margin and a hard stop on video.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'event-site', 'event-site', true, 5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 2. Write access: the host, into a folder named after an event they own.
--
--    `bucket_id = 'event-site'` alone would let any signed-up user write into
--    any event's folder — including overwriting another customer's cover photo.
--    The folder check is what makes the prefix mean something. Same reasoning,
--    and the same shape, as the album policies hardened in
--    20260728000000_public_write_hardening.sql.
drop policy if exists event_site_objects_insert on storage.objects;
create policy event_site_objects_insert
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'event-site'
    and exists (
      select 1 from public.events e
      where e.user_id = auth.uid()
        and (storage.foldername(name))[1] = e.id::text
    )
  );

-- Replacing a photo at the same path, and removing one the host deleted from
-- the gallery. Without DELETE the bucket only ever grows: a host who swaps
-- their cover photo ten times leaves ten orphans nobody can reach or clean.
drop policy if exists event_site_objects_update on storage.objects;
create policy event_site_objects_update
  on storage.objects for update to authenticated
  using (
    bucket_id = 'event-site'
    and exists (
      select 1 from public.events e
      where e.user_id = auth.uid()
        and (storage.foldername(name))[1] = e.id::text
    )
  );

drop policy if exists event_site_objects_delete on storage.objects;
create policy event_site_objects_delete
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'event-site'
    and exists (
      select 1 from public.events e
      where e.user_id = auth.uid()
        and (storage.foldername(name))[1] = e.id::text
    )
  );

-- 3. Listing, for the host only, scoped the same way.
--
--    Guests never need this: they load each image by its public URL, which a
--    public bucket serves without consulting any policy. A bucket-wide SELECT
--    would let one signed-up customer enumerate every other customer's photos
--    and harvest event ids in bulk — the exact hole that had to be closed on
--    the album bucket after the fact.
drop policy if exists event_site_objects_select on storage.objects;
create policy event_site_objects_select
  on storage.objects for select to authenticated
  using (
    bucket_id = 'event-site'
    and exists (
      select 1 from public.events e
      where e.user_id = auth.uid()
        and (storage.foldername(name))[1] = e.id::text
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260816010000_fix_storage_folder_ambiguity.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- Storage policies compared the folder against the EVENT'S NAME, not the file's.
--
-- THE BUG
--
-- Every one of these policies is shaped:
--
--     exists (select 1 from public.events e
--             where e.user_id = auth.uid()
--               and (storage.foldername(name))[1] = e.id::text)
--
-- `name` is unqualified, and inside that subquery the nearest `name` in scope
-- is `public.events.name` — the event's title. So the check computed
-- `storage.foldername('בת המצווה של בגב')`, which has no '/', so foldername
-- returns an empty array and `[1]` is NULL. NULL never equals a uuid, so the
-- predicate was ALWAYS FALSE and every write was refused with
-- "new row violates row-level security policy" — true, and useless.
--
-- Reported as: uploading a photo to the event site fails on a correctly
-- configured project, with the bucket present, all policies present, the path
-- matching the event id exactly, and the signed-in user being the event's
-- owner. All of that was true. The policy simply was not asking what it looked
-- like it was asking.
--
-- WHY IT SURVIVED A POSTGRES REPRODUCTION
--
-- The first reproduction created `public.events` with only `id` and `user_id`.
-- With no `name` column on the inner table, `name` resolved OUTWARD to
-- storage.objects.name — the intended column — and the insert was accepted.
-- The stub passed for the one reason production failed. Fidelity is not a
-- detail: it decided the answer.
--
-- THE FIX
--
-- Qualify it. `storage.objects.name` cannot bind to anything else.
--
-- SCOPE
--
-- This also repairs the ALBUM policies, which carry the identical shape from
-- 20260727000001 and 20260728000000. Their INSERT never used the subquery, so
-- guest uploads always worked — which is exactly why nobody noticed that the
-- host's own SELECT and DELETE on their album objects have never worked.
--
-- Idempotent — safe to run more than once.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── Event-site bucket ────────────────────────────────────────────────────────

drop policy if exists event_site_objects_insert on storage.objects;
create policy event_site_objects_insert
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'event-site'
    and exists (
      select 1 from public.events e
      where e.user_id = auth.uid()
        and (storage.foldername(storage.objects.name))[1] = e.id::text
    )
  );

drop policy if exists event_site_objects_update on storage.objects;
create policy event_site_objects_update
  on storage.objects for update to authenticated
  using (
    bucket_id = 'event-site'
    and exists (
      select 1 from public.events e
      where e.user_id = auth.uid()
        and (storage.foldername(storage.objects.name))[1] = e.id::text
    )
  );

drop policy if exists event_site_objects_delete on storage.objects;
create policy event_site_objects_delete
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'event-site'
    and exists (
      select 1 from public.events e
      where e.user_id = auth.uid()
        and (storage.foldername(storage.objects.name))[1] = e.id::text
    )
  );

drop policy if exists event_site_objects_select on storage.objects;
create policy event_site_objects_select
  on storage.objects for select to authenticated
  using (
    bucket_id = 'event-site'
    and exists (
      select 1 from public.events e
      where e.user_id = auth.uid()
        and (storage.foldername(storage.objects.name))[1] = e.id::text
    )
  );

-- ── Album bucket: the same mistake, older ────────────────────────────────────
--
-- Guests upload through album_add_photo and read through album_list_by_token,
-- neither of which touches these — so the album kept working and hid the fault.
-- What did not work is the host listing or deleting their own album objects.

drop policy if exists album_objects_select on storage.objects;
create policy album_objects_select
  on storage.objects for select to authenticated
  using (
    bucket_id = 'event-album'
    and exists (
      select 1 from public.events e
      where e.user_id = auth.uid()
        and (storage.foldername(storage.objects.name))[1] = e.id::text
    )
  );

drop policy if exists album_objects_owner_delete on storage.objects;
create policy album_objects_owner_delete
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'event-album'
    and exists (
      select 1 from public.events e
      where e.user_id = auth.uid()
        and (storage.foldername(storage.objects.name))[1] = e.id::text
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260817000000_photo_retention.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- Photo retention: an event's photos expire 30 days after the event.
--
-- WHY
--
-- Photos are the only part of an event with real weight. Measured
-- (qa/storageSize.mjs, qa/webpGain.mjs): the event row is ~0.10MB, its photos
-- are ~3.8MB, and a 300-guest event delivers ~0.94GB to guests. Nothing about
-- that is looked at again a month after the party, and on Supabase's Pro plan
-- file storage is 100GB — about four months of accumulation at 500 events a
-- month, after which it is billed forever for photographs nobody opens.
--
-- THE EVENT IS NOT DELETED. The guest list, the seating, the arrivals, the
-- costs, the constraints all stay. Only the objects that cost money go, and
-- only the fields that pointed at them are cleared.
--
-- WHY IT IS SPLIT ACROSS SQL AND AN EDGE FUNCTION
--
-- Deleting the row from storage.objects does NOT free the bytes — the object
-- stays in the backing store and stays on the bill, while becoming unreachable
-- and therefore un-deletable. Freeing it requires the Storage API, which
-- requires the service role, which means a function. So SQL decides WHAT is due
-- and applies the result; the Edge Function does the one thing SQL cannot.
--
-- The split is also what makes this safe to run twice: the function removes the
-- objects, then calls finalize. If it dies in between, the URLs are still in
-- the payload, the event is still due, and the next run removes nothing (the
-- objects are gone) and finalizes normally. Nothing is lost either way.
--
-- Idempotent — safe to run more than once.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── The retention window, in one place ───────────────────────────────────────
--
-- The client has the same two numbers in src/utils/photoRetention.js, where
-- they drive the warning banner. They are deliberately NOT shared code: the
-- client computes in the host's local calendar and this computes in Postgres,
-- and a shared constant across that boundary would be a false comfort. What
-- keeps them honest is that both sides anchor to the SAME timezone below.

create or replace function public.photo_retention_days()
  returns integer language sql immutable
  as $$ select 30 $$;

comment on function public.photo_retention_days() is
  'Days after the event date at which its photos are deleted. Mirrored by PURGE_AFTER_DAYS in src/utils/photoRetention.js.';

-- ── "Today", in the timezone the customers live in ───────────────────────────
--
-- Postgres defaults to UTC, and the app computes the countdown in the host's
-- local calendar. Left alone, those disagree for three hours every day: the
-- banner says "נמחק היום" while the server still considers the event a day
-- short, or worse, the server purges while the banner still says one day left.
-- Both sides anchor to Israel, which is where every host is.

create or replace function public.photo_retention_today()
  returns date language sql stable
  as $$ select (now() at time zone 'Asia/Jerusalem')::date $$;

-- ── What is due ──────────────────────────────────────────────────────────────
--
-- Returns one row per event that has stored photos and has passed its window,
-- with every object URL that event holds.
--
-- `batch_limit` bounds a single run so a backlog cannot time the function out
-- and then time out again forever. Whatever is left is picked up next run.

create or replace function public.photo_purge_due(batch_limit integer default 200)
returns table (event_id uuid, urls text[])
language sql
security definer
set search_path = public, pg_temp
as $$
  select
    e.id,
    array_agg(u.url)
  from public.events e
  -- Every place an event can hold a photo, flattened. The invitation photo
  -- under `announcements` is the LARGEST object an event has (1400px, q0.82) —
  -- collecting the gallery but not this one would clear the payload, report
  -- the event purged, and strand the heaviest file with its only reference
  -- deleted.
  cross join lateral (
    select e.payload->'eventSite'->>'coverPhoto' as url
    union all
    select jsonb_array_elements_text(
      case when jsonb_typeof(e.payload->'eventSite'->'gallery') = 'array'
           then e.payload->'eventSite'->'gallery' else '[]'::jsonb end)
    union all
    select a.value->>'photo'
    from jsonb_each(
      case when jsonb_typeof(e.payload->'announcements') = 'object'
           then e.payload->'announcements' else '{}'::jsonb end) as a
  ) u
  where
    -- `events.date` is TEXT, not a date — "ISO date string kept as text to
    -- match the app schema exactly". So it is not comparable to a date without
    -- a cast, and the cast is the hazard: the app writes '' for an event whose
    -- date has not been set, and `''::date` RAISES. One such row anywhere in
    -- the table would abort this scan and disable retention for every account,
    -- forever, with nothing but a failed cron run to show for it.
    --
    -- The regex is therefore the filter AND the guard, in that order: it
    -- rejects '' and anything malformed before any cast happens, and it is what
    -- makes "an event with no date is never due" true rather than aspirational.
    -- Guessing a date would delete a real host's photographs on the strength of
    -- a field they never filled in.
    e.date ~ '^\d{4}-\d{2}-\d{2}$'
    -- `<=`, NOT `<`. The client computes the same date as
    -- `eventDate + 30` and calls it the purge day: on day 30 the banner reads
    -- "התמונות נמחקות היום". With `<` the server waits until day 31 and the
    -- host is told their photos are gone while they are still there — the
    -- countdown reaching zero and nothing happening is worse than either
    -- boundary, because it is the one that makes the message a lie. Caught by
    -- qa/photoRetentionSql.mjs, which drives BOTH sides over the same dates and
    -- compares them rather than asserting each separately.
    and e.date::date <= (public.photo_retention_today() - public.photo_retention_days())
    -- A postponement the host asked for outranks the schedule while it lasts.
    -- The regex guard is not decoration: `('garbage')::date` RAISES, and an
    -- exception inside this scan would stop the whole batch — one malformed
    -- value written by any client would disable retention for every account.
    and coalesce(
          case when e.payload->'eventSite'->>'photosKeepUntil' ~ '^\d{4}-\d{2}-\d{2}$'
               then (e.payload->'eventSite'->>'photosKeepUntil')::date end,
          '-infinity'::date
        ) <= public.photo_retention_today()
    -- Only real objects. A legacy base64 photo has nothing behind it to remove,
    -- and an event holding only those must not be reported as having work — it
    -- would be finalized, cleared, and the host would lose photos that were
    -- costing nothing.
    and u.url is not null
    and u.url <> ''
    and u.url not like 'data:%'
  group by e.id
  limit batch_limit
$$;

comment on function public.photo_purge_due(integer) is
  'Events whose photos have passed the retention window, with their object URLs. Service role only.';

-- ── Applying the result ──────────────────────────────────────────────────────
--
-- Called AFTER the objects are gone. Clears the fields that pointed at them and
-- stamps when it happened, so the app can say "התמונות נמחקו" rather than
-- render a row of broken images.

create or replace function public.photo_purge_finalize(ev_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  site jsonb;
  ann  jsonb;
begin
  select
    case when jsonb_typeof(e.payload->'eventSite') = 'object'
         then e.payload->'eventSite' else '{}'::jsonb end,
    case when jsonb_typeof(e.payload->'announcements') = 'object'
         then e.payload->'announcements' else null end
  into site, ann
  from public.events e where e.id = ev_id;

  if not found then return; end if;

  site := site
       || jsonb_build_object('coverPhoto', null)
       || jsonb_build_object('gallery', '[]'::jsonb)
       -- Cleared too: a postponement that has already lapsed would otherwise
       -- sit in the payload forever, and a host who postponed once would see
       -- a stale "kept until" date on an event whose photos are long gone.
       || jsonb_build_object('photosKeepUntil', null)
       || jsonb_build_object('photosPurgedAt',
            to_jsonb(to_char(now() at time zone 'Asia/Jerusalem', 'YYYY-MM-DD')));

  if ann is not null then
    select jsonb_object_agg(k, v || jsonb_build_object('photo', null))
      into ann
      from jsonb_each(ann) as t(k, v);
  end if;

  update public.events e
  set payload = jsonb_set(
        case when ann is null then e.payload
             else jsonb_set(e.payload, '{announcements}', ann) end,
        '{eventSite}', site)
        -- THE PAYLOAD'S OWN updatedAt, not just the column.
        --
        -- mapCloudEventToLocalEvent reads `updatedAt` out of the PAYLOAD, and
        -- mergeCloudWithLocal gives the whole `eventSite` object to whichever
        -- side's updatedAt is newer. Bumping only the column — which is what
        -- every other definer function in this schema does, correctly, because
        -- they all touch collections that are merged row-by-row — would leave
        -- any host with an older local copy winning the merge and pushing the
        -- deleted URLs straight back into the cloud. The photos would be gone
        -- and the event would point at them forever.
        || jsonb_build_object('updatedAt', (extract(epoch from now()) * 1000)::bigint),
      -- Bump the version so an open tab's next optimistic push conflicts and
      -- re-pulls instead of silently overwriting the purge.
      version    = coalesce(e.version, 1) + 1,
      updated_at = now()
  where e.id = ev_id;
end;
$$;

comment on function public.photo_purge_finalize(uuid) is
  'Clears an event''s photo fields after its objects have been removed from Storage. Service role only.';

-- ── Reachability ─────────────────────────────────────────────────────────────
--
-- Neither of these is for customers. `photo_purge_due` reads across every
-- account's payload, and `photo_purge_finalize` deletes fields without checking
-- ownership — both are SECURITY DEFINER, so a stray GRANT to `authenticated`
-- would hand any signed-up user a cross-tenant read and a cross-tenant wipe.
-- The default EXECUTE grant to PUBLIC is revoked explicitly rather than assumed.

revoke all on function public.photo_purge_due(integer)   from public, anon, authenticated;
revoke all on function public.photo_purge_finalize(uuid) from public, anon, authenticated;
grant execute on function public.photo_purge_due(integer)   to service_role;
grant execute on function public.photo_purge_finalize(uuid) to service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260818000000_profiles_pin_billing_columns.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- profiles: users can no longer rewrite their own billing identity
--
-- THE HOLE. `profiles: users update own` (20260524000000) was written before
-- billing existed and pins exactly two columns in its WITH CHECK:
--
--     WITH CHECK (id = auth.uid()
--                 AND role = (SELECT p.role FROM public.profiles p
--                             WHERE p.id = auth.uid()))
--
-- `stripe_customer_id` was added four migrations later (20260524000004) with a
-- UNIQUE constraint and no policy of its own, so it fell straight through that
-- check — as does `email`. Both are user-writable from the browser today.
--
-- Why that matters, precisely:
--
--   • create-billing-portal reads `profiles.stripe_customer_id` for the caller
--     and hands it to `stripe.billingPortal.sessions.create({ customer })`
--     verbatim. A signed-up user who set that column to somebody else's `cus_…`
--     gets a genuine Stripe portal for the victim: invoices with billing name
--     and address, card last-4, and the power to cancel their subscription.
--   • create-checkout-session seeds the Stripe customer from `profiles.email`.
--   • The column is UNIQUE, so squatting an id makes the real owner's webhook
--     write fail — a quiet billing denial of service.
--
-- NOT exploitable today: billing is switched off (no publishable key, so the UI
-- hides) and the app never exposes a `cus_…` anywhere. This is closed BEFORE
-- checklist item 41 turns the keys on, which is the whole point — a hole like
-- this is invisible on the day it stops being theoretical.
--
-- Both columns stay writable by the SERVICE ROLE, which is what the Edge
-- Functions use and what legitimately sets them.
-- ─────────────────────────────────────────────────────────────────────────────

drop policy if exists "profiles: users update own" on public.profiles;

create policy "profiles: users update own"
  on public.profiles
  for update
  using (id = auth.uid())
  with check (
    id = auth.uid()
    -- Every column below is compared to its CURRENT stored value, so an UPDATE
    -- that leaves it alone passes and one that changes it is refused. Listing
    -- them by name rather than by exclusion is deliberate: a column added later
    -- must be considered on purpose, which is exactly what did not happen to
    -- stripe_customer_id.
    and role = (
      select p.role from public.profiles p where p.id = auth.uid()
    )
    and stripe_customer_id is not distinct from (
      select p.stripe_customer_id from public.profiles p where p.id = auth.uid()
    )
    and email is not distinct from (
      select p.email from public.profiles p where p.id = auth.uid()
    )
  );

comment on policy "profiles: users update own" on public.profiles is
  'A user may edit their own profile except role, email and stripe_customer_id. '
  'The last two feed the Stripe Edge Functions directly; see 20260818000000.';

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260818000100_album_objects_cap.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- event-album: an anonymous upload is bounded per event
--
-- THE HOLE. `album_objects_insert` (20260728000000) grants INSERT on
-- storage.objects to `anon` with one test: is the first path segment a real
-- event id?
--
--     with check (bucket_id = 'event-album'
--                 and public.album_folder_is_event((storage.foldername(name))[1]))
--
-- No token, no ceiling. And the event id is not a secret from anyone holding
-- ANY public link: `public_event_by_token` returns `'id', e.id`. So any guest
-- who was sent the RSVP, gift, invitation or album link — or anyone they
-- forwarded it to — could PUT 10MB images into that folder in a loop, straight
-- onto the storage bill.
--
-- The 5000-row cap added in 20260814020000 bounds `album_photos`, the INDEX.
-- It does not bound `storage.objects`, where the bytes actually live. The two
-- were never connected: `album_add_photo` writes the row, the client PUTs the
-- object, and only the first had a limit.
--
-- 20260727000001 recorded this as accepted residual risk. Re-ranked now that
-- there is a paying customer and a storage bill with a name on it.
--
-- THE CAP. Same number as the sibling row cap, deliberately — two different
-- limits on two halves of one operation is how they drift. 5000 objects at the
-- bucket's 10MB ceiling is the worst case; a real 300-guest wedding uploading
-- ten photos each is 3000, so this does not touch normal use.
--
-- WHAT THIS IS NOT. It is not per-uploader and it is not authentication: one
-- determined guest can still fill an event's 5000 slots. It converts unbounded
-- into bounded, which is the difference between "a storage bill" and "one
-- event's album is spoiled". Real per-guest limiting needs the album token to
-- reach storage RLS, which it cannot today.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.album_folder_has_room(folder text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  -- `< 5000`, so the 5000th object is accepted and the 5001st is not.
  select (
    select count(*) from storage.objects o
    where o.bucket_id = 'event-album'
      and (storage.foldername(o.name))[1] = folder
  ) < 5000;
$$;

revoke all on function public.album_folder_has_room(text) from public;
grant execute on function public.album_folder_has_room(text) to anon, authenticated;

drop policy if exists album_objects_insert on storage.objects;
create policy album_objects_insert
  on storage.objects for insert to anon, authenticated
  with check (
    bucket_id = 'event-album'
    and public.album_folder_is_event((storage.foldername(name))[1])
    and public.album_folder_has_room((storage.foldername(name))[1])
  );

comment on function public.album_folder_has_room(text) is
  'Is this event album under its 5000-object ceiling? Guards the anonymous '
  'INSERT policy on storage.objects; see 20260818000100.';

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260818000200_drop_payment_fields_from_public_event.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- public_event_by_token: stop broadcasting the host's payment details
--
-- THE LEAK. 20260728000000 carefully gated the sibling tokens per token type —
-- the album QR must not also unlock RSVP — and left these two OUTSIDE the CASE:
--
--     'bit_phone', e.payload->>'giftBitPhone',
--     'paybox_link', e.payload->>'giftPayboxLink',
--
-- So every token type received them: `album` and `hostess` included. The album
-- QR is designed to be photographed off a table in the hall by strangers, and
-- it was handing out the host's personal Bit number and PayBox link.
--
-- AND NOTHING EVER RENDERED THEM. Grepped the whole client: `publicTokens.js`
-- mapped them into its return value and no screen read the result.
-- `GiftScreen` states outright why (11.8) — "a peer-to-peer transfer app
-- charges the HOST the fee on money the product just collected on their
-- behalf" — so the gift page deliberately has no Bit/PayBox route. The only
-- other mention is a demo fixture.
--
-- A field that nothing displays and everything receives is the easiest kind of
-- leak to justify closing: this removes them outright rather than adding a
-- fourth entry to the CASE. The values stay in `events.payload`, so the host's
-- own copy and the cloud round-trip are untouched — this is only about what an
-- anonymous token holder is handed.
--
-- IF THEY ARE EVER NEEDED AGAIN, put them INSIDE the CASE:
--     'bit_phone', case when token_type = 'gift' then e.payload->>'giftBitPhone' end
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.public_event_by_token(token_type text, token_value text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date, 'venue', e.venue,
    'bride_name', e.payload->>'brideName', 'groom_name', e.payload->>'groomName',
    'celebrant_name', e.payload->>'celebrantName', 'organization_name', e.payload->>'organizationName',
    'contact_name', e.payload->>'contactName', 'owner_name', e.payload->>'ownerName',
    -- Only serve the site once the host has published it.
    'site', case when coalesce((e.payload->'eventSite'->>'enabled')::boolean, false)
                 then e.payload->'eventSite' else null end,
    -- Same rule, per announcement kind: a draft never leaves the database.
    'announcements', (
      select jsonb_object_agg(k, v)
        from jsonb_each(coalesce(e.payload->'announcements', '{}'::jsonb)) as a(k, v)
       where coalesce((v->>'enabled')::boolean, false)
    ),
    -- Sibling tokens only where a page actually links onward. The invite page
    -- is the hub and needs RSVP; the RSVP page links back to the site. The
    -- album and gift pages link to neither, so they get neither. hostess_token
    -- and collab_token are never exposed here — they unlock the full guest list
    -- with phone numbers.
    'rsvp_token',   case when token_type in ('invite', 'rsvp') then e.rsvp_token   end,
    'gift_token',   case when token_type in ('invite', 'gift') then e.gift_token   end,
    'invite_token', case when token_type in ('invite', 'rsvp') then e.invite_token end)
  from public.events e
  where token_value is not null and char_length(token_value) >= 8
    and case token_type
      when 'rsvp'    then e.rsvp_token    = token_value
      when 'invite'  then e.invite_token  = token_value
      when 'gift'    then e.gift_token    = token_value
      when 'hostess' then e.hostess_token = token_value
      when 'album'   then e.payload->>'albumToken' = token_value
      else false end
  limit 1;
$$;
revoke all on function public.public_event_by_token(text, text) from public;
grant execute on function public.public_event_by_token(text, text) to anon, authenticated;

comment on function public.public_event_by_token(text, text) is
  'Public event data for one token. Serves no payment details: see 20260818000200.';

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260818000300_gift_wall_moderation.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- The blessing wall gets a moderator: the host
--
-- THE HOLE. `submit_gift_by_token` is granted to `anon`, requires only a name
-- and an amount of at least ₪5, and stores a 1,000-character free-text message.
-- `gift_wall_by_token` returns EVERY row with no filter at all. The wall polls
-- every 30 seconds and is designed to be projected on a screen in the hall.
--
-- So anyone holding the gift link — the whole WhatsApp group, and anyone they
-- forwarded it to — could put arbitrary text on the wall at somebody's wedding
-- for a declaration of ₪5 that nobody ever collects. And the host had no way to
-- take it down: `gifts` has an owner SELECT policy and nothing else, so there
-- was no delete path from anywhere in the product.
--
-- Checklist item 1 gave the wall a share link, which made it likelier to be
-- used, and item 2 gave the host a read of the same rows. Neither noticed that
-- the row could not be removed.
--
-- THE FIX, in three parts:
--
--   • `hidden` — the host takes a blessing off the wall while keeping the
--     record. Moderation should not destroy the host's own money list, and a
--     mistaken hide has to be reversible.
--   • the wall filters on it.
--   • owner UPDATE and DELETE policies, so the host can hide, unhide, or remove
--     outright. Scoped through `events.user_id` exactly like the SELECT policy
--     they sit beside.
--
-- `hidden` defaults to false: the wall is opt-out, not opt-in. A host cannot
-- pre-approve blessings arriving during their own wedding, and a wall that
-- shows nothing until someone presses a button is a wall that shows nothing.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.gifts
  add column if not exists hidden boolean not null default false;

comment on column public.gifts.hidden is
  'Host took this blessing off the public wall. The row is kept — it is still '
  'their record of a declared gift. See 20260818000300.';

-- Every wall read goes through this one function, so filtering here is the
-- whole enforcement. The index keeps the projector query cheap on an event with
-- thousands of rows.
create index if not exists gifts_event_visible_idx
  on public.gifts (event_id, created_at desc)
  where not hidden;

create or replace function public.gift_wall_by_token(token_value text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',         g.id,
      'donor_name', g.donor_name,
      'message',    g.message,
      'created_at', g.created_at
    ) order by g.created_at desc)
    from public.gifts g
    where g.event_id = e.id
      and not g.hidden
  ), '[]'::jsonb)
  from public.events e
  where token_value is not null
    and char_length(token_value) >= 8
    and e.gift_token = token_value
  limit 1;
$$;

revoke all on function public.gift_wall_by_token(text) from public;
grant execute on function public.gift_wall_by_token(text) to anon, authenticated;

comment on function public.gift_wall_by_token(text) is
  'Blessings for the public wall. Skips rows the host has hidden; see 20260818000300.';

-- ── The host's controls ──────────────────────────────────────────────────────
--
-- Deliberately NOT granted to anon: these are authenticated, and scoped to
-- events the caller owns. `gifts_owner_select` already establishes that shape.
grant update, delete on public.gifts to authenticated;

drop policy if exists "gifts_owner_update" on public.gifts;
create policy "gifts_owner_update"
  on public.gifts for update to authenticated
  using (exists (
    select 1 from public.events e where e.id = gifts.event_id and e.user_id = auth.uid()
  ))
  -- The same test in WITH CHECK, so a host cannot move a blessing onto somebody
  -- else's wall by rewriting event_id.
  --
  -- Measured: `gifts_owner_select` already refuses that move on its own, so
  -- this clause is not currently what stops it. It stays regardless — a
  -- guarantee that rests on a sibling policy nobody remembers is a guarantee
  -- that vanishes the day that policy is edited — but it is stated here as
  -- defence in depth rather than as the load-bearing check, because that is
  -- what it measured as.
  with check (exists (
    select 1 from public.events e where e.id = gifts.event_id and e.user_id = auth.uid()
  ));

drop policy if exists "gifts_owner_delete" on public.gifts;
create policy "gifts_owner_delete"
  on public.gifts for delete to authenticated
  using (exists (
    select 1 from public.events e where e.id = gifts.event_id and e.user_id = auth.uid()
  ));

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260830000000_rebrand_product_name.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
--  Rebrand — app_settings.product_name
--  Checklist 11. Runs after 20260818000300.
-- =============================================================================
--
--  WHAT THIS IS FOR
--  The brand name was decided on 30.8: "רוויה". Everywhere the product renders
--  it, it now reads COMPANY.name from src/data/company.js — one source, and a
--  test that fails if anyone spells it out again.
--
--  The database is the one place that change cannot reach. `app_settings` was
--  created by 20260524000002 with the old name as BOTH a column default and a
--  seeded value, and that row is what the admin Settings screen loads and
--  displays. Without this migration the admin panel keeps showing a brand that
--  no longer exists anywhere else in the product.
--
--  WHY NOT EDIT THE ORIGINAL MIGRATION
--  20260524000002 has already run in production. A migration that has run is
--  history — editing it changes what a fresh database gets while leaving the
--  live one untouched, which is precisely how setup_full.sql fell seven
--  migrations behind and came up with holes nobody could see. New file, always.
--
--  SAFE TO RE-RUN. Both statements are idempotent, and the UPDATE deliberately
--  touches ONLY rows still holding the old string — if an operator has already
--  typed a different name into the Settings screen, that is a real choice and
--  this migration must not overwrite it.
-- =============================================================================

-- 1. The column default, for any future row.
ALTER TABLE public.app_settings
  ALTER COLUMN product_name SET DEFAULT 'רוויה';

-- 2. The seeded singleton the admin screen actually reads.
UPDATE public.app_settings
   SET product_name = 'רוויה'
 WHERE product_name = 'כוכב השולחן';

-- Verify (expects one row, product_name = 'רוויה'):
--   SELECT id, product_name FROM public.app_settings;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260830000100_feedback.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- Feedback from pilot users.  Checklist 25.
--
-- `error_reports` (20260730000002) catches what CRASHES. This catches what is
-- merely wrong: the button nobody finds, the wording that misleads, the step
-- that works and is still the wrong step. Those never throw, so no amount of
-- error reporting surfaces them — the only way they reach the owner is if
-- somebody types them, and the only way somebody types them is if there is
-- somewhere to type.
--
-- WHY NOT A mailto:
-- The account screen already had one. It depends on the reader having a mail
-- client configured, it silently does nothing on a lot of phones, it arrives
-- with no context about which screen or which browser — and today it points at
-- a domain with no mailbox behind it (checklist 13), so it goes nowhere at all.
-- A row in a table works now, and arrives with the context attached.
--
-- Deliberately shaped like error_reports: same guards, same admin-only reads,
-- same anonymous write path through an RPC. A second pattern for the same job
-- is a second thing to get wrong.
--
-- PRIVACY: the route is scrubbed of public tokens client-side before it is
-- sent (src/utils/errorReport.js `scrubRoute`) — a token in a URL is a
-- credential and this table is read by the admin panel. `contact` is optional
-- and typed by the person on purpose; nothing else identifying is collected.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.feedback (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  user_id     uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  kind        text        NOT NULL DEFAULT 'other',
  message     text        NOT NULL,
  contact     text,
  route       text,
  user_agent  text,
  seen        boolean     NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS feedback_created_idx ON public.feedback (created_at DESC);
CREATE INDEX IF NOT EXISTS feedback_unseen_idx  ON public.feedback (seen, created_at DESC);

ALTER TABLE public.feedback ENABLE ROW LEVEL SECURITY;

-- No direct access for anybody. Writes go through the RPC below, reads are
-- admin-only — feedback can carry a phone number the sender typed in.
CREATE POLICY "feedback_admin_select" ON public.feedback
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );

CREATE POLICY "feedback_admin_update" ON public.feedback
  FOR UPDATE USING (
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );

CREATE POLICY "feedback_admin_delete" ON public.feedback
  FOR DELETE USING (
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );

-- ── The write path ───────────────────────────────────────────────────────────
-- Callable by anyone. A guest who opens an RSVP link has no session, and the
-- guest screens are exactly where a confusing step costs the host a reply.
--
-- Guards, because an endpoint anonymous callers can write to is an endpoint
-- someone will flood:
--   • every field length-bounded here, not trusted from the client;
--   • `kind` narrowed to the three the form offers — anything else is 'other';
--   • the same message from the same sender inside 10 minutes is a double-tap
--     on the submit button, not a second opinion;
--   • a global ceiling of 100 rows per hour.
--
-- Returns boolean rather than void so the screen can tell "we stored it" from
-- "we dropped it", and say something true either way.
CREATE OR REPLACE FUNCTION public.submit_feedback(
  p_kind       text,
  p_message    text,
  p_contact    text DEFAULT NULL,
  p_route      text DEFAULT NULL,
  p_user_agent text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_message text := nullif(trim(coalesce(p_message, '')), '');
  v_kind    text := lower(trim(coalesce(p_kind, '')));
  v_route   text := left(coalesce(p_route, ''), 200);
BEGIN
  IF v_message IS NULL THEN RETURN false; END IF;
  v_message := left(v_message, 4000);

  IF v_kind NOT IN ('bug', 'idea', 'other') THEN
    v_kind := 'other';
  END IF;

  -- Double-tap, not a second opinion.
  IF EXISTS (
    SELECT 1 FROM public.feedback
    WHERE message = v_message
      AND user_id IS NOT DISTINCT FROM auth.uid()
      AND created_at > now() - interval '10 minutes'
  ) THEN
    RETURN true;   -- already have it; the sender should not be told otherwise
  END IF;

  IF (SELECT count(*) FROM public.feedback WHERE created_at > now() - interval '1 hour') >= 100 THEN
    RETURN false;
  END IF;

  INSERT INTO public.feedback (user_id, kind, message, contact, route, user_agent)
  VALUES (
    auth.uid(),
    v_kind,
    v_message,
    nullif(left(trim(coalesce(p_contact, '')), 200), ''),
    v_route,
    left(coalesce(p_user_agent, ''), 300)
  );
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_feedback(text, text, text, text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.submit_feedback(text, text, text, text, text) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260927000000_one_time_purchase.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260927000000_one_time_purchase
-- Depends on: 20260524000004_stripe_columns
--
-- ONE PAYMENT PER EVENT — NOT A SUBSCRIPTION.
--
-- The decision is from 27.7 and the public pricing page has been stating it in
-- two places ("תשלום אחד לאירוע. לא מנוי." on the ₪690 card, and again in the
-- footnote under the table). The code did not agree: the only checkout path in
-- the repo created a Stripe session with `mode: "subscription"`, i.e. a
-- RECURRING charge, and everything downstream was built around that — a billing
-- portal for managing a subscription, a renewal date on the account screen, and
-- webhook handlers keyed on `customer.subscription.*` and `invoice.*` events.
--
-- Nobody could be charged (Stripe was never configured), so nothing had to be
-- refunded and no row has to be migrated — this table is empty of Stripe rows.
-- But "not a subscription" printed above a price, over code that opens a
-- subscription, is the one line on that page with real exposure, and it is
-- resolved in the direction the owner decided: the CODE changes.
--
-- WHAT A PURCHASE IS KEYED ON NOW
--   A one-time Checkout session produces no Subscription object, so
--   `stripe_subscription_id` — the column every webhook upsert used as its
--   conflict target — is always null. Two new keys replace it:
--
--   stripe_checkout_session_id  cs_… The idempotency key. Stripe can deliver
--                               checkout.session.completed more than once, and
--                               a host who double-clicks or presses Back can
--                               complete two sessions; the unique constraint is
--                               what makes the upsert safe.
--   stripe_payment_intent_id    pi_… The refund key. For a one-time payment the
--                               only lifecycle event after "paid" is a REFUND,
--                               and charge.refunded identifies the charge by
--                               payment intent, not by session.
--
-- WHAT IS NOT DONE HERE, AND MUST NOT BE ASSUMED
--   The price is per EVENT, but a purchase row is still per USER. Paying once
--   therefore unlocks the paid plan for the account, not for one event. That is
--   checklist 41/44 (per-event entitlement) and it is deliberately NOT built
--   into this migration — adding an event_id here without the enforcement that
--   goes with it would be a column nothing reads, which is how the gift-amount
--   field ended up printing ₪0 in an Excel sheet for months.
-- =============================================================================

ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS stripe_checkout_session_id text UNIQUE,
  ADD COLUMN IF NOT EXISTS stripe_payment_intent_id   text UNIQUE;

COMMENT ON COLUMN public.subscriptions.stripe_checkout_session_id IS
  'Stripe cs_… Checkout Session ID of the one-time purchase. Conflict target for the webhook upsert — this is what makes a duplicated checkout.session.completed delivery idempotent.';

COMMENT ON COLUMN public.subscriptions.stripe_payment_intent_id IS
  'Stripe pi_… Payment Intent ID of the one-time purchase. Looked up by charge.refunded, the only lifecycle event a one-time payment has after it succeeds.';

CREATE INDEX IF NOT EXISTS subs_stripe_session_idx
  ON public.subscriptions (stripe_checkout_session_id);

CREATE INDEX IF NOT EXISTS subs_stripe_pi_idx
  ON public.subscriptions (stripe_payment_intent_id);

-- ── The columns the subscription model left behind ───────────────────────────
--
-- Kept, not dropped. `is_manually_managed` and `payment_past_due` are still
-- used (the admin panel comps accounts with the first, and an admin can still
-- flag a failed payment with the second), and dropping a column is the one
-- schema change that cannot be undone by re-running a migration. What they get
-- instead is a comment that says they are no longer written by any webhook, so
-- the next person does not build on them.

COMMENT ON COLUMN public.subscriptions.stripe_subscription_id IS
  'LEGACY — Stripe sub_… ID. Always null since 27.9: purchases are one-time (mode: payment) and produce no Subscription object. Kept because dropping a unique column is irreversible, and because a comped or migrated recurring contract would still land here.';

COMMENT ON COLUMN public.subscriptions.current_period_end IS
  'LEGACY — end of a billing period. Always null for a one-time purchase: there is no next period, which is the whole point. The account screen no longer renders a renewal date.';

COMMENT ON COLUMN public.subscriptions.payment_past_due IS
  'Set by an ADMIN only since 27.9. It used to be written by invoice.payment_failed / invoice.payment_succeeded; a one-time payment generates no invoices, so those handlers were removed with the subscription model.';

COMMENT ON TABLE public.subscriptions IS
  'One row per PURCHASE. Since 27.9 these are one-time payments per event (Stripe mode: payment), not subscriptions — see 20260927000000_one_time_purchase. The table name is kept because subscriptions.plan carries a CHECK constraint that the whole app and the Stripe metadata read.';

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260928000000_per_event_entitlement.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260928000000_per_event_entitlement
-- Depends on: 20260927000000_one_time_purchase
--
-- A PURCHASE BELONGS TO ONE EVENT.
--
-- 20260927000000 made the charge one-time and said, in its own header, what it
-- was leaving undone: "the price is per EVENT, but a purchase row is still per
-- USER. Paying once therefore unlocks the paid plan for the account, not for one
-- event." This is that column, and it arrives with the code that reads it.
--
-- WHY THE FK IS THE CLOUD ID, WHICH IS NOT THE ID THE APP ROUTES ON
--   An event has two identities and they are different UUIDs:
--
--     local  `ev.id`       minted client-side by uid(), stored in the events
--                          row's JSONB as payload.localId, and the value the
--                          URL carries (/events/:eventId) and every screen and
--                          gate sees. cloudSync.mapLocalEventToCloudPayload
--                          deliberately sends NO `id` column.
--     cloud  `events.id`   gen_random_uuid() on the server, kept on the local
--                          object as `ev.cloudId`.
--
--   The FK below is the CLOUD id, for three reasons that all point the same way:
--     1. It is a real uuid. `uid()` has a third fallback branch that returns
--        "id-<base36>" when crypto is unavailable (a LAN IP is not a secure
--        context, which is how you check RTL on a real phone) — that value
--        cannot be stored in a uuid column at all, and it would fail at the
--        worst possible moment, mid-purchase.
--     2. Every other per-event table already keys on it — collab_live_table,
--        event_album, collab_guests. A second convention here would be the
--        thing someone gets wrong later.
--     3. It is the only id the WEBHOOK can verify. The webhook writes with the
--        service role and must be able to prove the event exists and belongs to
--        the buyer; payload.localId is self-declared JSON inside a row the user
--        can edit, so trusting it would let a host point a purchase at anything.
--
--   Consequence, stated so nobody has to discover it: an event that has never
--   reached the cloud (guest-mode draft, or a sync that has not landed yet) has
--   no cloudId and therefore cannot be bought. That is correct — paying requires
--   being signed in — but it has to be SAID in the UI rather than shown as a
--   button that fails.
--
-- WHY THERE IS NO UNIQUE (user_id, event_id)
--   It looks right and it is wrong. A refund followed by a re-purchase of the
--   same event is a legitimate sequence, and so is buying the ₪1,290 package for
--   an event that already has the ₪690 one. The uniqueness that matters is one
--   row per PAYMENT, and that is already enforced by
--   stripe_checkout_session_id. What stops a host being charged twice for the
--   same wedding is a check in create-checkout-session BEFORE Stripe is called —
--   a guard in front of the money, not a constraint behind it.
--
-- ON DELETE SET NULL, not CASCADE
--   Deleting an event must not delete the record that money changed hands. Every
--   other per-event table cascades because its rows are worthless without the
--   event; a purchase row is an accounting record. It becomes an account-wide
--   entitlement if its event is deleted, which is the forgiving direction: the
--   host keeps what they paid for.
-- =============================================================================

ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS event_id uuid
    REFERENCES public.events (id) ON DELETE SET NULL;

COMMENT ON COLUMN public.subscriptions.event_id IS
  'The events.id (CLOUD id, not payload.localId) this purchase unlocks. NULL means account-wide — an admin comp, or a purchase whose event was later deleted. Set from the Stripe session metadata by the webhook, which verifies the event belongs to the buyer first.';

CREATE INDEX IF NOT EXISTS subs_event_idx
  ON public.subscriptions (event_id);

-- The lookup the app actually makes on every event screen: "what has this user
-- bought that is still valid?" One index for the whole question.
CREATE INDEX IF NOT EXISTS subs_user_active_idx
  ON public.subscriptions (user_id, status)
  WHERE status IN ('active', 'trialing');

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260928000100_album_moderation.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260928000100_album_moderation
-- Depends on: 20260727000001_event_album, 20260816010000_fix_storage_folder_ambiguity
--
-- THE HOST CAN HIDE A GUEST'S PHOTO. Checklist 57.
--
-- The shared album has been live since 27.7: anyone holding the link uploads,
-- and everyone holding it sees everything. The host had no screen for it at all
-- — no list, no hide, no delete. The database already let the owner SELECT and
-- DELETE (album_photos_owner_select / _owner_delete, and the storage policies
-- fixed in 20260816010000), and not one line of client code used either.
-- WORKPLAN row ע: "מארח שרוצה לראות את התמונות פותח את אותו קישור ציבורי כמו
-- אורח."
--
-- This adds the one thing the schema could not do — HIDE — on the same pattern
-- as the blessing wall (20260818000300_gift_wall_moderation): a `hidden` column,
-- an owner UPDATE policy, and the public list filtering it out.
--
-- ── ONE DIFFERENCE FROM THE GIFT PRECEDENT, DELIBERATE ───────────────────────
-- gifts got `grant update ... to authenticated` on the whole row. Here the grant
-- is on the `hidden` COLUMN ONLY. With a whole-row grant the owner could also
-- rewrite `storage_path` to any string — including a path inside another
-- event's folder, since the bucket is public and the row is what the public list
-- renders — or `album_token`, or `event_id` (WITH CHECK confines that to their
-- own events, but it is still a move nobody needs). Hiding needs one boolean,
-- so one boolean is what is granted.
--
-- The table-level UPDATE that Supabase's default privileges give `anon` and
-- `authenticated` on every public table is revoked first, because a column
-- grant does NOT narrow an existing table grant — it would be silently
-- redundant. Nothing updates album_photos today (there was no UPDATE policy, so
-- no update could have succeeded), so the revoke breaks nothing.
--
-- ── WHAT HIDING DOES NOT DO, STATED SO THE UI CAN SAY IT ────────────────────
-- The `event-album` bucket is PUBLIC and images load from getPublicUrl. Hiding
-- removes a photo from the album page; it does not revoke the file's address.
-- Anyone who already saved the direct URL can still open it. Only DELETE takes
-- a photo off the internet, and the host screen says exactly that.
--
-- Hidden rows still count toward the 5,000-row cap in album_add_photo. Only
-- deletion frees room, which is the right way round: a hidden photo is still a
-- photo the host chose to keep.
-- =============================================================================

alter table public.album_photos
  add column if not exists hidden boolean not null default false;

comment on column public.album_photos.hidden is
  'Set by the event owner from the host album screen. Hidden photos are left out of album_list_by_token (the public album page) but kept in the table. The bucket is public, so a hidden photo''s direct URL still resolves — only deleting removes it.';

-- The public list reads (event_id, created_at desc) where not hidden.
create index if not exists album_photos_visible_idx
  on public.album_photos (event_id, created_at desc)
  where not hidden;

-- ── Column-level UPDATE: `hidden` and nothing else ───────────────────────────
revoke update on public.album_photos from anon, authenticated;
grant  update (hidden) on public.album_photos to authenticated;

drop policy if exists album_photos_owner_update on public.album_photos;
create policy album_photos_owner_update
  on public.album_photos for update to authenticated
  using (exists (
    select 1 from public.events e
    where e.id = album_photos.event_id and e.user_id = auth.uid()
  ))
  -- WITH CHECK as well as USING, as on gifts: a guarantee that depends on a
  -- sibling policy nobody remembers disappears the day that policy is edited.
  with check (exists (
    select 1 from public.events e
    where e.id = album_photos.event_id and e.user_id = auth.uid()
  ));

-- ── The public list leaves hidden photos out ────────────────────────────────
-- Same signature and return type as 20260727000001, so `create or replace` is
-- enough and no caller changes. The body is copied from there verbatim with one
-- predicate added; the 3,000-row limit and the ordering are unchanged.
create or replace function public.album_list_by_token(token_value text)
returns table (id uuid, storage_path text, uploader text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id, p.storage_path, p.uploader, p.created_at
  from public.album_photos p
  where p.event_id = public.album_event_id(token_value)
    and not p.hidden
  order by p.created_at desc
  limit 3000;
$$;

revoke all on function public.album_list_by_token(text) from public;
grant execute on function public.album_list_by_token(text) to anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260928000200_orphaned_purchase_grants_nothing.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260928000200_orphaned_purchase_grants_nothing
-- Depends on: 20260928000000_per_event_entitlement
--
-- CORRECTS WHAT event_id NULL MEANS. No schema change — the documented meaning
-- was wrong, and the client rule built on it was exploitable.
--
-- 20260928000000 said of subscriptions.event_id: "NULL means account-wide — an
-- admin comp, or a purchase whose event was later deleted", and of ON DELETE SET
-- NULL: "an orphaned purchase becoming account-wide is the forgiving direction:
-- the host keeps what they paid for."
--
-- The security audit of the same day found what that means in practice: pay
-- ₪690 once, delete the event, and the row becomes account-wide — every event on
-- the account, including ones created later, unlocked for the price of one. The
-- webhook produced the same state on purpose whenever it could not match the
-- event. Written 28.9, found 28.9, never live (Stripe has not been configured).
--
-- The rule now (src/utils/entitlement.js isAccountWide):
--   event_id = <an event>                       → that event only
--   event_id IS NULL AND is_manually_managed    → every event: an ADMIN COMP
--   event_id IS NULL AND NOT is_manually_managed → NOTHING. A record of money
--                                                  that moved, for support and
--                                                  refunds — a person decides.
--
-- ON DELETE SET NULL stays: deleting an event must still not delete the record
-- of a payment. What changed is only what that orphaned row is worth.
--
-- TO COMP AN ACCOUNT BY HAND, set both — a null event alone grants nothing now:
--   insert into public.subscriptions (user_id, plan, status, is_manually_managed)
--   values ('<user uuid>', 'pro', 'active', true);
-- =============================================================================

comment on column public.subscriptions.event_id is
  'The events.id (CLOUD id) this purchase unlocks. NULL grants NOTHING unless is_manually_managed is true (an admin comp, which applies to every event on the account). A purchase whose event was deleted is kept as a record of the payment and unlocks nothing — see 20260928000200.';

comment on column public.subscriptions.is_manually_managed is
  'When true, webhook handlers must not overwrite this row — AND, with event_id NULL, this is what makes a row an account-wide admin comp. A NULL event_id without this flag grants nothing (20260928000200).';

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260928000300_internal_functions_and_album_token.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260928000300_internal_functions_and_album_token
-- Depends on: 20260727000001_event_album, 20260811040000_ai_rate_limit
--
-- Two findings of the 28.9 security audit.
--
-- A5 — TWO "INTERNAL" FUNCTIONS WERE PUBLIC.
--   Both were written `revoke all … from public` and left at that, on the
--   belief that this made them internal. On Supabase it does not: the project's
--   default privileges grant EXECUTE on every new function in `public` to anon
--   and authenticated BY NAME, and revoking from the PUBLIC pseudo-role leaves
--   those direct grants standing. So, callable by anyone with the anon key:
--     album_event_id(text) — resolves an album token to the event's cloud id
--     prune_ai_usage()     — a SECURITY DEFINER DELETE on ai_usage
--   Neither is called from the client. album_event_id is called only from
--   inside album_list_by_token and album_add_photo, which are SECURITY DEFINER
--   and run as their owner, so revoking the caller's grant does not reach them.
--
-- B7 — THE ALBUM TOKEN WAS NOT UNIQUE.
--   rsvp/invite/gift/hostess/collab tokens are columns with unique indexes
--   (20260716000000, 20260723000002). The album token lives only in the
--   payload, which its owner writes freely, and album_event_id resolves it with
--   `limit 1`. So a host who copied another event's album link into their own
--   payload made the lookup ambiguous — and whichever row Postgres returned
--   first received the other couple's guests' uploads. The same missing index
--   made every album lookup a scan of every event (audit A6).
--
--   The unique expression index closes both. Duplicating an event already mints
--   fresh tokens (eventHelpers.js), so no legitimate write produces a clash.
--   If duplicates already exist this migration STOPS rather than choosing which
--   couple keeps the link — a person decides. The query to find them is below.
-- =============================================================================

revoke execute on function public.album_event_id(text) from anon, authenticated;
revoke execute on function public.prune_ai_usage()     from anon, authenticated;

do $$
declare
  dupes int;
begin
  select count(*) into dupes from (
    select payload ->> 'albumToken'
    from public.events
    where payload ->> 'albumToken' is not null
    group by 1 having count(*) > 1
  ) d;
  if dupes > 0 then
    raise exception
      '% album token(s) are shared by more than one event. Resolve by hand before re-running: select payload->>''albumToken'' t, array_agg(id) from public.events where payload->>''albumToken'' is not null group by 1 having count(*) > 1;',
      dupes;
  end if;
end $$;

create unique index if not exists idx_events_album_token
  on public.events ((payload ->> 'albumToken'))
  where payload ->> 'albumToken' is not null;

comment on index public.idx_events_album_token is
  'One event per album token. Without it album_event_id() resolved an ambiguous token with LIMIT 1 — see 20260928000300.';

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260928000400_album_link_on_site.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260928000400_album_link_on_site
-- Depends on: 20260818000200_drop_payment_fields_from_public_event
--
-- WORKPLAN פ: the shared album was reachable only from a link the host had to
-- send separately. The event site — the page guests keep returning to — had
-- no way to reach it, because this function hands each link type only the
-- sibling tokens its page links onward to, and the album token went to none.
--
-- The site (token type 'invite') now also receives album_token. Nothing else
-- changes: rsvp/gift/hostess/album links receive exactly what they did, and
-- hostess/collab tokens are still never served. Verified against a real
-- Postgres by qa/publicEventRpcSql.mjs.
--
-- The whole function is restated because CREATE OR REPLACE replaces it whole;
-- the body is 20260818000200's with one key added.
-- =============================================================================

create or replace function public.public_event_by_token(token_type text, token_value text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date, 'venue', e.venue,
    'bride_name', e.payload->>'brideName', 'groom_name', e.payload->>'groomName',
    'celebrant_name', e.payload->>'celebrantName', 'organization_name', e.payload->>'organizationName',
    'contact_name', e.payload->>'contactName', 'owner_name', e.payload->>'ownerName',
    -- Only serve the site once the host has published it.
    'site', case when coalesce((e.payload->'eventSite'->>'enabled')::boolean, false)
                 then e.payload->'eventSite' else null end,
    -- Same rule, per announcement kind: a draft never leaves the database.
    'announcements', (
      select jsonb_object_agg(k, v)
        from jsonb_each(coalesce(e.payload->'announcements', '{}'::jsonb)) as a(k, v)
       where coalesce((v->>'enabled')::boolean, false)
    ),
    -- Sibling tokens only where a page actually links onward. The invite page
    -- is the hub and needs RSVP (and, since 20260928000400, the album); the
    -- RSVP page links back to the site. The album and gift pages link to
    -- neither, so they get neither. hostess_token
    -- and collab_token are never exposed here — they unlock the full guest list
    -- with phone numbers.
    'rsvp_token',   case when token_type in ('invite', 'rsvp') then e.rsvp_token   end,
    'gift_token',   case when token_type in ('invite', 'gift') then e.gift_token   end,
    'invite_token', case when token_type in ('invite', 'rsvp') then e.invite_token end,
    -- The event site links to the shared album (20260928000400). Only the
    -- site: the album link is for the same guests who hold the site link,
    -- and no other page links onward to it.
    'album_token',  case when token_type = 'invite' then e.payload->>'albumToken' end)
  from public.events e
  where token_value is not null and char_length(token_value) >= 8
    and case token_type
      when 'rsvp'    then e.rsvp_token    = token_value
      when 'invite'  then e.invite_token  = token_value
      when 'gift'    then e.gift_token    = token_value
      when 'hostess' then e.hostess_token = token_value
      when 'album'   then e.payload->>'albumToken' = token_value
      else false end
  limit 1;
$$;

revoke all on function public.public_event_by_token(text, text) from public;
grant execute on function public.public_event_by_token(text, text) to anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260928000500_public_event_per_page.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260928000500_public_event_per_page
-- Depends on: 20260928000400_album_link_on_site
--
-- Each guest page gets what it renders, and nothing else (WORKPLAN 106, ט2).
--
-- 1. The whole published site — contactPhone included — went to EVERY token
--    type. The album QR is designed to be photographed off a table by
--    strangers; it and the gift link now receive no site at all.
-- 2. The RSVP page reads its own settings (message, shuttles, schedule,
--    sections) from eventSite, and received them only once the SITE was
--    published — so a host who never published the site silently lost the
--    shuttle question and the thank-you line. The rsvp token now gets those
--    fields always, and the cover photo only once published. Never the phone.
-- 3. The RSVP success screen's gift button never rendered in production: the
--    rsvp token was not given gift_token. It is now; the screen itself also
--    respects the host's gift toggle (RSVPScreen.jsx).
-- 4. Announcements go only to the invite token, the one page that shows them.
--
-- Verified against a real Postgres by qa/publicEventRpcSql.mjs.
-- =============================================================================

create or replace function public.public_event_by_token(token_type text, token_value text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date, 'venue', e.venue,
    'bride_name', e.payload->>'brideName', 'groom_name', e.payload->>'groomName',
    'celebrant_name', e.payload->>'celebrantName', 'organization_name', e.payload->>'organizationName',
    'contact_name', e.payload->>'contactName', 'owner_name', e.payload->>'ownerName',
    -- The site, per page (20260928000500):
    --   invite → the whole site, once published (unchanged)
    --   rsvp   → only the RSVP page's own settings, published or not — they
    --            are the host's RSVP settings, not site content — and never
    --            the host's contact phone
    --   others → nothing. The album QR on the tables and the gift link had
    --            been receiving the full published site, contactPhone included.
    'site', case
      when token_type = 'invite' and coalesce((e.payload->'eventSite'->>'enabled')::boolean, false)
        then e.payload->'eventSite'
      when token_type = 'rsvp' then jsonb_strip_nulls(jsonb_build_object(
        'enabled',     coalesce((e.payload->'eventSite'->>'enabled')::boolean, false),
        'coverPhoto',  case when coalesce((e.payload->'eventSite'->>'enabled')::boolean, false)
                            then e.payload->'eventSite'->'coverPhoto' end,
        'rsvpMessage', e.payload->'eventSite'->'rsvpMessage',
        'shuttles',    e.payload->'eventSite'->'shuttles',
        'schedule',    e.payload->'eventSite'->'schedule',
        'sections',    e.payload->'eventSite'->'sections'))
      else null end,
    -- Published announcements, to the page that renders them: the invite
    -- token (/invitation, /save-the-date). A draft never leaves the database.
    'announcements', case when token_type = 'invite' then (
      select jsonb_object_agg(k, v)
        from jsonb_each(coalesce(e.payload->'announcements', '{}'::jsonb)) as a(k, v)
       where coalesce((v->>'enabled')::boolean, false)
    ) end,
    -- Sibling tokens only where a page actually links onward. The invite page
    -- is the hub and needs RSVP (and, since 20260928000400, the album); the
    -- RSVP page links back to the site. The album and gift pages link to
    -- neither, so they get neither. hostess_token
    -- and collab_token are never exposed here — they unlock the full guest list
    -- with phone numbers.
    'rsvp_token',   case when token_type in ('invite', 'rsvp') then e.rsvp_token   end,
    -- rsvp added 20260928000500: the RSVP success screen has a gift button
    -- that never rendered in production because it never got this (ט2).
    'gift_token',   case when token_type in ('invite', 'gift', 'rsvp') then e.gift_token end,
    'invite_token', case when token_type in ('invite', 'rsvp') then e.invite_token end,
    -- The event site links to the shared album (20260928000400). Only the
    -- site: the album link is for the same guests who hold the site link,
    -- and no other page links onward to it.
    'album_token',  case when token_type = 'invite' then e.payload->>'albumToken' end)
  from public.events e
  where token_value is not null and char_length(token_value) >= 8
    and case token_type
      when 'rsvp'    then e.rsvp_token    = token_value
      when 'invite'  then e.invite_token  = token_value
      when 'gift'    then e.gift_token    = token_value
      when 'hostess' then e.hostess_token = token_value
      when 'album'   then e.payload->>'albumToken' = token_value
      else false end
  limit 1;
$$;

revoke all on function public.public_event_by_token(text, text) from public;
grant execute on function public.public_event_by_token(text, text) to anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260928000600_collab_custom_groups.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260928000600_collab_custom_groups
-- Depends on: 20260814000000_collab_parents_type
--
-- WORKPLAN 106: the shared family table offered only the built-in group list.
-- A host who had made their own groups ("חברים מהצבא", "השכנים מהבניין") saw
-- their relatives file everyone under the stock names, and a row already in a
-- custom group rendered with an empty group select. The RPC never sent them.
--
-- Adds custom_groups (the host's own group names — labels, nothing personal).
-- Everything else is 20260814000000's body unchanged; CREATE OR REPLACE keeps
-- the existing grants.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.collab_event_by_token(token_value text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id',            e.id,
    'name',          e.name,
    'type',          e.type,
    'bride_name',    e.payload->>'brideName',
    'groom_name',    e.payload->>'groomName',
    'couple_type',   e.payload->>'coupleType',
    'parents_type',  e.payload->>'parentsType',
    'side_labels',   e.payload->'sideLabels',
    'custom_groups', CASE WHEN jsonb_typeof(e.payload->'customGroups') = 'array'
                          THEN e.payload->'customGroups' ELSE '[]'::jsonb END
  )
  FROM public.events e
  WHERE token_value IS NOT NULL
    AND char_length(token_value) >= 8
    AND e.collab_token = token_value
    AND public.collab_is_active(e)
  LIMIT 1;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260928000700_hostess_three_way_arrival.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260928000700_hostess_three_way_arrival
-- Depends on: 20260813000000_arrival_timestamps
--
-- WORKPLAN ג2: two greeters marking the SAME family inside one 25-second
-- refresh window lost a mark. Each sent the full seat list it believed in, and
-- the last write replaced the row: greeter A ticks seat 1, greeter B (still
-- looking at the old list) ticks seat 2, and the family ends with seat 2 only.
--
-- This overload takes a fourth argument, `base` — the seat list the greeter's
-- screen showed BEFORE the tap. The server applies only the difference:
--
--     result = (current ∪ (seats − base)) − (base − seats)
--
-- so B's tick adds seat 2 to whatever is there now, and an un-tick removes
-- only the seat that was un-ticked. The 3-argument version is left in place
-- untouched, so a phone still running the old page keeps working exactly as
-- before.
--
-- Same guards as the original: the hostess token, the writes switch, the
-- row's own seat count as the ceiling, integers only. Verified against a real
-- Postgres by qa/hostessThreeWaySql.mjs.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.hostess_mark_arrival_by_token(
  token_value text,
  guest_id    text,
  seats       jsonb,
  base        jsonb
)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  ev_id      uuid;
  seat_count int;
  want       int[];
  was        int[];
  cur        int[];
  added      int[];
  removed    int[];
  result     jsonb;
  stamp_ms   bigint;
BEGIN
  SELECT e.id INTO ev_id
  FROM public.events e
  WHERE token_value IS NOT NULL
    AND char_length(token_value) >= 8
    AND e.hostess_token = token_value
    AND public.hostess_writes_active(e)
  LIMIT 1;
  IF ev_id IS NULL THEN RAISE EXCEPTION 'invalid token'; END IF;

  IF guest_id IS NULL OR char_length(guest_id) = 0 OR char_length(guest_id) > 64 THEN
    RAISE EXCEPTION 'guest id required';
  END IF;

  SELECT greatest(1, COALESCE((g->>'count')::int, 1))
    INTO seat_count
  FROM public.events e,
       jsonb_array_elements(COALESCE(e.payload->'guests', '[]'::jsonb)) g
  WHERE e.id = ev_id AND g->>'id' = guest_id
  LIMIT 1;
  IF seat_count IS NULL THEN RAISE EXCEPTION 'guest not found'; END IF;

  -- Three seat sets, each sanitised the same way as the original function:
  -- integers only (the regex inside the CASE, see 20260813000000), inside
  -- [0, seat_count), deduplicated.
  SELECT COALESCE(array_agg(DISTINCT v), '{}') INTO want FROM (
    SELECT CASE WHEN x ~ '^[0-9]{1,3}$' THEN x::int END AS v
    FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(seats) = 'array' THEN seats ELSE '[]'::jsonb END) AS x
  ) s WHERE v >= 0 AND v < seat_count;

  SELECT COALESCE(array_agg(DISTINCT v), '{}') INTO was FROM (
    SELECT CASE WHEN x ~ '^[0-9]{1,3}$' THEN x::int END AS v
    FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(base) = 'array' THEN base ELSE '[]'::jsonb END) AS x
  ) s WHERE v >= 0 AND v < seat_count;

  SELECT COALESCE(array_agg(DISTINCT v), '{}') INTO cur FROM (
    SELECT CASE WHEN x ~ '^[0-9]{1,3}$' THEN x::int END AS v
    FROM public.events e,
         jsonb_array_elements(COALESCE(e.payload->'guests', '[]'::jsonb)) g,
         jsonb_array_elements_text(CASE WHEN jsonb_typeof(g->'arrivedSeats') = 'array'
                                        THEN g->'arrivedSeats' ELSE '[]'::jsonb END) AS x
    WHERE e.id = ev_id AND g->>'id' = guest_id
  ) s WHERE v >= 0 AND v < seat_count;

  -- The two differences first, each on its own — EXCEPT chains associate to
  -- the left, so writing them inline would compute the wrong set.
  added   := ARRAY(SELECT unnest(want) EXCEPT SELECT unnest(was));
  removed := ARRAY(SELECT unnest(was)  EXCEPT SELECT unnest(want));

  -- (current ∪ added) − removed, as a sorted JSON array.
  SELECT COALESCE(jsonb_agg(v ORDER BY v), '[]'::jsonb) INTO result FROM (
    SELECT DISTINCT v FROM unnest(cur || added) AS v
    WHERE NOT (v = ANY (removed))
  ) s;

  stamp_ms := (extract(epoch from clock_timestamp()) * 1000)::bigint;

  UPDATE public.events e
  SET payload = jsonb_set(
        e.payload,
        '{guests}',
        COALESCE((
          SELECT jsonb_agg(
            CASE WHEN t.g->>'id' = guest_id
              THEN t.g
                   || jsonb_build_object('arrivedSeats', result)
                   || jsonb_build_object('arrived', to_jsonb(jsonb_array_length(result) > 0))
                   || jsonb_build_object('arrivedAt', to_jsonb(stamp_ms))
              ELSE t.g
            END
            ORDER BY t.ord
          )
          FROM jsonb_array_elements(COALESCE(e.payload->'guests', '[]'::jsonb))
               WITH ORDINALITY AS t(g, ord)
        ), '[]'::jsonb)
      ),
      version    = COALESCE(e.version, 1) + 1,
      updated_at = now()
  WHERE e.id = ev_id;
END;
$$;

REVOKE ALL ON FUNCTION public.hostess_mark_arrival_by_token(text, text, jsonb, jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hostess_mark_arrival_by_token(text, text, jsonb, jsonb) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260928000800_gift_floor_server.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260928000800_gift_floor_server
-- Depends on: 20260728000000_public_write_hardening
--
-- WORKPLAN י2: the ₪50 minimum was enforced in the browser only.
--
--   - submit_gift_by_token accepted `amount >= 500` agorot — ₪5.
--   - The table CHECK ck_gift_amount_range was created by 20260728000000 as
--     `amount between 500 and 10000000`. 20260811030000 tried to raise it to
--     5000, but it adds a constraint only when none of that NAME exists — and
--     one did — so the ₪50 version never took effect.
--   - The RPC kept up to 1,000 characters of message; the gift page allows
--     600, and the projected wall was designed around that.
--
-- So a direct call to the anon RPC could declare ₪5 and put 1,000 characters
-- on the wall in front of the hall. Now: ₪50 and 600, in the function and in
-- the table. The CHECK is replaced NOT VALID: existing rows (all of them
-- declarations, nothing charged) are not re-checked; new writes are.
-- Verified against a real Postgres by qa/giftFloorSql.mjs.
-- =============================================================================

create or replace function public.submit_gift_by_token(
  token_value text,
  donor_name  text,
  amount      bigint,
  message     text
) returns void language plpgsql volatile security definer set search_path = public as $$
declare
  ev_id uuid;
  n     int;
begin
  if token_value is null or char_length(token_value) < 8 then
    raise exception 'invalid token';
  end if;

  select e.id into ev_id
    from public.events e
   where e.gift_token = token_value
   limit 1;

  if ev_id is null then
    raise exception 'invalid token';
  end if;

  if coalesce(trim(donor_name), '') = '' then
    raise exception 'name required';
  end if;

  -- ₪50, the minimum the gift page states (5000 agorot). Was 500 (₪5).
  if amount is null or amount < 5000 or amount > 10000000 then
    raise exception 'amount out of range';
  end if;

  select count(*) into n from public.gifts where event_id = ev_id;
  if n >= 5000 then
    raise exception 'limit reached';
  end if;

  insert into public.gifts (event_id, donor_name, amount, message, paid)
  values (ev_id, left(trim(donor_name), 200), amount,
          -- 600, the gift page's own limit (GiftScreen MESSAGE_MAX). Was 1000.
          nullif(left(trim(coalesce(message, '')), 600), ''), false);
end; $$;

revoke all on function public.submit_gift_by_token(text, text, bigint, text) from public;
grant execute on function public.submit_gift_by_token(text, text, bigint, text) to anon, authenticated;

alter table public.gifts drop constraint if exists ck_gift_amount_range;
alter table public.gifts add constraint ck_gift_amount_range
  check (amount >= 5000 and amount <= 10000000) not valid;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260928000900_gift_rate_limit.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260928000900_gift_rate_limit
-- Depends on: 20260928000800_gift_floor_server
--
-- WORKPLAN כ2: nothing limited how fast gift declarations could be written —
-- the only bound was 5,000 rows per event. Adds, inside submit_gift_by_token:
--   - a double-tap guard (identical declaration within 10 minutes → stored once)
--   - a burst limit of 60 declarations per event per minute
-- and the index both lookups need. Everything else is 20260928000800's body.
--
-- Not per sender: that needs the client's IP from the request headers, which
-- cannot be verified from here. Recorded in WORKPLAN 102.
-- Verified against a real Postgres by qa/giftFloorSql.mjs.
-- =============================================================================

create index if not exists idx_gifts_event_created on public.gifts (event_id, created_at);

create or replace function public.submit_gift_by_token(
  token_value text,
  donor_name  text,
  amount      bigint,
  message     text
) returns void language plpgsql volatile security definer set search_path = public as $$
declare
  ev_id uuid;
  n     int;
begin
  if token_value is null or char_length(token_value) < 8 then
    raise exception 'invalid token';
  end if;

  select e.id into ev_id
    from public.events e
   where e.gift_token = token_value
   limit 1;

  if ev_id is null then
    raise exception 'invalid token';
  end if;

  if coalesce(trim(donor_name), '') = '' then
    raise exception 'name required';
  end if;

  -- ₪50, the minimum the gift page states (5000 agorot). Was 500 (₪5).
  if amount is null or amount < 5000 or amount > 10000000 then
    raise exception 'amount out of range';
  end if;

  select count(*) into n from public.gifts where event_id = ev_id;
  if n >= 5000 then
    raise exception 'limit reached';
  end if;

  -- A double tap is one gift, not two (20260928000900). Same name, amount and
  -- message on the same event within ten minutes is accepted and not stored
  -- again — two identical lines on the host's list of money is the worse
  -- outcome, and the sender is not told otherwise. Parameters are qualified
  -- with the function name because they share names with the columns.
  if exists (
    select 1 from public.gifts g
     where g.event_id = ev_id
       and g.donor_name = left(trim(submit_gift_by_token.donor_name), 200)
       and g.amount = submit_gift_by_token.amount
       and coalesce(g.message, '') = coalesce(left(trim(coalesce(submit_gift_by_token.message, '')), 600), '')
       and g.created_at > now() - interval '10 minutes'
  ) then
    return;
  end if;

  -- A burst limit per event (WORKPLAN כ2). Until now the only bound was the
  -- 5,000-row ceiling, which a script reaches in seconds; 60 a minute is far
  -- above a hall of guests and far below a flood.
  select count(*) into n from public.gifts
   where event_id = ev_id and created_at > now() - interval '1 minute';
  if n >= 60 then
    raise exception 'rate limited';
  end if;

  insert into public.gifts (event_id, donor_name, amount, message, paid)
  values (ev_id, left(trim(donor_name), 200), amount,
          -- 600, the gift page's own limit (GiftScreen MESSAGE_MAX). Was 1000.
          nullif(left(trim(coalesce(message, '')), 600), ''), false);
end; $$;

revoke all on function public.submit_gift_by_token(text, text, bigint, text) from public;
grant execute on function public.submit_gift_by_token(text, text, bigint, text) to anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260929000000_review_gift_door_fixes.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260929000000_review_gift_door_fixes
-- Depends on: 20260928000700_hostess_three_way_arrival,
--             20260928000800_gift_floor_server, 20260928000900_gift_rate_limit
--
-- Four defects the 29.9 review found in those three, each reproduced against a
-- real Postgres + PostgREST before it was fixed here:
--
-- 1. The double-tap guard dropped a DIFFERENT family's gift. It matched "same
--    name, amount and message within 10 minutes" — and "משפחת כהן", ₪360, no
--    message is not one family. Both were told it worked; one row was stored.
--    Now: the page sends a key made once per form (client_key), and a repeat
--    of THAT key is the double tap. A page that sends no key (an old cached
--    one) keeps a name-based guard, cut to 60 seconds.
--
-- 2. The ₪50 CHECK made old gifts un-hideable. NOT VALID skips existing rows
--    only when the constraint is added; every later UPDATE of an old ₪5 row —
--    the host hiding an abusive blessing — was refused (23514). The table goes
--    back to its original 500..10,000,000 range for every row, and ₪50 lives in
--    the function, the only path a guest can insert through.
--
-- 3. Neither gift limit held under simultaneous requests (8 identical at once
--    stored up to 7; 200 different stored 61–67 against 60). The function now
--    takes a per-event advisory lock before it counts. Advisory, not a row
--    lock on events: that would stall the host's own sync on the same row.
--
-- 4. The door write lost a mark when two greeters' requests overlapped on the
--    server: it read the row without a lock and wrote back from a stale read
--    (A marks seat 0, B marks seat 1, result [1]). The token lookup now locks
--    the event row FOR UPDATE, so the second request reads the first's result.
--    And a row from before per-seat check-in (arrived: true, no arrivedSeats)
--    is read as every seat — as the app reads it (arrivedSeatsOf) — instead of
--    none, which made un-ticking one seat clear the whole family.
--
-- Also: blank-name checks use a whitespace trim (a name of just "\n" passed
-- `trim()`, which removes spaces only).
--
-- Verified by qa/giftFloorSql.mjs and qa/hostessThreeWaySql.mjs.
-- =============================================================================

-- ── 2. The table's range back to what every row satisfies ────────────────────
alter table public.gifts drop constraint if exists ck_gift_amount_range;
alter table public.gifts add constraint ck_gift_amount_range
  check (amount >= 500 and amount <= 10000000);

-- ── 1. The double-tap key ─────────────────────────────────────────────────────
alter table public.gifts add column if not exists client_key text;
create unique index if not exists uq_gifts_event_client_key
  on public.gifts (event_id, client_key) where client_key is not null;

create or replace function public.submit_gift_by_token(
  token_value text,
  donor_name  text,
  amount      bigint,
  message     text,
  client_key  text
) returns void language plpgsql volatile security definer set search_path = public as $$
declare
  ev_id uuid;
  n     int;
  nm    text := left(btrim(coalesce(submit_gift_by_token.donor_name, ''), E' \t\r\n\f\v'), 200);
  msg   text := nullif(left(btrim(coalesce(submit_gift_by_token.message, ''), E' \t\r\n\f\v'), 600), '');
  k     text := nullif(left(btrim(coalesce(submit_gift_by_token.client_key, '')), 64), '');
begin
  if token_value is null or char_length(token_value) < 8 then
    raise exception 'invalid token';
  end if;

  select e.id into ev_id
    from public.events e
   where e.gift_token = token_value
   limit 1;

  if ev_id is null then
    raise exception 'invalid token';
  end if;

  if nm = '' then
    raise exception 'name required';
  end if;

  -- ₪50, the minimum the gift page states (5000 agorot). Here only: the table
  -- CHECK must keep accepting the older rows it already holds.
  if amount is null or amount < 5000 or amount > 10000000 then
    raise exception 'amount out of range';
  end if;

  -- One writer per event from here on, so the counts below are true.
  perform pg_advisory_xact_lock(hashtextextended('gifts:' || ev_id::text, 0));

  -- The double tap. With a key: that key, on this event, already stored.
  if k is not null then
    if exists (select 1 from public.gifts g where g.event_id = ev_id and g.client_key = k) then
      return;
    end if;
  -- Without one (a page from before this migration): identical within 60s.
  elsif exists (
    select 1 from public.gifts g
     where g.event_id = ev_id
       and g.donor_name = nm
       and g.amount = submit_gift_by_token.amount
       and coalesce(g.message, '') = coalesce(msg, '')
       and g.created_at > now() - interval '60 seconds'
  ) then
    return;
  end if;

  select count(*) into n from public.gifts where event_id = ev_id;
  if n >= 5000 then
    raise exception 'limit reached';
  end if;

  select count(*) into n from public.gifts
   where event_id = ev_id and created_at > now() - interval '1 minute';
  if n >= 60 then
    raise exception 'rate limited';
  end if;

  insert into public.gifts (event_id, donor_name, amount, message, paid, client_key)
  values (ev_id, nm, amount, msg, false, k);
end; $$;

revoke all on function public.submit_gift_by_token(text, text, bigint, text, text) from public;
grant execute on function public.submit_gift_by_token(text, text, bigint, text, text) to anon, authenticated;

-- The 4-argument form stays for a page cached before this migration, and runs
-- the same body without a key.
create or replace function public.submit_gift_by_token(
  token_value text,
  donor_name  text,
  amount      bigint,
  message     text
) returns void language plpgsql volatile security definer set search_path = public as $$
begin
  perform public.submit_gift_by_token(token_value, donor_name, amount, message, null::text);
end; $$;

revoke all on function public.submit_gift_by_token(text, text, bigint, text) from public;
grant execute on function public.submit_gift_by_token(text, text, bigint, text) to anon, authenticated;

-- ── 4. The door write, serialised per event, reading legacy rows as the app does
create or replace function public.hostess_mark_arrival_by_token(
  token_value text,
  guest_id    text,
  seats       jsonb,
  base        jsonb
)
returns void
language plpgsql volatile security definer set search_path = public
as $$
declare
  ev_id      uuid;
  seat_count int;
  legacy_all boolean;
  want       int[];
  was        int[];
  cur        int[];
  added      int[];
  removed    int[];
  result     jsonb;
  stamp_ms   bigint;
begin
  -- FOR UPDATE: a second greeter's request waits here and then reads the
  -- first one's result, instead of writing back over it from a stale read.
  select e.id into ev_id
  from public.events e
  where token_value is not null
    and char_length(token_value) >= 8
    and e.hostess_token = token_value
    and public.hostess_writes_active(e)
  limit 1
  for update;
  if ev_id is null then raise exception 'invalid token'; end if;

  if guest_id is null or char_length(guest_id) = 0 or char_length(guest_id) > 64 then
    raise exception 'guest id required';
  end if;

  select greatest(1, coalesce((g->>'count')::int, 1)),
         coalesce(jsonb_typeof(g->'arrivedSeats') <> 'array' or g->'arrivedSeats' is null, true)
           and coalesce((g->>'arrived')::boolean, false)
    into seat_count, legacy_all
  from public.events e,
       jsonb_array_elements(coalesce(e.payload->'guests', '[]'::jsonb)) g
  where e.id = ev_id and g->>'id' = guest_id
  limit 1;
  if seat_count is null then raise exception 'guest not found'; end if;

  select coalesce(array_agg(distinct v), '{}') into want from (
    select case when x ~ '^[0-9]{1,3}$' then x::int end as v
    from jsonb_array_elements_text(case when jsonb_typeof(seats) = 'array' then seats else '[]'::jsonb end) as x
  ) s where v >= 0 and v < seat_count;

  select coalesce(array_agg(distinct v), '{}') into was from (
    select case when x ~ '^[0-9]{1,3}$' then x::int end as v
    from jsonb_array_elements_text(case when jsonb_typeof(base) = 'array' then base else '[]'::jsonb end) as x
  ) s where v >= 0 and v < seat_count;

  if legacy_all then
    -- arrived: true from before per-seat check-in = every seat (arrivedSeatsOf).
    cur := array(select generate_series(0, seat_count - 1));
  else
    select coalesce(array_agg(distinct v), '{}') into cur from (
      select case when x ~ '^[0-9]{1,3}$' then x::int end as v
      from public.events e,
           jsonb_array_elements(coalesce(e.payload->'guests', '[]'::jsonb)) g,
           jsonb_array_elements_text(case when jsonb_typeof(g->'arrivedSeats') = 'array'
                                          then g->'arrivedSeats' else '[]'::jsonb end) as x
      where e.id = ev_id and g->>'id' = guest_id
    ) s where v >= 0 and v < seat_count;
  end if;

  -- The two differences first, each on its own — EXCEPT chains associate to
  -- the left, so writing them inline would compute the wrong set.
  added   := array(select unnest(want) except select unnest(was));
  removed := array(select unnest(was)  except select unnest(want));

  select coalesce(jsonb_agg(v order by v), '[]'::jsonb) into result from (
    select distinct v from unnest(cur || added) as v
    where not (v = any (removed))
  ) s;

  stamp_ms := (extract(epoch from clock_timestamp()) * 1000)::bigint;

  update public.events e
  set payload = jsonb_set(
        e.payload,
        '{guests}',
        coalesce((
          select jsonb_agg(
            case when t.g->>'id' = guest_id
              then t.g
                   || jsonb_build_object('arrivedSeats', result)
                   || jsonb_build_object('arrived', to_jsonb(jsonb_array_length(result) > 0))
                   || jsonb_build_object('arrivedAt', to_jsonb(stamp_ms))
              else t.g
            end
            order by t.ord
          )
          from jsonb_array_elements(coalesce(e.payload->'guests', '[]'::jsonb))
               with ordinality as t(g, ord)
        ), '[]'::jsonb)
      ),
      version    = coalesce(e.version, 1) + 1,
      updated_at = now()
  where e.id = ev_id;
end;
$$;

revoke all on function public.hostess_mark_arrival_by_token(text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.hostess_mark_arrival_by_token(text, text, jsonb, jsonb) to anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260930000000_guest_write_hardening.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260930000000_guest_write_hardening
-- Depends on: 20260818000100_album_objects_cap, 20260814020000 (album_add_photo),
--             20260814010000 (submit_rsvp_by_token), 20260929000000 (gifts),
--             20260816010000 (event-site storage policies)
--
-- The third review round (30.9) attacked every anonymous write path against all
-- 52 migrations loaded into Postgres. Five defects, each reproduced there:
--
-- 1. THE ALBUM UPLOAD NEVER NEEDED THE ALBUM LINK. The storage policy checked
--    only that the folder is a real event id and that there is room. Every
--    public link hands out the event id (public_event_by_token returns it, and
--    it is in every event-site photo address), so the gift or RSVP link was
--    enough to fill the album's 5,000 slots — and changing the album link did
--    not stop it. Files uploaded that way never get an album_photos row, so the
--    host can neither see nor delete them: the album stays locked.
--    Now: an album file lives at <event id>/<album token>/<file>, and the
--    policy requires that second folder to be the event's CURRENT album token.
--    Changing the link revokes uploads. (Older files keep their paths; reading
--    and the host's delete are by the first folder, as before.)
--
-- 2. album_add_photo accepted '..' in the path, so an album-link holder could
--    index <event>/../../event-site/<other event>/cover.jpg and make the album
--    show another event's public file. It now also requires the token folder.
--
-- 3. THE LIMITS WERE LOCKOUT TOOLS. Gifts: 60 per event per minute, counted for
--    everyone — one script at a request a second shut the gift page for the
--    whole wedding. RSVP: no rate at all, only the 5,000 total, which a loop
--    reached in seconds and then refused every real guest ("limit reached").
--    Now both are limited PER SENDER (RSVP 30 a minute, gifts 60), keyed on a
--    hash of the client address and the event, kept for one minute and then
--    deleted — AND by a per-event ceiling of 300 a minute that applies to every
--    sender. The ceiling is what bounds a forged address: the address comes
--    from request headers, and whether the first x-forwarded-for hop can be
--    set by the client depends on the gateway (the fourth review measured 40
--    of 40 accepted by rotating it). IPv6 is keyed on its /64, which one
--    subscriber holds whole.
--    Why not 5: at the venue, a hall's wifi — and Israeli mobile carriers —
--    put many guests behind ONE address. "Scan to leave a blessing" from the
--    DJ is fifty guests in a minute from one address, hence 60 for gifts.
--    Fourth review, also: the room check for album files counts the CURRENT
--    album link's folder only, so files dropped there without being indexed
--    (the host cannot see them) are cleared out of the way by changing the
--    link; and album_add_photo's 5,000 is per link for the same reason.
--
-- 4. The event-site bucket had no ceiling: one signed-up account uploaded
--    20,000 files into its own event folder. The editor holds a cover, ten
--    gallery photos and the invitation's photo; 300 objects per event is far
--    past any real use, and it bounds the bill.
--
-- Verified by qa/guestWriteHardeningSql.mjs (Supabase stand-in + every
-- migration, attacks from 30.9 replayed).
-- =============================================================================

-- ── 3. The per-sender throttle ───────────────────────────────────────────────
create table if not exists public.guest_write_throttle (
  kind     text        not null,
  event_id uuid        not null,
  sender   text,                               -- md5(kind:event:address), or null
  at       timestamptz not null default now()
);
create index if not exists idx_guest_write_throttle
  on public.guest_write_throttle (event_id, kind, at);
create index if not exists idx_guest_write_throttle_at
  on public.guest_write_throttle (at);
-- Touched only by the definer functions below. No policy = no direct access.
alter table public.guest_write_throttle enable row level security;
revoke all on table public.guest_write_throttle from public, anon, authenticated;

create or replace function public.guest_throttle(
  k          text,
  ev         uuid,
  per_sender int,
  per_event  int
) returns void language plpgsql volatile security definer set search_path = public as $$
declare
  h  json;
  ip text;
  s  text;
  n  int;
begin
  -- One writer at a time per event and kind, whoever calls: the counts below
  -- are only true under a lock (measured: 44 of 80 simultaneous calls against
  -- a limit of 30 without one).
  perform pg_advisory_xact_lock(hashtextextended('throttle:' || k || ':' || ev::text, 0));

  -- PostgREST puts the request headers here. Absent, empty or not JSON: no
  -- address, and only the per-event ceiling applies.
  begin
    h := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    h := null;
  end;
  ip := nullif(btrim(coalesce(
          h ->> 'cf-connecting-ip',
          nullif(split_part(coalesce(h ->> 'x-forwarded-for', ''), ',', 1), ''),
          h ->> 'x-real-ip',
          '')), '');
  -- One subscriber holds a whole IPv6 /64; keyed per address it is unlimited.
  if ip like '%:%' then
    begin
      ip := network(set_masklen(ip::inet, 64))::text;
    exception when others then
      null;   -- not an address after all: keyed as given
    end;
  end if;
  s := case when ip is null then null else md5(k || ':' || ev::text || ':' || ip) end;

  -- A minute of memory, no more, for EVERY event — not only the one being
  -- written, or a quiet event's rows (hashes of client addresses) stay forever.
  delete from public.guest_write_throttle where at < now() - interval '1 minute';

  -- The ceiling for the event, whoever is sending: a forged address buys at
  -- most this much, and never the 5,000 total in a few seconds.
  select count(*) into n from public.guest_write_throttle
   where event_id = ev and kind = k;
  if n >= per_event then raise exception 'rate limited'; end if;

  if s is not null then
    select count(*) into n from public.guest_write_throttle
     where event_id = ev and kind = k and sender = s;
    if n >= per_sender then raise exception 'rate limited'; end if;
  end if;

  insert into public.guest_write_throttle (kind, event_id, sender) values (k, ev, s);
end; $$;

-- Called only from inside the definer functions below, which run as their
-- owner — so no caller needs it.
revoke all on function public.guest_throttle(text, uuid, int, int) from public, anon, authenticated;

-- ── 3a. Gifts: per sender, not per event ─────────────────────────────────────
-- The body of 20260929000000 with one change: the per-event "60 in a minute"
-- count is replaced by guest_throttle. Everything else — the ₪50 floor, the
-- advisory lock, the client_key double-tap guard, the 5,000 ceiling — is as it
-- was.
create or replace function public.submit_gift_by_token(
  token_value text,
  donor_name  text,
  amount      bigint,
  message     text,
  client_key  text
) returns void language plpgsql volatile security definer set search_path = public as $$
declare
  ev_id uuid;
  n     int;
  nm    text := left(btrim(coalesce(submit_gift_by_token.donor_name, ''), E' \t\r\n\f\v'), 200);
  msg   text := nullif(left(btrim(coalesce(submit_gift_by_token.message, ''), E' \t\r\n\f\v'), 600), '');
  k     text := nullif(left(btrim(coalesce(submit_gift_by_token.client_key, '')), 64), '');
begin
  if token_value is null or char_length(token_value) < 8 then
    raise exception 'invalid token';
  end if;

  select e.id into ev_id
    from public.events e
   where e.gift_token = token_value
   limit 1;

  if ev_id is null then
    raise exception 'invalid token';
  end if;

  if nm = '' then
    raise exception 'name required';
  end if;

  if amount is null or amount < 5000 or amount > 10000000 then
    raise exception 'amount out of range';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('gifts:' || ev_id::text, 0));

  if k is not null then
    if exists (select 1 from public.gifts g where g.event_id = ev_id and g.client_key = k) then
      return;
    end if;
  elsif exists (
    select 1 from public.gifts g
     where g.event_id = ev_id
       and g.donor_name = nm
       and g.amount = submit_gift_by_token.amount
       and coalesce(g.message, '') = coalesce(msg, '')
       and g.created_at > now() - interval '60 seconds'
  ) then
    return;
  end if;

  select count(*) into n from public.gifts where event_id = ev_id;
  if n >= 5000 then
    raise exception 'limit reached';
  end if;

  perform public.guest_throttle('gift', ev_id, 60, 300);

  insert into public.gifts (event_id, donor_name, amount, message, paid, client_key)
  values (ev_id, nm, amount, msg, false, k);
end; $$;

revoke all on function public.submit_gift_by_token(text, text, bigint, text, text) from public;
grant execute on function public.submit_gift_by_token(text, text, bigint, text, text) to anon, authenticated;

-- ── 3b. RSVP: a rate, per sender ─────────────────────────────────────────────
-- The body of 20260814010000 with two additions: a per-event advisory lock (so
-- the counts below are true under simultaneous requests) and guest_throttle.
create or replace function public.submit_rsvp_by_token(
  token_value   text,
  guest_name    text,
  phone         text,
  status        text,
  guests_count  int,
  companions    text[],
  shuttle_id    text,
  meal          text
) returns void language plpgsql volatile security definer set search_path = public as $$
declare
  ev_id uuid;
  n     int;
  comp  jsonb;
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
    (event_id, guest_name, phone, attending, guests_count, status, companions, shuttle_id, meal)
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
         else nullif(left(trim(coalesce(meal, '')), 40), '') end
  );
end; $$;

revoke all on function public.submit_rsvp_by_token(text, text, text, text, int, text[], text, text) from public;
grant execute on function public.submit_rsvp_by_token(text, text, text, text, int, text[], text, text) to anon, authenticated;

-- ── 1. Album uploads need the album link ─────────────────────────────────────
create or replace function public.album_folder_token_ok(folder text, token_folder text)
returns boolean language sql stable security definer set search_path = public as $$
  select token_folder is not null
     and char_length(token_folder) >= 8
     and exists (
       select 1 from public.events e
        where e.id::text = folder
          and e.payload ->> 'albumToken' = token_folder
     );
$$;
revoke all on function public.album_folder_token_ok(text, text) from public;
grant execute on function public.album_folder_token_ok(text, text) to anon, authenticated;

-- Room is counted in the CURRENT link's folder (fourth review 30.9). Counted
-- per event, files dropped there without ever being indexed — the host's album
-- screen lists only indexed photos, so it cannot show or delete them — kept the
-- album full even after the host changed the link.
create or replace function public.album_token_folder_has_room(folder text, token_folder text)
returns boolean language sql stable security definer set search_path = public as $$
  select (
    select count(*) from storage.objects o
     where o.bucket_id = 'event-album'
       and starts_with(o.name, folder || '/' || token_folder || '/')
  ) < 5000;
$$;
revoke all on function public.album_token_folder_has_room(text, text) from public;
grant execute on function public.album_token_folder_has_room(text, text) to anon, authenticated;

drop policy if exists album_objects_insert on storage.objects;
create policy album_objects_insert
  on storage.objects for insert to anon, authenticated
  with check (
    bucket_id = 'event-album'
    and public.album_folder_token_ok((storage.foldername(name))[1], (storage.foldername(name))[2])
    and public.album_token_folder_has_room((storage.foldername(name))[1], (storage.foldername(name))[2])
  );

-- ── 2. album_add_photo: the token folder, and no path tricks ─────────────────
create or replace function public.album_add_photo(
  token_value text, path_value text, uploader_value text
) returns uuid language plpgsql volatile security definer set search_path = public as $$
declare
  ev_id  uuid;
  new_id uuid;
  n      int;
begin
  ev_id := public.album_event_id(token_value);
  if ev_id is null then
    raise exception 'invalid album token' using errcode = '42501';
  end if;
  if path_value is null or char_length(path_value) > 400
     or left(path_value, char_length(ev_id::text || '/' || token_value || '/'))
        <> ev_id::text || '/' || token_value || '/'
     or path_value like '%..%'
     or path_value like '%//%'
     or position(E'\\' in path_value) > 0 then
    raise exception 'path does not belong to this event' using errcode = '42501';
  end if;

  -- Per link, like the room check: after the host changes the link, a flood
  -- indexed under the old one does not hold the album shut.
  select count(*) into n from public.album_photos
   where event_id = ev_id and album_token = token_value;
  if n >= 5000 then raise exception 'limit reached' using errcode = '42501'; end if;

  insert into public.album_photos (event_id, album_token, storage_path, uploader)
  values (ev_id, token_value, path_value,
          nullif(left(btrim(coalesce(uploader_value, '')), 80), ''))
  returning id into new_id;
  return new_id;
end;
$$;

revoke all on function public.album_add_photo(text, text, text) from public;
grant execute on function public.album_add_photo(text, text, text) to anon, authenticated;

-- ── 4. A ceiling on the event-site bucket ────────────────────────────────────
create or replace function public.site_folder_has_room(folder text)
returns boolean language sql stable security definer set search_path = public as $$
  select (
    select count(*) from storage.objects o
     where o.bucket_id = 'event-site'
       and (storage.foldername(o.name))[1] = folder
  ) < 300;
$$;
revoke all on function public.site_folder_has_room(text) from public;
-- anon too: Supabase's default privileges give anon its own EXECUTE on every
-- new function, which `from public` does not reach (fifth review 30.9 — the
-- same trap 20260928000300 describes).
revoke all on function public.site_folder_has_room(text) from anon;
grant execute on function public.site_folder_has_room(text) to authenticated;

drop policy if exists event_site_objects_insert on storage.objects;
create policy event_site_objects_insert
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'event-site'
    and exists (
      select 1 from public.events e
      where e.user_id = auth.uid()
        and (storage.foldername(storage.objects.name))[1] = e.id::text
    )
    and public.site_folder_has_room((storage.foldername(storage.objects.name))[1])
  );

-- ── 5. Internal functions: revoked from PUBLIC too ───────────────────────────
-- 20260928000300 revoked album_event_id and prune_ai_usage from anon and
-- authenticated only, relying on an earlier `revoke … from public`. A function
-- re-created by hand keeps PostgreSQL's default EXECUTE-to-PUBLIC, and anon
-- could call it again (30.9 migration review). Said outright here.
revoke execute on function public.album_event_id(text) from public, anon, authenticated;
revoke execute on function public.prune_ai_usage()     from public, anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260930000100_purge_bad_dates.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260930000100_purge_bad_dates
-- Depends on: 20260817000000_photo_retention
--
-- photo_purge_due guarded its date casts with a shape regex (^\d{4}-\d{2}-\d{2}$).
-- '2026-02-30' and '2026-13-01' have the shape and are not dates: the cast
-- raised 22008 and the WHOLE scan failed. events.date and
-- payload.eventSite.photosKeepUntil are both written by the event's owner, so
-- one signed-in user saving their own event with such a date disabled the
-- photo purge for every account (30.9 contract review, reproduced through
-- PostgREST; סב43). Same function otherwise — only the two date reads change.
--
-- Verified by qa/photoRetentionSql.mjs.
-- =============================================================================

-- A date, or NULL for anything that is not one. Never raises.
create or replace function public.safe_iso_date(v text)
returns date language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if v is null or v !~ '^\d{4}-\d{2}-\d{2}$' then return null; end if;
  return v::date;
exception when others then
  return null;
end; $$;
revoke all on function public.safe_iso_date(text) from public, anon, authenticated;

create or replace function public.photo_purge_due(batch_limit integer default 200)
returns table (event_id uuid, urls text[])
language sql
security definer
set search_path = public, pg_temp
as $$
  select
    e.id,
    array_agg(u.url)
  from public.events e
  -- Every place an event can hold a photo, flattened. The invitation photo
  -- under `announcements` is the LARGEST object an event has (1400px, q0.82) —
  -- collecting the gallery but not this one would clear the payload, report
  -- the event purged, and strand the heaviest file with its only reference
  -- deleted.
  cross join lateral (
    select e.payload->'eventSite'->>'coverPhoto' as url
    union all
    select jsonb_array_elements_text(
      case when jsonb_typeof(e.payload->'eventSite'->'gallery') = 'array'
           then e.payload->'eventSite'->'gallery' else '[]'::jsonb end)
    union all
    select a.value->>'photo'
    from jsonb_each(
      case when jsonb_typeof(e.payload->'announcements') = 'object'
           then e.payload->'announcements' else '{}'::jsonb end) as a
  ) u
  where
    -- Through safe_iso_date, which answers NULL for anything that is not a real
    -- calendar day. The regex this replaces checked the SHAPE only: '2026-02-30'
    -- passed it, then the cast raised and aborted the whole scan — so any
    -- signed-in user could switch retention off for every account by saving
    -- their own event with that date (30.9 review, סב43). And Postgres does not
    -- promise to evaluate an AND left to right, so a guard in front of a cast
    -- is not a guard. A NULL here means "never due", as the old rule meant for
    -- an event with no date.
    public.safe_iso_date(e.date) <= (public.photo_retention_today() - public.photo_retention_days())
    -- `<=`, NOT `<`: on day 30 the host's banner reads "התמונות נמחקות היום"
    -- (see 20260817000000). A postponement the host asked for outranks it.
    and coalesce(public.safe_iso_date(e.payload->'eventSite'->>'photosKeepUntil'), '-infinity'::date)
        <= public.photo_retention_today()
    -- Only real objects. A legacy base64 photo has nothing behind it to remove,
    -- and an event holding only those must not be reported as having work — it
    -- would be finalized, cleared, and the host would lose photos that were
    -- costing nothing.
    and u.url is not null
    and u.url <> ''
    and u.url not like 'data:%'
  group by e.id
  limit batch_limit
$$;

revoke all on function public.photo_purge_due(integer) from public, anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260930000200_collab_phone_width.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260930000200_collab_phone_width
-- Depends on: 20260724000000_collab_live_table, 20260812000000_collab_notes
--
-- The shared family table held a phone of at most 20 characters. The host's
-- guest list has no such limit, and "050-1234567, 052-7654321" — both parents
-- in one field — is 24. The host's own sync pushed it as typed, the CHECK
-- refused it (23514) on every retry, and the host was told to check their
-- connection: that family never reached the table (30.9 contract review,
-- reproduced through PostgREST; סב44). 40, as rsvp_responses.phone already is.
-- The guest-link path truncated at 20 and now truncates at 40; the host's path
-- clips to the same widths in useCollabSync.guestToCollab.
--
-- Verified by qa/collabEventSql.mjs.
-- =============================================================================

alter table public.collab_guests drop constraint if exists collab_guests_phone_check;
alter table public.collab_guests drop constraint if exists ck_collab_phone_len;
alter table public.collab_guests add constraint ck_collab_phone_len
  check (phone is null or char_length(phone) <= 40);

CREATE OR REPLACE FUNCTION public.collab_upsert_by_token(token_value text, row_data jsonb)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  ev_id uuid; row_id uuid; comp jsonb;
  has_notes boolean; note_val text;
BEGIN
  SELECT e.id INTO ev_id FROM public.events e
    WHERE e.collab_token = token_value
      AND char_length(token_value) >= 8
      AND public.collab_is_active(e)
    LIMIT 1;
  IF ev_id IS NULL THEN RAISE EXCEPTION 'invalid token'; END IF;

  row_id := (row_data->>'id')::uuid;
  IF row_id IS NULL THEN RAISE EXCEPTION 'id required'; END IF;

  -- Cap total rows per event so a leaked link can't flood the table.
  IF NOT EXISTS (SELECT 1 FROM public.collab_guests WHERE id = row_id AND event_id = ev_id)
     AND (SELECT count(*) FROM public.collab_guests WHERE event_id = ev_id) >= 5000 THEN
    RAISE EXCEPTION 'row limit reached';
  END IF;

  -- Normalize companions to a bounded jsonb array of ≤80-char strings, in order.
  comp := (
    SELECT COALESCE(jsonb_agg(left(COALESCE(elem, ''), 80) ORDER BY ord), '[]'::jsonb)
    FROM jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(row_data->'companions') = 'array'
           THEN row_data->'companions' ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS a(elem, ord)
    WHERE ord <= 49
  );

  -- Only a STRING is an opinion about the note. Absent key, or JSON null, both
  -- mean "leave the stored value alone" on an existing row.
  has_notes := (row_data ? 'notes') AND jsonb_typeof(row_data->'notes') = 'string';
  note_val  := CASE WHEN has_notes
                    THEN nullif(left(trim(row_data->>'notes'), 500), '')
                    ELSE NULL END;

  INSERT INTO public.collab_guests (id, event_id, name, phone, side, guest_group, guests_count, companions, notes, updated_by, updated_at)
  VALUES (
    row_id, ev_id,
    nullif(left(trim(coalesce(row_data->>'name','')), 120), ''),
    nullif(left(trim(coalesce(row_data->>'phone','')), 40), ''),   -- 40 since 20260930000200
    nullif(left(row_data->>'side', 20), ''),
    nullif(left(row_data->>'guest_group', 60), ''),
    greatest(1, least(50, coalesce((row_data->>'guests_count')::int, 1))),
    comp,
    note_val,
    nullif(left(trim(coalesce(row_data->>'updated_by','')), 80), ''),
    now()
  )
  ON CONFLICT (id) DO UPDATE SET
    name         = excluded.name,
    phone        = excluded.phone,
    side         = excluded.side,
    guest_group  = excluded.guest_group,
    guests_count = excluded.guests_count,
    companions   = excluded.companions,
    notes        = CASE WHEN has_notes THEN excluded.notes
                        ELSE public.collab_guests.notes END,
    updated_by   = excluded.updated_by,
    updated_at   = now()
  WHERE public.collab_guests.event_id = ev_id;  -- never move a row across events
END;
$$;
REVOKE ALL ON FUNCTION public.collab_upsert_by_token(text, jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.collab_upsert_by_token(text, jsonb) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20260930000300_events_version_monotone.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20260930000300_events_version_monotone
-- Depends on: the events.version column (optimistic concurrency, 2026-08)
--
-- THE CLOUD'S VERSION COULD GO DOWN (30.9 multi-device review, reproduced in a
-- browser with two host devices and a greeter; סב46).
--
-- The client pushes `update … set version = <its local counter> where version
-- = <its base>`. The greeter's door RPC raises the cloud version without
-- raising any device's counter, so a device's counter can be BELOW the row's.
-- Its next push, matching on the base, wrote that lower number over the row —
-- and any other device whose base happened to equal it was then accepted
-- WITHOUT a conflict, writing a stale copy over guests the cloud had already
-- taken. Measured: two guests added on the laptop, both accepted by the cloud,
-- gone after the phone's push. In a 300-seed fuzz, 39 runs saw the version
-- fail to rise, and every lost guest, lost arrival mark and revoked link that
-- came back traced to it; forcing the version up removed all of them.
--
-- So the row's version only ever rises: an UPDATE that does not raise it gets
-- the old version + 1. Every writer returns or re-reads the stored version
-- (updateCloudEvent selects it back), so a client learns the real number.
--
-- Verified by qa/guestWriteHardeningSql.mjs.
-- =============================================================================

create or replace function public.events_version_monotone()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.version is null or new.version <= coalesce(old.version, 0) then
    new.version := coalesce(old.version, 0) + 1;
  end if;
  return new;
end; $$;

revoke all on function public.events_version_monotone() from public, anon, authenticated;

drop trigger if exists trg_events_version_monotone on public.events;
create trigger trg_events_version_monotone
  before update on public.events
  for each row execute function public.events_version_monotone();

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261001000000_review_seven_hardening.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20261001000000_review_seven_hardening
-- Depends on: 20260811040000 (claim_ai_call), 20260830000100 (submit_feedback),
--             20260930000000 (submit_gift_by_token), 20260928000500
--             (public_event_by_token), 20260930000100 (safe_iso_date)
--
-- Five findings from the 1.10 triage of the open review items, each measured on
-- a real PostgreSQL 16 before this was written (qa/migrationFlight/m1001.mjs
-- replays them):
--
--   102c  claim_ai_call let concurrent claims past the hourly limit.
--   S7    submit_feedback's 100-per-hour ceiling was GLOBAL: 100 anonymous rows
--         silenced every signed-in host for an hour.
--   C3    a guest who corrected the amount after a send whose answer was lost
--         re-sent with the same client key, was told "sent", and the stored
--         row kept the OLD amount and no blessing.
--   ב6    the album token went to every invite-type link unconditionally; the
--         "from the event day, once the site is published" rule was client-side.
--   102d  29 of 31 SECURITY DEFINER functions in public had a search_path
--         without pg_temp.
--   MG6   (folded in) public_event_by_token cast eventSite.enabled with
--         ::boolean, which raises on a stray value and takes the page down;
--         the door function did the same with a guest's `arrived`.
--   ו2    the greeter's marks now record arrivedBy = 'דיילת'.
--   MG7   the door function's row lock no longer blocks gift/RSVP inserts.
--   102e  the album holds 1,500 photos per link (owner, 2.10).
--   102f  purchase rows survive an account deletion (owner, 2.10).
--
-- Safe to run more than once: every statement is CREATE OR REPLACE or an
-- idempotent ALTER.
-- =============================================================================

-- ── 0. A boolean that never raises ──────────────────────────────────────────
create or replace function public.safe_bool(v text)
returns boolean language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if v is null then return null; end if;
  return v::boolean;
exception when others then
  return null;
end; $$;
revoke all on function public.safe_bool(text) from public, anon, authenticated;

-- ── 1. 102c — claim_ai_call, serialised per user and kind ────────────────────
CREATE OR REPLACE FUNCTION public.claim_ai_call(
  call_kind  text,
  per_hour   int DEFAULT 10,
  per_day    int DEFAULT 30
)
RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  uid       uuid := auth.uid();
  used_hour int;
  used_day  int;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '28000';
  END IF;
  IF call_kind IS NULL OR char_length(call_kind) = 0 OR char_length(call_kind) > 64 THEN
    RAISE EXCEPTION 'call kind required';
  END IF;

  -- Bound what a caller can ask for. These arguments exist so the edge function
  -- can be tuned per endpoint, not so a client can hand itself a bigger budget.
  per_hour := greatest(1, least(COALESCE(per_hour, 10), 100));
  per_day  := greatest(1, least(COALESCE(per_day,  30), 500));

  -- One claim at a time per user and kind. The count and the insert were one
  -- statement, which the original comment took to mean "two concurrent calls
  -- cannot both see 9 used" — under READ COMMITTED they can: each count is
  -- blind to the other's uncommitted insert. Measured: 150 parallel claims
  -- against a limit of 10 → 11 accepted; 40 with transactions held open → 40.
  PERFORM pg_advisory_xact_lock(hashtextextended('ai:' || uid::text || ':' || call_kind, 0));

  WITH ins AS (
    INSERT INTO public.ai_usage (user_id, kind)
    SELECT uid, call_kind
    WHERE (SELECT count(*) FROM public.ai_usage
            WHERE user_id = uid AND kind = call_kind
              AND created_at > now() - interval '1 hour') < per_hour
      AND (SELECT count(*) FROM public.ai_usage
            WHERE user_id = uid AND kind = call_kind
              AND created_at > now() - interval '1 day') < per_day
    RETURNING 1
  )
  SELECT count(*)::int INTO used_hour FROM ins;

  IF used_hour = 0 THEN
    RAISE EXCEPTION 'rate limit reached' USING ERRCODE = '53400';
  END IF;

  SELECT count(*) INTO used_hour FROM public.ai_usage
   WHERE user_id = uid AND kind = call_kind AND created_at > now() - interval '1 hour';
  SELECT count(*) INTO used_day FROM public.ai_usage
   WHERE user_id = uid AND kind = call_kind AND created_at > now() - interval '1 day';

  RETURN least(per_hour - used_hour, per_day - used_day);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_ai_call(text, int, int) FROM public;
GRANT EXECUTE ON FUNCTION public.claim_ai_call(text, int, int) TO authenticated;

-- ── 2. S7 — feedback: the global ceiling applies to anonymous senders only ───
-- A signed-in host gets a ceiling of their own (20 an hour), so a flood of
-- anonymous rows can no longer switch feedback off for everyone. The anonymous
-- ceiling stays global: without an address there is nothing to key it on.
CREATE OR REPLACE FUNCTION public.submit_feedback(
  p_kind       text,
  p_message    text,
  p_contact    text DEFAULT NULL,
  p_route      text DEFAULT NULL,
  p_user_agent text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_message text := nullif(trim(coalesce(p_message, '')), '');
  v_kind    text := lower(trim(coalesce(p_kind, '')));
  v_route   text := left(coalesce(p_route, ''), 200);
  v_uid     uuid := auth.uid();
BEGIN
  IF v_message IS NULL THEN RETURN false; END IF;
  v_message := left(v_message, 4000);

  IF v_kind NOT IN ('bug', 'idea', 'other') THEN
    v_kind := 'other';
  END IF;

  -- Double-tap, not a second opinion.
  IF EXISTS (
    SELECT 1 FROM public.feedback
    WHERE message = v_message
      AND user_id IS NOT DISTINCT FROM v_uid
      AND created_at > now() - interval '10 minutes'
  ) THEN
    RETURN true;
  END IF;

  IF v_uid IS NULL THEN
    IF (SELECT count(*) FROM public.feedback
         WHERE user_id IS NULL AND created_at > now() - interval '1 hour') >= 100 THEN
      RETURN false;
    END IF;
  ELSIF (SELECT count(*) FROM public.feedback
          WHERE user_id = v_uid AND created_at > now() - interval '1 hour') >= 20 THEN
    RETURN false;
  END IF;

  INSERT INTO public.feedback (user_id, kind, message, contact, route, user_agent)
  VALUES (
    v_uid,
    v_kind,
    v_message,
    nullif(left(trim(coalesce(p_contact, '')), 200), ''),
    v_route,
    left(coalesce(p_user_agent, ''), 300)
  );
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_feedback(text, text, text, text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.submit_feedback(text, text, text, text, text) TO anon, authenticated;

-- ── 3. C3 — a corrected gift under the same form key replaces the first ─────
-- The body of 20260930000000 with one change: a key that is already stored is
-- a resend of the SAME form. When its content is unchanged it is a double tap
-- (no-op, as before); when the guest changed the amount, name or blessing it is
-- a correction, and it replaces the stored row — an unpaid declaration only.
-- The key is per form and random; it is not something another guest can know.
create or replace function public.submit_gift_by_token(
  token_value text,
  donor_name  text,
  amount      bigint,
  message     text,
  client_key  text
) returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  ev_id uuid;
  n     int;
  nm    text := left(btrim(coalesce(submit_gift_by_token.donor_name, ''), E' \t\r\n\f\v'), 200);
  msg   text := nullif(left(btrim(coalesce(submit_gift_by_token.message, ''), E' \t\r\n\f\v'), 600), '');
  k     text := nullif(left(btrim(coalesce(submit_gift_by_token.client_key, '')), 64), '');
begin
  if token_value is null or char_length(token_value) < 8 then
    raise exception 'invalid token';
  end if;

  select e.id into ev_id
    from public.events e
   where e.gift_token = token_value
   limit 1;

  if ev_id is null then
    raise exception 'invalid token';
  end if;

  if nm = '' then
    raise exception 'name required';
  end if;

  if amount is null or amount < 5000 or amount > 10000000 then
    raise exception 'amount out of range';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('gifts:' || ev_id::text, 0));

  if k is not null then
    if exists (select 1 from public.gifts g where g.event_id = ev_id and g.client_key = k) then
      update public.gifts g
         set donor_name = nm, amount = submit_gift_by_token.amount, message = msg
       where g.event_id = ev_id and g.client_key = k and g.paid = false
         and (g.donor_name, g.amount, coalesce(g.message, ''))
             is distinct from (nm, submit_gift_by_token.amount, coalesce(msg, ''));
      return;
    end if;
  elsif exists (
    select 1 from public.gifts g
     where g.event_id = ev_id
       and g.donor_name = nm
       and g.amount = submit_gift_by_token.amount
       and coalesce(g.message, '') = coalesce(msg, '')
       and g.created_at > now() - interval '60 seconds'
  ) then
    return;
  end if;

  select count(*) into n from public.gifts where event_id = ev_id;
  if n >= 5000 then
    raise exception 'limit reached';
  end if;

  perform public.guest_throttle('gift', ev_id, 60, 300);

  insert into public.gifts (event_id, donor_name, amount, message, paid, client_key)
  values (ev_id, nm, amount, msg, false, k);
end; $$;

revoke all on function public.submit_gift_by_token(text, text, bigint, text, text) from public;
grant execute on function public.submit_gift_by_token(text, text, bigint, text, text) to anon, authenticated;

-- ── 4. ב6 + MG6 — public_event_by_token ─────────────────────────────────────
-- The body of 20260928000500 with: the album token gated server-side, and
-- every ::boolean cast replaced by safe_bool (a stray value like "maybe" in a payload took
-- the whole public page down with "invalid input syntax for type boolean").
create or replace function public.public_event_by_token(token_type text, token_value text)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date, 'venue', e.venue,
    'bride_name', e.payload->>'brideName', 'groom_name', e.payload->>'groomName',
    'celebrant_name', e.payload->>'celebrantName', 'organization_name', e.payload->>'organizationName',
    'contact_name', e.payload->>'contactName', 'owner_name', e.payload->>'ownerName',
    -- The site, per page (20260928000500):
    --   invite → the whole site, once published (unchanged)
    --   rsvp   → only the RSVP page's own settings, published or not — they
    --            are the host's RSVP settings, not site content — and never
    --            the host's contact phone
    --   others → nothing. The album QR on the tables and the gift link had
    --            been receiving the full published site, contactPhone included.
    'site', case
      when token_type = 'invite' and coalesce(public.safe_bool(e.payload->'eventSite'->>'enabled'), false)
        then e.payload->'eventSite'
      when token_type = 'rsvp' then jsonb_strip_nulls(jsonb_build_object(
        'enabled',     coalesce(public.safe_bool(e.payload->'eventSite'->>'enabled'), false),
        'coverPhoto',  case when coalesce(public.safe_bool(e.payload->'eventSite'->>'enabled'), false)
                            then e.payload->'eventSite'->'coverPhoto' end,
        'rsvpMessage', e.payload->'eventSite'->'rsvpMessage',
        'shuttles',    e.payload->'eventSite'->'shuttles',
        'schedule',    e.payload->'eventSite'->'schedule',
        'sections',    e.payload->'eventSite'->'sections'))
      else null end,
    -- Published announcements, to the page that renders them: the invite
    -- token (/invitation, /save-the-date). A draft never leaves the database.
    'announcements', case when token_type = 'invite' then (
      select jsonb_object_agg(k, v)
        from jsonb_each(coalesce(e.payload->'announcements', '{}'::jsonb)) as a(k, v)
       where coalesce(public.safe_bool(v->>'enabled'), false)
    ) end,
    -- Sibling tokens only where a page actually links onward. The invite page
    -- is the hub and needs RSVP (and, since 20260928000400, the album); the
    -- RSVP page links back to the site. The album and gift pages link to
    -- neither, so they get neither. hostess_token
    -- and collab_token are never exposed here — they unlock the full guest list
    -- with phone numbers.
    'rsvp_token',   case when token_type in ('invite', 'rsvp') then e.rsvp_token   end,
    -- rsvp added 20260928000500: the RSVP success screen has a gift button
    -- that never rendered in production because it never got this (ט2).
    'gift_token',   case when token_type in ('invite', 'gift', 'rsvp') then e.gift_token end,
    'invite_token', case when token_type in ('invite', 'rsvp') then e.invite_token end,
    -- The event site links to the shared album (20260928000400) — from the
    -- day of the event, once the site is published. That rule was enforced
    -- only by the page (ב6, 1.10): the token itself went to every invite-type
    -- link from the day the event was created, so the invitation and the
    -- save-the-date card carried an album anyone could read and upload to.
    'album_token',  case when token_type = 'invite'
                          and coalesce(public.safe_bool(e.payload->'eventSite'->>'enabled'), false)
                          and public.safe_iso_date(e.date) <= (now() at time zone 'Asia/Jerusalem')::date
                     then e.payload->>'albumToken' end)
  from public.events e
  where token_value is not null and char_length(token_value) >= 8
    and case token_type
      when 'rsvp'    then e.rsvp_token    = token_value
      when 'invite'  then e.invite_token  = token_value
      when 'gift'    then e.gift_token    = token_value
      when 'hostess' then e.hostess_token = token_value
      when 'album'   then e.payload->>'albumToken' = token_value
      else false end
  limit 1;
$$;


revoke all on function public.public_event_by_token(text, text) from public;
grant execute on function public.public_event_by_token(text, text) to anon, authenticated;

-- ── 6. ו2 + MG6 + MG7 — the greeter's arrival marks say who made them ───────
-- The body of 20260929000000 with three changes: every seat the greeter's link
-- marks carries arrivedBy = 'דיילת' (the host's own taps already write
-- 'מארח' on the device — 1.10, ו2), the legacy `arrived` flag is read through
-- safe_bool, and the row lock is FOR NO KEY UPDATE — FOR UPDATE also blocked
-- a gift or RSVP insert for the same event (they take a KEY SHARE lock on the
-- event row) for as long as the door call held it. Measured 1.10: blocked
-- under FOR UPDATE, 112ms under FOR NO KEY UPDATE.
create or replace function public.hostess_mark_arrival_by_token(
  token_value text,
  guest_id    text,
  seats       jsonb,
  base        jsonb
)
returns void
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  ev_id      uuid;
  seat_count int;
  legacy_all boolean;
  want       int[];
  was        int[];
  cur        int[];
  added      int[];
  removed    int[];
  result     jsonb;
  stamp_ms   bigint;
begin
  -- FOR NO KEY UPDATE: a second greeter's request waits here and then reads the
  -- first one's result, instead of writing back over it from a stale read.
  select e.id into ev_id
  from public.events e
  where token_value is not null
    and char_length(token_value) >= 8
    and e.hostess_token = token_value
    and public.hostess_writes_active(e)
  limit 1
  for no key update;
  if ev_id is null then raise exception 'invalid token'; end if;

  if guest_id is null or char_length(guest_id) = 0 or char_length(guest_id) > 64 then
    raise exception 'guest id required';
  end if;

  select greatest(1, coalesce((g->>'count')::int, 1)),
         coalesce(jsonb_typeof(g->'arrivedSeats') <> 'array' or g->'arrivedSeats' is null, true)
           and coalesce(public.safe_bool(g->>'arrived'), false)
    into seat_count, legacy_all
  from public.events e,
       jsonb_array_elements(coalesce(e.payload->'guests', '[]'::jsonb)) g
  where e.id = ev_id and g->>'id' = guest_id
  limit 1;
  if seat_count is null then raise exception 'guest not found'; end if;

  select coalesce(array_agg(distinct v), '{}') into want from (
    select case when x ~ '^[0-9]{1,3}$' then x::int end as v
    from jsonb_array_elements_text(case when jsonb_typeof(seats) = 'array' then seats else '[]'::jsonb end) as x
  ) s where v >= 0 and v < seat_count;

  select coalesce(array_agg(distinct v), '{}') into was from (
    select case when x ~ '^[0-9]{1,3}$' then x::int end as v
    from jsonb_array_elements_text(case when jsonb_typeof(base) = 'array' then base else '[]'::jsonb end) as x
  ) s where v >= 0 and v < seat_count;

  if legacy_all then
    -- arrived: true from before per-seat check-in = every seat (arrivedSeatsOf).
    cur := array(select generate_series(0, seat_count - 1));
  else
    select coalesce(array_agg(distinct v), '{}') into cur from (
      select case when x ~ '^[0-9]{1,3}$' then x::int end as v
      from public.events e,
           jsonb_array_elements(coalesce(e.payload->'guests', '[]'::jsonb)) g,
           jsonb_array_elements_text(case when jsonb_typeof(g->'arrivedSeats') = 'array'
                                          then g->'arrivedSeats' else '[]'::jsonb end) as x
      where e.id = ev_id and g->>'id' = guest_id
    ) s where v >= 0 and v < seat_count;
  end if;

  -- The two differences first, each on its own — EXCEPT chains associate to
  -- the left, so writing them inline would compute the wrong set.
  added   := array(select unnest(want) except select unnest(was));
  removed := array(select unnest(was)  except select unnest(want));

  select coalesce(jsonb_agg(v order by v), '[]'::jsonb) into result from (
    select distinct v from unnest(cur || added) as v
    where not (v = any (removed))
  ) s;

  stamp_ms := (extract(epoch from clock_timestamp()) * 1000)::bigint;

  update public.events e
  set payload = jsonb_set(
        e.payload,
        '{guests}',
        coalesce((
          select jsonb_agg(
            case when t.g->>'id' = guest_id
              then t.g
                   || jsonb_build_object('arrivedSeats', result)
                   || jsonb_build_object('arrived', to_jsonb(jsonb_array_length(result) > 0))
                   || jsonb_build_object('arrivedAt', to_jsonb(stamp_ms))
                   || jsonb_build_object('arrivedBy', 'דיילת')
              else t.g
            end
            order by t.ord
          )
          from jsonb_array_elements(coalesce(e.payload->'guests', '[]'::jsonb))
               with ordinality as t(g, ord)
        ), '[]'::jsonb)
      ),
      version    = coalesce(e.version, 1) + 1,
      updated_at = now()
  where e.id = ev_id;
end;
$$;

revoke all on function public.hostess_mark_arrival_by_token(text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.hostess_mark_arrival_by_token(text, text, jsonb, jsonb) to anon, authenticated;

-- ── 7. 102e — the album holds 1,500 photos per link, not 5,000 ──────────────
-- Owner's decision (2.10). Anyone holding the album link (or the site link,
-- from the event day) can upload; at 10MB a file, 5,000 was 50GB per link.
-- 1,500 is still far more than a wedding produces. Both checks move: the
-- storage room check and the index row. Changing the link starts a fresh
-- 1,500, as before.
create or replace function public.album_token_folder_has_room(folder text, token_folder text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select (
    select count(*) from storage.objects o
     where o.bucket_id = 'event-album'
       and starts_with(o.name, folder || '/' || token_folder || '/')
  ) < 1500;
$$;
revoke all on function public.album_token_folder_has_room(text, text) from public;
grant execute on function public.album_token_folder_has_room(text, text) to anon, authenticated;

create or replace function public.album_add_photo(
  token_value text, path_value text, uploader_value text
) returns uuid language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  ev_id  uuid;
  new_id uuid;
  n      int;
begin
  ev_id := public.album_event_id(token_value);
  if ev_id is null then
    raise exception 'invalid album token' using errcode = '42501';
  end if;
  if path_value is null or char_length(path_value) > 400
     or left(path_value, char_length(ev_id::text || '/' || token_value || '/'))
        <> ev_id::text || '/' || token_value || '/'
     or path_value like '%..%'
     or path_value like '%//%'
     or position(E'\\' in path_value) > 0 then
    raise exception 'path does not belong to this event' using errcode = '42501';
  end if;

  -- Per link, like the room check: after the host changes the link, a flood
  -- indexed under the old one does not hold the album shut.
  select count(*) into n from public.album_photos
   where event_id = ev_id and album_token = token_value;
  if n >= 1500 then raise exception 'limit reached' using errcode = '42501'; end if;

  insert into public.album_photos (event_id, album_token, storage_path, uploader)
  values (ev_id, token_value, path_value,
          nullif(left(btrim(coalesce(uploader_value, '')), 80), ''))
  returning id into new_id;
  return new_id;
end;
$$;
revoke all on function public.album_add_photo(text, text, text) from public;
grant execute on function public.album_add_photo(text, text, text) to anon, authenticated;

-- ── 8. 102f — purchase records outlive the account (owner, 2.10) ────────────
-- subscriptions.user_id cascaded from profiles, which cascade from
-- auth.users: deleting an account deleted its purchase rows — the records the
-- tax rules require us to keep. The row now stays, with user_id NULL, as the
-- event_id link already does (20260928000000). The privacy page says so.
alter table public.subscriptions alter column user_id drop not null;
alter table public.subscriptions drop constraint if exists subscriptions_user_id_fkey;
alter table public.subscriptions
  add constraint subscriptions_user_id_fkey
  foreign key (user_id) references public.profiles (id) on delete set null;

-- ── 5. 102d — pg_temp last on every SECURITY DEFINER search_path ────────────
-- A definer function resolves unqualified names through search_path; with
-- pg_temp left implicit it is searched FIRST, so a session that can create a
-- temp table can shadow public.events inside a definer function. Nothing that
-- reaches PostgREST can run CREATE TEMP TABLE — this is hardening, not a hole.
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

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261003000000_rebrand_unica_plan.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
--  Rebrand — app_settings.product_name → "Unica Plan"
--  WORKPLAN 128 (owner, 3.10). Runs after 20261001000000.
-- =============================================================================
--
--  WHAT THIS IS FOR
--  The product is renamed "Unica Plan" (English only, everywhere). The app
--  reads COMPANY.name from src/data/company.js; the database is the one place
--  that change cannot reach. `app_settings.product_name` is what the admin
--  Settings screen loads, seeded "רוויה" by 20260830000000.
--
--  New file rather than an edit: 20260830000000 has run in production, and a
--  migration that has run is history (see that file's own note).
--
--  SAFE TO RE-RUN. The UPDATE touches ONLY rows still holding a former name —
--  a name an operator typed into the Settings screen is a real choice and is
--  not overwritten.
-- =============================================================================

-- 1. The column default, for any future row.
ALTER TABLE public.app_settings
  ALTER COLUMN product_name SET DEFAULT 'Unica Plan';

-- 2. The seeded singleton the admin screen actually reads.
UPDATE public.app_settings
   SET product_name = 'Unica Plan'
 WHERE product_name IN ('רוויה', 'כוכב השולחן');

-- Verify (expects one row, product_name = 'Unica Plan'):
--   SELECT id, product_name FROM public.app_settings;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261004000000_abuse_caps.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20261004000000_abuse_caps
-- Depends on: 20260524000000 (events, is_admin), 20260524000002 (app_settings),
--             20260811040000 + 20261001000000 (ai_usage, claim_ai_call)
--
-- Two ceilings the server never had (audit 3.10, S1 and S4).
--
-- S1  A signed-in account could write as many events, as large, as it liked.
--     The insert policy checks only `user_id = auth.uid()`; the 500 in the app
--     (CLOUD_EVENTS_LIMIT) is a READ limit in the browser. The audit inserted
--     five 9.6 MB events as one user with curl. Now a trigger refuses, for a
--     host's own writes through the API:
--       • the 501st event of one account          (max_events_per_user, 500)
--       • one event's payload above 8 MB           (max_event_payload_bytes)
--       • an account's events above 100 MB stored  (max_user_payload_bytes)
--     Measured before choosing (qa/abuseCapsSql.mjs builds them with the app's
--     own normalizeEvent + cloud mapper): a 2,500-guest wedding with every
--     field filled is 1.48 MB of payload text and 0.56 MB stored; the same
--     event with 13 photos embedded as base64 (guest mode, before the first
--     sync) is 4.5 MB — and a browser's localStorage, where every event lives
--     first, holds about 5 million characters for ALL of them. 500 matches the
--     app's read limit, so a full account is never cut off on load.
--
--     NOTHING EXISTING BREAKS. A trigger, not a CHECK: rows already above a
--     ceiling stay, and stay editable — an update is refused only when it
--     GROWS an event that is (or would be) over a ceiling. Shrinking always
--     passes. Only writes made as `authenticated` (a host through the API) are
--     checked; the door and shared-table functions run as their owner, the
--     edge functions as service_role, the SQL editor as postgres, and an
--     admin's own writes are exempt.
--
--     The error says `event_quota:<count|size|total>` (the app keys its Hebrew
--     message on that) with a Hebrew HINT. The event stays on the host's device.
--
-- S4  The AI floor-plan reading had per-user limits only (10 an hour, 30 a
--     day), and every signed-up account gets them: the Anthropic key is live.
--     claim_ai_call now also refuses past a GLOBAL ceiling per 24 hours
--     (ai_daily_global_cap, 300), raised as 53400 'global ai limit reached'.
--
-- THE CEILINGS ARE SETTINGS, not constants — raise one with an UPDATE:
--   update public.app_settings set ai_daily_global_cap = 500
--    where id = '00000000-0000-0000-0000-000000000001';
--
-- Safe to run more than once: ADD COLUMN IF NOT EXISTS, CREATE OR REPLACE,
-- DROP TRIGGER IF EXISTS + CREATE, CREATE INDEX IF NOT EXISTS.
-- Checks: supabase/checks/preflight_20261004.sql (FIRST, read-only) and
-- postflight_20261004.sql. Replayed by qa/abuseCapsSql.mjs.
-- =============================================================================

-- ── 1. The ceilings, as settings ─────────────────────────────────────────────
alter table public.app_settings
  add column if not exists max_events_per_user     integer not null default 500,
  add column if not exists max_event_payload_bytes bigint  not null default 8000000,
  add column if not exists max_user_payload_bytes  bigint  not null default 100000000,
  add column if not exists ai_daily_global_cap     integer not null default 300;

-- app_settings is admin-only under RLS; the trigger runs as the host. This
-- returns the four numbers and nothing else (none of them is a secret), with
-- the defaults if the settings row is missing.
create or replace function public.usage_caps()
returns table (max_events integer, max_payload_bytes bigint, max_user_bytes bigint, ai_daily_global integer)
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(s.max_events_per_user, 500),
         coalesce(s.max_event_payload_bytes, 8000000),
         coalesce(s.max_user_payload_bytes, 100000000),
         coalesce(s.ai_daily_global_cap, 300)
    from (select 1) one
    left join public.app_settings s on s.id = '00000000-0000-0000-0000-000000000001';
$$;
revoke all on function public.usage_caps() from public, anon;
grant execute on function public.usage_caps() to authenticated, service_role;

-- ── 2. S1 — the events trigger ───────────────────────────────────────────────
-- SECURITY INVOKER on purpose: `current_user` must be the WRITER. Its reads of
-- public.events run under the writer's RLS, which for a host is exactly their
-- own rows — the rows being counted.
create or replace function public.events_enforce_caps()
returns trigger language plpgsql volatile set search_path = public, pg_temp as $$
declare
  c        record;
  n        integer;
  new_size bigint;
  old_size bigint;
  stored   bigint;
begin
  if current_user <> 'authenticated' then
    return new;
  end if;

  select * into c from public.usage_caps();

  -- (a) How many events. Serialised per account, or two creates at 499 both
  -- pass. Under READ COMMITTED the count below is a new statement, so after
  -- the lock it sees the other create's committed row.
  if tg_op = 'INSERT' or new.user_id is distinct from old.user_id then
    perform pg_advisory_xact_lock(hashtextextended('events:' || coalesce(new.user_id::text, ''), 0));
    select count(*) into n from public.events
     where user_id = new.user_id and id is distinct from new.id;
    if n >= c.max_events and not public.is_admin() then
      raise exception 'event_quota:count — at most % events per account', c.max_events
        using hint = format('הגעתם למספר האירועים המרבי בחשבון (%s).', c.max_events);
    end if;
  end if;

  -- (b) One event's size — the text the client sent, as the preflight measures.
  new_size := coalesce(octet_length(new.payload::text), 0);
  if new_size > c.max_payload_bytes then
    if tg_op = 'UPDATE' then old_size := coalesce(octet_length(old.payload::text), 0); end if;
    if (tg_op = 'INSERT' or new_size > old_size) and not public.is_admin() then
      raise exception 'event_quota:size — payload is % bytes, the ceiling is %', new_size, c.max_payload_bytes
        using hint = 'האירוע גדול מכדי להישמר בענן.';
    end if;
  end if;

  -- (c) The account's total, as stored on disk (pg_column_size reads the
  -- stored, compressed size without unpacking any row).
  select coalesce(sum(pg_column_size(payload)), 0) into stored
    from public.events where user_id = new.user_id and id is distinct from new.id;
  if stored + new_size > c.max_user_bytes then
    if tg_op = 'UPDATE' and old_size is null then old_size := coalesce(octet_length(old.payload::text), 0); end if;
    if (tg_op = 'INSERT' or new_size > old_size) and not public.is_admin() then
      raise exception 'event_quota:total — the account holds % bytes, the ceiling is %', stored + new_size, c.max_user_bytes
        using hint = 'נגמר מקום האחסון בענן בחשבון.';
    end if;
  end if;

  return new;
end; $$;
revoke all on function public.events_enforce_caps() from public, anon, authenticated;

drop trigger if exists trg_events_enforce_caps on public.events;
create trigger trg_events_enforce_caps
  before insert or update on public.events
  for each row execute function public.events_enforce_caps();

-- ── 3. S4 — claim_ai_call with a global ceiling ──────────────────────────────
-- The body of 20261001000000 (per-user lock, 10/hour, 30/day, clamped
-- arguments) plus the global count. Locks are always taken in the same order —
-- the user's, then the global one — so two claims cannot deadlock.
create index if not exists ai_usage_created_at on public.ai_usage (created_at);

CREATE OR REPLACE FUNCTION public.claim_ai_call(
  call_kind  text,
  per_hour   int DEFAULT 10,
  per_day    int DEFAULT 30
)
RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  uid         uuid := auth.uid();
  used_hour   int;
  used_day    int;
  used_global int;
  global_cap  int;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '28000';
  END IF;
  IF call_kind IS NULL OR char_length(call_kind) = 0 OR char_length(call_kind) > 64 THEN
    RAISE EXCEPTION 'call kind required';
  END IF;

  per_hour := greatest(1, least(COALESCE(per_hour, 10), 100));
  per_day  := greatest(1, least(COALESCE(per_day,  30), 500));

  PERFORM pg_advisory_xact_lock(hashtextextended('ai:' || uid::text || ':' || call_kind, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('ai:global', 0));

  -- Every kind, every account: this is the bill, not one host's share of it.
  SELECT ai_daily_global INTO global_cap FROM public.usage_caps();
  SELECT count(*) INTO used_global FROM public.ai_usage
   WHERE created_at > now() - interval '1 day';
  IF used_global >= global_cap THEN
    RAISE EXCEPTION 'global ai limit reached' USING ERRCODE = '53400',
      HINT = 'שירות הזיהוי האוטומטי עמוס היום.';
  END IF;

  WITH ins AS (
    INSERT INTO public.ai_usage (user_id, kind)
    SELECT uid, call_kind
    WHERE (SELECT count(*) FROM public.ai_usage
            WHERE user_id = uid AND kind = call_kind
              AND created_at > now() - interval '1 hour') < per_hour
      AND (SELECT count(*) FROM public.ai_usage
            WHERE user_id = uid AND kind = call_kind
              AND created_at > now() - interval '1 day') < per_day
    RETURNING 1
  )
  SELECT count(*)::int INTO used_hour FROM ins;

  IF used_hour = 0 THEN
    RAISE EXCEPTION 'rate limit reached' USING ERRCODE = '53400';
  END IF;

  SELECT count(*) INTO used_hour FROM public.ai_usage
   WHERE user_id = uid AND kind = call_kind AND created_at > now() - interval '1 hour';
  SELECT count(*) INTO used_day FROM public.ai_usage
   WHERE user_id = uid AND kind = call_kind AND created_at > now() - interval '1 day';

  RETURN least(per_hour - used_hour, per_day - used_day);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_ai_call(text, int, int) FROM public;
GRANT EXECUTE ON FUNCTION public.claim_ai_call(text, int, int) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261006000000_reception_time.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- 137 — the guest pages' Hebrew date follows the event's start time.
--
-- Owner, 6.10: "מה שצריך להופיע זה התאריך העברי המדויק לאותו זמן של האירוע".
-- The host now enters "שעת קבלת פנים" in the event details (payload
-- receptionTime). This is the body of public_event_by_token from
-- 20261001000000_review_seven_hardening.sql, unchanged except for one new
-- key, reception_time — validated as HH:MM here so the page never receives
-- anything else. Until this runs the pages fall back to the first time in
-- the event site's schedule, and with neither they print the daytime date.

create or replace function public.public_event_by_token(token_type text, token_value text)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date, 'venue', e.venue,
    'bride_name', e.payload->>'brideName', 'groom_name', e.payload->>'groomName',
    'celebrant_name', e.payload->>'celebrantName', 'organization_name', e.payload->>'organizationName',
    'contact_name', e.payload->>'contactName', 'owner_name', e.payload->>'ownerName',
    -- 137 (owner, 6.10): the host's "שעת קבלת פנים", so the guest pages print
    -- the Hebrew date of the moment the event starts (after sunset it is the
    -- next day's). A wall-clock time, nothing personal; every page gets it.
    'reception_time', case when e.payload->>'receptionTime' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
                           then e.payload->>'receptionTime' end,
    -- The site, per page (20260928000500):
    --   invite → the whole site, once published (unchanged)
    --   rsvp   → only the RSVP page's own settings, published or not — they
    --            are the host's RSVP settings, not site content — and never
    --            the host's contact phone
    --   others → nothing. The album QR on the tables and the gift link had
    --            been receiving the full published site, contactPhone included.
    'site', case
      when token_type = 'invite' and coalesce(public.safe_bool(e.payload->'eventSite'->>'enabled'), false)
        then e.payload->'eventSite'
      when token_type = 'rsvp' then jsonb_strip_nulls(jsonb_build_object(
        'enabled',     coalesce(public.safe_bool(e.payload->'eventSite'->>'enabled'), false),
        'coverPhoto',  case when coalesce(public.safe_bool(e.payload->'eventSite'->>'enabled'), false)
                            then e.payload->'eventSite'->'coverPhoto' end,
        'rsvpMessage', e.payload->'eventSite'->'rsvpMessage',
        'shuttles',    e.payload->'eventSite'->'shuttles',
        'schedule',    e.payload->'eventSite'->'schedule',
        'sections',    e.payload->'eventSite'->'sections'))
      else null end,
    -- Published announcements, to the page that renders them: the invite
    -- token (/invitation, /save-the-date). A draft never leaves the database.
    'announcements', case when token_type = 'invite' then (
      select jsonb_object_agg(k, v)
        from jsonb_each(coalesce(e.payload->'announcements', '{}'::jsonb)) as a(k, v)
       where coalesce(public.safe_bool(v->>'enabled'), false)
    ) end,
    -- Sibling tokens only where a page actually links onward. The invite page
    -- is the hub and needs RSVP (and, since 20260928000400, the album); the
    -- RSVP page links back to the site. The album and gift pages link to
    -- neither, so they get neither. hostess_token
    -- and collab_token are never exposed here — they unlock the full guest list
    -- with phone numbers.
    'rsvp_token',   case when token_type in ('invite', 'rsvp') then e.rsvp_token   end,
    -- rsvp added 20260928000500: the RSVP success screen has a gift button
    -- that never rendered in production because it never got this (ט2).
    'gift_token',   case when token_type in ('invite', 'gift', 'rsvp') then e.gift_token end,
    'invite_token', case when token_type in ('invite', 'rsvp') then e.invite_token end,
    -- The event site links to the shared album (20260928000400) — from the
    -- day of the event, once the site is published. That rule was enforced
    -- only by the page (ב6, 1.10): the token itself went to every invite-type
    -- link from the day the event was created, so the invitation and the
    -- save-the-date card carried an album anyone could read and upload to.
    'album_token',  case when token_type = 'invite'
                          and coalesce(public.safe_bool(e.payload->'eventSite'->>'enabled'), false)
                          and public.safe_iso_date(e.date) <= (now() at time zone 'Asia/Jerusalem')::date
                     then e.payload->>'albumToken' end)
  from public.events e
  where token_value is not null and char_length(token_value) >= 8
    and case token_type
      when 'rsvp'    then e.rsvp_token    = token_value
      when 'invite'  then e.invite_token  = token_value
      when 'gift'    then e.gift_token    = token_value
      when 'hostess' then e.hostess_token = token_value
      when 'album'   then e.payload->>'albumToken' = token_value
      else false end
  limit 1;
$$;


revoke all on function public.public_event_by_token(text, text) from public;
grant execute on function public.public_event_by_token(text, text) to anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261208000000_card_logo_retention.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- 171 — the printed cards' logo / background is deleted with the event's photos.
--
-- The host can now put a logo or a background image on the name and table
-- cards (payload cardDesign.logo). It is uploaded to the same `event-site`
-- bucket, under the same `<eventId>/` folder, as the event site's photos, so
-- the storage policies already cover it. What did not know about it is the
-- nightly retention: photo_purge_due listed only the cover, the gallery and
-- the invitation photos, so a logo would have outlived its event forever and
-- never been counted in the host's "photos are deleted in N days" notice.
--
-- Both functions are their latest bodies (photo_purge_due from
-- 20260930000100_purge_bad_dates.sql, photo_purge_finalize from
-- 20260817000000_photo_retention.sql) with one addition each. The client-side
-- list (src/utils/photoRetention.js eventPhotoUrls) gained the same line.
-- Until this runs, a logo is simply kept; nothing breaks.

create or replace function public.photo_purge_due(batch_limit integer default 200)
returns table (event_id uuid, urls text[])
language sql
security definer
set search_path = public, pg_temp
as $$
  select
    e.id,
    array_agg(u.url)
  from public.events e
  -- Every place an event can hold a photo, flattened. The invitation photo
  -- under `announcements` is the LARGEST object an event has (1400px, q0.82) —
  -- collecting the gallery but not this one would clear the payload, report
  -- the event purged, and strand the heaviest file with its only reference
  -- deleted.
  cross join lateral (
    select e.payload->'eventSite'->>'coverPhoto' as url
    union all
    select jsonb_array_elements_text(
      case when jsonb_typeof(e.payload->'eventSite'->'gallery') = 'array'
           then e.payload->'eventSite'->'gallery' else '[]'::jsonb end)
    union all
    select a.value->>'photo'
    from jsonb_each(
      case when jsonb_typeof(e.payload->'announcements') = 'object'
           then e.payload->'announcements' else '{}'::jsonb end) as a
    union all
    -- 171: the printed cards' logo / background image. Same bucket, same
    -- `<eventId>/` folder; without this line it outlives the event forever.
    select e.payload->'cardDesign'->>'logo'
  ) u
  where
    -- Through safe_iso_date, which answers NULL for anything that is not a real
    -- calendar day. The regex this replaces checked the SHAPE only: '2026-02-30'
    -- passed it, then the cast raised and aborted the whole scan — so any
    -- signed-in user could switch retention off for every account by saving
    -- their own event with that date (30.9 review, סב43). And Postgres does not
    -- promise to evaluate an AND left to right, so a guard in front of a cast
    -- is not a guard. A NULL here means "never due", as the old rule meant for
    -- an event with no date.
    public.safe_iso_date(e.date) <= (public.photo_retention_today() - public.photo_retention_days())
    -- `<=`, NOT `<`: on day 30 the host's banner reads "התמונות נמחקות היום"
    -- (see 20260817000000). A postponement the host asked for outranks it.
    and coalesce(public.safe_iso_date(e.payload->'eventSite'->>'photosKeepUntil'), '-infinity'::date)
        <= public.photo_retention_today()
    -- Only real objects. A legacy base64 photo has nothing behind it to remove,
    -- and an event holding only those must not be reported as having work — it
    -- would be finalized, cleared, and the host would lose photos that were
    -- costing nothing.
    and u.url is not null
    and u.url <> ''
    and u.url not like 'data:%'
  group by e.id
  limit batch_limit
$$;

create or replace function public.photo_purge_finalize(ev_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  site jsonb;
  ann  jsonb;
begin
  select
    case when jsonb_typeof(e.payload->'eventSite') = 'object'
         then e.payload->'eventSite' else '{}'::jsonb end,
    case when jsonb_typeof(e.payload->'announcements') = 'object'
         then e.payload->'announcements' else null end
  into site, ann
  from public.events e where e.id = ev_id;

  if not found then return; end if;

  site := site
       || jsonb_build_object('coverPhoto', null)
       || jsonb_build_object('gallery', '[]'::jsonb)
       -- Cleared too: a postponement that has already lapsed would otherwise
       -- sit in the payload forever, and a host who postponed once would see
       -- a stale "kept until" date on an event whose photos are long gone.
       || jsonb_build_object('photosKeepUntil', null)
       || jsonb_build_object('photosPurgedAt',
            to_jsonb(to_char(now() at time zone 'Asia/Jerusalem', 'YYYY-MM-DD')));

  if ann is not null then
    select jsonb_object_agg(k, v || jsonb_build_object('photo', null))
      into ann
      from jsonb_each(ann) as t(k, v);
  end if;

  update public.events e
  set payload = jsonb_set(
        case when ann is null then e.payload
             else jsonb_set(e.payload, '{announcements}', ann) end,
        '{eventSite}', site)
      -- 171: the cards' logo goes with the rest. Only when the design is an
      -- object — jsonb_set on a missing path would create a stub.
      #- case when jsonb_typeof(e.payload->'cardDesign') = 'object'
              then '{cardDesign,logo}'::text[] else '{__none__}'::text[] end
        -- THE PAYLOAD'S OWN updatedAt, not just the column.
        --
        -- mapCloudEventToLocalEvent reads `updatedAt` out of the PAYLOAD, and
        -- mergeCloudWithLocal gives the whole `eventSite` object to whichever
        -- side's updatedAt is newer. Bumping only the column — which is what
        -- every other definer function in this schema does, correctly, because
        -- they all touch collections that are merged row-by-row — would leave
        -- any host with an older local copy winning the merge and pushing the
        -- deleted URLs straight back into the cloud. The photos would be gone
        -- and the event would point at them forever.
        || jsonb_build_object('updatedAt', (extract(epoch from now()) * 1000)::bigint),
      -- Bump the version so an open tab's next optimistic push conflicts and
      -- re-pulls instead of silently overwriting the purge.
      version    = coalesce(e.version, 1) + 1,
      updated_at = now()
  where e.id = ev_id;
end;
$$;

revoke all on function public.photo_purge_due(integer)   from public, anon, authenticated;
revoke all on function public.photo_purge_finalize(uuid) from public, anon, authenticated;
grant execute on function public.photo_purge_due(integer)   to service_role;
grant execute on function public.photo_purge_finalize(uuid) to service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261210000000_ai_event_cap.sql
-- ═══════════════════════════════════════════════════════════════════════════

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

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261211000000_ai_usage_event_delete.sql
-- ═══════════════════════════════════════════════════════════════════════════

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

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261212000000_event_site_pdf.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- 151 — the event-site bucket takes a PDF, up to 10MB.
--
-- The host can upload a ready-made invitation / save-the-date (Canva and the
-- like) as an image or a PDF (owner 12.12: "גם וגם"). It goes to the same
-- `event-site` bucket and `<eventId>/` folder as the site's photos, so the
-- folder policies (20260816010000, 20260930000000) already cover writing,
-- deleting and the 300-file ceiling, and deleting the event already takes it
-- (src/utils/eventFiles.js lists the whole folder).
--
-- The bucket accepted images only, 5MB each (20260816000000), so a PDF was
-- refused by type. Canva's standard PDF of one page is well under 5MB; its
-- print PDF of the same page runs larger, so the per-object limit goes to
-- 10MB. The client still re-encodes every IMAGE before upload (~0.3MB), so
-- nothing changes for photos; what does change is the worst case an abusive
-- account can store in one event folder: 300 x 10MB instead of 300 x 5MB.
--
-- Until this runs, a PDF upload is refused and the host is told so under the
-- button; an image upload works. Idempotent.

update storage.buckets
   set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
       file_size_limit    = 10485760
 where id = 'event-site';

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261212000100_ready_invitation_retention.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- 151 — a ready-made invitation is deleted with the event's photos.
--
-- The host's own invitation / save-the-date file (image or PDF) lives at
-- payload announcements.<kind>.ready = { kind, src, ... }, in the `event-site`
-- bucket under the event's folder (the bucket takes PDFs since
-- 20261212000000_event_site_pdf.sql). The nightly retention listed the cover,
-- the gallery, each announcement's photo and the cards' logo, so a ready file
-- would have outlived its event forever and never been counted in the host's
-- "photos are deleted in N days" notice.
--
-- Both functions are their latest bodies (20261208000000_card_logo_retention
-- .sql) with the ready file added; finalize also puts each page back to
-- "design", whose text and design were kept all along. The client-side list
-- (src/utils/photoRetention.js eventPhotoUrls) gained the same line. Until
-- this runs, a ready file is simply kept past the retention date.

create or replace function public.photo_purge_due(batch_limit integer default 200)
returns table (event_id uuid, urls text[])
language sql
security definer
set search_path = public, pg_temp
as $$
  select
    e.id,
    array_agg(u.url)
  from public.events e
  -- Every place an event can hold a photo, flattened. The invitation photo
  -- under `announcements` is the LARGEST object an event has (1400px, q0.82) —
  -- collecting the gallery but not this one would clear the payload, report
  -- the event purged, and strand the heaviest file with its only reference
  -- deleted.
  cross join lateral (
    select e.payload->'eventSite'->>'coverPhoto' as url
    union all
    select jsonb_array_elements_text(
      case when jsonb_typeof(e.payload->'eventSite'->'gallery') = 'array'
           then e.payload->'eventSite'->'gallery' else '[]'::jsonb end)
    union all
    select a.value->>'photo'
    from jsonb_each(
      case when jsonb_typeof(e.payload->'announcements') = 'object'
           then e.payload->'announcements' else '{}'::jsonb end) as a
    union all
    -- 151: the host's own ready-made invitation / save-the-date (image or
    -- PDF). Same bucket, same folder. `->` on a non-object answers NULL, which
    -- the filter below drops.
    select a.value->'ready'->>'src'
    from jsonb_each(
      case when jsonb_typeof(e.payload->'announcements') = 'object'
           then e.payload->'announcements' else '{}'::jsonb end) as a
    where jsonb_typeof(a.value) = 'object'
    union all
    -- 171: the printed cards' logo / background image. Same bucket, same
    -- `<eventId>/` folder; without this line it outlives the event forever.
    select e.payload->'cardDesign'->>'logo'
  ) u
  where
    -- Through safe_iso_date, which answers NULL for anything that is not a real
    -- calendar day (30.9 review, סב43). A NULL here means "never due".
    public.safe_iso_date(e.date) <= (public.photo_retention_today() - public.photo_retention_days())
    -- `<=`, NOT `<`: on day 30 the host's banner reads "התמונות נמחקות היום"
    -- (see 20260817000000). A postponement the host asked for outranks it.
    and coalesce(public.safe_iso_date(e.payload->'eventSite'->>'photosKeepUntil'), '-infinity'::date)
        <= public.photo_retention_today()
    -- Only real objects. A legacy base64 photo has nothing behind it to remove.
    and u.url is not null
    and u.url <> ''
    and u.url not like 'data:%'
  group by e.id
  limit batch_limit
$$;

create or replace function public.photo_purge_finalize(ev_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  site jsonb;
  ann  jsonb;
begin
  select
    case when jsonb_typeof(e.payload->'eventSite') = 'object'
         then e.payload->'eventSite' else '{}'::jsonb end,
    case when jsonb_typeof(e.payload->'announcements') = 'object'
         then e.payload->'announcements' else null end
  into site, ann
  from public.events e where e.id = ev_id;

  if not found then return; end if;

  site := site
       || jsonb_build_object('coverPhoto', null)
       || jsonb_build_object('gallery', '[]'::jsonb)
       || jsonb_build_object('photosKeepUntil', null)
       || jsonb_build_object('photosPurgedAt',
            to_jsonb(to_char(now() at time zone 'Asia/Jerusalem', 'YYYY-MM-DD')));

  if ann is not null then
    -- 151: the ready file goes with the photo, and the page goes back to the
    -- one designed in the app — its text and design were kept all along. A
    -- non-object entry is left as it was (`||` on a scalar would build an
    -- array out of it).
    select jsonb_object_agg(k, case when jsonb_typeof(v) = 'object'
                                    then v || jsonb_build_object('photo', null, 'ready', null, 'mode', 'design')
                                    else v end)
      into ann
      from jsonb_each(ann) as t(k, v);
  end if;

  update public.events e
  set payload = jsonb_set(
        case when ann is null then e.payload
             else jsonb_set(e.payload, '{announcements}', ann) end,
        '{eventSite}', site)
      -- 171: the cards' logo goes with the rest. Only when the design is an
      -- object — jsonb_set on a missing path would create a stub.
      #- case when jsonb_typeof(e.payload->'cardDesign') = 'object'
              then '{cardDesign,logo}'::text[] else '{__none__}'::text[] end
        -- THE PAYLOAD'S OWN updatedAt, not just the column — see
        -- 20260817000000: the client merges `announcements` and `eventSite`
        -- whole by the payload's updatedAt, so an older local copy would
        -- otherwise push the deleted URLs straight back.
        || jsonb_build_object('updatedAt', (extract(epoch from now()) * 1000)::bigint),
      version    = coalesce(e.version, 1) + 1,
      updated_at = now()
  where e.id = ev_id;
end;
$$;

revoke all on function public.photo_purge_due(integer)   from public, anon, authenticated;
revoke all on function public.photo_purge_finalize(uuid) from public, anon, authenticated;
grant execute on function public.photo_purge_due(integer)   to service_role;
grant execute on function public.photo_purge_finalize(uuid) to service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261212000169_vendor_files.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- 169 — a vendor's files (owner 12.12: "זה רק להעלות קובץ").
--
-- WHAT
--
-- The host attaches a quote, a contract or a menu — a PDF or a photo — to a
-- vendor. The bytes go here; the event's payload carries only a reference on
-- the vendor row (path, name, size, type, addedAt). See src/utils/vendorFiles.js.
--
-- WHY A NEW BUCKET, AND WHY PRIVATE
--
-- `event-site` and `event-album` are public-read: guests open those files by
-- URL without signing in. A contract with a price on it is the host's alone.
-- So this bucket is NOT public, there is no public URL, and every read goes
-- through a signed URL — which Storage issues only to a caller the SELECT
-- policy below lets see the object.
--
-- SHAPE
--
--   vendor-files  <events.id>/<vendorId>/<time>-<random>.<ext>
--
-- Same owner rule as event-site (20260816000000, 20260930000000): the FIRST
-- folder must be an event the caller owns. `storage.objects.name` is
-- QUALIFIED in every policy — unqualified, `name` binds to public.events.name
-- inside the subquery and the check is always false (20260816010000).
--
-- No UPDATE policy: the client never overwrites (upsert: false, a fresh name per
-- upload), so there is nothing to grant.
--
-- Deleting the event removes the folder from the client before the row goes
-- (src/utils/eventFiles.js) — after that the policies no longer let the owner
-- reach it. The nightly photo purge does not touch this bucket: a contract is
-- still needed after the party.
--
-- Idempotent — safe to run more than once.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. Bucket: private, 10MB per object (the client says so before uploading),
--    PDFs and images only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'vendor-files', 'vendor-files', false, 10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
)
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 2. A ceiling per event, like the event-site bucket's (20260930000000): one
--    signed-up account must not be able to fill storage. 200 files is ten per
--    vendor for twenty vendors; the app caps a vendor at 20.
create or replace function public.vendor_folder_has_room(folder text)
returns boolean language sql stable security definer set search_path = public as $$
  select (
    select count(*) from storage.objects o
     where o.bucket_id = 'vendor-files'
       and (storage.foldername(o.name))[1] = folder
  ) < 200;
$$;
revoke all on function public.vendor_folder_has_room(text) from public;
-- anon too: Supabase's default privileges grant anon EXECUTE on every new
-- function, which `from public` does not reach (20260930000000).
revoke all on function public.vendor_folder_has_room(text) from anon;
grant execute on function public.vendor_folder_has_room(text) to authenticated;

-- 3. Write: the owner, into <their event>/<vendor>/<file> — exactly two folders
--    deep, so nothing lands loose in the event's folder or deeper than the app
--    writes.
drop policy if exists vendor_files_insert on storage.objects;
create policy vendor_files_insert
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'vendor-files'
    and array_length(storage.foldername(storage.objects.name), 1) = 2
    and exists (
      select 1 from public.events e
      where e.user_id = auth.uid()
        and (storage.foldername(storage.objects.name))[1] = e.id::text
    )
    and public.vendor_folder_has_room((storage.foldername(storage.objects.name))[1])
  );

-- 4. Read (and therefore a signed URL, and listing for the event's delete):
--    the owner only. Nothing for anon — there is no guest-facing use.
drop policy if exists vendor_files_select on storage.objects;
create policy vendor_files_select
  on storage.objects for select to authenticated
  using (
    bucket_id = 'vendor-files'
    and exists (
      select 1 from public.events e
      where e.user_id = auth.uid()
        and (storage.foldername(storage.objects.name))[1] = e.id::text
    )
  );

-- 5. Delete: the owner — a file removed from a vendor, a deleted vendor, and
--    the whole folder when the event is deleted.
drop policy if exists vendor_files_delete on storage.objects;
create policy vendor_files_delete
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'vendor-files'
    and exists (
      select 1 from public.events e
      where e.user_id = auth.uid()
        and (storage.foldername(storage.objects.name))[1] = e.id::text
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261213000000_drop_claim_ai_call.sql
-- ═══════════════════════════════════════════════════════════════════════════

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

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261213000100_admin_panel.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20261213000100_admin_panel
-- WORKPLAN 176 (admin panel v2), spec §5. Depends on every migration before it:
--   profiles / events / subscriptions / is_admin   (20260524000000)
--   app_settings + the five caps                   (20260524000002, 20261004000000, 20261210000000)
--   ai_usage + ai_event_bonus                      (20260811040000, 20261210000000)
--   error_reports / feedback / rsvp_responses / gifts / album_photos /
--   guest_submissions / collab_guests              (earlier pages migrations)
--   safe_iso_date                                  (20260930000100)
--
-- WHAT THIS IS
--   The server layer of the new admin panel. Every admin read and every admin
--   write goes through an `admin_*` SECURITY DEFINER function that first calls
--   admin_assert() and, for a write, records one row in admin_audit_log in the
--   same transaction. The panel never writes a customer's `events` row or guest
--   data: per-event controls live in admin-only side tables (ai_event_bonus,
--   event_flags, admin_notes).
--
-- WHAT IT CHANGES FOR CUSTOMERS
--   Nothing they can see. It adds tables no customer can read, functions only
--   an admin can run (plus event_features(), which answers an event's owner
--   with `{}` while the catalog is empty), indexes, and drops two admin UPDATE
--   policies nothing uses (F1, F2 — names confirmed read-only against
--   production on 13.12 with a pg_policies select).
--
-- NOT APPLIED TO PRODUCTION BY THE NIGHT RUN. WORKPLAN 193: migrations are
-- written to files and run after the owner says yes. Replayed twice, on top of
-- every earlier migration, by qa/adminRpcSql.mjs (PostgreSQL 16).
--
-- Safe to run more than once: IF NOT EXISTS, CREATE OR REPLACE, DROP … IF
-- EXISTS throughout. Supabase grants EXECUTE on a new function to anon by
-- default (164 hit this once), so every function below is followed by an
-- explicit revoke.
-- =============================================================================


-- ── 1. Infrastructure ────────────────────────────────────────────────────────

-- Trigram search (spec D8). In `extensions`, where Supabase keeps extensions.
create extension if not exists pg_trgm with schema extensions;

-- 1a. The one gate. 42501 'admin only' unless profiles.role = 'admin' for the
-- caller. Once the caller has a VERIFIED MFA factor, a session that has not
-- passed it (aal1) is refused with 42501 'mfa required' (spec D15) — no factor
-- exists today and there is no screen to create one, so nothing can lock the
-- owner out tonight. p_need ('read' | 'write') is accepted for a future
-- read-only support role (D16); only 'admin' passes either today.
create or replace function public.admin_assert(p_need text default 'write')
returns void
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  uid uuid := auth.uid();
begin
  if p_need is null or p_need not in ('read', 'write') then
    raise exception 'admin_assert: bad need %', p_need using errcode = '22023';
  end if;
  if uid is null or not exists (
       select 1 from public.profiles p where p.id = uid and p.role = 'admin') then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2' and exists (
       select 1 from auth.mfa_factors f
        where f.user_id = uid and f.status::text = 'verified') then
    raise exception 'mfa required' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.admin_assert(text) from public, anon, authenticated;

-- 1b. The append-only audit log. No policies: nobody reads or writes it except
-- through the definer functions below.
create table if not exists public.admin_audit_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  actor       uuid not null,
  actor_email text,
  action      text not null,
  target_type text,
  target_id   text,
  before      jsonb,
  after       jsonb,
  note        text check (note is null or char_length(note) <= 500)
);
create index if not exists admin_audit_log_at on public.admin_audit_log (at desc);
create index if not exists admin_audit_log_target on public.admin_audit_log (target_type, target_id, at desc);
alter table public.admin_audit_log enable row level security;
revoke all on table public.admin_audit_log from public, anon, authenticated;

-- Internal: every write function calls it before returning. Not granted.
create or replace function public.admin_log(
  p_action text, p_target_type text, p_target_id text,
  p_before jsonb, p_after jsonb, p_note text)
returns bigint
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_id bigint;
begin
  insert into public.admin_audit_log (actor, actor_email, action, target_type, target_id, before, after, note)
  values (auth.uid(),
          (select p.email from public.profiles p where p.id = auth.uid()),
          p_action, p_target_type, p_target_id, p_before, p_after,
          nullif(left(btrim(coalesce(p_note, '')), 500), ''))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.admin_log(text, text, text, jsonb, jsonb, text) from public, anon, authenticated;

-- 1c. Internal notes on a customer or an event.
create table if not exists public.admin_notes (
  target_type text not null check (target_type in ('user', 'event')),
  target_id   uuid not null,
  body        text not null check (char_length(body) <= 2000),
  updated_by  uuid,
  updated_at  timestamptz not null default now(),
  primary key (target_type, target_id)
);
alter table public.admin_notes enable row level security;
revoke all on table public.admin_notes from public, anon, authenticated;

-- 1d. Per-event switches (spec D2, D3). The catalog holds the label, help text
-- and bounds, so the panel renders switches from data. It ships EMPTY: a switch
-- exists only together with the server code that reads it (186, and 59's
-- lesson). The harness inserts a test key.
create table if not exists public.flag_catalog (
  key           text primary key,
  kind          text not null check (kind in ('bool', 'int')),
  default_value jsonb not null,
  label_he      text,
  help_he       text,
  guest_visible boolean not null default false,
  min_int       integer,
  max_int       integer
);
alter table public.flag_catalog enable row level security;
revoke all on table public.flag_catalog from public, anon, authenticated;

create table if not exists public.event_flags (
  event_id uuid not null references public.events (id) on delete cascade,
  key      text not null references public.flag_catalog (key),
  value    jsonb not null,
  note     text check (note is null or char_length(note) <= 500),
  set_by   uuid not null,
  set_at   timestamptz not null default now(),
  primary key (event_id, key)
);
create index if not exists event_flags_key on public.event_flags (key);
alter table public.event_flags enable row level security;
revoke all on table public.event_flags from public, anon, authenticated;

-- 1e. The customer read path for the switches: the effective map
-- {key: override ?? default} for an event the caller owns (or any event, for
-- an admin); NULL for anyone else's event. Granted to authenticated, never to
-- anon. Guest pages will get the guest_visible subset inside
-- public_event_by_token when the first guest-visible key ships — that function
-- is not touched here. No customer hook reads this yet: there is no key.
create or replace function public.event_features(p_event uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not exists (
       select 1 from public.events e
        where e.id = p_event and (e.user_id = auth.uid() or public.is_admin())) then
    return null;
  end if;
  return coalesce((
    select jsonb_object_agg(c.key, coalesce(f.value, c.default_value))
      from public.flag_catalog c
      left join public.event_flags f on f.event_id = p_event and f.key = c.key), '{}'::jsonb);
end;
$$;
revoke all on function public.event_features(uuid) from public, anon;
grant execute on function public.event_features(uuid) to authenticated;

-- 1f. The entitlement rule in SQL — a port of src/utils/entitlement.js, so the
-- panel's lists can show a package without shipping every purchase to the
-- browser. Same rule: a row is live when status is active/trialing and
-- expires_at is null or in the future; it is account-wide only when
-- event_id is null AND is_manually_managed (an admin comp); an orphaned paid
-- row grants nothing; free < pro < enterprise. Only the owner's rows count
-- (the client only ever sees its own). qa/adminRpcSql.mjs compares both over a
-- fixture matrix. Internal: not granted.
create or replace function public.event_entitlement_plan(p_event uuid)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce((
    select s.plan
      from public.events e
      join public.subscriptions s on s.user_id = e.user_id
     where e.id = p_event
       and s.status in ('active', 'trialing')
       and (s.expires_at is null or s.expires_at > now())
       and (s.event_id = e.id or (s.event_id is null and s.is_manually_managed is true))
       and s.plan in ('pro', 'enterprise')
     order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc
     limit 1), 'free');
$$;
revoke all on function public.event_entitlement_plan(uuid) from public, anon, authenticated;

create or replace function public.account_best_plan(p_user uuid)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce((
    select s.plan
      from public.subscriptions s
     where s.user_id = p_user
       and s.status in ('active', 'trialing')
       and (s.expires_at is null or s.expires_at > now())
       and (s.event_id is not null or s.is_manually_managed is true)
       and s.plan in ('pro', 'enterprise')
     order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc
     limit 1), 'free');
$$;
revoke all on function public.account_best_plan(uuid) from public, anon, authenticated;

-- 1g. Small internal helpers. All definer + fixed search_path like the rest,
-- none granted.

-- A LIKE pattern for a search box: lower-cased, `\ % _` escaped so they match
-- themselves, wrapped in %…%. NULL for anything shorter than 2 characters.
create or replace function public.admin_like(p_q text)
returns text
language sql immutable security definer set search_path = public, pg_temp
as $$
  select case when char_length(btrim(coalesce(p_q, ''))) < 2 then null
              else '%' || replace(replace(replace(lower(btrim(p_q)), '\', '\\'), '%', '\%'), '_', '\_') || '%' end;
$$;
revoke all on function public.admin_like(text) from public, anon, authenticated;

-- A pasted id matches exactly; anything else is NULL.
create or replace function public.admin_uuid(p_q text)
returns uuid
language sql immutable security definer set search_path = public, pg_temp
as $$
  select case when btrim(coalesce(p_q, '')) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then btrim(p_q)::uuid end;
$$;
revoke all on function public.admin_uuid(text) from public, anon, authenticated;

-- The list contract: p_limit clamped to 1..100, default 50.
create or replace function public.admin_clamp(p_limit integer)
returns integer
language sql immutable security definer set search_path = public, pg_temp
as $$ select least(greatest(coalesce(p_limit, 50), 1), 100); $$;
revoke all on function public.admin_clamp(integer) from public, anon, authenticated;

-- Error grouping (spec §4.10): kind + the first line of the message (200
-- chars) + the route with ids, tokens and digits replaced by :id.
create or replace function public.admin_route_norm(p_route text)
returns text
language sql immutable security definer set search_path = public, pg_temp
as $$
  select regexp_replace(
           regexp_replace(
             regexp_replace(split_part(coalesce(p_route, ''), '?', 1),
               '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', ':id', 'gi'),
             '/[A-Za-z0-9_-]{16,}', '/:id', 'g'),
           '[0-9]+', ':id', 'g');
$$;
revoke all on function public.admin_route_norm(text) from public, anon, authenticated;

create or replace function public.admin_error_fp(p_kind text, p_message text, p_route text)
returns text
language sql immutable security definer set search_path = public, pg_temp
as $$
  select md5(coalesce(p_kind, '') || '|' ||
             left(split_part(coalesce(p_message, ''), E'\n', 1), 200) || '|' ||
             public.admin_route_norm(p_route));
$$;
revoke all on function public.admin_error_fp(text, text, text) from public, anon, authenticated;

-- Events that reached their AI cap for some kind (setting + bonus) and had a
-- call in the last p_days days. One definition for the overview's queue and
-- the events list's `ai_capped` filter, so the number and the list agree.
create or replace function public.admin_ai_capped_events(p_days integer)
returns table (event_id uuid)
language sql stable security definer set search_path = public, pg_temp
as $$
  with cap as (
    select coalesce((select s.ai_per_event_cap from public.app_settings s
                      where s.id = '00000000-0000-0000-0000-000000000001'), 30) as c
  ), recent as (
    select distinct u.event_id from public.ai_usage u
     where u.event_id is not null
       and u.created_at > now() - make_interval(days => greatest(coalesce(p_days, 7), 1))
  ), used as (
    select u.event_id, u.kind, count(*) as n
      from public.ai_usage u
     where u.event_id in (select r.event_id from recent r)
     group by u.event_id, u.kind
  )
  select distinct used.event_id
    from used
    cross join cap
    left join public.ai_event_bonus b on b.event_id = used.event_id
   where used.n >= cap.c + coalesce(b.extra, 0);
$$;
revoke all on function public.admin_ai_capped_events(integer) from public, anon, authenticated;

-- Accounts at 80% or more of max_events_per_user or of max_user_payload_bytes
-- (the same stored-size measure the abuse-caps trigger sums). This is the one
-- full pass over events in the panel; qa/adminRpcSql.mjs times it at 100k.
create or replace function public.admin_near_cap_users()
returns table (user_id uuid)
language sql stable security definer set search_path = public, pg_temp
as $$
  select e.user_id
    from public.events e
   cross join public.usage_caps() c
   group by e.user_id, c.max_events, c.max_user_bytes
  having count(*) >= ceil(c.max_events * 0.8)
      or sum(pg_column_size(e.payload)) >= c.max_user_bytes * 0.8;
$$;
revoke all on function public.admin_near_cap_users() from public, anon, authenticated;

-- A bad cursor is the caller's mistake, not a crash.
create or replace function public.admin_cursor_ts(p_cursor jsonb)
returns timestamptz
language plpgsql immutable security definer set search_path = public, pg_temp
as $$
begin
  return (p_cursor ->> 'k')::timestamptz;
exception when others then
  raise exception 'bad cursor' using errcode = '22023';
end;
$$;
revoke all on function public.admin_cursor_ts(jsonb) from public, anon, authenticated;

create or replace function public.admin_cursor_id(p_cursor jsonb)
returns text
language plpgsql immutable security definer set search_path = public, pg_temp
as $$
begin
  if p_cursor ->> 'id' is null then
    raise exception 'bad cursor' using errcode = '22023';
  end if;
  return p_cursor ->> 'id';
end;
$$;
revoke all on function public.admin_cursor_id(jsonb) from public, anon, authenticated;


-- ── 2. Read functions ────────────────────────────────────────────────────────
-- Each starts with admin_assert('read'). Lists take a cursor and a limit and
-- return {rows, next_cursor, total, total_capped}: keyset paging on
-- (sort key, id), the limit clamped to 1..100, `total` counted only on the
-- first page and only up to 10,001 rows. Sort keys are whitelisted; anything
-- else falls back to the default. events.payload never appears in a list.
-- Dates are compared in Jerusalem through safe_iso_date (bug class 2).

-- 2a. Who am I. The guard's first call.
create or replace function public.admin_whoami()
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
begin
  perform public.admin_assert('read');
  return (
    select jsonb_build_object(
      'user_id', p.id,
      'role', p.role,
      'email', p.email,
      'aal', coalesce(auth.jwt() ->> 'aal', 'aal1'),
      'mfa_enrolled', exists (select 1 from auth.mfa_factors f
                               where f.user_id = p.id and f.status::text = 'verified'))
      from public.profiles p where p.id = auth.uid());
end;
$$;
revoke all on function public.admin_whoami() from public, anon;
grant execute on function public.admin_whoami() to authenticated;

-- 2b. The home screen, in one call.
create or replace function public.admin_overview()
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_today  date := (now() at time zone 'Asia/Jerusalem')::date;
  v_month  timestamptz := date_trunc('month', now() at time zone 'Asia/Jerusalem') at time zone 'Asia/Jerusalem';
  v_cap    integer;
  v_storage jsonb;
  v_purge  jsonb;
begin
  perform public.admin_assert('read');
  select c.ai_daily_global into v_cap from public.usage_caps() c;

  -- Storage and the nightly photo purge are read defensively: a missing grant
  -- or schema degrades to null, never to an error on the home screen.
  begin
    execute $q$select jsonb_build_object('objects', count(*),
                 'bytes', coalesce(sum(case when (o.metadata ->> 'size') ~ '^\d+$'
                                            then (o.metadata ->> 'size')::bigint end), 0))
                 from storage.objects o$q$ into v_storage;
  exception when others then v_storage := null;
  end;
  begin
    execute $q$select jsonb_build_object('last_run_at', d.start_time, 'last_status', d.status)
                 from cron.job_run_details d join cron.job j on j.jobid = d.jobid
                where j.jobname = 'purge-event-photos'
                order by d.start_time desc limit 1$q$ into v_purge;
  exception when others then v_purge := null;
  end;

  return jsonb_build_object(
    'users', jsonb_build_object(
      'total', (select count(*) from public.profiles),
      'week',  (select count(*) from public.profiles where created_at >= now() - interval '7 days'),
      'month', (select count(*) from public.profiles where created_at >= v_month)),
    'events', jsonb_build_object(
      'total',     (select count(*) from public.events),
      'week_new',  (select count(*) from public.events where created_at >= now() - interval '7 days'),
      'next30',    (select count(*) from public.events where public.safe_iso_date(date) between v_today and v_today + 30),
      'this_week', (select count(*) from public.events where public.safe_iso_date(date) between v_today and v_today + 7)),
    -- A live purchase by the entitlement rule (entitlement.js, 20260928000200):
    -- active or trialing, unexpired, AND attached — to an event, or account-wide
    -- as an admin comp. A paid row whose event was deleted grants nothing and is
    -- not counted; the purchases screen's header leaves it out too, and the two
    -- disagreed when it was counted here (review 13.12).
    'purchases', jsonb_build_object(
      'live',     (select count(*) from public.subscriptions s
                    where s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now())
                      and (s.event_id is not null or s.is_manually_managed)),
      'month',    (select count(*) from public.subscriptions s
                    where s.created_at >= v_month
                      and s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now())
                      and (s.event_id is not null or s.is_manually_managed)),
      'past_due', (select count(*) from public.subscriptions s
                    where s.payment_past_due
                      and s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now())
                      and (s.event_id is not null or s.is_manually_managed))),
    'queue', jsonb_build_object(
      'errors_unseen_groups', (select count(distinct public.admin_error_fp(r.kind, r.message, r.route))
                                 from public.error_reports r where r.seen = false),
      'feedback_unseen',      (select count(*) from public.feedback f where f.seen = false),
      -- The same rolling 24 hours claim_ai_event_call compares with the cap.
      'ai_today',             (select count(*) from public.ai_usage u where u.created_at > now() - interval '1 day'),
      'ai_cap',               v_cap,
      'ai_capped_events_7d',  (select count(*) from public.admin_ai_capped_events(7)),
      'near_cap_accounts',    (select count(*) from public.admin_near_cap_users())),
    'upcoming', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'date', x.date, 'days', x.sd - v_today) order by x.sd, x.id)
        from (select e.id, e.name, e.date, public.safe_iso_date(e.date) as sd
                from public.events e
               where public.safe_iso_date(e.date) >= v_today
               order by public.safe_iso_date(e.date), e.id
               limit 5) x), '[]'::jsonb),
    'recent_users', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'email', x.email, 'created_at', x.created_at,
                         'events', (select count(*) from public.events e where e.user_id = x.id))
                       order by x.created_at desc, x.id desc)
        from (select p.id, p.email, p.created_at from public.profiles p
               order by p.created_at desc, p.id desc limit 5) x), '[]'::jsonb),
    'storage', v_storage,
    'photo_purge', v_purge,
    'generated_at', now());
end;
$$;
revoke all on function public.admin_overview() from public, anon;
grant execute on function public.admin_overview() to authenticated;

-- 2c. Customers.
create or replace function public.admin_list_users(
  p_q text default null, p_filter text default 'all', p_sort text default 'created',
  p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim   integer := public.admin_clamp(p_limit);
  v_pat   text := public.admin_like(p_q);
  v_id    uuid := public.admin_uuid(p_q);
  w       text[] := array['true'];
  v_where text;
  v_cur   text := 'true';
  v_rows  jsonb;
  v_last  jsonb;
  v_next  jsonb;
  v_total integer;
begin
  perform public.admin_assert('read');
  -- p_sort: 'created' only (the index is profiles(created_at desc, id desc)).

  if v_id is not null then
    w := w || format('p.id = %L::uuid', v_id);
  elsif v_pat is not null then
    w := w || format('(lower(p.email) like %1$L or lower(p.full_name) like %1$L)', v_pat);
  end if;

  w := w || case coalesce(p_filter, 'all')
    when 'week'        then $w$p.created_at >= now() - interval '7 days'$w$
    when 'with_events' then 'exists (select 1 from public.events e where e.user_id = p.id)'
    when 'no_events'   then 'not exists (select 1 from public.events e where e.user_id = p.id)'
    when 'paid'        then $w$exists (select 1 from public.subscriptions s
                                where s.user_id = p.id and s.status in ('active', 'trialing')
                                  and (s.expires_at is null or s.expires_at > now())
                                  and (s.event_id is not null or s.is_manually_managed is true)
                                  and s.plan in ('pro', 'enterprise'))$w$
    when 'admins'      then $w$p.role = 'admin'$w$
    when 'near_cap'    then 'p.id in (select n.user_id from public.admin_near_cap_users() n)'
    else 'true' end;
  v_where := array_to_string(w, ' and ');

  if p_cursor is not null then
    v_cur := format('(p.created_at, p.id) < (%L::timestamptz, %L::uuid)',
                    public.admin_cursor_ts(p_cursor), public.admin_cursor_id(p_cursor));
  end if;

  execute format($q$
    with page as (
      select p.id, p.created_at from public.profiles p
       where %1$s and %2$s
       order by p.created_at desc, p.id desc
       limit %3$s)
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', p.id, 'email', p.email, 'full_name', p.full_name, 'role', p.role,
             'created_at', p.created_at,
             'last_sign_in_at', u.last_sign_in_at,
             'email_confirmed_at', u.email_confirmed_at,
             'banned_until', u.banned_until,
             'event_count', (select count(*) from public.events e where e.user_id = p.id),
             'best_plan', public.account_best_plan(p.id))
           order by pg.created_at desc, pg.id desc), '[]'::jsonb)
      from page pg
      join public.profiles p on p.id = pg.id
      left join auth.users u on u.id = p.id
  $q$, v_where, v_cur, v_lim + 1) into v_rows;

  if jsonb_array_length(v_rows) > v_lim then
    v_last := v_rows -> (v_lim - 1);
    v_rows := v_rows - v_lim;
    v_next := jsonb_build_object('k', v_last -> 'created_at', 'id', v_last -> 'id');
  end if;

  if p_cursor is null then
    execute format('select count(*) from (select 1 from public.profiles p where %s limit 10001) t', v_where)
       into v_total;
  end if;

  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next,
    'total', least(v_total, 10000), 'total_capped', coalesce(v_total > 10000, false));
end;
$$;
revoke all on function public.admin_list_users(text, text, text, jsonb, integer) from public, anon;
grant execute on function public.admin_list_users(text, text, text, jsonb, integer) to authenticated;

-- 2d. One customer.
create or replace function public.admin_user_detail(p_id uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Jerusalem')::date;
  v jsonb;
begin
  perform public.admin_assert('read');
  select jsonb_build_object(
           'id', p.id, 'email', p.email, 'full_name', p.full_name, 'role', p.role,
           'created_at', p.created_at,
           'last_sign_in_at', u.last_sign_in_at,
           'email_confirmed_at', u.email_confirmed_at,
           'banned_until', u.banned_until,
           'best_plan', public.account_best_plan(p.id))
    into v
    from public.profiles p left join auth.users u on u.id = p.id
   where p.id = p_id;
  if v is null then
    raise exception 'not found' using errcode = 'P0002';
  end if;

  return v || jsonb_build_object(
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date,
               'days', public.safe_iso_date(e.date) - v_today,
               'venue', e.venue, 'guest_count', e.guest_count, 'table_count', e.table_count,
               'seated_pct', e.seated_pct, 'updated_at', e.updated_at, 'created_at', e.created_at,
               'plan', public.event_entitlement_plan(e.id),
               'has_override', exists (select 1 from public.ai_event_bonus b where b.event_id = e.id)
                            or exists (select 1 from public.event_flags f where f.event_id = e.id))
             order by e.updated_at desc, e.id desc)
        from (select * from public.events x where x.user_id = p_id
               order by x.updated_at desc, x.id desc limit 200) e), '[]'::jsonb),
    'purchases', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id, 'event_id', s.event_id,
               'event_name', (select e.name from public.events e where e.id = s.event_id),
               'plan', s.plan, 'status', s.status,
               'is_manually_managed', s.is_manually_managed, 'payment_past_due', s.payment_past_due,
               'created_at', s.created_at, 'expires_at', s.expires_at,
               'live', s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now()))
             order by s.created_at desc, s.id desc)
        from (select * from public.subscriptions x where x.user_id = p_id
               order by x.created_at desc, x.id desc limit 100) s), '[]'::jsonb),
    'feedback', coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'message', left(f.message, 500),
               'route', f.route, 'created_at', f.created_at, 'seen', f.seen) order by f.created_at desc, f.id desc)
        from (select * from public.feedback x where x.user_id = p_id
               order by x.created_at desc, x.id desc limit 20) f), '[]'::jsonb),
    'errors', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind,
               'message', left(split_part(coalesce(r.message, ''), E'\n', 1), 200),
               'route', r.route, 'created_at', r.created_at, 'seen', r.seen,
               'fingerprint', public.admin_error_fp(r.kind, r.message, r.route)) order by r.created_at desc, r.id desc)
        from (select * from public.error_reports x where x.user_id = p_id
               order by x.created_at desc, x.id desc limit 20) r), '[]'::jsonb),
    'audit', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.id desc)
        from (select * from public.admin_audit_log x
               where (x.target_type = 'user' and x.target_id = p_id::text)
                  or (x.target_type = 'event' and x.target_id in
                        (select e.id::text from public.events e where e.user_id = p_id))
               order by x.id desc limit 20) a), '[]'::jsonb),
    'note', (select n.body from public.admin_notes n where n.target_type = 'user' and n.target_id = p_id));
end;
$$;
revoke all on function public.admin_user_detail(uuid) from public, anon;
grant execute on function public.admin_user_detail(uuid) to authenticated;

-- 2e. Events. p_type takes the HEBREW event type (bug class 1).
create or replace function public.admin_list_events(
  p_q text default null, p_when text default 'all', p_type text default null,
  p_flag text default null, p_owner uuid default null, p_sort text default 'updated',
  p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim   integer := public.admin_clamp(p_limit);
  v_today date := (now() at time zone 'Asia/Jerusalem')::date;
  v_pat   text := public.admin_like(p_q);
  v_id    uuid := public.admin_uuid(p_q);
  v_sort  text := case when p_sort in ('updated', 'date', 'created') then p_sort else 'updated' end;
  v_desc  boolean := false;
  w       text[] := array['true'];
  v_where text;
  v_cur   text := 'true';
  v_ord   text;
  v_k     date;
  v_b     integer;
  v_c0    text;
  v_c1    text;
  v_c2    text;
  v_page  text;
  v_cid   text;
  v_rows  jsonb;
  v_last  jsonb;
  v_next  jsonb;
  v_total integer;
begin
  perform public.admin_assert('read');

  if v_id is not null then
    w := w || format('(e.id = %1$L::uuid or e.user_id = %1$L::uuid)', v_id);
  elsif v_pat is not null then
    -- A union of three index-backed matches, not one OR across a join.
    w := w || format($w$e.id in (
        select x.id from public.events x where lower(x.name) like %1$L
        union select x.id from public.events x where lower(x.venue) like %1$L
        union select x.id from public.events x join public.profiles o on o.id = x.user_id
               where lower(o.email) like %1$L)$w$, v_pat);
  end if;

  w := w || case coalesce(p_when, 'all')
    when 'week'   then format('public.safe_iso_date(e.date) between %L::date and %L::date', v_today, v_today + 7)
    when '30d'    then format('public.safe_iso_date(e.date) between %L::date and %L::date', v_today, v_today + 30)
    when 'past'   then format('public.safe_iso_date(e.date) < %L::date', v_today)
    when 'nodate' then 'public.safe_iso_date(e.date) is null'
    else 'true' end;
  if p_type is not null and p_type <> '' then
    w := w || format('e.type = %L', p_type);
  end if;
  w := w || case coalesce(p_flag, '')
    when 'has_override' then '(exists (select 1 from public.ai_event_bonus b where b.event_id = e.id)
                               or exists (select 1 from public.event_flags f where f.event_id = e.id))'
    when 'ai_capped'    then 'e.id in (select c.event_id from public.admin_ai_capped_events(7) c)'
    else 'true' end;
  if p_owner is not null then
    w := w || format('e.user_id = %L::uuid', p_owner);
  end if;
  v_where := array_to_string(w, ' and ');

  -- Sort and keyset. `date` is upcoming first (spec §4.4); in the `past` view
  -- it runs most-recent first. In `all` it is three runs: upcoming ascending
  -- from today, then the past most-recent first, then undated. It used to be
  -- one ascending run, so the dashboard's "לכל האירועים" beside "אירועים
  -- קרובים" opened on events from years ago (review 13.12).
  -- Each run is its own index-backed slice of events (safe_iso_date(date), id)
  -- — one ORDER BY over a bucket expression read all 100,000 rows (Seq Scan,
  -- 1.7 s in qa/adminRpcSql.mjs scale). The cursor carries the run: {b, k, id};
  -- runs before it are skipped, runs after it start from their beginning.
  if v_sort = 'date' and coalesce(p_when, 'all') = 'all' then
    v_ord := format('case when %%1$ssd >= %1$L::date then 0 when %%1$ssd < %1$L::date then 1 else 2 end, '
                 || 'case when %%1$ssd >= %1$L::date then %%1$ssd end asc, '
                 || 'case when %%1$ssd < %1$L::date then %%1$ssd end desc, '
                 || 'case when %%1$ssd < %1$L::date then null else %%1$sid end asc, '
                 || 'case when %%1$ssd < %1$L::date then %%1$sid end desc', v_today);
    v_c0 := 'true'; v_c1 := 'true'; v_c2 := 'true';
    if p_cursor is not null then
      v_cid := public.admin_cursor_id(p_cursor);
      begin
        v_b := (p_cursor ->> 'b')::integer;
        v_k := (p_cursor ->> 'k')::date;
      exception when others then
        raise exception 'bad cursor' using errcode = '22023';
      end;
      if v_b is null or v_b not in (0, 1, 2) or (v_b < 2 and v_k is null) then
        raise exception 'bad cursor' using errcode = '22023';
      end if;
      if v_b = 0 then
        v_c0 := format('(public.safe_iso_date(e.date) > %1$L::date or (public.safe_iso_date(e.date) = %1$L::date and e.id > %2$L::uuid))', v_k, v_cid);
      elsif v_b = 1 then
        v_c0 := 'false';
        v_c1 := format('(public.safe_iso_date(e.date) < %1$L::date or (public.safe_iso_date(e.date) = %1$L::date and e.id < %2$L::uuid))', v_k, v_cid);
      else
        v_c0 := 'false'; v_c1 := 'false';
        v_c2 := format('e.id > %L::uuid', v_cid);
      end if;
    end if;
    v_page := format($p$
      select x.* from (
        (select e.id, e.updated_at, e.created_at, public.safe_iso_date(e.date) as sd from public.events e
          where %1$s and public.safe_iso_date(e.date) >= %2$L::date and %3$s
          order by public.safe_iso_date(e.date) asc, e.id asc limit %6$s)
        union all
        (select e.id, e.updated_at, e.created_at, public.safe_iso_date(e.date) as sd from public.events e
          where %1$s and public.safe_iso_date(e.date) < %2$L::date and %4$s
          order by public.safe_iso_date(e.date) desc, e.id desc limit %6$s)
        union all
        (select e.id, e.updated_at, e.created_at, public.safe_iso_date(e.date) as sd from public.events e
          where %1$s and public.safe_iso_date(e.date) is null and %5$s
          order by e.id asc limit %6$s)) x
      order by %7$s
      limit %6$s$p$, v_where, v_today, v_c0, v_c1, v_c2, v_lim + 1, format(v_ord, 'x.'));
  elsif v_sort = 'date' then
    v_desc := coalesce(p_when, 'all') = 'past';
    v_ord := case when v_desc then '%1$ssd desc nulls first, %1$sid desc'
                  else '%1$ssd asc nulls last, %1$sid asc' end;
    if p_cursor is not null then
      v_cid := public.admin_cursor_id(p_cursor);
      begin
        v_k := (p_cursor ->> 'k')::date;
      exception when others then
        raise exception 'bad cursor' using errcode = '22023';
      end;
      if v_desc then
        v_cur := format('(public.safe_iso_date(e.date) < %1$L::date or (public.safe_iso_date(e.date) = %1$L::date and e.id < %2$L::uuid))', v_k, v_cid);
      elsif v_k is null then
        v_cur := format('(public.safe_iso_date(e.date) is null and e.id > %L::uuid)', v_cid);
      else
        v_cur := format('(public.safe_iso_date(e.date) > %1$L::date or (public.safe_iso_date(e.date) = %1$L::date and e.id > %2$L::uuid) or public.safe_iso_date(e.date) is null)', v_k, v_cid);
      end if;
    end if;
  else
    v_ord := format('%%1$s%1$s desc, %%1$sid desc', v_sort || '_at');
    if p_cursor is not null then
      v_cur := format('(e.%1$s, e.id) < (%2$L::timestamptz, %3$L::uuid)', v_sort || '_at',
                      public.admin_cursor_ts(p_cursor), public.admin_cursor_id(p_cursor));
    end if;
  end if;

  if v_page is null then
    v_page := format('select e.id, e.updated_at, e.created_at, public.safe_iso_date(e.date) as sd
                        from public.events e where %s and %s order by %s limit %s',
                     v_where, v_cur, format(v_ord, ''), v_lim + 1);
  end if;

  execute format($q$
    with page as (%1$s)
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date,
             'days', pg.sd - %6$L::date,
             'venue', e.venue, 'owner_id', e.user_id, 'owner_email', o.email,
             'guest_count', e.guest_count, 'table_count', e.table_count, 'seated_pct', e.seated_pct,
             'rsvp_count', (select count(*) from public.rsvp_responses r where r.event_id = e.id),
             'plan', public.event_entitlement_plan(e.id),
             'has_override', exists (select 1 from public.ai_event_bonus b where b.event_id = e.id)
                          or exists (select 1 from public.event_flags f where f.event_id = e.id),
             'updated_at', e.updated_at, 'created_at', e.created_at)
           order by %5$s), '[]'::jsonb)
      from page pg
      join public.events e on e.id = pg.id
      left join public.profiles o on o.id = e.user_id
  $q$, v_page, null, null, null, format(v_ord, 'pg.'), v_today) into v_rows;

  if jsonb_array_length(v_rows) > v_lim then
    v_last := v_rows -> (v_lim - 1);
    v_rows := v_rows - v_lim;
    v_next := jsonb_build_object(
      'k', case v_sort when 'date' then to_jsonb(public.safe_iso_date(v_last ->> 'date'))
                       when 'created' then v_last -> 'created_at'
                       else v_last -> 'updated_at' end,
      'id', v_last -> 'id');
    if v_sort = 'date' and coalesce(p_when, 'all') = 'all' then
      v_next := v_next || jsonb_build_object('b',
        case when public.safe_iso_date(v_last ->> 'date') is null then 2
             when public.safe_iso_date(v_last ->> 'date') >= v_today then 0 else 1 end);
    end if;
  end if;

  if p_cursor is null then
    execute format('select count(*) from (select 1 from public.events e where %s limit 10001) t', v_where)
       into v_total;
  end if;

  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next,
    'total', least(v_total, 10000), 'total_capped', coalesce(v_total > 10000, false));
end;
$$;
revoke all on function public.admin_list_events(text, text, text, text, uuid, text, jsonb, integer) from public, anon;
grant execute on function public.admin_list_events(text, text, text, text, uuid, text, jsonb, integer) to authenticated;

-- 2f. One event — no payload, no guest names or phones.
create or replace function public.admin_event_detail(p_id uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Jerusalem')::date;
  e public.events%rowtype;
  v_cap integer;
  v_plan text;
  v_source text;
  v_guests jsonb;
  v_seating jsonb;
  v_tables jsonb;
begin
  perform public.admin_assert('read');
  select * into e from public.events where id = p_id;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;

  v_plan := public.event_entitlement_plan(p_id);
  if v_plan <> 'free' then
    select case when s.event_id is null then 'manual_account'
                when s.is_manually_managed then 'manual' else 'paid' end
      into v_source
      from public.subscriptions s
     where s.user_id = e.user_id and s.plan = v_plan
       and s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now())
       and (s.event_id = e.id or (s.event_id is null and s.is_manually_managed is true))
     order by (s.event_id is not null) desc, s.created_at desc
     limit 1;
  end if;

  v_cap := coalesce((select s.ai_per_event_cap from public.app_settings s
                      where s.id = '00000000-0000-0000-0000-000000000001'), 30);

  -- Tables and seated counts from the payload, in SQL, without returning a name.
  v_guests  := case when jsonb_typeof(e.payload -> 'guests') = 'array' then e.payload -> 'guests' else '[]'::jsonb end;
  v_seating := case when jsonb_typeof(e.payload -> 'seating') = 'object' then e.payload -> 'seating' else '{}'::jsonb end;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.tid, 'name', t.tname, 'capacity', t.cap, 'shape', t.shape,
           'seated', coalesce((
             select sum(case when (g ->> 'count') ~ '^\d{1,3}$' then greatest((g ->> 'count')::int, 1) else 1 end)
               from jsonb_array_elements(v_guests) g
               join jsonb_each_text(v_seating) s on s.key = g ->> 'id'
              where s.value = t.tid), 0))
         order by t.ord), '[]'::jsonb)
    into v_tables
    from (select x ->> 'id' as tid, x ->> 'name' as tname, o as ord,
                 case when x ->> 'shape' in ('round', 'square', 'rect', 'oval') then x ->> 'shape' end as shape,
                 case when (x ->> 'capacity') ~ '^\d{1,3}$' then (x ->> 'capacity')::int else 0 end as cap
            from jsonb_array_elements(case when jsonb_typeof(e.payload -> 'tables') = 'array'
                                           then e.payload -> 'tables' else '[]'::jsonb end)
                 with ordinality as a(x, o)
           where jsonb_typeof(x) = 'object'
           limit 500) t;

  return jsonb_build_object(
    'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date,
    'days', public.safe_iso_date(e.date) - v_today,
    'venue', e.venue, 'guest_count', e.guest_count, 'table_count', e.table_count,
    'seated_pct', e.seated_pct, 'version', e.version,
    'created_at', e.created_at, 'updated_at', e.updated_at,
    'local_id', e.payload ->> 'localId',
    'owner', (select jsonb_build_object('id', p.id, 'email', p.email, 'full_name', p.full_name)
                from public.profiles p where p.id = e.user_id),
    'plan', jsonb_build_object('plan', v_plan, 'source', v_source),
    'tokens', jsonb_build_object(
      'rsvp', e.rsvp_token is not null, 'invite', e.invite_token is not null,
      'gift', e.gift_token is not null, 'hostess', e.hostess_token is not null,
      'collab', e.collab_token is not null, 'album', (e.payload ->> 'albumToken') is not null),
    -- The guest-facing links only (the staff links can write to the event and
    -- are not handed out here), so "פתיחה כמו אורח" can open the real page.
    'guest_tokens', jsonb_build_object(
      'invite', e.invite_token, 'rsvp', e.rsvp_token, 'gift', e.gift_token,
      'album', e.payload ->> 'albumToken'),
    'site_enabled', coalesce((e.payload -> 'eventSite' ->> 'enabled') = 'true', false),
    'counts', jsonb_build_object(
      'rsvp_yes', (select count(*) from public.rsvp_responses r where r.event_id = e.id
                     and coalesce(r.status, case when r.attending then 'yes' else 'no' end) = 'yes'),
      'rsvp_yes_guests', (select coalesce(sum(greatest(coalesce(r.guests_count, 1), 1)), 0)
                            from public.rsvp_responses r where r.event_id = e.id
                             and coalesce(r.status, case when r.attending then 'yes' else 'no' end) = 'yes'),
      'rsvp_no', (select count(*) from public.rsvp_responses r where r.event_id = e.id
                    and coalesce(r.status, case when r.attending then 'yes' else 'no' end) = 'no'),
      'rsvp_total', (select count(*) from public.rsvp_responses r where r.event_id = e.id),
      'submissions', (select count(*) from public.guest_submissions g where g.event_id = e.id),
      'gifts', (select count(*) from public.gifts g where g.event_id = e.id),
      'album_photos', (select count(*) from public.album_photos a where a.event_id = e.id),
      'collab_rows', (select count(*) from public.collab_guests c where c.event_id = e.id)),
    'ai', jsonb_build_object(
      'by_kind', coalesce((select jsonb_agg(jsonb_build_object('kind', k.kind, 'used', k.n) order by k.kind)
                             from (select u.kind, count(*) as n from public.ai_usage u
                                    where u.event_id = e.id group by u.kind) k), '[]'::jsonb),
      'cap', v_cap,
      'bonus', coalesce((select b.extra from public.ai_event_bonus b where b.event_id = e.id), 0),
      'bonus_note', (select b.note from public.ai_event_bonus b where b.event_id = e.id)),
    'tables', v_tables,
    'payload_bytes', octet_length(e.payload::text),
    'payload_cap', (select c.max_payload_bytes from public.usage_caps() c),
    'flags', coalesce((
      select jsonb_agg(jsonb_build_object(
               'key', c.key, 'label_he', c.label_he, 'help_he', c.help_he, 'kind', c.kind,
               'min_int', c.min_int, 'max_int', c.max_int,
               'default', c.default_value, 'value', f.value,
               'effective', coalesce(f.value, c.default_value),
               'note', f.note, 'set_at', f.set_at) order by c.key)
        from public.flag_catalog c
        left join public.event_flags f on f.event_id = e.id and f.key = c.key), '[]'::jsonb),
    'note', (select n.body from public.admin_notes n where n.target_type = 'event' and n.target_id = e.id),
    'audit', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.id desc)
        from (select * from public.admin_audit_log x
               where x.target_type = 'event' and x.target_id = e.id::text
               order by x.id desc limit 5) a), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_event_detail(uuid) from public, anon;
grant execute on function public.admin_event_detail(uuid) to authenticated;

-- 2g. The guest list of one event. Reading personal data is an act, so it
-- asserts 'write' and leaves a guests.view row in the audit log.
create or replace function public.admin_event_guests(p_id uuid, p_reason text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  e public.events%rowtype;
  v_guests jsonb;
  v_audit bigint;
begin
  perform public.admin_assert('write');
  select * into e from public.events where id = p_id;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;

  with t as (
    select x ->> 'id' as tid, coalesce(nullif(x ->> 'name', ''), x ->> 'id') as tname
      from jsonb_array_elements(case when jsonb_typeof(e.payload -> 'tables') = 'array'
                                     then e.payload -> 'tables' else '[]'::jsonb end) x
     where jsonb_typeof(x) = 'object'
  ), s as (
    select key as gid, value as tid
      from jsonb_each_text(case when jsonb_typeof(e.payload -> 'seating') = 'object'
                                then e.payload -> 'seating' else '{}'::jsonb end)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'name', g ->> 'name',
           'count', case when (g ->> 'count') ~ '^\d{1,3}$' then greatest((g ->> 'count')::int, 1) else 1 end,
           'side', g ->> 'side', 'group', g ->> 'group', 'phone', g ->> 'phone',
           'table', (select t.tname from s join t on t.tid = s.tid where s.gid = g ->> 'id' limit 1))
         order by o), '[]'::jsonb)
    into v_guests
    from jsonb_array_elements(case when jsonb_typeof(e.payload -> 'guests') = 'array'
                                   then e.payload -> 'guests' else '[]'::jsonb end) with ordinality as a(g, o)
   where jsonb_typeof(g) = 'object';

  v_audit := public.admin_log('guests.view', 'event', p_id::text, null,
               jsonb_build_object('guests', jsonb_array_length(v_guests)), p_reason);
  -- What getSideLabels() (src/utils/eventHelpers.js) needs to name the two
  -- sides in the event's own words: "משפחת האם", "צד דנה", a host's own
  -- labels. Without it the panel could only print "bride" / "groom".
  return jsonb_build_object('guests', v_guests, 'audit_id', v_audit,
    'labels', jsonb_build_object(
      'type', e.type,
      'sideLabels', case when jsonb_typeof(e.payload -> 'sideLabels') = 'object' then e.payload -> 'sideLabels' end,
      'coupleType', e.payload ->> 'coupleType', 'parentsType', e.payload ->> 'parentsType',
      'brideName', e.payload ->> 'brideName', 'groomName', e.payload ->> 'groomName'));
end;
$$;
revoke all on function public.admin_event_guests(uuid, text) from public, anon;
grant execute on function public.admin_event_guests(uuid, text) to authenticated;

-- 2h. Purchases.
create or replace function public.admin_list_purchases(
  p_filter text default 'all', p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim   integer := public.admin_clamp(p_limit);
  -- `live` is the entitlement rule, as in admin_overview and the summary below:
  -- status and expiry, AND attached (an event, or an admin comp). `ended` is
  -- the status/expiry half only, so an orphan — a paid row whose event was
  -- deleted, still marked active — sits in neither chip: it is not a live
  -- package, and it did not end (review 13.12). "הכל" shows it.
  v_open  text := $l$(s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now()))$l$;
  v_live  text := $l$(s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now())
                      and (s.event_id is not null or s.is_manually_managed))$l$;
  v_where text;
  v_cur   text := 'true';
  v_rows  jsonb;
  v_last  jsonb;
  v_next  jsonb;
  v_total integer;
  v_sum   jsonb;
begin
  perform public.admin_assert('read');
  v_where := case coalesce(p_filter, 'all')
    when 'live'     then v_live
    when 'manual'   then 's.is_manually_managed'
    when 'past_due' then 's.payment_past_due and ' || v_live
    when 'ended'    then 'not ' || v_open
    else 'true' end;
  if p_cursor is not null then
    v_cur := format('(s.created_at, s.id) < (%L::timestamptz, %L::uuid)',
                    public.admin_cursor_ts(p_cursor), public.admin_cursor_id(p_cursor));
  end if;

  execute format($q$
    with page as (
      select s.id, s.created_at from public.subscriptions s
       where %1$s and %2$s
       order by s.created_at desc, s.id desc
       limit %3$s)
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', s.id, 'user_id', s.user_id, 'email', p.email,
             'event_id', s.event_id, 'event_name', e.name,
             'plan', s.plan, 'status', s.status,
             'display_status', case when s.status = 'cancelled' then 'cancelled'
                                    when s.status = 'expired' or (s.expires_at is not null and s.expires_at <= now()) then 'expired'
                                    when s.payment_past_due then 'past_due'
                                    else s.status end,
             'is_manually_managed', s.is_manually_managed, 'payment_past_due', s.payment_past_due,
             'created_at', s.created_at, 'expires_at', s.expires_at)
           order by pg.created_at desc, pg.id desc), '[]'::jsonb)
      from page pg
      join public.subscriptions s on s.id = pg.id
      left join public.profiles p on p.id = s.user_id
      left join public.events e on e.id = s.event_id
  $q$, v_where, v_cur, v_lim + 1) into v_rows;

  if jsonb_array_length(v_rows) > v_lim then
    v_last := v_rows -> (v_lim - 1);
    v_rows := v_rows - v_lim;
    v_next := jsonb_build_object('k', v_last -> 'created_at', 'id', v_last -> 'id');
  end if;

  if p_cursor is null then
    execute format('select count(*) from (select 1 from public.subscriptions s where %s limit 10001) t', v_where)
       into v_total;
    -- Counted by the entitlement rule (entitlement.js): a row whose event was
    -- deleted (event_id null, not an admin comp) grants nothing, so it is not
    -- a live package (20260928000200).
    execute format($q$select jsonb_build_object(
        'pro_live', count(*) filter (where s.plan = 'pro'),
        'enterprise_live', count(*) filter (where s.plan = 'enterprise'))
        from public.subscriptions s
       where %s$q$, v_live) into v_sum;
  end if;

  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next,
    'total', least(v_total, 10000), 'total_capped', coalesce(v_total > 10000, false),
    'summary', v_sum);
end;
$$;
revoke all on function public.admin_list_purchases(text, jsonb, integer) from public, anon;
grant execute on function public.admin_list_purchases(text, jsonb, integer) to authenticated;

-- 2i. The five caps and the notes, with live usage beside them. p_probe (an
-- object of proposed values) adds `impact`: how many events or accounts are
-- already above each proposed value, for the "lowering below usage" dialog.
create or replace function public.admin_caps(p_probe jsonb default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  s public.app_settings%rowtype;
  v_impact jsonb := '{}'::jsonb;
  v_n bigint;
begin
  perform public.admin_assert('read');
  select * into s from public.app_settings where id = '00000000-0000-0000-0000-000000000001';

  if p_probe is not null and jsonb_typeof(p_probe) = 'object' then
    if jsonb_typeof(p_probe -> 'ai_per_event_cap') = 'number' then
      select count(distinct u.event_id) into v_n from (
        select u.event_id from public.ai_usage u where u.event_id is not null
         group by u.event_id, u.kind having count(*) >= (p_probe ->> 'ai_per_event_cap')::numeric) u;
      v_impact := v_impact || jsonb_build_object('ai_per_event_cap', v_n);
    end if;
    if jsonb_typeof(p_probe -> 'max_events_per_user') = 'number' then
      select count(*) into v_n from (
        select e.user_id from public.events e group by e.user_id
        having count(*) >= (p_probe ->> 'max_events_per_user')::numeric) x;
      v_impact := v_impact || jsonb_build_object('max_events_per_user', v_n);
    end if;
    if jsonb_typeof(p_probe -> 'max_event_payload_bytes') = 'number' then
      select count(*) into v_n from public.events e
       where pg_column_size(e.payload) > (p_probe ->> 'max_event_payload_bytes')::numeric / 4
         and octet_length(e.payload::text) > (p_probe ->> 'max_event_payload_bytes')::numeric;
      v_impact := v_impact || jsonb_build_object('max_event_payload_bytes', v_n);
    end if;
    if jsonb_typeof(p_probe -> 'max_user_payload_bytes') = 'number' then
      select count(*) into v_n from (
        select e.user_id from public.events e group by e.user_id
        having sum(pg_column_size(e.payload)) > (p_probe ->> 'max_user_payload_bytes')::numeric) x;
      v_impact := v_impact || jsonb_build_object('max_user_payload_bytes', v_n);
    end if;
    if jsonb_typeof(p_probe -> 'ai_daily_global_cap') = 'number' then
      v_impact := v_impact || jsonb_build_object('ai_daily_global_cap',
        case when (select count(*) from public.ai_usage u where u.created_at > now() - interval '1 day')
                  >= (p_probe ->> 'ai_daily_global_cap')::numeric then 1 else 0 end);
    end if;
  end if;

  return jsonb_build_object(
    'values', jsonb_build_object(
      'ai_daily_global_cap', s.ai_daily_global_cap,
      'ai_per_event_cap', s.ai_per_event_cap,
      'max_events_per_user', s.max_events_per_user,
      'max_event_payload_bytes', s.max_event_payload_bytes,
      'max_user_payload_bytes', s.max_user_payload_bytes,
      'system_notes', s.system_notes),
    'usage', jsonb_build_object(
      'ai_today', (select count(*) from public.ai_usage u where u.created_at > now() - interval '1 day'),
      'max_event_ai', coalesce((select max(n) from (select count(*) as n from public.ai_usage u
                                  where u.event_id is not null group by u.event_id, u.kind) k), 0),
      'max_events_one_user', coalesce((select max(n) from (select count(*) as n from public.events e
                                         group by e.user_id) k), 0),
      -- The cap measures the payload as TEXT. Sizing every row as text would
      -- unpack every payload, so the 50 largest by stored size are measured.
      'largest_event_bytes', coalesce((select max(octet_length(x.payload::text)) from (
                                select e.payload from public.events e
                                 order by pg_column_size(e.payload) desc limit 50) x), 0),
      'largest_user_bytes', coalesce((select max(n) from (select sum(pg_column_size(e.payload)) as n
                                        from public.events e group by e.user_id) k), 0)),
    'impact', case when p_probe is null then null else v_impact end,
    'updated_at', s.updated_at);
end;
$$;
revoke all on function public.admin_caps(jsonb) from public, anon;
grant execute on function public.admin_caps(jsonb) to authenticated;

-- 2j. Every per-event exception in one list: AI bonuses and switch overrides.
create or replace function public.admin_list_overrides(p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim  integer := public.admin_clamp(p_limit);
  v_k    timestamptz;
  v_kid  text;
  v_rows jsonb;
  v_last jsonb;
  v_next jsonb;
begin
  perform public.admin_assert('read');
  if p_cursor is not null then
    v_k := public.admin_cursor_ts(p_cursor);
    v_kid := public.admin_cursor_id(p_cursor);
  end if;

  with o as (
    select b.event_id, 'ai_bonus'::text as key, 'זיהויי AI נוספים'::text as label,
           to_jsonb(b.extra) as value, b.note, b.created_at as set_at,
           (select a.actor_email from public.admin_audit_log a
             where a.action = 'ai_bonus.set' and a.target_type = 'event' and a.target_id = b.event_id::text
             order by a.id desc limit 1) as set_by_email
      from public.ai_event_bonus b
    union all
    select f.event_id, f.key, c.label_he, f.value, f.note, f.set_at,
           (select p.email from public.profiles p where p.id = f.set_by)
      from public.event_flags f join public.flag_catalog c on c.key = f.key
  ), page as (
    select o.*, o.event_id::text || ':' || o.key as rid from o
     where p_cursor is null or (o.set_at, o.event_id::text || ':' || o.key) < (v_k, v_kid)
     order by o.set_at desc, rid desc
     limit v_lim + 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', pg.rid, 'event_id', pg.event_id, 'event_name', e.name,
           'owner_id', e.user_id, 'owner_email', p.email,
           'key', pg.key, 'label', pg.label, 'value', pg.value, 'note', pg.note,
           'set_by_email', pg.set_by_email, 'set_at', pg.set_at)
         order by pg.set_at desc, pg.rid desc), '[]'::jsonb)
    into v_rows
    from page pg
    left join public.events e on e.id = pg.event_id
    left join public.profiles p on p.id = e.user_id;

  if jsonb_array_length(v_rows) > v_lim then
    v_last := v_rows -> (v_lim - 1);
    v_rows := v_rows - v_lim;
    v_next := jsonb_build_object('k', v_last -> 'set_at', 'id', v_last -> 'id');
  end if;
  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next, 'total', null, 'total_capped', false);
end;
$$;
revoke all on function public.admin_list_overrides(jsonb, integer) from public, anon;
grant execute on function public.admin_list_overrides(jsonb, integer) to authenticated;

-- 2k. Errors, grouped (spec §4.10). p_seen: null = all groups, false = groups
-- with at least one unseen report ("חדשות"), true = fully handled groups.
create or replace function public.admin_error_groups(
  p_seen boolean default false, p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim   integer := public.admin_clamp(p_limit);
  v_k     timestamptz;
  v_kid   text;
  v_rows  jsonb;
  v_last  jsonb;
  v_next  jsonb;
  v_total integer;
begin
  perform public.admin_assert('read');
  if p_cursor is not null then
    v_k := public.admin_cursor_ts(p_cursor);
    v_kid := public.admin_cursor_id(p_cursor);
  end if;

  with g as (
    select public.admin_error_fp(r.kind, r.message, r.route) as fp, r.*
      from public.error_reports r
  ), agg as (
    select g.fp,
           min(g.kind) as kind,
           (array_agg(left(split_part(coalesce(g.message, ''), E'\n', 1), 200) order by g.created_at desc))[1] as message,
           min(public.admin_route_norm(g.route)) as route_norm,
           count(*) as n,
           count(distinct g.user_id) as users,
           min(g.created_at) as first_at,
           max(g.created_at) as last_at,
           count(*) filter (where not g.seen) as unseen,
           (array_agg(left(g.stack, 4000) order by g.created_at desc))[1] as sample_stack,
           (array_agg(g.user_agent order by g.created_at desc))[1] as sample_agent,
           (array_agg(distinct g.route))[1:5] as routes
      from g group by g.fp
  ), f as (
    select * from agg
     where p_seen is null or (p_seen = false and agg.unseen > 0) or (p_seen = true and agg.unseen = 0)
  ), page as (
    select * from f
     where p_cursor is null or (f.last_at, f.fp) < (v_k, v_kid)
     order by f.last_at desc, f.fp desc
     limit v_lim + 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           -- id = the fingerprint: the list contract every admin list keeps
           -- (the panel's load-more de-duplicates by id).
           'id', pg.fp, 'fingerprint', pg.fp, 'message', pg.message, 'kind', pg.kind, 'route_norm', pg.route_norm,
           'count', pg.n, 'users', pg.users, 'first_at', pg.first_at, 'last_at', pg.last_at,
           'unseen', pg.unseen, 'sample_stack', pg.sample_stack, 'sample_agent', pg.sample_agent,
           'routes', to_jsonb(pg.routes))
         order by pg.last_at desc, pg.fp desc), '[]'::jsonb),
         (select count(*) from f)
    into v_rows, v_total
    from page pg;

  if jsonb_array_length(v_rows) > v_lim then
    v_last := v_rows -> (v_lim - 1);
    v_rows := v_rows - v_lim;
    v_next := jsonb_build_object('k', v_last -> 'last_at', 'id', v_last -> 'fingerprint');
  end if;
  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next,
    'total', case when p_cursor is null then least(v_total, 10000) end,
    'total_capped', coalesce(p_cursor is null and v_total > 10000, false));
end;
$$;
revoke all on function public.admin_error_groups(boolean, jsonb, integer) from public, anon;
grant execute on function public.admin_error_groups(boolean, jsonb, integer) to authenticated;

-- 2l. Feedback. p_seen: null = all, false = unseen, true = handled.
create or replace function public.admin_list_feedback(
  p_seen boolean default false, p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim   integer := public.admin_clamp(p_limit);
  v_k     timestamptz;
  v_kid   uuid;
  v_rows  jsonb;
  v_last  jsonb;
  v_next  jsonb;
  v_total integer;
begin
  perform public.admin_assert('read');
  if p_cursor is not null then
    v_k := public.admin_cursor_ts(p_cursor);
    begin
      v_kid := public.admin_cursor_id(p_cursor)::uuid;
    exception when invalid_text_representation then
      raise exception 'bad cursor' using errcode = '22023';
    end;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', f.id, 'kind', f.kind, 'message', f.message, 'contact', f.contact,
           'route', f.route, 'created_at', f.created_at, 'seen', f.seen,
           'user_id', f.user_id, 'user_email', p.email)
         order by f.created_at desc, f.id desc), '[]'::jsonb)
    into v_rows
    from (select * from public.feedback x
           where (p_seen is null or x.seen = p_seen)
             and (p_cursor is null or (x.created_at, x.id) < (v_k, v_kid))
           order by x.created_at desc, x.id desc
           limit v_lim + 1) f
    left join public.profiles p on p.id = f.user_id;

  if jsonb_array_length(v_rows) > v_lim then
    v_last := v_rows -> (v_lim - 1);
    v_rows := v_rows - v_lim;
    v_next := jsonb_build_object('k', v_last -> 'created_at', 'id', v_last -> 'id');
  end if;
  if p_cursor is null then
    select count(*) into v_total from (select 1 from public.feedback x
      where p_seen is null or x.seen = p_seen limit 10001) t;
  end if;
  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next,
    'total', least(v_total, 10000), 'total_capped', coalesce(v_total > 10000, false));
end;
$$;
revoke all on function public.admin_list_feedback(boolean, jsonb, integer) from public, anon;
grant execute on function public.admin_list_feedback(boolean, jsonb, integer) to authenticated;

-- 2m. AI usage: per Jerusalem day and kind, and the top events and accounts
-- over 30 days.
create or replace function public.admin_ai_usage(p_days integer default 14)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_days integer := least(greatest(coalesce(p_days, 14), 1), 90);
  v_from timestamptz := (((now() at time zone 'Asia/Jerusalem')::date - (v_days - 1))::timestamp) at time zone 'Asia/Jerusalem';
begin
  perform public.admin_assert('read');
  return jsonb_build_object(
    'days', v_days,
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day, 'kind', d.kind, 'calls', d.n) order by d.day desc, d.kind)
        from (select (u.created_at at time zone 'Asia/Jerusalem')::date as day, u.kind, count(*) as n
                from public.ai_usage u where u.created_at >= v_from
               group by 1, 2) d), '[]'::jsonb),
    'top_events', coalesce((
      select jsonb_agg(jsonb_build_object('event_id', t.event_id, 'name', e.name,
               'owner_id', e.user_id, 'owner_email', p.email, 'calls', t.n) order by t.n desc, t.event_id)
        from (select u.event_id, count(*) as n from public.ai_usage u
               where u.event_id is not null and u.created_at > now() - interval '30 days'
               group by u.event_id order by count(*) desc, u.event_id limit 10) t
        left join public.events e on e.id = t.event_id
        left join public.profiles p on p.id = e.user_id), '[]'::jsonb),
    'top_users', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', t.user_id, 'email', p.email, 'calls', t.n) order by t.n desc, t.user_id)
        from (select u.user_id, count(*) as n from public.ai_usage u
               where u.created_at > now() - interval '30 days'
               group by u.user_id order by count(*) desc, u.user_id limit 10) t
        left join public.profiles p on p.id = t.user_id), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_ai_usage(integer) from public, anon;
grant execute on function public.admin_ai_usage(integer) to authenticated;

-- 2n. The audit log. p_action_prefix may hold several prefixes separated by
-- commas ("errors.,feedback.").
create or replace function public.admin_list_audit(
  p_action_prefix text default null, p_target_type text default null, p_target_id text default null,
  p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim    integer := public.admin_clamp(p_limit);
  v_kid    bigint;
  v_pref   text[];
  v_rows   jsonb;
  v_next   jsonb;
begin
  perform public.admin_assert('read');
  if p_cursor is not null then
    begin
      v_kid := public.admin_cursor_id(p_cursor)::bigint;
    exception when invalid_text_representation then
      raise exception 'bad cursor' using errcode = '22023';
    end;
  end if;
  if coalesce(btrim(p_action_prefix), '') <> '' then
    select array_agg(replace(replace(replace(btrim(x), '\', '\\'), '%', '\%'), '_', '\_') || '%')
      into v_pref
      from unnest(string_to_array(p_action_prefix, ',')) x where btrim(x) <> '';
  end if;

  select coalesce(jsonb_agg(to_jsonb(a) order by a.id desc), '[]'::jsonb)
    into v_rows
    from (select * from public.admin_audit_log x
           where (v_pref is null or x.action like any (v_pref))
             and (p_target_type is null or x.target_type = p_target_type)
             and (p_target_id is null or x.target_id = p_target_id)
             and (v_kid is null or x.id < v_kid)
           order by x.id desc
           limit v_lim + 1) a;

  if jsonb_array_length(v_rows) > v_lim then
    v_rows := v_rows - v_lim;
    v_next := jsonb_build_object('id', v_rows -> (v_lim - 1) -> 'id');
  end if;
  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next, 'total', null, 'total_capped', false);
end;
$$;
revoke all on function public.admin_list_audit(text, text, text, jsonb, integer) from public, anon;
grant execute on function public.admin_list_audit(text, text, text, jsonb, integer) to authenticated;

-- 2o. The admins.
create or replace function public.admin_list_admins()
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
begin
  perform public.admin_assert('read');
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'email', p.email, 'full_name', p.full_name,
             'created_at', p.created_at, 'last_sign_in_at', u.last_sign_in_at,
             'is_me', p.id = auth.uid()) order by p.created_at, p.id)
      from public.profiles p left join auth.users u on u.id = p.id
     where p.role = 'admin'), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_admins() from public, anon;
grant execute on function public.admin_list_admins() to authenticated;

-- 2p. The top-bar search: five customers and five events.
create or replace function public.admin_search(p_q text)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_pat text := public.admin_like(p_q);
  v_id  uuid := public.admin_uuid(p_q);
begin
  perform public.admin_assert('read');
  if v_pat is null and v_id is null then
    return jsonb_build_object('users', '[]'::jsonb, 'events', '[]'::jsonb);
  end if;
  return jsonb_build_object(
    'users', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'email', x.email, 'full_name', x.full_name) order by x.created_at desc, x.id desc)
        from (select p.id, p.email, p.full_name, p.created_at from public.profiles p
               where (v_id is not null and p.id = v_id)
                  or (v_id is null and (lower(p.email) like v_pat or lower(p.full_name) like v_pat))
               order by p.created_at desc, p.id desc limit 5) x), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'date', x.date,
               'owner_email', (select p.email from public.profiles p where p.id = x.user_id))
             order by x.updated_at desc, x.id desc)
        from (select e.id, e.name, e.date, e.user_id, e.updated_at from public.events e
               where (v_id is not null and e.id = v_id)
                  or (v_id is null and (lower(e.name) like v_pat or lower(e.venue) like v_pat))
               order by e.updated_at desc, e.id desc limit 5) x), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_search(text) from public, anon;
grant execute on function public.admin_search(text) to authenticated;


-- ── 3. Write functions ───────────────────────────────────────────────────────
-- Each starts with admin_assert('write'), writes exactly one admin_audit_log
-- row (through admin_log) for a real change, and returns its id as audit_id —
-- which the panel's undo toast hands to admin_undo. Out-of-bounds input
-- raises 22023 with a Hebrew message the panel shows as is.

-- 3a. Extra AI calls for one event. 0 removes the bonus.
create or replace function public.admin_set_ai_bonus(p_event uuid, p_extra integer, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_before jsonb;
  v_after  jsonb;
  v_audit  bigint;
  v_cap    integer;
begin
  perform public.admin_assert('write');
  if p_extra is null or p_extra < 0 or p_extra > 1000 then
    raise exception 'התוספת צריכה להיות בין 0 ל־1000' using errcode = '22023';
  end if;
  if not exists (select 1 from public.events e where e.id = p_event) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('admin:ai_bonus:' || p_event::text, 0));

  select jsonb_build_object('extra', b.extra, 'note', b.note) into v_before
    from public.ai_event_bonus b where b.event_id = p_event;
  v_before := coalesce(v_before, jsonb_build_object('extra', 0, 'note', null));

  if p_extra = 0 then
    delete from public.ai_event_bonus where event_id = p_event;
    v_after := jsonb_build_object('extra', 0, 'note', null);
  else
    -- created_at doubles as "set at": it is refreshed on every change.
    insert into public.ai_event_bonus as b (event_id, extra, note, created_at)
    values (p_event, p_extra, nullif(btrim(coalesce(p_note, '')), ''), now())
    on conflict (event_id) do update
      set extra = excluded.extra, note = excluded.note, created_at = now();
    v_after := jsonb_build_object('extra', p_extra, 'note', nullif(btrim(coalesce(p_note, '')), ''));
  end if;

  v_cap := coalesce((select s.ai_per_event_cap from public.app_settings s
                      where s.id = '00000000-0000-0000-0000-000000000001'), 30);
  if v_before is distinct from v_after then
    v_audit := public.admin_log('ai_bonus.set', 'event', p_event::text, v_before, v_after, p_note);
  end if;
  return jsonb_build_object(
    'extra', p_extra,
    'used', coalesce((select max(n) from (select count(*) as n from public.ai_usage u
                       where u.event_id = p_event group by u.kind) k), 0),
    'cap', v_cap + p_extra,
    'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_set_ai_bonus(uuid, integer, text) from public, anon;
grant execute on function public.admin_set_ai_bonus(uuid, integer, text) to authenticated;

-- 3b. The caps and the notes. Optimistic concurrency: a tab that read
-- updated_at X and writes after someone else changed the row gets
-- {conflict: true} and nothing is written.
create or replace function public.admin_set_caps(p_values jsonb, p_expected_updated_at timestamptz)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  s        public.app_settings%rowtype;
  k        text;
  v        jsonb;
  n        numeric;
  v_before jsonb := '{}'::jsonb;
  v_after  jsonb := '{}'::jsonb;
  v_audit  bigint;
  v_now    timestamptz := now();
  bounds   constant jsonb := '{
    "ai_daily_global_cap":     [1, 5000,       "זיהויי AI ביום: בין 1 ל־5000"],
    "ai_per_event_cap":        [1, 1000,       "זיהויי AI לאירוע: בין 1 ל־1000"],
    "max_events_per_user":     [1, 10000,      "אירועים לחשבון: בין 1 ל־10000"],
    "max_event_payload_bytes": [1000000, 32000000,     "גודל אירוע: בין 1 ל־32 MB"],
    "max_user_payload_bytes":  [10000000, 2000000000,  "נפח לחשבון: בין 10 ל־2000 MB"]
  }';
begin
  perform public.admin_assert('write');
  if p_values is null or jsonb_typeof(p_values) <> 'object' then
    raise exception 'לא נשלחו ערכים' using errcode = '22023';
  end if;
  if p_expected_updated_at is null then
    raise exception 'חסר זמן העדכון האחרון — טענו מחדש' using errcode = '22023';
  end if;

  select * into s from public.app_settings where id = '00000000-0000-0000-0000-000000000001' for update;
  if not found then
    raise exception 'settings row missing' using errcode = 'P0002';
  end if;
  if s.updated_at is distinct from p_expected_updated_at then
    return jsonb_build_object('conflict', true, 'updated_at', s.updated_at);
  end if;

  for k, v in select * from jsonb_each(p_values) loop
    if k = 'system_notes' then
      if jsonb_typeof(v) not in ('string', 'null') or char_length(coalesce(v #>> '{}', '')) > 5000 then
        raise exception 'הערות: עד 5000 תווים' using errcode = '22023';
      end if;
      if (to_jsonb(s) -> k) is distinct from (case when coalesce(v #>> '{}', '') = '' then 'null'::jsonb else v end) then
        v_before := v_before || jsonb_build_object(k, to_jsonb(s) -> k);
        v_after  := v_after  || jsonb_build_object(k, case when coalesce(v #>> '{}', '') = '' then 'null'::jsonb else v end);
      end if;
    elsif bounds ? k then
      if jsonb_typeof(v) <> 'number' then
        raise exception '%', bounds -> k ->> 2 using errcode = '22023';
      end if;
      n := (v #>> '{}')::numeric;
      if n <> trunc(n) or n < (bounds -> k ->> 0)::numeric or n > (bounds -> k ->> 1)::numeric then
        raise exception '%', bounds -> k ->> 2 using errcode = '22023';
      end if;
      if (to_jsonb(s) -> k) is distinct from to_jsonb(n::bigint) then
        v_before := v_before || jsonb_build_object(k, to_jsonb(s) -> k);
        v_after  := v_after  || jsonb_build_object(k, n::bigint);
      end if;
    else
      raise exception 'הגדרה לא מוכרת: %', k using errcode = '22023';
    end if;
  end loop;

  if v_after <> '{}'::jsonb then
    update public.app_settings set
      ai_daily_global_cap     = coalesce((v_after ->> 'ai_daily_global_cap')::integer, ai_daily_global_cap),
      ai_per_event_cap        = coalesce((v_after ->> 'ai_per_event_cap')::integer, ai_per_event_cap),
      max_events_per_user     = coalesce((v_after ->> 'max_events_per_user')::integer, max_events_per_user),
      max_event_payload_bytes = coalesce((v_after ->> 'max_event_payload_bytes')::bigint, max_event_payload_bytes),
      max_user_payload_bytes  = coalesce((v_after ->> 'max_user_payload_bytes')::bigint, max_user_payload_bytes),
      system_notes            = case when v_after ? 'system_notes' then v_after ->> 'system_notes' else system_notes end,
      updated_at              = v_now
     where id = s.id;
    v_audit := public.admin_log('caps.update', 'settings', 'app_settings', v_before, v_after, null);
  else
    v_now := s.updated_at;
  end if;

  return jsonb_build_object('conflict', false, 'changed', v_after, 'updated_at', v_now, 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_set_caps(jsonb, timestamptz) from public, anon;
grant execute on function public.admin_set_caps(jsonb, timestamptz) to authenticated;

-- 3c. An internal note on a customer or an event. An empty body deletes it.
create or replace function public.admin_set_note(p_type text, p_id uuid, p_body text)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_body   text := nullif(btrim(coalesce(p_body, '')), '');
  v_before text;
  v_audit  bigint;
begin
  perform public.admin_assert('write');
  if p_type is null or p_type not in ('user', 'event') then
    raise exception 'סוג יעד לא מוכר' using errcode = '22023';
  end if;
  if char_length(coalesce(v_body, '')) > 2000 then
    raise exception 'הערה: עד 2000 תווים' using errcode = '22023';
  end if;
  if (p_type = 'user' and not exists (select 1 from public.profiles p where p.id = p_id))
     or (p_type = 'event' and not exists (select 1 from public.events e where e.id = p_id)) then
    raise exception 'not found' using errcode = 'P0002';
  end if;

  select n.body into v_before from public.admin_notes n
   where n.target_type = p_type and n.target_id = p_id for update;
  if v_body is null then
    delete from public.admin_notes where target_type = p_type and target_id = p_id;
  else
    insert into public.admin_notes (target_type, target_id, body, updated_by, updated_at)
    values (p_type, p_id, v_body, auth.uid(), now())
    on conflict (target_type, target_id) do update
      set body = excluded.body, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  end if;
  if v_before is distinct from v_body then
    v_audit := public.admin_log('note.set', p_type, p_id::text,
                 jsonb_build_object('body', v_before), jsonb_build_object('body', v_body), null);
  end if;
  return jsonb_build_object('body', v_body, 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_set_note(text, uuid, text) from public, anon;
grant execute on function public.admin_set_note(text, uuid, text) to authenticated;

-- 3d. A per-event switch from the catalog. p_value null returns the event to
-- the default.
create or replace function public.admin_set_event_flag(p_event uuid, p_key text, p_value jsonb, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  c        public.flag_catalog%rowtype;
  v_value  jsonb := case when p_value = 'null'::jsonb then null else p_value end;
  v_before jsonb;
  v_audit  bigint;
  n        numeric;
begin
  perform public.admin_assert('write');
  select * into c from public.flag_catalog where key = p_key;
  if not found then
    raise exception 'מתג לא מוכר' using errcode = '22023';
  end if;
  if not exists (select 1 from public.events e where e.id = p_event) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if v_value is not null then
    if c.kind = 'bool' and jsonb_typeof(v_value) <> 'boolean' then
      raise exception 'ערך לא תקין למתג הזה' using errcode = '22023';
    end if;
    if c.kind = 'int' then
      if jsonb_typeof(v_value) <> 'number' then
        raise exception 'ערך לא תקין למתג הזה' using errcode = '22023';
      end if;
      n := (v_value #>> '{}')::numeric;
      if n <> trunc(n) or (c.min_int is not null and n < c.min_int) or (c.max_int is not null and n > c.max_int) then
        raise exception 'הערך מחוץ לטווח (% עד %)', coalesce(c.min_int::text, '…'), coalesce(c.max_int::text, '…')
          using errcode = '22023';
      end if;
    end if;
  end if;

  select f.value into v_before from public.event_flags f
   where f.event_id = p_event and f.key = p_key for update;
  if v_value is null then
    delete from public.event_flags where event_id = p_event and key = p_key;
  else
    insert into public.event_flags (event_id, key, value, note, set_by, set_at)
    values (p_event, p_key, v_value, nullif(btrim(coalesce(p_note, '')), ''), auth.uid(), now())
    on conflict (event_id, key) do update
      set value = excluded.value, note = excluded.note, set_by = excluded.set_by, set_at = excluded.set_at;
  end if;
  if v_before is distinct from v_value then
    v_audit := public.admin_log('event_flag.set', 'event', p_event::text,
                 jsonb_build_object('key', p_key, 'value', v_before),
                 jsonb_build_object('key', p_key, 'value', v_value), p_note);
  end if;
  return jsonb_build_object('key', p_key, 'value', v_value,
    'effective', coalesce(v_value, c.default_value), 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_set_event_flag(uuid, text, jsonb, text) from public, anon;
grant execute on function public.admin_set_event_flag(uuid, text, jsonb, text) to authenticated;

-- 3e. Give a customer a package (176: "תן חבילה ללקוח"). A purchases row of an
-- EXISTING plan key, marked manual — not a change to any tier (the split is
-- frozen, WORKPLAN 42). Without an event it is account-wide (an admin comp).
create or replace function public.admin_grant_package(
  p_user uuid, p_event uuid, p_plan text, p_expires_at timestamptz default null, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_id    uuid;
  v_audit bigint;
begin
  perform public.admin_assert('write');
  if p_plan is null or p_plan not in ('pro', 'enterprise') then
    raise exception 'אפשר לתת רק את החבילות בתשלום' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if p_event is not null and not exists (
       select 1 from public.events e where e.id = p_event and e.user_id = p_user) then
    raise exception 'האירוע לא שייך ללקוח הזה' using errcode = '22023';
  end if;
  if p_expires_at is not null and p_expires_at <= now() then
    raise exception 'תאריך הסיום כבר עבר' using errcode = '22023';
  end if;

  insert into public.subscriptions (user_id, event_id, plan, status, started_at, expires_at, is_manually_managed)
  values (p_user, p_event, p_plan, 'active', now(), p_expires_at, true)
  returning id into v_id;

  v_audit := public.admin_log('package.grant',
               case when p_event is null then 'user' else 'event' end,
               coalesce(p_event, p_user)::text, null,
               jsonb_build_object('subscription_id', v_id, 'user_id', p_user, 'event_id', p_event,
                                  'plan', p_plan, 'expires_at', p_expires_at),
               p_note);
  return jsonb_build_object('id', v_id, 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_grant_package(uuid, uuid, text, timestamptz, text) from public, anon;
grant execute on function public.admin_grant_package(uuid, uuid, text, timestamptz, text) to authenticated;

-- 3f. Take back a package that was GIVEN. A paid purchase is refunded through
-- the payment provider (41), never here.
create or replace function public.admin_revoke_package(p_subscription uuid, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  s       public.subscriptions%rowtype;
  v_audit bigint;
begin
  perform public.admin_assert('write');
  select * into s from public.subscriptions where id = p_subscription for update;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if not s.is_manually_managed then
    raise exception 'paid purchases are refunded through the provider' using errcode = '42501';
  end if;
  if s.status not in ('active', 'trialing') or (s.expires_at is not null and s.expires_at <= now()) then
    raise exception 'החבילה כבר לא פעילה' using errcode = '22023';
  end if;

  update public.subscriptions
     set status = 'cancelled', expires_at = now(), updated_at = now()
   where id = s.id;

  v_audit := public.admin_log('package.revoke',
               case when s.event_id is null then 'user' else 'event' end,
               coalesce(s.event_id, s.user_id)::text,
               jsonb_build_object('subscription_id', s.id, 'status', s.status, 'expires_at', s.expires_at, 'plan', s.plan),
               jsonb_build_object('subscription_id', s.id, 'status', 'cancelled', 'expires_at', now(), 'plan', s.plan),
               p_note);
  return jsonb_build_object('id', s.id, 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_revoke_package(uuid, text) from public, anon;
grant execute on function public.admin_revoke_package(uuid, text) to authenticated;

-- 3g. Mark a whole error group seen or unseen.
create or replace function public.admin_mark_errors(p_fingerprint text, p_seen boolean)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_ids   uuid[];
  v_audit bigint;
begin
  perform public.admin_assert('write');
  if p_fingerprint is null or p_seen is null then
    raise exception 'חסרים פרטים' using errcode = '22023';
  end if;
  with u as (
    update public.error_reports r set seen = p_seen
     where public.admin_error_fp(r.kind, r.message, r.route) = p_fingerprint
       and r.seen is distinct from p_seen
    returning r.id)
  select array_agg(id) into v_ids from u;

  if v_ids is not null then
    v_audit := public.admin_log('errors.mark', 'error_group', p_fingerprint,
                 jsonb_build_object('seen', not p_seen),
                 jsonb_build_object('seen', p_seen, 'count', cardinality(v_ids), 'ids', to_jsonb(v_ids)), null);
  end if;
  return jsonb_build_object('count', coalesce(cardinality(v_ids), 0), 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_mark_errors(text, boolean) from public, anon;
grant execute on function public.admin_mark_errors(text, boolean) to authenticated;

-- 3h. Mark feedback handled or reopen it (at most 200 at a time).
create or replace function public.admin_mark_feedback(p_ids uuid[], p_seen boolean)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_ids   uuid[];
  v_audit bigint;
begin
  perform public.admin_assert('write');
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 200 or p_seen is null then
    raise exception 'אפשר לסמן בין פנייה אחת ל־200 בבת אחת' using errcode = '22023';
  end if;
  with u as (
    update public.feedback f set seen = p_seen
     where f.id = any (p_ids) and f.seen is distinct from p_seen
    returning f.id)
  select array_agg(id) into v_ids from u;

  if v_ids is not null then
    v_audit := public.admin_log('feedback.mark', 'feedback',
                 case when cardinality(v_ids) = 1 then v_ids[1]::text end,
                 jsonb_build_object('seen', not p_seen),
                 jsonb_build_object('seen', p_seen, 'count', cardinality(v_ids), 'ids', to_jsonb(v_ids)), null);
  end if;
  return jsonb_build_object('count', coalesce(cardinality(v_ids), 0), 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_mark_feedback(uuid[], boolean) from public, anon;
grant execute on function public.admin_mark_feedback(uuid[], boolean) to authenticated;

-- 3i. Make someone an admin, or remove one. Replaces the 'profiles: admins
-- update all' policy (dropped below). Refuses demoting yourself and removing
-- the last admin; serialised so two removals at once cannot both pass.
create or replace function public.admin_set_role(p_email text, p_role text, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  p       public.profiles%rowtype;
  v_audit bigint;
begin
  perform public.admin_assert('write');
  if p_role is null or p_role not in ('user', 'admin') then
    raise exception 'תפקיד לא מוכר' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('admin:roles', 0));

  select * into p from public.profiles x
   where lower(x.email) = lower(btrim(coalesce(p_email, '')))
   order by x.created_at limit 1
   for update;
  if not found then
    raise exception 'אין חשבון עם המייל הזה — הם צריכים להירשם קודם' using errcode = '22023';
  end if;
  if p.role = p_role then
    return jsonb_build_object('id', p.id, 'role', p.role, 'changed', false, 'audit_id', null);
  end if;
  if p_role = 'user' then
    if p.id = auth.uid() then
      raise exception 'אי אפשר להסיר את עצמכם מהניהול' using errcode = '42501';
    end if;
    if (select count(*) from public.profiles x where x.role = 'admin') <= 1 then
      raise exception 'זה המנהל האחרון — אי אפשר להסיר אותו' using errcode = '42501';
    end if;
  end if;

  update public.profiles set role = p_role, updated_at = now() where id = p.id;
  v_audit := public.admin_log('role.set', 'user', p.id::text,
               jsonb_build_object('role', p.role, 'email', p.email),
               jsonb_build_object('role', p_role, 'email', p.email), p_note);
  return jsonb_build_object('id', p.id, 'role', p_role, 'changed', true, 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_set_role(text, text, text) from public, anon;
grant execute on function public.admin_set_role(text, text, text) to authenticated;

-- 3j. Recorded BEFORE the panel sends one of the two auth emails from the
-- browser (password reset, resend confirmation). Only those two actions.
create or replace function public.admin_record_action(
  p_action text, p_target_type text, p_target_id text, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_audit bigint;
begin
  perform public.admin_assert('write');
  if p_action is null or p_action not in ('user.reset_email', 'user.resend_confirm') then
    raise exception 'פעולה לא מוכרת' using errcode = '22023';
  end if;
  if p_target_type is distinct from 'user' or public.admin_uuid(p_target_id) is null
     or not exists (select 1 from public.profiles p where p.id = public.admin_uuid(p_target_id)) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  v_audit := public.admin_log(p_action, 'user', p_target_id, null, null, p_note);
  return jsonb_build_object('audit_id', v_audit);
end;
$$;
revoke all on function public.admin_record_action(text, text, text, text) from public, anon;
grant execute on function public.admin_record_action(text, text, text, text) to authenticated;

-- 3k. Undo, for the reversible actions only, within 15 minutes, once, and only
-- while the value is still what that action set. Otherwise {conflict: true}
-- with a reason, and nothing changes.
create or replace function public.admin_undo(p_audit_id bigint)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  a       public.admin_audit_log%rowtype;
  v_cur   jsonb;
  v_ids   uuid[];
  v_n     integer;
  v_audit bigint;
  k       text;
begin
  perform public.admin_assert('write');
  select * into a from public.admin_audit_log where id = p_audit_id for update;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if a.action not in ('ai_bonus.set', 'note.set', 'event_flag.set', 'caps.update', 'errors.mark', 'feedback.mark') then
    raise exception 'את הפעולה הזאת אי אפשר לבטל' using errcode = '22023';
  end if;
  if a.at < now() - interval '15 minutes' then
    return jsonb_build_object('conflict', true, 'reason', 'expired');
  end if;
  if exists (select 1 from public.admin_audit_log x
              where x.action = 'undo' and x.after ->> 'of' = a.id::text) then
    return jsonb_build_object('conflict', true, 'reason', 'already_undone');
  end if;

  if a.action = 'ai_bonus.set' then
    select jsonb_build_object('extra', b.extra, 'note', b.note) into v_cur
      from public.ai_event_bonus b where b.event_id = a.target_id::uuid for update;
    v_cur := coalesce(v_cur, jsonb_build_object('extra', 0, 'note', null));
    if (v_cur -> 'extra') is distinct from (a.after -> 'extra') then
      return jsonb_build_object('conflict', true, 'reason', 'changed');
    end if;
    if coalesce((a.before ->> 'extra')::int, 0) = 0 then
      delete from public.ai_event_bonus where event_id = a.target_id::uuid;
    else
      insert into public.ai_event_bonus (event_id, extra, note, created_at)
      values (a.target_id::uuid, (a.before ->> 'extra')::int, a.before ->> 'note', now())
      on conflict (event_id) do update set extra = excluded.extra, note = excluded.note, created_at = now();
    end if;

  elsif a.action = 'note.set' then
    select to_jsonb(n.body) into v_cur from public.admin_notes n
     where n.target_type = a.target_type and n.target_id = a.target_id::uuid for update;
    if coalesce(v_cur, 'null'::jsonb) is distinct from coalesce(a.after -> 'body', 'null'::jsonb) then
      return jsonb_build_object('conflict', true, 'reason', 'changed');
    end if;
    if a.before ->> 'body' is null then
      delete from public.admin_notes where target_type = a.target_type and target_id = a.target_id::uuid;
    else
      insert into public.admin_notes (target_type, target_id, body, updated_by, updated_at)
      values (a.target_type, a.target_id::uuid, a.before ->> 'body', auth.uid(), now())
      on conflict (target_type, target_id) do update
        set body = excluded.body, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
    end if;

  elsif a.action = 'event_flag.set' then
    select f.value into v_cur from public.event_flags f
     where f.event_id = a.target_id::uuid and f.key = a.after ->> 'key' for update;
    if coalesce(v_cur, 'null'::jsonb) is distinct from coalesce(a.after -> 'value', 'null'::jsonb) then
      return jsonb_build_object('conflict', true, 'reason', 'changed');
    end if;
    if coalesce(a.before -> 'value', 'null'::jsonb) = 'null'::jsonb then
      delete from public.event_flags where event_id = a.target_id::uuid and key = a.after ->> 'key';
    else
      insert into public.event_flags (event_id, key, value, set_by, set_at)
      values (a.target_id::uuid, a.after ->> 'key', a.before -> 'value', auth.uid(), now())
      on conflict (event_id, key) do update
        set value = excluded.value, set_by = excluded.set_by, set_at = excluded.set_at;
    end if;

  elsif a.action = 'caps.update' then
    select to_jsonb(s) into v_cur from public.app_settings s
     where s.id = '00000000-0000-0000-0000-000000000001' for update;
    for k in select jsonb_object_keys(a.after) loop
      if coalesce(v_cur -> k, 'null'::jsonb) is distinct from coalesce(a.after -> k, 'null'::jsonb) then
        return jsonb_build_object('conflict', true, 'reason', 'changed');
      end if;
    end loop;
    update public.app_settings set
      ai_daily_global_cap     = case when a.before ? 'ai_daily_global_cap' then (a.before ->> 'ai_daily_global_cap')::integer else ai_daily_global_cap end,
      ai_per_event_cap        = case when a.before ? 'ai_per_event_cap' then (a.before ->> 'ai_per_event_cap')::integer else ai_per_event_cap end,
      max_events_per_user     = case when a.before ? 'max_events_per_user' then (a.before ->> 'max_events_per_user')::integer else max_events_per_user end,
      max_event_payload_bytes = case when a.before ? 'max_event_payload_bytes' then (a.before ->> 'max_event_payload_bytes')::bigint else max_event_payload_bytes end,
      max_user_payload_bytes  = case when a.before ? 'max_user_payload_bytes' then (a.before ->> 'max_user_payload_bytes')::bigint else max_user_payload_bytes end,
      system_notes            = case when a.before ? 'system_notes' then a.before ->> 'system_notes' else system_notes end,
      updated_at              = now()
     where id = '00000000-0000-0000-0000-000000000001';

  elsif a.action in ('errors.mark', 'feedback.mark') then
    select array_agg(x::uuid) into v_ids from jsonb_array_elements_text(a.after -> 'ids') x;
    if a.action = 'errors.mark' then
      select count(*) into v_n from public.error_reports r
       where r.id = any (v_ids) and r.seen is distinct from (a.after ->> 'seen')::boolean;
    else
      select count(*) into v_n from public.feedback f
       where f.id = any (v_ids) and f.seen is distinct from (a.after ->> 'seen')::boolean;
    end if;
    if v_n > 0 then
      return jsonb_build_object('conflict', true, 'reason', 'changed');
    end if;
    if a.action = 'errors.mark' then
      update public.error_reports set seen = (a.before ->> 'seen')::boolean where id = any (v_ids);
    else
      update public.feedback set seen = (a.before ->> 'seen')::boolean where id = any (v_ids);
    end if;
  end if;

  v_audit := public.admin_log('undo', a.target_type, a.target_id, a.after,
               jsonb_build_object('of', a.id, 'action', a.action, 'restored', a.before), null);
  return jsonb_build_object('conflict', false, 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_undo(bigint) from public, anon;
grant execute on function public.admin_undo(bigint) to authenticated;


-- ── 4. Hardening ─────────────────────────────────────────────────────────────
-- F1: no screen updates someone else's event; the panel writes side tables.
drop policy if exists "events: admins update all" on public.events;
-- F2: role changes go through admin_set_role (last-admin and self guards).
drop policy if exists "profiles: admins update all" on public.profiles;
-- Not touched here (a later, separately reviewed migration "C"): the admin
-- SELECT policies, 'subscriptions: admins manage', 'templates: admins manage',
-- 'app_settings: admins only', ai_event_bonus_admin, and the (select auth.uid())
-- rewrite of the customer policies. Today's panel keeps working on them.


-- ── 5. Indexes (spec §5.4) ───────────────────────────────────────────────────
-- events_date_id indexes safe_iso_date(date). An index expression is evaluated
-- AS THE WRITER, with an EXECUTE check, on every insert and every non-HOT
-- update — and 20260930000100 revoked safe_iso_date from authenticated. Without
-- this grant every host's event write that touched an indexed column failed
-- with "permission denied for function safe_iso_date" (caught by
-- qa/guestWriteHardeningSql.mjs on the first run of this migration). It is a
-- pure function that never raises; nothing about it needs hiding.
grant execute on function public.safe_iso_date(text) to authenticated, service_role;
create index if not exists profiles_created_id on public.profiles (created_at desc, id desc);
create index if not exists events_updated_id   on public.events (updated_at desc, id desc);
create index if not exists events_created_id   on public.events (created_at desc, id desc);
create index if not exists events_date_id      on public.events (public.safe_iso_date(date), id);
create index if not exists profiles_email_trgm on public.profiles using gin (lower(email) extensions.gin_trgm_ops);
create index if not exists profiles_name_trgm  on public.profiles using gin (lower(full_name) extensions.gin_trgm_ops);
create index if not exists events_name_trgm    on public.events using gin (lower(name) extensions.gin_trgm_ops);
create index if not exists events_venue_trgm   on public.events using gin (lower(venue) extensions.gin_trgm_ops);
create index if not exists subscriptions_status_expires on public.subscriptions (status, expires_at);
-- Not in the spec's list: the purchases screen pages on (created_at, id).
create index if not exists subscriptions_created_id on public.subscriptions (created_at desc, id desc);
create index if not exists rsvp_responses_event_created on public.rsvp_responses (event_id, created_at desc);
create index if not exists error_reports_user on public.error_reports (user_id);
create index if not exists feedback_user on public.feedback (user_id);
create index if not exists ai_usage_user_created on public.ai_usage (user_id, created_at);

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261213000300_guest_personal_link.sql
-- ═══════════════════════════════════════════════════════════════════════════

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

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261214100200_package_advisor.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20261214100200_package_advisor
-- Depends on: 20260524000000 (is_admin), 20260524000002 (app_settings)
--
-- WORKPLAN 181 part 2 — the package-help chat on the home and pricing pages.
-- Anonymous visitors call the edge function `package-advisor`, which spends
-- the project's Anthropic key. The ONE claim it makes before every model call
-- is claim_advisor_turn(), and it refuses:
--   • an address past advisor_ip_hourly_cap (20) in the last hour, or
--     advisor_ip_daily_cap (60) today;
--   • a conversation past advisor_session_cap (6) turns — the page stops at 6;
--   • everyone, past advisor_daily_global_cap (400) turns today (Israel time).
-- At ~₪0.005 a turn the global ceiling is a few shekels a day at most.
--
-- WHAT THE CEILINGS ARE NOT (review 14.12): every key below is salted with
-- the salt of the Israel calendar day, so at midnight Israel time ALL counts
-- start again from zero — "the last hour" and "today" are both counted within
-- the day. Around midnight one address can get up to 2 × the hourly cap in an
-- hour. (The session count restarts too, but a conversation still cannot
-- pass 6 visitor turns: the edge function refuses a longer one before it
-- claims — and a script picks its own conversation id anyway, so that count
-- serves the page, it is not a defence.) And
-- the address is whatever the edge function passes (clientIp in
-- package-advisor/index.ts) — if a client can choose it, only the global cap
-- holds. Acceptable for a cost ceiling of a few shekels; not a security line.
--
-- NOTHING PERSONAL IS KEPT. No message text ever reaches the database. The
-- address and the conversation id arrive as arguments and are stored only as
-- md5(kind ‖ salt ‖ value), where the salt is random per day and deleted the
-- next day — after that the rows cannot be tied to anyone, and they are
-- deleted once they are 24 hours old anyway. (Both deletes run inside the
-- claim, so they happen on the first question after midnight / after 24 h —
-- not by a timer. On a quiet day they wait for the next visitor; the privacy
-- page says "בדרך כלל תוך יום" for that reason.) What stays is advisor_daily: two counts a
-- day (turns answered, turns refused), service role only (an admin RPC later).
--
-- THE CEILINGS ARE SETTINGS — raise one with an UPDATE:
--   update public.app_settings set advisor_daily_global_cap = 800
--    where id = '00000000-0000-0000-0000-000000000001';
--
-- Only the edge function (service_role) may call the claim. Safe to run more
-- than once. Replayed by qa/packageAdvisorSql.mjs.
-- =============================================================================

alter table public.app_settings
  add column if not exists advisor_daily_global_cap integer not null default 400,
  add column if not exists advisor_ip_hourly_cap    integer not null default 20,
  add column if not exists advisor_ip_daily_cap     integer not null default 60,
  add column if not exists advisor_session_cap      integer not null default 6;

create table if not exists public.advisor_salt (
  day  date primary key,
  salt text not null
);

create table if not exists public.advisor_throttle (
  k          text        not null,
  created_at timestamptz not null default now()
);
create index if not exists advisor_throttle_k on public.advisor_throttle (k, created_at);

create table if not exists public.advisor_daily (
  day      date    primary key,
  answered integer not null default 0,
  refused  integer not null default 0
);

alter table public.advisor_salt     enable row level security;
alter table public.advisor_throttle enable row level security;
alter table public.advisor_daily    enable row level security;

-- Supabase grants every new table to anon and authenticated by default
-- privileges; RLS with no policy already denies them, the revoke says so twice.
revoke all on table public.advisor_salt     from public, anon, authenticated;
revoke all on table public.advisor_throttle from public, anon, authenticated;
revoke all on table public.advisor_daily    from public, anon, authenticated;

-- The two daily counts are for the admin panel — read through an admin RPC,
-- never a direct-table admin policy: migration C (20261214200300) removes every
-- such policy and asserts none is left (integration review 14.12). No RPC
-- reads them yet (WORKPLAN 181); until then only the service role sees them.
drop policy if exists advisor_daily_admin_read on public.advisor_daily;

create or replace function public.claim_advisor_turn(p_ip text, p_session text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  d     date := (now() at time zone 'Asia/Jerusalem')::date;
  cap_g integer; cap_h integer; cap_d integer; cap_s integer;
  salt  text;
  ip    text := nullif(btrim(left(coalesce(p_ip, ''), 100)), '');
  ses   text := nullif(btrim(left(coalesce(p_session, ''), 64)), '');
  kip   text;
  ks    text;
  used  integer;
  why   text;
begin
  -- One claim at a time: the counts below are only true under a lock.
  perform pg_advisory_xact_lock(hashtextextended('advisor', 0));

  -- A day of memory, no more; yesterday's salt goes with it.
  delete from public.advisor_throttle where created_at < now() - interval '1 day';
  delete from public.advisor_salt where day < d;

  select coalesce(s.advisor_daily_global_cap, 400), coalesce(s.advisor_ip_hourly_cap, 20),
         coalesce(s.advisor_ip_daily_cap, 60),      coalesce(s.advisor_session_cap, 6)
    into cap_g, cap_h, cap_d, cap_s
    from (select 1) one
    left join public.app_settings s on s.id = '00000000-0000-0000-0000-000000000001';

  insert into public.advisor_salt (day, salt) values (d, gen_random_uuid()::text)
    on conflict (day) do nothing;
  select a.salt into salt from public.advisor_salt a where a.day = d;

  -- One subscriber holds a whole IPv6 /64; keyed per address it is unlimited.
  if ip like '%:%' then
    begin
      ip := network(set_masklen(ip::inet, 64))::text;
    exception when others then
      null;
    end;
  end if;
  kip := case when ip  is null then null else md5('ip:' || salt || ':' || ip) end;
  ks  := case when ses is null then null else md5('s:'  || salt || ':' || ses) end;

  insert into public.advisor_daily (day) values (d) on conflict (day) do nothing;
  select a.answered into used from public.advisor_daily a where a.day = d;

  if used >= cap_g then
    why := 'global';
  elsif kip is not null and (select count(*) from public.advisor_throttle t
                              where t.k = kip and t.created_at > now() - interval '1 hour') >= cap_h then
    why := 'ip_hour';
  elsif kip is not null and (select count(*) from public.advisor_throttle t where t.k = kip) >= cap_d then
    why := 'ip_day';
  elsif ks is not null and (select count(*) from public.advisor_throttle t where t.k = ks) >= cap_s then
    why := 'session';
  end if;

  if why is not null then
    update public.advisor_daily set refused = refused + 1 where day = d;
    return jsonb_build_object('ok', false, 'reason', why);
  end if;

  insert into public.advisor_throttle (k)
    select x from unnest(array[kip, ks]) as x where x is not null;
  update public.advisor_daily set answered = answered + 1 where day = d returning answered into used;
  return jsonb_build_object('ok', true, 'remaining', greatest(cap_g - used, 0));
end; $$;

-- REVOKE from public does not undo Supabase's default grant to anon and
-- authenticated (the 164 lesson): both are named.
revoke all on function public.claim_advisor_turn(text, text) from public, anon, authenticated;
grant execute on function public.claim_advisor_turn(text, text) to service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261214100300_host_daily_summary.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- 166 — the host's daily summary on their phone (owner 13.12: "לא לטלפון שלי,
-- לטלפון של המשתמש או לאפליקציה, אני רוצה שהוא יקבל סיכום יומי של מה שנעשה
-- וכמה אישורי הגעה או כל מידע חשוב").
--
-- WHAT
--
--   1. push_subscriptions — the host's devices that asked for the evening
--      summary (Web Push). One row per browser endpoint. The host reads their
--      own rows (RLS); writes go through two functions only.
--   2. save_push_subscription / delete_push_subscription — signed-in only.
--      Saving an endpoint that another account holds MOVES it: a phone signs
--      out of one account and into another, and the summary must follow the
--      phone, never reach the account that left it. At most 10 devices per
--      account (the oldest go first).
--   3. daily_summary_state — per host: the Israel date of the last summary
--      sent and what it said. Read and written by the edge function (service
--      role) only: "at most once a day" and "not the same words again".
--   4. daily_summary_tick() + the pg_cron job "daily-summary" — at 20:00 in
--      Israel, summer or winter. pg_cron runs in UTC, and 20:00 Israel is
--      17:00 UTC in summer and 18:00 UTC in winter, so the job fires at both
--      and the function goes on only when Israel's clock reads 20 — exactly
--      one of the two, every day of the year, with no date of the clock
--      change written anywhere.
--
-- THE CALL
--
-- daily_summary_tick POSTs to the function send-daily-summary with the header
-- x-summary-secret. The URL and the secret come from Supabase Vault at run
-- time — nothing secret is in this file (the job that purges photos carries
-- its secret inline in cron.job; this one does not repeat that):
--
--   select vault.create_secret('https://<project>.supabase.co/functions/v1/send-daily-summary', 'daily_summary_url');
--   select vault.create_secret('<the same value as the function''s DAILY_SUMMARY_SECRET>', 'daily_summary_secret');
--
-- Until both exist the tick returns 'not_configured' and calls nothing.
--
-- Idempotent — safe to run more than once. Verified by qa/dailySummarySql.mjs.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1. The host's devices ────────────────────────────────────────────────────
create table if not exists public.push_subscriptions (
  id          uuid        primary key default gen_random_uuid(),
  user_id     uuid        not null references public.profiles(id) on delete cascade,
  endpoint    text        not null unique
                          check (char_length(endpoint) between 12 and 1000 and endpoint like 'https://%'),
  -- keys.p256dh: a 65-byte point, base64url (87 characters); keys.auth: 16 bytes (22).
  p256dh      text        not null check (char_length(p256dh) between 80 and 100 and p256dh ~ '^[A-Za-z0-9_-]+=*$'),
  auth        text        not null check (char_length(auth) between 16 and 44 and auth ~ '^[A-Za-z0-9_-]+=*$'),
  user_agent  text        check (user_agent is null or char_length(user_agent) <= 300),
  created_at  timestamptz not null default now(),
  last_sent_at timestamptz
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
-- Supabase's default privileges grant every new table to anon; said outright.
revoke all on table public.push_subscriptions from public, anon, authenticated;
grant select on table public.push_subscriptions to authenticated;
grant select, insert, update, delete on table public.push_subscriptions to service_role;

drop policy if exists push_subscriptions_owner_select on public.push_subscriptions;
create policy push_subscriptions_owner_select on public.push_subscriptions
  for select to authenticated
  using (user_id = (select auth.uid()));  -- wrapped: once per query, not per row (migration C's rule)

-- ── 2. Saving and removing a device ──────────────────────────────────────────
create or replace function public.save_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_endpoint is null or char_length(p_endpoint) not between 12 and 1000 or p_endpoint not like 'https://%' then
    raise exception 'bad_endpoint' using errcode = '22023';
  end if;
  -- Only the push services browsers hand out (FCM, Mozilla, Apple, WNS) — the
  -- evening run POSTs to this address, so any other host would make our server
  -- a relay (review 14.12). Mirrors isPushEndpoint in _shared/webPush.js.
  if substring(p_endpoint from '^https://([^/:?#@]+)(/|$)') !~*
     '^([a-z0-9-]+\.)*(fcm\.googleapis\.com|android\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$'
     or substring(p_endpoint from '^https://([^/:?#@]+)(/|$)') is null then
    raise exception 'bad_endpoint' using errcode = '22023';
  end if;
  -- The device moves to this account (see the header): whoever held it lets go.
  delete from public.push_subscriptions where endpoint = p_endpoint;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (uid, p_endpoint, p_p256dh, p_auth, left(nullif(btrim(p_user_agent), ''), 300));
  -- Ten devices per account; the oldest go.
  delete from public.push_subscriptions
   where user_id = uid
     and id not in (select id from public.push_subscriptions where user_id = uid
                     order by created_at desc, id desc limit 10);
end $$;
revoke all on function public.save_push_subscription(text, text, text, text) from public, anon, authenticated;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;

create or replace function public.delete_push_subscription(p_endpoint text)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
end $$;
revoke all on function public.delete_push_subscription(text) from public, anon, authenticated;
grant execute on function public.delete_push_subscription(text) to authenticated;

-- ── 3. What was sent, per host (service role only) ───────────────────────────
create table if not exists public.daily_summary_state (
  user_id          uuid        primary key references public.profiles(id) on delete cascade,
  last_day         date,
  last_fingerprint text        check (last_fingerprint is null or char_length(last_fingerprint) <= 2000),
  last_sent_at     timestamptz
);
alter table public.daily_summary_state enable row level security;
revoke all on table public.daily_summary_state from public, anon, authenticated;
grant select, insert, update, delete on table public.daily_summary_state to service_role;
-- No policy: nobody but the service role (which bypasses RLS) reads it.

-- ── 4. 20:00 in Israel ───────────────────────────────────────────────────────
create or replace function public.daily_summary_tick(p_now timestamptz default now())
returns text language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_url    text;
  v_secret text;
begin
  if extract(hour from (p_now at time zone 'Asia/Jerusalem')) <> 20 then
    return 'not_the_hour';
  end if;
  if to_regnamespace('vault') is null or to_regnamespace('net') is null then
    return 'not_configured';
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
     into v_url using 'daily_summary_url';
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
     into v_secret using 'daily_summary_secret';
  if coalesce(btrim(v_url), '') = '' or coalesce(btrim(v_secret), '') = '' then
    return 'not_configured';
  end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 120000)'
    using v_url, '{}'::jsonb,
          jsonb_build_object('Content-Type', 'application/json', 'x-summary-secret', v_secret);
  return 'called';
end $$;
revoke all on function public.daily_summary_tick(timestamptz) from public, anon, authenticated;

do $$
begin
  if to_regnamespace('cron') is not null then
    -- cron.schedule with a job name replaces that job: re-running is harmless.
    perform cron.schedule('daily-summary', '0 17,18 * * *', 'select public.daily_summary_tick()');
  else
    raise notice 'pg_cron is not installed: the daily summary is not scheduled';
  end if;
end $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261214200100_admin_ops_2.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20261214200100_admin_ops_2
-- WORKPLAN 176 (admin panel, round 2), spec night2/admin2-spec.md §3.1.
-- Depends on 20261213000100_admin_panel (admin_assert, admin_log,
-- admin_audit_log, admin_notes), 20260524000000 (templates, subscriptions),
-- 20261210000000 (ai_event_bonus), the guest-write throttle migration
-- (guest_write_throttle) and the pages migrations (feedback).
--
-- WHAT THIS IS
--   a. The site notice: one row an admin edits, one public reader.
--   b. Block / unblock / delete a customer and clean orphaned files: the SQL
--      half of the edge function `admin-user-action`. A begin RPC under the
--      admin's own JWT (admin_assert + guards + an audit row with a `before`
--      snapshot), a finish RPC under the service role (a `.done` / `.failed`
--      row with the same actor), and two service-role-only path listers.
--   c. The nightly photo purge's heartbeat (written by the function itself)
--      and admin_health(), one defensive read of everything "is it working".
--      admin_list_admins() gains `mfa_enrolled`.
--   d. Template RPCs, so the templates screen stops writing the table
--      directly and every template change is audited (and migration C can
--      drop 'templates: admins manage').
--
-- WHAT A CUSTOMER CAN SEE
--   Only site_notice(): the public fields of the notice row while it is
--   active, non-empty and inside its window. Never `updated_by`. Everything
--   else is admin-only (admin_assert first) or service-role-only.
--
-- NOT APPLIED BY THE NIGHT RUN. The lead applies it in the morning (spec §9),
-- before 20261214200200_advisor_hygiene and 20261214200300_admin_policies_c.
-- Replayed twice, on top of every earlier migration, by qa/adminOps2Sql.mjs
-- and qa/adminRpcSql.mjs (PostgreSQL 16).
--
-- Safe to run more than once: IF NOT EXISTS, CREATE OR REPLACE, DROP … IF
-- EXISTS. Supabase grants EXECUTE on a new function to anon by default, so
-- every function is followed by an explicit revoke and an explicit grant.
-- =============================================================================


-- ── a. The site notice ───────────────────────────────────────────────────────

create table if not exists public.site_notice (
  id         smallint primary key default 1 check (id = 1),
  active     boolean not null default false,
  kind       text not null default 'info' check (kind in ('info', 'warning', 'maintenance')),
  message    text not null default '' check (char_length(message) <= 240),
  link_url   text check (link_url is null
                         or link_url ~ '^https://plan\.unica-events\.co\.il/'
                         or link_url = 'mailto:plansupport@unica-events.co.il'),
  link_label text check (link_label is null or char_length(link_label) <= 40),
  starts_at  timestamptz,
  ends_at    timestamptz,
  version    integer not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint site_notice_window check (starts_at is null or ends_at is null or ends_at > starts_at)
);
alter table public.site_notice enable row level security;
-- No policies: read through site_notice() / admin_site_notice() only.
revoke all on table public.site_notice from public, anon, authenticated;
insert into public.site_notice (id) values (1) on conflict (id) do nothing;

-- The public reader. NULL unless the notice is on, has text and is inside its
-- window. The customer app fails open on anything else (spec D9).
create or replace function public.site_notice()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object('version', n.version, 'kind', n.kind, 'message', n.message,
                            'link_url', n.link_url, 'link_label', n.link_label, 'ends_at', n.ends_at)
    from public.site_notice n
   where n.id = 1 and n.active and btrim(n.message) <> ''
     and (n.starts_at is null or n.starts_at <= now())
     and (n.ends_at is null or n.ends_at > now());
$$;
revoke all on function public.site_notice() from public, anon;
grant execute on function public.site_notice() to anon, authenticated;

-- The admin read: the whole row, an inactive draft included, plus whether a
-- customer would see it right now.
create or replace function public.admin_site_notice()
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
begin
  perform public.admin_assert('read');
  return (select to_jsonb(n) || jsonb_build_object('shown_now', public.site_notice() is not null)
            from public.site_notice n where n.id = 1);
end;
$$;
revoke all on function public.admin_site_notice() from public, anon;
grant execute on function public.admin_site_notice() to authenticated;

-- The admin write. Whitelisted keys, Hebrew refusals (22023), optimistic
-- concurrency on `version`, one 'notice.set' audit row. Undo (spec D10) is a
-- second call with the `before` snapshot and the new version.
create or replace function public.admin_set_site_notice(p jsonb, p_expected_version integer)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  n        public.site_notice%rowtype;
  k        text;
  v_active boolean;
  v_kind   text;
  v_msg    text;
  v_url    text;
  v_label  text;
  v_start  timestamptz;
  v_end    timestamptz;
  v_before jsonb;
  v_after  jsonb;
  v_audit  bigint;
begin
  perform public.admin_assert('write');
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'לא נשלחו ערכים' using errcode = '22023';
  end if;
  if p_expected_version is null then
    raise exception 'חסרה גרסת ההודעה — טענו מחדש' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p) loop
    if k not in ('active', 'kind', 'message', 'link_url', 'link_label', 'starts_at', 'ends_at') then
      raise exception 'שדה לא מוכר: %', k using errcode = '22023';
    end if;
  end loop;

  select * into n from public.site_notice where id = 1 for update;
  if not found then
    insert into public.site_notice (id) values (1) returning * into n;
  end if;
  if n.version <> p_expected_version then
    return jsonb_build_object('conflict', true, 'version', n.version);
  end if;

  v_active := n.active; v_kind := n.kind; v_msg := n.message; v_url := n.link_url;
  v_label := n.link_label; v_start := n.starts_at; v_end := n.ends_at;

  if p ? 'active' then
    if jsonb_typeof(p -> 'active') <> 'boolean' then
      raise exception 'פעילה: כן או לא' using errcode = '22023';
    end if;
    v_active := (p ->> 'active')::boolean;
  end if;
  if p ? 'kind' then
    v_kind := p ->> 'kind';
    if v_kind is null or v_kind not in ('info', 'warning', 'maintenance') then
      raise exception 'סוג ההודעה לא מוכר' using errcode = '22023';
    end if;
  end if;
  if p ? 'message' then
    v_msg := btrim(coalesce(p ->> 'message', ''));
    if char_length(v_msg) > 240 then
      raise exception 'ההודעה ארוכה מדי: עד 240 תווים' using errcode = '22023';
    end if;
  end if;
  if p ? 'link_url' then
    v_url := nullif(btrim(coalesce(p ->> 'link_url', '')), '');
    if v_url is not null and not (v_url ~ '^https://plan\.unica-events\.co\.il/'
                                  or v_url = 'mailto:plansupport@unica-events.co.il') then
      raise exception 'קישור רק לדף באתר או למייל התמיכה' using errcode = '22023';
    end if;
  end if;
  if p ? 'link_label' then
    v_label := nullif(btrim(coalesce(p ->> 'link_label', '')), '');
    if char_length(v_label) > 40 then
      raise exception 'טקסט הקישור: עד 40 תווים' using errcode = '22023';
    end if;
  end if;
  begin
    if p ? 'starts_at' then v_start := nullif(btrim(coalesce(p ->> 'starts_at', '')), '')::timestamptz; end if;
    if p ? 'ends_at'   then v_end   := nullif(btrim(coalesce(p ->> 'ends_at', '')), '')::timestamptz; end if;
  exception when invalid_datetime_format or datetime_field_overflow or invalid_text_representation then
    raise exception 'תאריך לא תקין' using errcode = '22023';
  end;
  if v_start is not null and v_end is not null and v_end <= v_start then
    raise exception 'מועד הסיום צריך להיות אחרי מועד ההתחלה' using errcode = '22023';
  end if;
  if v_url is null then v_label := null; end if;
  if v_active and v_msg = '' then
    raise exception 'הודעה פעילה צריכה טקסט' using errcode = '22023';
  end if;

  v_before := to_jsonb(n) - 'id' - 'updated_at' - 'updated_by';
  update public.site_notice set
    active = v_active, kind = v_kind, message = v_msg, link_url = v_url, link_label = v_label,
    starts_at = v_start, ends_at = v_end, version = n.version + 1,
    updated_at = now(), updated_by = auth.uid()
   where id = 1
  returning * into n;
  v_after := to_jsonb(n) - 'id' - 'updated_at' - 'updated_by';
  v_audit := public.admin_log('notice.set', 'notice', '1', v_before, v_after, null);

  return jsonb_build_object('conflict', false,
    'notice', to_jsonb(n) || jsonb_build_object('shown_now', public.site_notice() is not null),
    'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_set_site_notice(jsonb, integer) from public, anon;
grant execute on function public.admin_set_site_notice(jsonb, integer) to authenticated;


-- ── b. Block / unblock / delete a customer; orphaned files ───────────────────

-- The orphan predicate, ONE copy: an object in one of the three event buckets,
-- inside a folder (`<folder>/…`) whose name is no event's id, older than 24 h
-- (a fresh upload whose event row has not synced yet is never touched).
-- Read through dynamic SQL so a database without the storage schema (a bare
-- local harness) degrades to "no rows" instead of failing to create.
-- service_role only: the edge function deletes what it returns through the
-- Storage API. `bytes` is for admin_health's size line.
create or replace function public.admin_orphan_storage_paths()
returns table (bucket_id text, name text, bytes bigint)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if to_regclass('storage.objects') is null then
    return;
  end if;
  return query execute $q$
    select o.bucket_id::text, o.name::text,
           case when (o.metadata ->> 'size') ~ '^\d+$' then (o.metadata ->> 'size')::bigint else 0 end
      from storage.objects o
     where o.bucket_id in ('event-site', 'event-album', 'vendor-files')
       and (storage.foldername(o.name))[1] is not null
       and not exists (select 1 from public.events e where e.id::text = (storage.foldername(o.name))[1])
       and o.created_at < now() - interval '24 hours'
     order by o.bucket_id, o.name$q$;
end;
$$;
revoke all on function public.admin_orphan_storage_paths() from public, anon, authenticated;
grant execute on function public.admin_orphan_storage_paths() to service_role;

-- Every object under the user's events, across the three buckets. service_role
-- only; the edge function removes them BEFORE it deletes the account.
create or replace function public.admin_storage_paths_for_user(p_user uuid)
returns table (bucket_id text, name text)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if p_user is null or to_regclass('storage.objects') is null then
    return;
  end if;
  return query execute $q$
    select o.bucket_id::text, o.name::text
      from storage.objects o
     where o.bucket_id in ('event-site', 'event-album', 'vendor-files')
       and (storage.foldername(o.name))[1] in (select e.id::text from public.events e where e.user_id = $1)
     order by o.bucket_id, o.name$q$ using p_user;
end;
$$;
revoke all on function public.admin_storage_paths_for_user(uuid) from public, anon, authenticated;
grant execute on function public.admin_storage_paths_for_user(uuid) to service_role;

-- Begin: under the ADMIN's JWT (the edge function forwards it), so
-- admin_assert — and aal2 once he has a verified factor — gates the action and
-- he is the recorded actor. Granted to authenticated only: under the service
-- role auth.uid() is null and admin_assert refuses.
create or replace function public.admin_user_action_begin(
  p_action text, p_user uuid, p_confirm_email text, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_email   text;
  v_banned  timestamptz;
  v_created timestamptz;
  v_role    text;
  v_events  jsonb;
  v_ids     uuid[];
  v_fb      uuid[];
  v_files   bigint;
  v_rsvp    bigint;
  v_before  jsonb;
  v_audit   bigint;
  v_objects bigint;
  v_bytes   bigint;
begin
  perform public.admin_assert('write');
  if p_action is null or p_action not in ('ban', 'unban', 'delete', 'cleanup_orphans') then
    raise exception 'פעולה לא מוכרת' using errcode = '22023';
  end if;

  if p_action = 'cleanup_orphans' then
    if p_user is not null then
      raise exception 'ניקוי קבצים לא שייך ללקוח מסוים' using errcode = '22023';
    end if;
    select count(*), coalesce(sum(o.bytes), 0) into v_objects, v_bytes
      from public.admin_orphan_storage_paths() o;
    v_before := jsonb_build_object('objects', v_objects, 'bytes', v_bytes);
    v_audit := public.admin_log('storage.cleanup_orphans', 'storage', null, v_before, null, p_note);
    return jsonb_build_object('audit_id', v_audit, 'email', null,
                              'event_ids', '[]'::jsonb, 'feedback_ids', '[]'::jsonb);
  end if;

  if p_user is null then
    raise exception 'חסר הלקוח' using errcode = '22023';
  end if;
  select u.email, u.banned_until, u.created_at into v_email, v_banned, v_created
    from auth.users u where u.id = p_user;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if p_user = auth.uid() then
    raise exception 'לא ניתן לבצע את הפעולה על החשבון שלכם' using errcode = '22023';
  end if;
  select p.role into v_role from public.profiles p where p.id = p_user;
  if v_role = 'admin' then
    raise exception 'לא ניתן לחסום או למחוק מנהל — קודם מורידים אותו מניהול' using errcode = '22023';
  end if;
  if p_confirm_email is null or v_email is null
     or lower(btrim(p_confirm_email)) <> lower(btrim(v_email)) then
    raise exception 'האימייל שהוקלד לא תואם' using errcode = '22023';
  end if;
  if p_action = 'ban' and v_banned is not null and v_banned > now() then
    raise exception 'החשבון כבר חסום' using errcode = '22023';
  end if;
  if p_action = 'unban' and (v_banned is null or v_banned <= now()) then
    raise exception 'החשבון לא חסום' using errcode = '22023';
  end if;
  if p_action = 'delete' and exists (
       select 1 from public.subscriptions s
        where s.user_id = p_user and s.is_manually_managed = false
          and s.status in ('active', 'trialing')
          and (s.expires_at is null or s.expires_at > now())) then
    raise exception 'ללקוח יש רכישה פעילה בתשלום — לא מוחקים חשבון עם רכישה פעילה' using errcode = '22023';
  end if;

  -- The `before` snapshot (spec D4): who, the event names and dates, counts.
  -- No guest data is copied.
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'date', e.date)
                            order by e.created_at, e.id), '[]'::jsonb),
         coalesce(array_agg(e.id), '{}')
    into v_events, v_ids
    from public.events e where e.user_id = p_user;
  select coalesce(array_agg(f.id order by f.created_at, f.id), '{}') into v_fb
    from public.feedback f where f.user_id = p_user;
  select count(*) into v_rsvp from public.rsvp_responses r where r.event_id = any (v_ids);
  begin
    select count(*) into v_files from public.admin_storage_paths_for_user(p_user);
  exception when others then v_files := null;
  end;

  v_before := jsonb_build_object(
    'email', v_email, 'role', coalesce(v_role, 'user'), 'banned_until', v_banned, 'created_at', v_created,
    'events', v_events,
    'counts', jsonb_build_object('events', cardinality(v_ids), 'rsvp', v_rsvp, 'files', v_files),
    'feedback_count', cardinality(v_fb),
    'feedback_ids', to_jsonb(v_fb));
  v_audit := public.admin_log('user.' || p_action, 'user', p_user::text, v_before, null, p_note);

  return jsonb_build_object('audit_id', v_audit, 'email', v_email,
                            'event_ids', to_jsonb(v_ids), 'feedback_ids', to_jsonb(v_fb));
end;
$$;
revoke all on function public.admin_user_action_begin(text, uuid, text, text) from public, anon, service_role;
grant execute on function public.admin_user_action_begin(text, uuid, text, text) to authenticated;

-- A begin row is finished exactly once. A replayed finish hits this index
-- (23505) and admin_user_action_finish answers {conflict: true}.
create unique index if not exists admin_audit_log_finish_once
  on public.admin_audit_log ((after ->> 'of'))
  where action ~ '\.(done|failed)$';

-- Finish: under the SERVICE ROLE, after the Auth / Storage call. auth.uid() is
-- null here, so it does not use admin_log: it copies the actor and target from
-- the begin row, so the admin stays the recorded actor of both rows.
create or replace function public.admin_user_action_finish(p_audit_id bigint, p_ok boolean, p_detail jsonb default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  b       public.admin_audit_log%rowtype;
  v_id    bigint;
  v_ids   uuid[];
  v_fb    uuid[];
  v_files bigint;
begin
  if p_audit_id is null or p_ok is null then
    raise exception 'חסרים פרטים' using errcode = '22023';
  end if;
  select * into b from public.admin_audit_log where id = p_audit_id for update;
  if not found
     or b.action not in ('user.ban', 'user.unban', 'user.delete', 'storage.cleanup_orphans')
     or b.at < now() - interval '15 minutes' then
    raise exception 'אין פעולה פתוחה כזאת' using errcode = '22023';
  end if;
  v_files := case when (p_detail ->> 'files_removed') ~ '^\d+$' then (p_detail ->> 'files_removed')::bigint end;

  begin
    insert into public.admin_audit_log (actor, actor_email, action, target_type, target_id, before, after, note)
    values (b.actor, b.actor_email, b.action || case when p_ok then '.done' else '.failed' end,
            b.target_type, b.target_id, null,
            jsonb_build_object('of', b.id, 'ok', p_ok, 'files_removed', v_files,
                               'error', left(nullif(p_detail ->> 'error', ''), 300)),
            null)
    returning id into v_id;
  exception when unique_violation then
    return jsonb_build_object('conflict', true);
  end;

  -- A deleted account: the rows with no FK to it (arch §0 cascade map). Only
  -- once the account is really gone, whatever the caller claims.
  if p_ok and b.action = 'user.delete'
     and not exists (select 1 from auth.users u where u.id::text = b.target_id) then
    select coalesce(array_agg((x ->> 'id')::uuid), '{}') into v_ids
      from jsonb_array_elements(coalesce(b.before -> 'events', '[]'::jsonb)) x;
    select coalesce(array_agg((x #>> '{}')::uuid), '{}') into v_fb
      from jsonb_array_elements(coalesce(b.before -> 'feedback_ids', '[]'::jsonb)) x;
    delete from public.ai_event_bonus where event_id = any (v_ids);
    delete from public.guest_write_throttle where event_id = any (v_ids);
    delete from public.admin_notes
     where (target_type = 'user' and target_id::text = b.target_id)
        or (target_type = 'event' and target_id = any (v_ids));
    delete from public.feedback where id = any (v_fb);
  end if;

  return jsonb_build_object('conflict', false, 'audit_id', v_id);
end;
$$;
revoke all on function public.admin_user_action_finish(bigint, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.admin_user_action_finish(bigint, boolean, jsonb) to service_role;


-- ── c. The purge heartbeat and admin_health() ────────────────────────────────

-- Written by purge-event-photos itself after an authenticated run (spec D14):
-- cron says "succeeded" the moment the request is queued, and pg_net forgets
-- the HTTP answer within hours. Only the function knows it really ran.
create table if not exists public.system_heartbeat (
  key    text primary key,
  ok     boolean not null,
  at     timestamptz not null default now(),
  detail jsonb
);
alter table public.system_heartbeat enable row level security;
revoke all on table public.system_heartbeat from public, anon, authenticated;
grant select, insert, update on table public.system_heartbeat to service_role;

create or replace function public.admin_health()
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_hb       jsonb;
  v_cron     jsonb;
  v_http     jsonb;
  v_storage  jsonb;
  v_orphans  jsonb;
  v_db       bigint;
  v_accounts jsonb;
  v_notice   jsonb;
begin
  perform public.admin_assert('read');

  -- Every external read is its own block: a missing schema, table or grant
  -- degrades that one key to null, never the whole screen to an error.
  begin
    select jsonb_build_object('ok', h.ok, 'at', h.at, 'detail', h.detail) into v_hb
      from public.system_heartbeat h where h.key = 'photo_purge';
  exception when others then v_hb := null;
  end;
  begin
    execute $q$select jsonb_build_object('at', d.start_time, 'status', d.status)
                 from cron.job_run_details d join cron.job j on j.jobid = d.jobid
                where j.jobname = 'purge-event-photos'
                order by d.start_time desc limit 1$q$ into v_cron;
  exception when others then v_cron := null;
  end;
  -- pg_net's answers within ten minutes after a purge run (pg_net keeps no
  -- request URL once the queue row is gone; time is the join).
  begin
    execute $q$select coalesce(jsonb_agg(jsonb_build_object('at', r.created, 'status_code', r.status_code,
                        'error', coalesce(left(r.error_msg, 300), case when r.timed_out then 'timeout' end))
                        order by r.created desc), '[]'::jsonb)
                 from (select x.created, x.status_code, x.error_msg, x.timed_out
                         from net._http_response x
                        where exists (select 1 from cron.job_run_details d join cron.job j on j.jobid = d.jobid
                                       where j.jobname = 'purge-event-photos'
                                         and x.created >= d.start_time
                                         and x.created < d.start_time + interval '10 minutes')
                        order by x.created desc limit 7) r$q$ into v_http;
  exception when others then v_http := null;
  end;
  begin
    execute $q$select coalesce(jsonb_agg(jsonb_build_object('bucket', b.id, 'objects', coalesce(s.objects, 0),
                        'bytes', coalesce(s.bytes, 0)) order by b.id), '[]'::jsonb)
                 from storage.buckets b
                 left join (select o.bucket_id, count(*) as objects,
                                   sum(case when (o.metadata ->> 'size') ~ '^\d+$' then (o.metadata ->> 'size')::bigint else 0 end) as bytes
                              from storage.objects o group by o.bucket_id) s on s.bucket_id = b.id$q$ into v_storage;
  exception when others then v_storage := null;
  end;
  begin
    select jsonb_build_object(
             'folders', count(distinct (o.bucket_id, split_part(o.name, '/', 1))),
             'objects', count(*), 'bytes', coalesce(sum(o.bytes), 0))
      into v_orphans from public.admin_orphan_storage_paths() o;
  exception when others then v_orphans := null;
  end;
  begin
    v_db := pg_database_size(current_database());
  exception when others then v_db := null;
  end;
  begin
    select jsonb_build_object(
             'unconfirmed_48h', count(*) filter (where u.email_confirmed_at is null
                                                   and u.created_at < now() - interval '48 hours'),
             'last_customer_sign_in', max(u.last_sign_in_at))
      into v_accounts
      from public.profiles p join auth.users u on u.id = p.id
     where coalesce(p.role, 'user') <> 'admin';
  exception when others then v_accounts := null;
  end;
  select jsonb_build_object('active_now', public.site_notice() is not null,
                            'kind', case when n.active then n.kind end,
                            'ends_at', case when n.active then n.ends_at end)
    into v_notice from public.site_notice n where n.id = 1;

  return jsonb_build_object(
    'purge', jsonb_build_object('heartbeat', v_hb, 'cron_last', v_cron, 'http', v_http),
    'storage', v_storage,
    'orphans', v_orphans,
    'db_bytes', v_db,
    'accounts', v_accounts,
    'notice', v_notice,
    'generated_at', now());
end;
$$;
revoke all on function public.admin_health() from public, anon;
grant execute on function public.admin_health() to authenticated;

-- admin_list_admins: the body of 20261213000100 UNCHANGED apart from one added
-- key per admin, `mfa_enrolled` (a verified factor exists), for the admins
-- screen's "כניסה בשני שלבים" column.
create or replace function public.admin_list_admins()
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
begin
  perform public.admin_assert('read');
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'email', p.email, 'full_name', p.full_name,
             'created_at', p.created_at, 'last_sign_in_at', u.last_sign_in_at,
             'is_me', p.id = auth.uid(),
             'mfa_enrolled', exists (select 1 from auth.mfa_factors f
                                      where f.user_id = p.id and f.status::text = 'verified'))
             order by p.created_at, p.id)
      from public.profiles p left join auth.users u on u.id = p.id
     where p.role = 'admin'), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_admins() from public, anon;
grant execute on function public.admin_list_admins() to authenticated;


-- ── d. Templates through RPCs ────────────────────────────────────────────────
-- Columns as in production (read-only check 14.12): id, name, type, icon,
-- description, payload, sort_order, is_active, created_at, updated_at. The
-- screen never edits `payload`; these functions leave it alone.

create or replace function public.admin_list_templates()
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
begin
  perform public.admin_assert('read');
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'type', t.type, 'icon', t.icon,
             'description', t.description, 'sort_order', t.sort_order, 'is_active', t.is_active,
             'created_at', t.created_at, 'updated_at', t.updated_at)
             order by t.sort_order, t.created_at, t.id)
      from public.templates t), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_templates() from public, anon;
grant execute on function public.admin_list_templates() to authenticated;

-- Insert when p.id is absent, otherwise update the keys given (the toggle sends
-- only is_active) with a conflict check on updated_at. Bounds match the
-- screen: name required (≤ 80), icon ≤ 4 (the input's maxLength), type free
-- text (admin-created types exist, constants.js), sort_order ≥ 0.
create or replace function public.admin_save_template(p jsonb, p_expected_updated_at timestamptz default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  t        public.templates%rowtype;
  k        text;
  v_id     uuid;
  v_name   text;
  v_type   text;
  v_icon   text;
  v_desc   text;
  v_sort   integer;
  v_active boolean;
  v_before jsonb;
  v_after  jsonb;
  v_audit  bigint;
  v_now    timestamptz := clock_timestamp();
begin
  perform public.admin_assert('write');
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'לא נשלחו ערכים' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p) loop
    if k not in ('id', 'name', 'type', 'icon', 'description', 'sort_order', 'is_active') then
      raise exception 'שדה לא מוכר: %', k using errcode = '22023';
    end if;
  end loop;
  begin
    v_id := nullif(p ->> 'id', '')::uuid;
  exception when invalid_text_representation then
    raise exception 'מזהה תבנית לא תקין' using errcode = '22023';
  end;

  if v_id is not null then
    select * into t from public.templates where id = v_id for update;
    if not found then
      raise exception 'not found' using errcode = 'P0002';
    end if;
    if p_expected_updated_at is null then
      raise exception 'חסר זמן העדכון האחרון — טענו מחדש' using errcode = '22023';
    end if;
    if t.updated_at is distinct from p_expected_updated_at then
      return jsonb_build_object('conflict', true, 'updated_at', t.updated_at);
    end if;
    v_before := to_jsonb(t) - 'payload';
    v_name := t.name; v_type := t.type; v_icon := t.icon; v_desc := t.description;
    v_sort := t.sort_order; v_active := t.is_active;
  else
    v_before := null;
    v_name := null; v_type := 'חתונה'; v_icon := null; v_desc := null; v_sort := 0; v_active := true;
  end if;

  if p ? 'name' then v_name := btrim(coalesce(p ->> 'name', '')); end if;
  if v_name is null or char_length(v_name) < 1 or char_length(v_name) > 80 then
    raise exception 'שם התבנית: בין 1 ל־80 תווים' using errcode = '22023';
  end if;
  if p ? 'type' then v_type := btrim(coalesce(p ->> 'type', '')); end if;
  if char_length(v_type) < 1 or char_length(v_type) > 40 then
    raise exception 'סוג האירוע: בין 1 ל־40 תווים' using errcode = '22023';
  end if;
  if p ? 'icon' then v_icon := nullif(btrim(coalesce(p ->> 'icon', '')), ''); end if;
  if char_length(v_icon) > 4 then
    raise exception 'סמל: עד 4 תווים' using errcode = '22023';
  end if;
  if p ? 'description' then v_desc := nullif(btrim(coalesce(p ->> 'description', '')), ''); end if;
  if char_length(v_desc) > 300 then
    raise exception 'תיאור: עד 300 תווים' using errcode = '22023';
  end if;
  if p ? 'sort_order' then
    if jsonb_typeof(p -> 'sort_order') <> 'number' or (p ->> 'sort_order')::numeric <> trunc((p ->> 'sort_order')::numeric)
       or (p ->> 'sort_order')::numeric < 0 or (p ->> 'sort_order')::numeric > 9999 then
      raise exception 'סדר הצגה: מספר שלם בין 0 ל־9999' using errcode = '22023';
    end if;
    v_sort := (p ->> 'sort_order')::integer;
  end if;
  if p ? 'is_active' then
    if jsonb_typeof(p -> 'is_active') <> 'boolean' then
      raise exception 'פעילה: כן או לא' using errcode = '22023';
    end if;
    v_active := (p ->> 'is_active')::boolean;
  end if;

  if v_id is null then
    insert into public.templates (name, type, icon, description, sort_order, is_active, created_at, updated_at)
    values (v_name, v_type, v_icon, v_desc, v_sort, v_active, v_now, v_now)
    returning * into t;
  else
    update public.templates set name = v_name, type = v_type, icon = v_icon, description = v_desc,
           sort_order = v_sort, is_active = v_active, updated_at = v_now
     where id = v_id
    returning * into t;
  end if;
  v_after := to_jsonb(t) - 'payload';
  v_audit := public.admin_log('template.save', 'template', t.id::text, v_before, v_after, null);

  return jsonb_build_object('conflict', false, 'template', v_after, 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_save_template(jsonb, timestamptz) from public, anon;
grant execute on function public.admin_save_template(jsonb, timestamptz) to authenticated;

-- Built for completeness (spec §3.1d); the screen offers no delete tonight.
create or replace function public.admin_delete_template(p_id uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  t       public.templates%rowtype;
  v_audit bigint;
begin
  perform public.admin_assert('write');
  select * into t from public.templates where id = p_id for update;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  delete from public.templates where id = p_id;
  v_audit := public.admin_log('template.delete', 'template', p_id::text, to_jsonb(t) - 'payload', null, null);
  return jsonb_build_object('audit_id', v_audit);
end;
$$;
revoke all on function public.admin_delete_template(uuid) from public, anon;
grant execute on function public.admin_delete_template(uuid) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261214200200_advisor_hygiene.sql
-- ═══════════════════════════════════════════════════════════════════════════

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

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261214200300_admin_policies_c.sql
-- ═══════════════════════════════════════════════════════════════════════════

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

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261214300100_push_keys_in_vault.sql
-- ═══════════════════════════════════════════════════════════════════════════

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

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261214300200_summary_email.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- 166 — the evening summary ALSO by email, as the host's own choice (owner
-- 14.12: "כן, עם אופציה לבחירה אם הם רוצים גם למייל").
--
-- WHAT
--
--   1. summary_prefs — one row per account: summary_email (default off). Its
--      own table, NOT a column on profiles: profiles' "users update own" policy
--      lets a customer write every column it does not pin by name, so a new
--      column there would be one more thing a customer writes directly. Here
--      the owner READS their row (RLS) and writes only through the function.
--   2. set_summary_email(p_on) — signed-in only; returns what is stored.
--   3. summary_email_available() — signed-in only: true when Vault holds the
--      email provider's key (resend_api_key). Never returns the key. The
--      account screen offers "גם במייל" only when this is true.
--   4. summary_email_key() / summary_email_hosts() — SERVICE ROLE only: the
--      key, and the accounts that asked for email with their (confirmed)
--      address, for the evening run (send-daily-summary).
--
-- THE KEY. Resend's API key goes into Vault by the owner, typed once in the
-- SQL editor — never in a file, never in chat:
--
--   select vault.create_secret('<the key>', 'resend_api_key');
--
-- Until it is there: the switch is not offered, and the run skips email and
-- counts it (emailUnconfigured). Push is unaffected either way.
--
-- Idempotent — safe to run more than once. Verified by qa/summaryEmailSql.mjs.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1. The preference ────────────────────────────────────────────────────────
create table if not exists public.summary_prefs (
  user_id       uuid        primary key references public.profiles(id) on delete cascade,
  summary_email boolean     not null default false,
  updated_at    timestamptz not null default now()
);

alter table public.summary_prefs enable row level security;
-- Supabase's default privileges grant every new table to anon; said outright.
revoke all on table public.summary_prefs from public, anon, authenticated;
grant select on table public.summary_prefs to authenticated;
grant select, insert, update, delete on table public.summary_prefs to service_role;

drop policy if exists summary_prefs_owner_select on public.summary_prefs;
create policy summary_prefs_owner_select on public.summary_prefs
  for select to authenticated
  using (user_id = (select auth.uid()));

-- ── 2. Turning it on and off ─────────────────────────────────────────────────
create or replace function public.set_summary_email(p_on boolean)
returns boolean language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_on is null then raise exception 'bad_value' using errcode = '22023'; end if;
  insert into public.summary_prefs (user_id, summary_email, updated_at)
  values (uid, p_on, now())
  on conflict (user_id) do update set summary_email = excluded.summary_email, updated_at = excluded.updated_at;
  return p_on;
end $$;
revoke all on function public.set_summary_email(boolean) from public, anon, authenticated;
grant execute on function public.set_summary_email(boolean) to authenticated;

-- ── 3. Is email on offer at all ──────────────────────────────────────────────
create or replace function public.summary_email_available()
returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v text;
begin
  if to_regnamespace('vault') is null then return false; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1' into v using 'resend_api_key';
  return coalesce(char_length(btrim(v)), 0) >= 10;
end $$;
revoke all on function public.summary_email_available() from public, anon, authenticated;
grant execute on function public.summary_email_available() to authenticated, service_role;

-- ── 4. For the evening run (service role only) ───────────────────────────────
create or replace function public.summary_email_key()
returns text language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v text;
begin
  if to_regnamespace('vault') is null then return null; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1' into v using 'resend_api_key';
  v := btrim(v);
  return case when coalesce(char_length(v), 0) >= 10 then v end;
end $$;
revoke all on function public.summary_email_key() from public, anon, authenticated;
grant execute on function public.summary_email_key() to service_role;

-- Only a CONFIRMED address, and not a banned account: an address someone typed
-- at sign-up and never proved is not one we write to every evening.
create or replace function public.summary_email_hosts()
returns table (user_id uuid, email text)
language sql stable security definer set search_path = public, pg_temp as $$
  select sp.user_id, u.email::text
    from public.summary_prefs sp
    join auth.users u on u.id = sp.user_id
   where sp.summary_email
     and u.email is not null and btrim(u.email) <> ''
     and u.email_confirmed_at is not null
     and (u.banned_until is null or u.banned_until < now())
   order by sp.user_id
$$;
revoke all on function public.summary_email_hosts() from public, anon, authenticated;
grant execute on function public.summary_email_hosts() to service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261222100100_event_history.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- 195.7a — an event's version history with restore, and a recycle bin for
-- deleted events (owner 22.12: "היסטוריית גרסאות לכל אירוע" + "סל מחזור").
--
-- WHY. Until now "something got deleted" had no answer: the cloud row held the
-- latest copy only, and deleting an event deleted it for good. The owner wants
-- to be able to help on the phone, and the customer to fix it alone.
--
-- WHAT
--
--   1. events.deleted_at / events.deleted_tokens — a DELETE by a customer
--      becomes a soft delete (a BEFORE DELETE trigger turns it into an update
--      and cancels the delete). The row, its RSVP answers, gifts, album rows,
--      family-table rows, its package and its files all stay; the guest links
--      stop working at once (the tokens are moved aside into deleted_tokens,
--      so every *_by_token function finds nothing — none of them had to be
--      touched). Every other DELETE — the account deletion cascade, the
--      service role, the purge below — is a real delete, as before.
--   2. RLS: the owner's select/update/delete policies on events see live rows
--      only. A soft-deleted event therefore vanishes from fetchCloudEvents,
--      exactly as a deleted one did, also for an older cached client; and the
--      caps trigger (which counts under the writer's RLS) no longer counts it.
--   3. The bin: my_deleted_events() / restore_deleted_event() /
--      forget_deleted_event() for the owner, admin_deleted_events() /
--      admin_restore_deleted_event() for the admin. 30 days, then the nightly
--      purge-event-photos run removes the files and the row
--      (event_bin_purge_due / event_bin_purge_finalize, service role), with
--      a SQL backstop at 37 days (event_history_sweep, pg_cron). At most 30
--      events or the account's byte ceiling in the bin; beyond that the
--      oldest go for good at the next delete.
--   4. event_versions — snapshots of the cloud row, written only by the
--      trigger and the definer functions here. Captured AFTER an update, as
--      the row was BEFORE it: at most once per 6 hours ('auto'), and whenever
--      the update removes many guests / tables / seats ('big_change', against
--      the previous row and against the last snapshot, so a list deleted one
--      row at a time is caught too), and when it removes ANY guest or table
--      30 minutes or more after the last copy ('deletion') — never twice
--      inside 2 minutes. Kept 30 days, at most 40 per event and 40 MB per
--      event.
--   5. restore_event_version() (owner) / admin_restore_event_version()
--      (admin_assert + admin_log): snapshot the current row first
--      ('before_restore' — so a restore is itself undoable), then write the
--      version's content back. The CURRENT guest links are kept (a link that
--      was replaced because it leaked must not come back). payload.restoredAt
--      is stamped: a device holding an older copy takes the cloud copy WHOLE
--      instead of merging (useEvents mergeCloudWithLocal), so the next
--      debounced save cannot undo the restore.
--
-- Idempotent — safe to run more than once. Verified by qa/eventHistorySql.mjs.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1. The bin's columns ─────────────────────────────────────────────────────
alter table public.events add column if not exists deleted_at timestamptz;
alter table public.events add column if not exists deleted_tokens jsonb;
create index if not exists events_deleted_at on public.events (user_id, deleted_at) where deleted_at is not null;

-- A customer never writes either column: the soft delete and the restore do,
-- as the table's owner. (A row inserted already "deleted" would sit outside
-- every ceiling.)
create or replace function public.events_guard_bin_columns()
returns trigger language plpgsql volatile set search_path = public, pg_temp as $$
begin
  if current_user = 'authenticated' then
    if tg_op = 'INSERT' then
      new.deleted_at := null;
      new.deleted_tokens := null;
    else
      new.deleted_at := old.deleted_at;
      new.deleted_tokens := old.deleted_tokens;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.events_guard_bin_columns() from public, anon, authenticated;
drop trigger if exists trg_events_guard_bin_columns on public.events;
create trigger trg_events_guard_bin_columns
  before insert or update on public.events
  for each row execute function public.events_guard_bin_columns();

-- ── 2. The owner sees live rows only ─────────────────────────────────────────
alter policy "events: users read own" on public.events
  using (user_id = (select auth.uid()) and deleted_at is null);
alter policy "events: users update own" on public.events
  using (user_id = (select auth.uid()) and deleted_at is null)
  with check (user_id = (select auth.uid()));
alter policy "events: users delete own" on public.events
  using (user_id = (select auth.uid()) and deleted_at is null);

-- ── 3. Soft delete ───────────────────────────────────────────────────────────
-- The update itself, as the owner of the table. Granted to authenticated
-- because the trigger below runs as the deleting customer; it checks the
-- caller owns the row, so calling it directly is no more than a DELETE.
create or replace function public.event_soft_delete_apply(p_event uuid)
returns boolean language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid();
  c   record;
begin
  if uid is null or p_event is null then return false; end if;
  update public.events e
     set deleted_at = now(),
         deleted_tokens = jsonb_strip_nulls(jsonb_build_object(
           'rsvp', e.rsvp_token, 'invite', e.invite_token, 'gift', e.gift_token,
           'hostess', e.hostess_token, 'collab', e.collab_token, 'album', e.payload -> 'albumToken')),
         rsvp_token = null, invite_token = null, gift_token = null, hostess_token = null, collab_token = null,
         payload = e.payload - 'albumToken'
   where e.id = p_event and e.user_id = uid and e.deleted_at is null;
  if not found then return false; end if;

  -- The bin's own ceiling: the newest 30, within the account's byte ceiling.
  -- The oldest beyond it are NOT deleted here: their files would stay in
  -- storage with nothing pointing at them, and the owner can no longer remove
  -- them (195 review #3). They are made due for tonight's purge instead —
  -- files first, then the row — exactly as "למחוק לצמיתות" does. Rows already
  -- due are left out of the count.
  select * into c from public.usage_caps();
  update public.events d set deleted_at = now() - interval '30 days 1 minute'
   where d.id in (
     select x.id from (
       select e.id,
              row_number() over (order by e.deleted_at desc, e.id) as rn,
              sum(pg_column_size(e.payload)) over (order by e.deleted_at desc, e.id) as cum
         from public.events e
        where e.user_id = uid and e.deleted_at is not null
          and e.deleted_at > now() - interval '30 days') x
      where x.rn > 30 or (x.rn > 1 and x.cum > c.max_user_bytes));
  return true;
end $$;
revoke all on function public.event_soft_delete_apply(uuid) from public, anon;
grant execute on function public.event_soft_delete_apply(uuid) to authenticated;

-- SECURITY INVOKER on purpose (as events_enforce_caps): `current_user` is the
-- deleter. Only a customer's own DELETE (PostgREST, role authenticated) is
-- turned into a soft delete. A cascade from the account's deletion, the
-- service role, a definer function and the purge below all delete for real.
-- Named so it sorts before trg_*: it cancels the delete before anything else
-- reacts to it (ai_usage_forget_event is AFTER DELETE and so never fires).
create or replace function public.events_soft_delete()
returns trigger language plpgsql volatile set search_path = public, pg_temp as $$
begin
  if current_user <> 'authenticated'
     or coalesce(current_setting('app.event_hard_delete', true), '') = 'on' then
    return old;
  end if;
  perform public.event_soft_delete_apply(old.id);
  return null;
end $$;
revoke all on function public.events_soft_delete() from public, anon, authenticated;
drop trigger if exists events_soft_delete on public.events;
create trigger events_soft_delete
  before delete on public.events
  for each row execute function public.events_soft_delete();

-- Back from the bin: the links come back with it.
create or replace function public.event_undelete(p_event uuid)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  update public.events e
     set deleted_at = null,
         rsvp_token    = coalesce(e.deleted_tokens ->> 'rsvp',    e.rsvp_token),
         invite_token  = coalesce(e.deleted_tokens ->> 'invite',  e.invite_token),
         gift_token    = coalesce(e.deleted_tokens ->> 'gift',    e.gift_token),
         hostess_token = coalesce(e.deleted_tokens ->> 'hostess', e.hostess_token),
         collab_token  = coalesce(e.deleted_tokens ->> 'collab',  e.collab_token),
         payload = case when e.deleted_tokens ? 'album'
                        then e.payload || jsonb_build_object('albumToken', e.deleted_tokens -> 'album')
                        else e.payload end,
         deleted_tokens = null,
         updated_at = now()
   where e.id = p_event and e.deleted_at is not null;
end $$;
revoke all on function public.event_undelete(uuid) from public, anon, authenticated;

-- The bin as the owner sees it (RLS hides these rows from a plain select).
create or replace function public.my_deleted_events()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.id, 'local_id', e.payload ->> 'localId', 'name', e.name, 'type', e.type, 'date', e.date,
           'guest_count', e.guest_count, 'table_count', e.table_count,
           'deleted_at', e.deleted_at, 'purge_at', e.deleted_at + interval '30 days')
         order by e.deleted_at desc), '[]'::jsonb)
    from public.events e
   where e.user_id = auth.uid() and e.deleted_at is not null
     and e.deleted_at > now() - interval '30 days';
$$;
revoke all on function public.my_deleted_events() from public, anon;
grant execute on function public.my_deleted_events() to authenticated;

-- Internal: the account's ceilings, before an event comes back.
create or replace function public.event_undelete_room(p_user uuid, p_event uuid)
returns void language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  c      record;
  n      integer;
  stored bigint;
  mine   bigint;
begin
  select * into c from public.usage_caps();
  select count(*), coalesce(sum(pg_column_size(e.payload)), 0) into n, stored
    from public.events e where e.user_id = p_user and e.deleted_at is null;
  if n >= c.max_events then
    raise exception 'event_quota:count — at most % events per account', c.max_events
      using hint = format('הגעתם למספר האירועים המרבי בחשבון (%s).', c.max_events);
  end if;
  select coalesce(pg_column_size(e.payload), 0) into mine from public.events e where e.id = p_event;
  if stored + mine > c.max_user_bytes then
    raise exception 'event_quota:total — the account holds % bytes, the ceiling is %', stored + mine, c.max_user_bytes
      using hint = 'נגמר מקום האחסון בענן בחשבון.';
  end if;
end $$;
revoke all on function public.event_undelete_room(uuid, uuid) from public, anon, authenticated;

create or replace function public.restore_deleted_event(p_event uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid();
  e   public.events%rowtype;
begin
  if uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into e from public.events
   where id = p_event and user_id = uid and deleted_at is not null
     and deleted_at > now() - interval '30 days'
   for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  perform public.event_undelete_room(uid, e.id);
  perform public.event_undelete(e.id);
  return jsonb_build_object('event_id', e.id, 'local_id', e.payload ->> 'localId');
end $$;
revoke all on function public.restore_deleted_event(uuid) from public, anon;
grant execute on function public.restore_deleted_event(uuid) to authenticated;

-- "למחוק לצמיתות" from the bin: due for tonight's purge, which removes the
-- files first and then the row (the owner can no longer reach the files of a
-- binned event — the storage policies see live events only).
create or replace function public.forget_deleted_event(p_event uuid)
returns boolean language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  update public.events e set deleted_at = now() - interval '30 days 1 minute'
   where e.id = p_event and e.user_id = auth.uid() and e.deleted_at is not null
     and e.deleted_at > now() - interval '30 days';
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  return true;
end $$;
revoke all on function public.forget_deleted_event(uuid) from public, anon;
grant execute on function public.forget_deleted_event(uuid) to authenticated;

-- ── 4. Versions ──────────────────────────────────────────────────────────────
create table if not exists public.event_versions (
  id            bigint generated always as identity primary key,
  event_id      uuid not null references public.events(id) on delete cascade,
  user_id       uuid not null,
  created_at    timestamptz not null default now(),
  reason        text not null check (reason in ('auto', 'deletion', 'big_change', 'before_restore')),
  actor         text not null default 'system' check (actor in ('system', 'owner', 'admin')),
  event_version integer,
  name          text,
  type          text,
  date          text,
  venue         text,
  guest_count   integer not null default 0,   -- seats, as events.guest_count
  guest_rows    integer not null default 0,   -- rows of the list (a family is one)
  table_count   integer not null default 0,
  seated_rows   integer not null default 0,
  seated_pct    numeric,
  size          integer not null default 0,   -- bytes of the payload as text
  -- The counts of the row that REPLACED this one: what the next edits are
  -- measured against, so a list deleted one row at a time is caught, and a
  -- big change is not counted twice.
  ref_guest_rows  integer,
  ref_table_rows  integer,
  ref_seated_rows integer,
  payload       jsonb not null
);
create index if not exists event_versions_event on public.event_versions (event_id, created_at desc, id desc);

alter table public.event_versions enable row level security;
revoke all on table public.event_versions from public, anon, authenticated;
grant select on table public.event_versions to authenticated;
grant select, delete on table public.event_versions to service_role;

-- Through the EVENT's owner (not the user_id stamped on the version): an
-- event moved to another account takes its history along, and the previous
-- account reads nothing. The subquery is under events' own RLS, so a binned
-- event's versions are hidden until it comes back.
drop policy if exists event_versions_owner_select on public.event_versions;
create policy event_versions_owner_select on public.event_versions
  for select to authenticated
  using (exists (select 1 from public.events e
                  where e.id = event_versions.event_id and e.user_id = (select auth.uid())));

create or replace function public.event_payload_counts(p jsonb, out guest_rows integer, out table_rows integer, out seated_rows integer)
language sql immutable set search_path = public, pg_temp as $$
  select case when jsonb_typeof(p -> 'guests') = 'array' then jsonb_array_length(p -> 'guests') else 0 end,
         case when jsonb_typeof(p -> 'tables') = 'array' then jsonb_array_length(p -> 'tables') else 0 end,
         case when jsonb_typeof(p -> 'seating') = 'object'
              then (select count(*)::integer from jsonb_object_keys(p -> 'seating')) else 0 end;
$$;
revoke all on function public.event_payload_counts(jsonb) from public, anon, authenticated;

-- "A lot fewer": at least `min_abs` gone AND at least `min_frac` of what was there.
create or replace function public.event_shrank(was integer, now_ integer, min_abs integer, min_frac numeric)
returns boolean language sql immutable set search_path = public, pg_temp as $$
  select coalesce(was, 0) - coalesce(now_, 0) >= min_abs
     and coalesce(was, 0) - coalesce(now_, 0) >= coalesce(was, 0) * min_frac;
$$;
revoke all on function public.event_shrank(integer, integer, integer, numeric) from public, anon, authenticated;

-- One snapshot of a row, then the event's retention. Internal.
create or replace function public.event_version_capture(p_row public.events, p_reason text, p_actor text, p_next jsonb)
returns bigint language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  k     record;
  r     record;
  v_id  bigint;
  v_max bigint;
begin
  select * into k from public.event_payload_counts(p_row.payload);
  select * into r from public.event_payload_counts(coalesce(p_next, p_row.payload));
  insert into public.event_versions (event_id, user_id, reason, actor, event_version, name, type, date, venue,
                                     guest_count, guest_rows, table_count, seated_rows, seated_pct, size,
                                     ref_guest_rows, ref_table_rows, ref_seated_rows, payload)
  values (p_row.id, p_row.user_id, p_reason, coalesce(p_actor, 'system'), p_row.version, p_row.name, p_row.type,
          p_row.date, p_row.venue, coalesce(p_row.guest_count, 0), k.guest_rows, k.table_rows, k.seated_rows,
          p_row.seated_pct, octet_length(p_row.payload::text), r.guest_rows, r.table_rows, r.seated_rows, p_row.payload)
  returning id into v_id;

  -- 30 days, the newest 40, 40 MB — the one just written always stays.
  delete from public.event_versions v
   where v.event_id = p_row.id and v.id <> v_id
     and (v.created_at < now() - interval '30 days'
          or v.id in (select x.id from (
                        select w.id,
                               row_number() over (order by w.created_at desc, w.id desc) as rn,
                               sum(w.size) over (order by w.created_at desc, w.id desc) as cum
                          from public.event_versions w where w.event_id = p_row.id) x
                       where x.rn > 40 or x.cum > 40000000));

  -- And the ACCOUNT's ceiling (195 review #5): events_enforce_caps holds an
  -- account to max_user_payload_bytes over events.payload, and the history
  -- sat outside it — 40 MB per event, times every event. All the versions of
  -- every event the owner holds share that same ceiling; beyond it the
  -- account's oldest versions go first, whichever event they belong to.
  -- Measured as `size` (the text, larger than the stored size): it errs
  -- toward keeping less, never more. The one just written always stays.
  select u.max_user_bytes into v_max from public.usage_caps() u;
  delete from public.event_versions v
   where v.id in (select x.id from (
                    select w.id,
                           sum(w.size) over (order by (w.id = v_id) desc, w.created_at desc, w.id desc) as cum
                      from public.event_versions w
                      join public.events e on e.id = w.event_id
                     where e.user_id = p_row.user_id) x
                   where x.cum > v_max and x.id <> v_id);
  return v_id;
end $$;
revoke all on function public.event_version_capture(public.events, text, text, jsonb) from public, anon, authenticated;

create or replace function public.events_capture_version()
returns trigger language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  last record;
  o    record;
  n    record;
  big  boolean;
begin
  -- Into or out of the bin, and the restore (it snapshots itself), are not edits.
  if new.deleted_at is distinct from old.deleted_at or new.deleted_at is not null then return null; end if;
  if coalesce(current_setting('app.event_restore', true), '') = 'on' then return null; end if;
  if new.payload = old.payload and new.name is not distinct from old.name and new.type is not distinct from old.type
     and new.date is not distinct from old.date and new.venue is not distinct from old.venue then
    return null;
  end if;

  select v.created_at,
         coalesce(v.ref_guest_rows, v.guest_rows) as guest_rows,
         coalesce(v.ref_table_rows, v.table_count) as table_rows,
         coalesce(v.ref_seated_rows, v.seated_rows) as seated_rows into last
    from public.event_versions v where v.event_id = old.id
   order by v.created_at desc, v.id desc limit 1;
  if found and last.created_at > now() - interval '2 minutes' then return null; end if;

  select * into o from public.event_payload_counts(old.payload);
  select * into n from public.event_payload_counts(new.payload);
  big := public.event_shrank(o.guest_rows, n.guest_rows, 5, 0.1)
      or public.event_shrank(o.table_rows, n.table_rows, 3, 0.1)
      or public.event_shrank(o.seated_rows, n.seated_rows, 10, 0.2)
      or (last.created_at is not null and (
            public.event_shrank(last.guest_rows, n.guest_rows, 5, 0.1)
         or public.event_shrank(last.table_rows, n.table_rows, 3, 0.1)
         or public.event_shrank(last.seated_rows, n.seated_rows, 10, 0.2)));

  if big then
    perform public.event_version_capture(old, 'big_change', 'system', new.payload);
  elsif (n.guest_rows < o.guest_rows or n.table_rows < o.table_rows)
        and (last.created_at is null or last.created_at < now() - interval '30 minutes') then
    -- Any guest or table removed, half an hour or more after the last copy:
    -- "אורח שנמחק — אפשר להחזיר מגרסה קודמת" has to be true for one guest too.
    perform public.event_version_capture(old, 'deletion', 'system', new.payload);
  elsif (last.created_at is null or last.created_at < now() - interval '6 hours')
        and (o.guest_rows > 0 or o.table_rows > 0) then
    -- An empty event is not worth a version.
    perform public.event_version_capture(old, 'auto', 'system', new.payload);
  end if;
  return null;
end $$;
revoke all on function public.events_capture_version() from public, anon, authenticated;
drop trigger if exists trg_events_capture_version on public.events;
create trigger trg_events_capture_version
  after update on public.events
  for each row execute function public.events_capture_version();

-- ── 5. Restore ───────────────────────────────────────────────────────────────
-- The tombstones a restored copy carries (useEvents' deletedRows): no row the
-- version holds stays tombstoned, and every row the current copy holds that
-- the version does not is tombstoned now — so a merge with any copy of the
-- event drops it instead of bringing it back.
create or replace function public.event_tombstones_after_restore(p_restored jsonb, p_current jsonb, p_now_ms bigint)
returns jsonb language plpgsql immutable set search_path = public, pg_temp as $$
declare
  k      text;
  v_ids  text[];
  c_ids  text[];
  merged jsonb;
  bucket jsonb;
  outp   jsonb := '{}'::jsonb;
begin
  foreach k in array array['guests', 'tables', 'constraints', 'tasks', 'vendors'] loop
    v_ids := array(select r ->> 'id' from jsonb_array_elements(
                     case when jsonb_typeof(p_restored -> k) = 'array' then p_restored -> k else '[]'::jsonb end) r
                    where r ->> 'id' is not null);
    c_ids := array(select r ->> 'id' from jsonb_array_elements(
                     case when jsonb_typeof(p_current -> k) = 'array' then p_current -> k else '[]'::jsonb end) r
                    where r ->> 'id' is not null);
    merged := (case when jsonb_typeof(p_restored -> 'deletedRows' -> k) = 'object' then p_restored -> 'deletedRows' -> k else '{}'::jsonb end)
           || (case when jsonb_typeof(p_current -> 'deletedRows' -> k) = 'object' then p_current -> 'deletedRows' -> k else '{}'::jsonb end);
    select coalesce(jsonb_object_agg(x.key, x.value), '{}'::jsonb) into bucket from (
      select m.key, m.value from jsonb_each(merged) m where not (m.key = any(v_ids))
      union all
      select distinct cid, to_jsonb(p_now_ms) from unnest(c_ids) cid
       where not (cid = any(v_ids)) and not (merged ? cid)
    ) x;
    if bucket <> '{}'::jsonb then outp := outp || jsonb_build_object(k, bucket); end if;
  end loop;
  return outp;
end $$;
revoke all on function public.event_tombstones_after_restore(jsonb, jsonb, bigint) from public, anon, authenticated;

-- Internal: write version `p_version` back over its event.
create or replace function public.event_apply_version(p_version bigint, p_actor text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v      public.event_versions%rowtype;
  e      public.events%rowtype;
  now_ms bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  new_v  integer;
begin
  select * into v from public.event_versions where id = p_version;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  select * into e from public.events where id = v.event_id for update;
  if not found or e.deleted_at is not null then raise exception 'not found' using errcode = 'P0002'; end if;

  perform public.event_version_capture(e, 'before_restore', p_actor, v.payload);

  perform set_config('app.event_restore', 'on', true);
  update public.events
     set name = coalesce(v.name, e.name), type = coalesce(v.type, e.type), date = v.date, venue = v.venue,
         guest_count = v.guest_count, table_count = v.table_count, seated_pct = coalesce(v.seated_pct, 0),
         updated_at = now(),
         -- The links as they are NOW, never as they were: one replaced because
         -- it leaked must not come back with an old copy.
         payload = (v.payload - 'tokens' - 'albumToken' - 'tokensRotatedAt' - 'tokenRotations' - 'localId')
                   || jsonb_strip_nulls(jsonb_build_object(
                        'localId',         coalesce(e.payload -> 'localId', v.payload -> 'localId'),
                        'tokens',          e.payload -> 'tokens',
                        'albumToken',      e.payload -> 'albumToken',
                        'tokensRotatedAt', e.payload -> 'tokensRotatedAt',
                        'tokenRotations',  e.payload -> 'tokenRotations'))
                   || jsonb_build_object(
                        'deletedRows', public.event_tombstones_after_restore(v.payload, e.payload, now_ms),
                        'restoredAt',  now_ms,
                        'updatedAt',   now_ms,
                        'version',     e.version + 1)
   where id = e.id
   returning version into new_v;
  perform set_config('app.event_restore', 'off', true);

  return jsonb_build_object('event_id', e.id, 'version', new_v, 'restored_from', v.created_at, 'restored_at', now_ms);
end $$;
revoke all on function public.event_apply_version(bigint, text) from public, anon, authenticated;

create or replace function public.restore_event_version(p_version bigint)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not exists (select 1 from public.event_versions v join public.events e on e.id = v.event_id
                  where v.id = p_version and e.user_id = auth.uid() and e.deleted_at is null) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  return public.event_apply_version(p_version, 'owner');
end $$;
revoke all on function public.restore_event_version(bigint) from public, anon;
grant execute on function public.restore_event_version(bigint) to authenticated;

-- ── 6. The admin panel ───────────────────────────────────────────────────────
-- Metadata only (no payload, no guest names): reading it is not logged.
create or replace function public.admin_event_versions(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  e public.events%rowtype;
begin
  perform public.admin_assert('read');
  select * into e from public.events where id = p_event;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  return jsonb_build_object(
    'event_id', e.id, 'deleted_at', e.deleted_at,
    'purge_at', case when e.deleted_at is not null then e.deleted_at + interval '30 days' end,
    'versions', coalesce((select jsonb_agg(jsonb_build_object(
        'id', v.id, 'created_at', v.created_at, 'reason', v.reason, 'actor', v.actor,
        'guest_count', v.guest_count, 'guest_rows', v.guest_rows, 'table_count', v.table_count,
        'seated_rows', v.seated_rows, 'size', v.size) order by v.created_at desc, v.id desc)
      from public.event_versions v where v.event_id = e.id), '[]'::jsonb));
end $$;
revoke all on function public.admin_event_versions(uuid) from public, anon;
grant execute on function public.admin_event_versions(uuid) to authenticated;

create or replace function public.admin_restore_event_version(p_version bigint, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_event uuid;
  v_at    timestamptz;
  res     jsonb;
  v_audit bigint;
begin
  perform public.admin_assert('write');
  select v.event_id, v.created_at into v_event, v_at from public.event_versions v where v.id = p_version;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  res := public.event_apply_version(p_version, 'admin');
  v_audit := public.admin_log('event.restore_version', 'event', v_event::text,
                              jsonb_build_object('version_id', p_version, 'version_at', v_at), res, p_note);
  return res || jsonb_build_object('audit_id', v_audit);
end $$;
revoke all on function public.admin_restore_event_version(bigint, text) from public, anon;
grant execute on function public.admin_restore_event_version(bigint, text) to authenticated;

create or replace function public.admin_deleted_events(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.admin_assert('read');
  return coalesce((select jsonb_agg(jsonb_build_object(
           'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date,
           'guest_count', e.guest_count, 'table_count', e.table_count,
           'deleted_at', e.deleted_at, 'purge_at', e.deleted_at + interval '30 days',
           'restorable', e.deleted_at > now() - interval '30 days')
         order by e.deleted_at desc)
    from public.events e where e.user_id = p_user and e.deleted_at is not null), '[]'::jsonb);
end $$;
revoke all on function public.admin_deleted_events(uuid) from public, anon;
grant execute on function public.admin_deleted_events(uuid) to authenticated;

-- The admin is not held to the account's ceilings (as in events_enforce_caps).
create or replace function public.admin_restore_deleted_event(p_event uuid, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  e       public.events%rowtype;
  v_audit bigint;
begin
  perform public.admin_assert('write');
  select * into e from public.events where id = p_event and deleted_at is not null
     and deleted_at > now() - interval '30 days' for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  perform public.event_undelete(e.id);
  v_audit := public.admin_log('event.undelete', 'event', e.id::text,
                              jsonb_build_object('deleted_at', e.deleted_at), null, p_note);
  return jsonb_build_object('event_id', e.id, 'audit_id', v_audit);
end $$;
revoke all on function public.admin_restore_deleted_event(uuid, text) from public, anon;
grant execute on function public.admin_restore_deleted_event(uuid, text) to authenticated;

-- ── 7. The purge ─────────────────────────────────────────────────────────────
-- purge-event-photos (service role) removes a due event's files, then calls
-- finalize. Files first, as with the photo retention: the reverse order would
-- leave files nothing points at.
--
-- Every row handed out is stamped here; finalize deletes the row (and the
-- stamp, by the cascade). A row whose purge keeps failing therefore goes to
-- the back of the queue instead of filling every night's batch and starving
-- the rest (195 review #8). `tries` is for the person looking into it.
create table if not exists public.event_bin_purge_tries (
  event_id uuid primary key references public.events(id) on delete cascade,
  tries    integer not null default 1,
  tried_at timestamptz not null default now()
);
alter table public.event_bin_purge_tries enable row level security;
revoke all on table public.event_bin_purge_tries from public, anon, authenticated;

create or replace function public.event_bin_purge_due(batch_limit integer default 100)
returns table (event_id uuid, objects jsonb)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  ids uuid[];
begin
  ids := array(select e.id from public.events e
                 left join public.event_bin_purge_tries t on t.event_id = e.id
                where e.deleted_at is not null and e.deleted_at <= now() - interval '30 days'
                order by t.tried_at asc nulls first, e.deleted_at, e.id
                limit greatest(coalesce(batch_limit, 100), 1));
  insert into public.event_bin_purge_tries as t (event_id, tries, tried_at)
    select i, 1, now() from unnest(ids) i
  on conflict (event_id) do update set tries = t.tries + 1, tried_at = now();
  if to_regclass('storage.objects') is null then
    return query select u.i, '[]'::jsonb from unnest(ids) with ordinality u(i, n) order by u.n;
    return;
  end if;
  return query execute $q$
    select u.i,
           coalesce((select jsonb_agg(jsonb_build_object('bucket', o.bucket_id, 'name', o.name) order by o.bucket_id, o.name)
                       from storage.objects o
                      where o.bucket_id in ('event-site', 'event-album', 'vendor-files')
                        and (storage.foldername(o.name))[1] = u.i::text), '[]'::jsonb)
      from unnest($1) with ordinality u(i, n)
     order by u.n$q$ using ids;
end $$;
revoke all on function public.event_bin_purge_due(integer) from public, anon, authenticated;
grant execute on function public.event_bin_purge_due(integer) to service_role;

create or replace function public.event_bin_purge_finalize(ev_id uuid)
returns boolean language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  n integer;
begin
  perform set_config('app.event_hard_delete', 'on', true);
  delete from public.events e
   where e.id = ev_id and e.deleted_at is not null and e.deleted_at <= now() - interval '30 days';
  get diagnostics n = row_count;
  perform set_config('app.event_hard_delete', 'off', true);
  return n > 0;
end $$;
revoke all on function public.event_bin_purge_finalize(uuid) from public, anon, authenticated;
grant execute on function public.event_bin_purge_finalize(uuid) to service_role;

-- Nightly: versions past 30 days (an event nobody edits never reaches the
-- trigger's own pruning), and — a backstop for a purge run that is not
-- scheduled or keeps failing — rows a week past their date. That is the ONE
-- place a binned row goes before its files (the bin's own ceiling makes rows
-- due instead, 195 review #3): it runs only when the purge did not, for a
-- week. So it says so — a warning in the database log and a heartbeat row
-- ('event_history_sweep', ok = false, with the event ids) — and the files
-- then show up in the admin's "קבצים שלא שייכים לאף אירוע".
create or replace function public.event_history_sweep()
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  nv  integer;
  ne  integer;
  ids jsonb;
begin
  delete from public.event_versions where created_at < now() - interval '30 days';
  get diagnostics nv = row_count;
  perform set_config('app.event_hard_delete', 'on', true);
  with gone as (
    delete from public.events where deleted_at is not null and deleted_at < now() - interval '37 days'
    returning id)
  select coalesce(jsonb_agg(id), '[]'::jsonb) into ids from gone;
  perform set_config('app.event_hard_delete', 'off', true);
  ne := jsonb_array_length(ids);
  if ne > 0 then
    raise warning 'event_history_sweep: % binned event(s) past 37 days deleted by the backstop — the nightly purge did not remove them; their files are orphaned: %', ne, ids;
  end if;
  insert into public.system_heartbeat (key, ok, at, detail)
  values ('event_history_sweep', ne = 0, now(), jsonb_build_object('versions', nv, 'events', ne, 'event_ids', ids))
  on conflict (key) do update set ok = excluded.ok, at = excluded.at, detail = excluded.detail;
  return jsonb_build_object('versions', nv, 'events', ne, 'event_ids', ids);
end $$;
revoke all on function public.event_history_sweep() from public, anon, authenticated;

do $$
begin
  if to_regnamespace('cron') is not null then
    -- cron.schedule with a job name replaces that job: re-running is harmless.
    perform cron.schedule('event-history-sweep', '17 3 * * *', 'select public.event_history_sweep()');
  else
    raise notice 'pg_cron is not installed: event_history_sweep is not scheduled';
  end if;
end $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261222100200_support_tools.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20261222100200_support_tools
-- WORKPLAN 195.7b — support for a customer: problem reports with three
-- statuses, the admin's remote tools, and deleting your own account.
--
-- Depends on 20260830000100_feedback (feedback, submit_feedback),
-- 20261222100100_event_history (events.deleted_at — the recycle bin),
-- 20261213000100_admin_panel (admin_assert, admin_log, admin_audit_log,
-- admin_clamp, admin_cursor_*, admin_notes, ai_event_bonus) and
-- 20261214200100_admin_ops_2 (admin_user_action_begin / _finish,
-- admin_storage_paths_for_user).
--
-- WHAT THIS IS
--   a. feedback gets a STATUS — open / in_progress / done ("לא טופלה · בטיפול
--      · טופלה", owner 22.12) — plus the event, the device and what happened
--      to the two emails. `seen` stays, kept equal to (status = 'done') by a
--      trigger, so everything that already reads it (admin_overview's queue
--      count, admin_user_detail, admin_mark_feedback and its undo) keeps
--      working unchanged. Existing rows: seen → done, unseen → open.
--   b. submit_problem_report — the signed-in customer's report. Per-user
--      ceilings (no spam relay), the event only when it is the caller's own.
--      problem_report_mail_result — service role, records the emails' fate.
--   c. admin_list_reports / admin_set_report_status — the "תקלות" screen.
--   d. admin_user_action_begin / _finish redefined: + confirm_email,
--      + change_email (ADMIN ONLY — owner 22.12), + user.self_delete.
--      account_delete_begin — the customer's own deletion, under their JWT.
--   e. admin_rotate_event_link — replace a leaked public link.
--      admin_transfer_event — move an event to another account.
--      admin_event_sync_status — when the cloud last heard from the event.
--      admin_event_guests_export — the guest list for a file, logged.
--
-- GRANTS. Every function: revoke from public, anon (and authenticated where
-- the caller is the service role); explicit grants. anon gets nothing here.
--
-- Safe to run more than once (IF NOT EXISTS, CREATE OR REPLACE, DROP … IF
-- EXISTS). Verified on PostgreSQL 16 by qa/supportToolsSql.mjs.
-- =============================================================================


-- ── a. feedback: status, event, device, mail ────────────────────────────────

alter table public.feedback add column if not exists status     text not null default 'open';
alter table public.feedback add column if not exists status_at  timestamptz;
alter table public.feedback add column if not exists event_id   uuid references public.events(id) on delete set null;
alter table public.feedback add column if not exists event_name text;
alter table public.feedback add column if not exists device     text;
alter table public.feedback add column if not exists mail       jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'feedback_status_check'
                    and conrelid = 'public.feedback'::regclass) then
    alter table public.feedback add constraint feedback_status_check
      check (status in ('open', 'in_progress', 'done'));
  end if;
end $$;

-- Existing rows, once: "נקרא" was "handled" (admin_mark_feedback: "Mark
-- feedback handled or reopen it"), so seen → done. A row reopened later is
-- open + unseen and is not touched by a second run.
update public.feedback set status = 'done', status_at = coalesce(status_at, created_at)
 where seen and status = 'open';

create index if not exists feedback_status_idx on public.feedback (status, created_at desc);
create index if not exists feedback_user_created_idx on public.feedback (user_id, created_at desc);

-- seen ⇔ status = 'done'. Whichever one a writer changed wins; the other
-- follows. The old seen-only writers (admin_mark_feedback, its undo) stay
-- correct: seen := true → done, seen := false → open.
create or replace function public.feedback_status_sync()
returns trigger
language plpgsql set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    new.seen := (new.status = 'done');
    return new;
  end if;
  if new.status is distinct from old.status then
    new.seen := (new.status = 'done');
    new.status_at := now();
  elsif new.seen is distinct from old.seen then
    new.status := case when new.seen then 'done' else 'open' end;
    new.status_at := now();
  end if;
  return new;
end;
$$;
revoke all on function public.feedback_status_sync() from public, anon, authenticated;

drop trigger if exists trg_feedback_status_sync on public.feedback;
create trigger trg_feedback_status_sync
  before insert or update on public.feedback
  for each row execute function public.feedback_status_sync();


-- ── b. The customer's problem report ────────────────────────────────────────

-- Per user: at most 5 reports an hour and 20 a day; the global 100 an hour of
-- submit_feedback holds too. The same text inside 10 minutes is a double tap:
-- the existing row is returned with fresh = false, and nothing is emailed
-- twice. `reply_ok`: the automatic "קיבלנו" goes out for at most 3 reports a
-- day per account — the address is the account's own (the edge function reads
-- it from Auth), but an auto-reply loop must still be finite.
create or replace function public.submit_problem_report(
  p_kind       text,
  p_message    text,
  p_contact    text default null,
  p_route      text default null,
  p_user_agent text default null,
  p_device     text default null,
  p_event      uuid default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_uid     uuid := auth.uid();
  v_message text := nullif(btrim(coalesce(p_message, '')), '');
  v_kind    text := lower(btrim(coalesce(p_kind, '')));
  v_event   uuid;
  v_ename   text;
  v_id      uuid;
  v_hour    integer;
  v_day     integer;
  f         public.feedback%rowtype;
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if v_message is null then
    return jsonb_build_object('ok', false, 'reason', 'empty');
  end if;
  v_message := left(v_message, 4000);
  if v_kind not in ('bug', 'idea', 'other') then v_kind := 'other'; end if;

  select * into f from public.feedback x
   where x.user_id = v_uid and x.message = v_message
     and x.created_at > now() - interval '10 minutes'
   order by x.created_at desc limit 1;
  if found then
    return jsonb_build_object('ok', true, 'id', f.id, 'fresh', false, 'reply_ok', false,
                              'kind', f.kind, 'message', f.message, 'event_name', f.event_name,
                              'route', f.route, 'device', f.device, 'created_at', f.created_at);
  end if;

  select count(*) filter (where x.created_at > now() - interval '1 hour'), count(*)
    into v_hour, v_day
    from public.feedback x where x.user_id = v_uid and x.created_at > now() - interval '1 day';
  if v_hour >= 5 or v_day >= 20 then
    return jsonb_build_object('ok', false, 'reason', 'throttled');
  end if;
  if (select count(*) from public.feedback where created_at > now() - interval '1 hour') >= 100 then
    return jsonb_build_object('ok', false, 'reason', 'throttled');
  end if;

  -- The event only when it is the caller's own; anything else is dropped,
  -- not refused — the report matters more than the link.
  if p_event is not null then
    select e.id, left(e.name, 200) into v_event, v_ename
      from public.events e where e.id = p_event and e.user_id = v_uid and e.deleted_at is null;
  end if;

  insert into public.feedback (user_id, kind, message, contact, route, user_agent, device, event_id, event_name, status)
  values (v_uid, v_kind, v_message,
          nullif(left(btrim(coalesce(p_contact, '')), 200), ''),
          left(coalesce(p_route, ''), 200),
          left(coalesce(p_user_agent, ''), 300),
          nullif(left(btrim(coalesce(p_device, '')), 120), ''),
          v_event, v_ename, 'open')
  returning * into f;

  return jsonb_build_object('ok', true, 'id', f.id, 'fresh', true, 'reply_ok', v_day < 3,
                            'kind', f.kind, 'message', f.message, 'event_name', f.event_name,
                            'route', f.route, 'device', f.device, 'created_at', f.created_at);
end;
$$;
revoke all on function public.submit_problem_report(text, text, text, text, text, text, uuid) from public, anon;
grant execute on function public.submit_problem_report(text, text, text, text, text, text, uuid) to authenticated;

-- What happened to the two emails — written once, by the edge function, within
-- an hour of the report. Values: sent | failed | skipped (no key, or no
-- confirmed address, or the day's auto-replies used up).
create or replace function public.problem_report_mail_result(p_id uuid, p_support text, p_customer text, p_reason text default null)
returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_ok text[] := array['sent', 'failed', 'skipped'];
begin
  if p_support is null or p_customer is null
     or not (p_support = any (v_ok)) or not (p_customer = any (v_ok)) then
    raise exception 'bad mail result' using errcode = '22023';
  end if;
  update public.feedback
     set mail = jsonb_build_object('support', p_support, 'customer', p_customer,
                                   'reason', nullif(left(btrim(coalesce(p_reason, '')), 60), ''), 'at', now())
   where id = p_id and mail is null and created_at > now() - interval '1 hour';
  return found;
end;
$$;
revoke all on function public.problem_report_mail_result(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.problem_report_mail_result(uuid, text, text, text) to service_role;


-- ── c. The "תקלות" screen ───────────────────────────────────────────────────

-- p_status: open | in_progress | done | active (open + in_progress) | all.
-- `summary` (the three counts) comes with the first page, for the chips —
-- useAdminList keeps a first-page `summary` (src/admin/lib/useAdminList.js).
create or replace function public.admin_list_reports(
  p_status text default 'active', p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim   integer := public.admin_clamp(p_limit);
  v_st    text[];
  v_k     timestamptz;
  v_kid   uuid;
  v_rows  jsonb;
  v_last  jsonb;
  v_next  jsonb;
  v_total integer;
  v_summary jsonb;
begin
  perform public.admin_assert('read');
  v_st := case coalesce(p_status, 'active')
            when 'active' then array['open', 'in_progress']
            when 'all' then array['open', 'in_progress', 'done']
            when 'open' then array['open']
            when 'in_progress' then array['in_progress']
            when 'done' then array['done']
          end;
  if v_st is null then
    raise exception 'מצב לא מוכר' using errcode = '22023';
  end if;
  if p_cursor is not null then
    v_k := public.admin_cursor_ts(p_cursor);
    begin
      v_kid := public.admin_cursor_id(p_cursor)::uuid;
    exception when invalid_text_representation then
      raise exception 'bad cursor' using errcode = '22023';
    end;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', f.id, 'kind', f.kind, 'message', f.message, 'contact', f.contact,
           'route', f.route, 'user_agent', f.user_agent, 'device', f.device,
           'created_at', f.created_at, 'status', f.status, 'status_at', f.status_at,
           'event_id', f.event_id, 'event_name', f.event_name,
           -- event_id is set null when the row is really deleted; a row in
           -- the bin still exists, and says so (195 review #11).
           'event_exists', exists (select 1 from public.events ev where ev.id = f.event_id and ev.deleted_at is null),
           'event_in_bin', exists (select 1 from public.events ev where ev.id = f.event_id and ev.deleted_at is not null),
           'mail', f.mail, 'user_id', f.user_id, 'user_email', p.email)
         order by f.created_at desc, f.id desc), '[]'::jsonb)
    into v_rows
    from (select * from public.feedback x
           where x.status = any (v_st)
             and (p_cursor is null or (x.created_at, x.id) < (v_k, v_kid))
           order by x.created_at desc, x.id desc
           limit v_lim + 1) f
    left join public.profiles p on p.id = f.user_id;

  if jsonb_array_length(v_rows) > v_lim then
    v_last := v_rows -> (v_lim - 1);
    v_rows := v_rows - v_lim;
    v_next := jsonb_build_object('k', v_last -> 'created_at', 'id', v_last -> 'id');
  end if;
  if p_cursor is null then
    select count(*) into v_total from (select 1 from public.feedback x where x.status = any (v_st) limit 10001) t;
    select jsonb_build_object(
             'open', count(*) filter (where x.status = 'open'),
             'in_progress', count(*) filter (where x.status = 'in_progress'),
             'done', count(*) filter (where x.status = 'done'))
      into v_summary from public.feedback x;
  end if;
  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next, 'summary', v_summary,
    'total', least(v_total, 10000), 'total_capped', coalesce(v_total > 10000, false));
end;
$$;
revoke all on function public.admin_list_reports(text, jsonb, integer) from public, anon;
grant execute on function public.admin_list_reports(text, jsonb, integer) to authenticated;

-- Up to 200 at a time. `before` keeps each row's previous status, so the log
-- says what every one was; setting the status back is the way to undo.
create or replace function public.admin_set_report_status(p_ids uuid[], p_status text, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_before jsonb;
  v_ids    uuid[];
  v_audit  bigint;
begin
  perform public.admin_assert('write');
  if p_status is null or p_status not in ('open', 'in_progress', 'done') then
    raise exception 'מצב לא מוכר' using errcode = '22023';
  end if;
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 200 then
    raise exception 'אפשר לעדכן בין פנייה אחת ל־200 בבת אחת' using errcode = '22023';
  end if;
  select jsonb_object_agg(f.id::text, f.status), array_agg(f.id)
    into v_before, v_ids
    from public.feedback f where f.id = any (p_ids) and f.status is distinct from p_status;
  if v_ids is null then
    return jsonb_build_object('count', 0, 'audit_id', null);
  end if;
  update public.feedback set status = p_status where id = any (v_ids);
  v_audit := public.admin_log('feedback.status', 'feedback',
               case when cardinality(v_ids) = 1 then v_ids[1]::text end,
               jsonb_build_object('status', v_before),
               jsonb_build_object('status', p_status, 'count', cardinality(v_ids), 'ids', to_jsonb(v_ids)), p_note);
  return jsonb_build_object('count', cardinality(v_ids), 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_set_report_status(uuid[], text, text) from public, anon;
grant execute on function public.admin_set_report_status(uuid[], text, text) to authenticated;


-- ── d. Account actions: confirm / change email, self-delete ─────────────────

-- A fifth argument (the new address) — so the four-argument version is
-- dropped first; two overloads with defaults would make PostgREST's named
-- call ambiguous. The deployed function's call (four named arguments) still
-- resolves to this one.
drop function if exists public.admin_user_action_begin(text, uuid, text, text);

create or replace function public.admin_user_action_begin(
  p_action text, p_user uuid, p_confirm_email text, p_note text default null, p_new_email text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_email     text;
  v_banned    timestamptz;
  v_created   timestamptz;
  v_confirmed timestamptz;
  v_role      text;
  v_events    jsonb;
  v_ids       uuid[];
  v_fb        uuid[];
  v_files     bigint;
  v_rsvp      bigint;
  v_before    jsonb;
  v_audit     bigint;
  v_objects   bigint;
  v_bytes     bigint;
  v_new       text;
begin
  perform public.admin_assert('write');
  if p_action is null or p_action not in ('ban', 'unban', 'delete', 'cleanup_orphans', 'confirm_email', 'change_email') then
    raise exception 'פעולה לא מוכרת' using errcode = '22023';
  end if;

  if p_action = 'cleanup_orphans' then
    if p_user is not null then
      raise exception 'ניקוי קבצים לא שייך ללקוח מסוים' using errcode = '22023';
    end if;
    select count(*), coalesce(sum(o.bytes), 0) into v_objects, v_bytes
      from public.admin_orphan_storage_paths() o;
    v_before := jsonb_build_object('objects', v_objects, 'bytes', v_bytes);
    v_audit := public.admin_log('storage.cleanup_orphans', 'storage', null, v_before, null, p_note);
    return jsonb_build_object('audit_id', v_audit, 'email', null,
                              'event_ids', '[]'::jsonb, 'feedback_ids', '[]'::jsonb);
  end if;

  if p_user is null then
    raise exception 'חסר הלקוח' using errcode = '22023';
  end if;
  select u.email, u.banned_until, u.created_at, u.email_confirmed_at
    into v_email, v_banned, v_created, v_confirmed
    from auth.users u where u.id = p_user;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if p_user = auth.uid() then
    raise exception 'לא ניתן לבצע את הפעולה על החשבון שלכם' using errcode = '22023';
  end if;
  select p.role into v_role from public.profiles p where p.id = p_user;
  if v_role = 'admin' and p_action <> 'confirm_email' then
    raise exception 'לא ניתן לבצע את הפעולה על מנהל — קודם מורידים אותו מניהול' using errcode = '22023';
  end if;
  if p_confirm_email is null or v_email is null
     or lower(btrim(p_confirm_email)) <> lower(btrim(v_email)) then
    raise exception 'האימייל שהוקלד לא תואם' using errcode = '22023';
  end if;
  if p_action = 'ban' and v_banned is not null and v_banned > now() then
    raise exception 'החשבון כבר חסום' using errcode = '22023';
  end if;
  if p_action = 'unban' and (v_banned is null or v_banned <= now()) then
    raise exception 'החשבון לא חסום' using errcode = '22023';
  end if;
  if p_action = 'confirm_email' then
    if v_confirmed is not null then
      raise exception 'האימייל כבר מאושר' using errcode = '22023';
    end if;
    v_audit := public.admin_log('user.confirm_email', 'user', p_user::text,
                 jsonb_build_object('email', v_email, 'email_confirmed_at', null), null, p_note);
    return jsonb_build_object('audit_id', v_audit, 'email', v_email,
                              'event_ids', '[]'::jsonb, 'feedback_ids', '[]'::jsonb);
  end if;
  if p_action = 'change_email' then
    v_new := lower(btrim(coalesce(p_new_email, '')));
    if char_length(v_new) > 254 or v_new !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception 'כתובת המייל החדשה לא תקינה' using errcode = '22023';
    end if;
    if v_new = lower(btrim(v_email)) then
      raise exception 'זו כבר הכתובת של הלקוח' using errcode = '22023';
    end if;
    if exists (select 1 from auth.users u where lower(u.email) = v_new and u.id <> p_user) then
      raise exception 'כבר יש חשבון עם המייל הזה' using errcode = '22023';
    end if;
    v_audit := public.admin_log('user.change_email', 'user', p_user::text,
                 jsonb_build_object('email', v_email, 'new_email', v_new), null, p_note);
    return jsonb_build_object('audit_id', v_audit, 'email', v_email, 'new_email', v_new,
                              'event_ids', '[]'::jsonb, 'feedback_ids', '[]'::jsonb);
  end if;
  if p_action = 'delete' and exists (
       select 1 from public.subscriptions s
        where s.user_id = p_user and s.is_manually_managed = false
          and s.status in ('active', 'trialing')
          and (s.expires_at is null or s.expires_at > now())) then
    raise exception 'ללקוח יש רכישה פעילה בתשלום — לא מוחקים חשבון עם רכישה פעילה' using errcode = '22023';
  end if;

  -- The `before` snapshot (spec D4): who, the event names and dates, counts.
  -- No guest data is copied.
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'date', e.date)
                            order by e.created_at, e.id), '[]'::jsonb),
         coalesce(array_agg(e.id), '{}')
    into v_events, v_ids
    from public.events e where e.user_id = p_user;
  select coalesce(array_agg(f.id order by f.created_at, f.id), '{}') into v_fb
    from public.feedback f where f.user_id = p_user;
  select count(*) into v_rsvp from public.rsvp_responses r where r.event_id = any (v_ids);
  begin
    select count(*) into v_files from public.admin_storage_paths_for_user(p_user);
  exception when others then v_files := null;
  end;

  v_before := jsonb_build_object(
    'email', v_email, 'role', coalesce(v_role, 'user'), 'banned_until', v_banned, 'created_at', v_created,
    'events', v_events,
    'counts', jsonb_build_object('events', cardinality(v_ids), 'rsvp', v_rsvp, 'files', v_files),
    'feedback_count', cardinality(v_fb),
    'feedback_ids', to_jsonb(v_fb));
  v_audit := public.admin_log('user.' || p_action, 'user', p_user::text, v_before, null, p_note);

  return jsonb_build_object('audit_id', v_audit, 'email', v_email,
                            'event_ids', to_jsonb(v_ids), 'feedback_ids', to_jsonb(v_fb));
end;
$$;
revoke all on function public.admin_user_action_begin(text, uuid, text, text, text) from public, anon, service_role;
grant execute on function public.admin_user_action_begin(text, uuid, text, text, text) to authenticated;

-- The customer deletes their own account (owner 22.12: "שיוכל לעשות בעצמו").
-- Under THEIR JWT, from the account-delete edge function. They type a word
-- ("מחיקה") — a slip of the thumb cannot get here. The guards are the
-- admin delete's: never an admin account, never with an active PAID purchase
-- (that goes through us — refunds and the law's records). The audit row is
-- written with the customer as the actor, so the owner sees who deleted
-- what and when, after the account is gone.
create or replace function public.account_delete_begin(p_confirm text)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_email  text;
  v_created timestamptz;
  v_role   text;
  v_events jsonb;
  v_ids    uuid[];
  v_fb     uuid[];
  v_rsvp   bigint;
  v_files  bigint;
  v_audit  bigint;
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if p_confirm is null or btrim(p_confirm) <> 'מחיקה' then
    raise exception 'כדי למחוק, הקלידו את המילה: מחיקה' using errcode = '22023';
  end if;
  select u.email, u.created_at into v_email, v_created from auth.users u where u.id = v_uid;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  select p.role into v_role from public.profiles p where p.id = v_uid;
  if v_role = 'admin' then
    raise exception 'חשבון מנהל לא נמחק מכאן' using errcode = '22023';
  end if;
  if exists (
       select 1 from public.subscriptions s
        where s.user_id = v_uid and s.is_manually_managed = false
          and s.status in ('active', 'trialing')
          and (s.expires_at is null or s.expires_at > now())) then
    raise exception 'יש בחשבון רכישה פעילה — כתבו לנו ונמחק את החשבון יחד איתכם' using errcode = '22023';
  end if;
  -- One open request at a time: a second tap while the first is running.
  if exists (select 1 from public.admin_audit_log a
              where a.action = 'user.self_delete' and a.target_id = v_uid::text
                and a.at > now() - interval '2 minutes'
                and not exists (select 1 from public.admin_audit_log d
                                 where d.after ->> 'of' = a.id::text)) then
    raise exception 'המחיקה כבר בתהליך — חכו רגע' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'date', e.date)
                            order by e.created_at, e.id), '[]'::jsonb),
         coalesce(array_agg(e.id), '{}')
    into v_events, v_ids
    from public.events e where e.user_id = v_uid;
  select coalesce(array_agg(f.id order by f.created_at, f.id), '{}') into v_fb
    from public.feedback f where f.user_id = v_uid;
  select count(*) into v_rsvp from public.rsvp_responses r where r.event_id = any (v_ids);
  begin
    select count(*) into v_files from public.admin_storage_paths_for_user(v_uid);
  exception when others then v_files := null;
  end;
  v_audit := public.admin_log('user.self_delete', 'user', v_uid::text,
               jsonb_build_object('email', v_email, 'created_at', v_created, 'events', v_events,
                 'counts', jsonb_build_object('events', cardinality(v_ids), 'rsvp', v_rsvp, 'files', v_files),
                 'feedback_count', cardinality(v_fb), 'feedback_ids', to_jsonb(v_fb)),
               null, 'הלקוח מחק את החשבון בעצמו');
  return jsonb_build_object('audit_id', v_audit);
end;
$$;
revoke all on function public.account_delete_begin(text) from public, anon, service_role;
grant execute on function public.account_delete_begin(text) to authenticated;

-- Finish: + the three new actions. user.change_email copies the address into
-- profiles only once Auth really holds it (no trigger keeps the two in step);
-- user.self_delete cleans what user.delete cleans.
create or replace function public.admin_user_action_finish(p_audit_id bigint, p_ok boolean, p_detail jsonb default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  b       public.admin_audit_log%rowtype;
  v_id    bigint;
  v_ids   uuid[];
  v_fb    uuid[];
  v_files bigint;
begin
  if p_audit_id is null or p_ok is null then
    raise exception 'חסרים פרטים' using errcode = '22023';
  end if;
  select * into b from public.admin_audit_log where id = p_audit_id for update;
  if not found
     or b.action not in ('user.ban', 'user.unban', 'user.delete', 'storage.cleanup_orphans',
                         'user.confirm_email', 'user.change_email', 'user.self_delete')
     or b.at < now() - interval '15 minutes' then
    raise exception 'אין פעולה פתוחה כזאת' using errcode = '22023';
  end if;
  v_files := case when (p_detail ->> 'files_removed') ~ '^\d+$' then (p_detail ->> 'files_removed')::bigint end;

  begin
    insert into public.admin_audit_log (actor, actor_email, action, target_type, target_id, before, after, note)
    values (b.actor, b.actor_email, b.action || case when p_ok then '.done' else '.failed' end,
            b.target_type, b.target_id, null,
            jsonb_build_object('of', b.id, 'ok', p_ok, 'files_removed', v_files,
                               'error', left(nullif(p_detail ->> 'error', ''), 300)),
            null)
    returning id into v_id;
  exception when unique_violation then
    return jsonb_build_object('conflict', true);
  end;

  if p_ok and b.action in ('user.delete', 'user.self_delete')
     and not exists (select 1 from auth.users u where u.id::text = b.target_id) then
    select coalesce(array_agg((x ->> 'id')::uuid), '{}') into v_ids
      from jsonb_array_elements(coalesce(b.before -> 'events', '[]'::jsonb)) x;
    select coalesce(array_agg((x #>> '{}')::uuid), '{}') into v_fb
      from jsonb_array_elements(coalesce(b.before -> 'feedback_ids', '[]'::jsonb)) x;
    delete from public.ai_event_bonus where event_id = any (v_ids);
    delete from public.guest_write_throttle where event_id = any (v_ids);
    delete from public.admin_notes
     where (target_type = 'user' and target_id::text = b.target_id)
        or (target_type = 'event' and target_id = any (v_ids));
    delete from public.feedback where id = any (v_fb);
  end if;

  if p_ok and b.action = 'user.change_email'
     and exists (select 1 from auth.users u where u.id::text = b.target_id
                    and lower(u.email) = lower(b.before ->> 'new_email')) then
    update public.profiles set email = lower(b.before ->> 'new_email') where id::text = b.target_id;
  end if;

  return jsonb_build_object('conflict', false, 'audit_id', v_id);
end;
$$;
revoke all on function public.admin_user_action_finish(bigint, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.admin_user_action_finish(bigint, boolean, jsonb) to service_role;


-- ── e. Event tools ──────────────────────────────────────────────────────────

-- Replace one public link (rsvp | invite | gift | hostess | collab | album):
-- a new token in its column (album: payload.albumToken), and in the payload
-- the same marks the host's own "החלפת קישור" leaves (rotateEventToken in
-- src/utils/eventHelpers.js): tokens[k], tokenRotations[k] and
-- tokensRotatedAt, in milliseconds. The hydration merge (mergeTokens,
-- src/hooks/useEvents.js) lets the side with the later rotation win that
-- link, so the host's device takes the new token instead of pushing the old
-- one back; the version trigger raises the row's version, so a device that
-- pushes before it has read is refused and re-reads first.
-- The tokens are never written to the audit log — the new one is a key.
create or replace function public.admin_rotate_event_link(p_event uuid, p_key text, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  e        public.events%rowtype;
  v_tok    text := gen_random_uuid()::text;
  v_ms     bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_p      jsonb;
  v_tokens jsonb;
  v_rot    jsonb;
  v_had    boolean;
  v_audit  bigint;
begin
  perform public.admin_assert('write');
  if p_key is null or p_key not in ('rsvp', 'invite', 'gift', 'hostess', 'collab', 'album') then
    raise exception 'קישור לא מוכר' using errcode = '22023';
  end if;
  select * into e from public.events where id = p_event for update;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  -- In the bin (195.7a) the links are already off — moved aside into
  -- deleted_tokens, and restored from there when the event comes back. A new
  -- token written now would be thrown away by that restore.
  if e.deleted_at is not null then
    raise exception 'האירוע בסל המחזור, והקישורים שלו כבויים. מחזירים אותו קודם (דף הלקוח ← אירועים שנמחקו), ואז מחליפים' using errcode = '22023';
  end if;
  v_had := case p_key
             when 'rsvp' then e.rsvp_token is not null
             when 'invite' then e.invite_token is not null
             when 'gift' then e.gift_token is not null
             when 'hostess' then e.hostess_token is not null
             when 'collab' then e.collab_token is not null
             else (e.payload ->> 'albumToken') is not null
           end;
  if not v_had then
    raise exception 'לאירוע הזה עוד אין קישור כזה — אין מה להחליף' using errcode = '22023';
  end if;

  v_p := case when jsonb_typeof(e.payload) = 'object' then e.payload else '{}'::jsonb end;
  v_tokens := case when jsonb_typeof(v_p -> 'tokens') = 'object' then v_p -> 'tokens' else '{}'::jsonb end;
  v_rot := case when jsonb_typeof(v_p -> 'tokenRotations') = 'object' then v_p -> 'tokenRotations' else '{}'::jsonb end;
  v_p := v_p || jsonb_build_object(
           'tokens', v_tokens || jsonb_build_object(p_key, v_tok),
           'tokenRotations', v_rot || jsonb_build_object(p_key, v_ms),
           'tokensRotatedAt', v_ms);
  if p_key = 'album' then
    v_p := v_p || jsonb_build_object('albumToken', v_tok);
  end if;

  update public.events set
    payload       = v_p,
    rsvp_token    = case when p_key = 'rsvp'    then v_tok else rsvp_token end,
    invite_token  = case when p_key = 'invite'  then v_tok else invite_token end,
    gift_token    = case when p_key = 'gift'    then v_tok else gift_token end,
    hostess_token = case when p_key = 'hostess' then v_tok else hostess_token end,
    collab_token  = case when p_key = 'collab'  then v_tok else collab_token end
   where id = p_event
  returning * into e;

  v_audit := public.admin_log('event.rotate_link', 'event', p_event::text,
               jsonb_build_object('key', p_key), jsonb_build_object('key', p_key, 'rotated_at_ms', v_ms), p_note);
  return jsonb_build_object('key', p_key, 'version', e.version, 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_rotate_event_link(uuid, text, text) from public, anon;
grant execute on function public.admin_rotate_event_link(uuid, text, text) to authenticated;

-- Move an event to another account (owner 22.12, "העברת אירוע לחשבון אחר").
-- The purchases attached to THIS event move with it — the entitlement joins
-- on the event's owner (event_entitlement_plan), so leaving them behind
-- would turn a paid event free. Account-wide grants stay where they are.
-- Refused: an unknown address, the same owner, an admin target, and an event
-- in the bin (195.7a) — it would land in the new account's bin, not its list.
create or replace function public.admin_transfer_event(p_event uuid, p_to_email text, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  e       public.events%rowtype;
  v_to    uuid;
  v_to_em text;
  v_from_em text;
  v_role  text;
  v_subs  uuid[];
  v_audit bigint;
  c        record;
  v_n      integer;
  v_stored bigint;
begin
  perform public.admin_assert('write');
  select * into e from public.events where id = p_event for update;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if e.deleted_at is not null then
    raise exception 'האירוע בסל המחזור של הלקוח — מחזירים אותו קודם, ואז מעבירים' using errcode = '22023';
  end if;
  select p.id, p.email, p.role into v_to, v_to_em, v_role
    from public.profiles p where lower(p.email) = lower(btrim(coalesce(p_to_email, '')))
   limit 1;
  if v_to is null then
    raise exception 'אין חשבון עם המייל הזה — הלקוח צריך להירשם קודם' using errcode = '22023';
  end if;
  if v_to = e.user_id then
    raise exception 'האירוע כבר בחשבון הזה' using errcode = '22023';
  end if;
  if v_role = 'admin' then
    raise exception 'לא מעבירים אירוע לחשבון מנהל' using errcode = '22023';
  end if;
  -- The recipient's ceilings (195 review #9). The admin is not held to them
  -- elsewhere, but here the CUSTOMER would be: an account past
  -- max_events_per_user reads back a full page from fetchCloudEvents (limit
  -- max + 1) and the app says "older events were not loaded" — wrongly, and
  -- forever. Live events only, as events_enforce_caps counts them.
  select * into c from public.usage_caps();
  perform pg_advisory_xact_lock(hashtextextended('events:' || v_to::text, 0));
  select count(*), coalesce(sum(pg_column_size(x.payload)), 0) into v_n, v_stored
    from public.events x where x.user_id = v_to and x.deleted_at is null;
  if v_n >= c.max_events then
    raise exception 'בחשבון של הנמען כבר יש % אירועים — המקסימום לחשבון. מפנים שם מקום קודם (מחיקה או העברה), ואז מעבירים', v_n
      using errcode = '22023';
  end if;
  if v_stored + coalesce(pg_column_size(e.payload), 0) > c.max_user_bytes then
    raise exception 'אין בחשבון של הנמען מספיק מקום אחסון לאירוע הזה — מפנים שם מקום קודם, ואז מעבירים'
      using errcode = '22023';
  end if;
  select p.email into v_from_em from public.profiles p where p.id = e.user_id;

  select coalesce(array_agg(s.id order by s.created_at, s.id), '{}') into v_subs
    from public.subscriptions s where s.event_id = p_event;
  update public.subscriptions set user_id = v_to where id = any (v_subs);
  update public.events set user_id = v_to where id = p_event;

  v_audit := public.admin_log('event.transfer', 'event', p_event::text,
               jsonb_build_object('user_id', e.user_id, 'email', v_from_em, 'event_name', e.name,
                                  'subscriptions', to_jsonb(v_subs)),
               jsonb_build_object('user_id', v_to, 'email', v_to_em), p_note);
  return jsonb_build_object('to_user', v_to, 'to_email', v_to_em,
                            'subscriptions_moved', cardinality(v_subs), 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_transfer_event(uuid, text, text) from public, anon;
grant execute on function public.admin_transfer_event(uuid, text, text) to authenticated;

-- Read-only: when the cloud last heard from this event, and what the host's
-- device said the time was then. No guest data.
create or replace function public.admin_event_sync_status(p_id uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  e          public.events%rowtype;
  v_dev_ms   numeric;
  v_applied  jsonb;
begin
  perform public.admin_assert('read');
  select * into e from public.events where id = p_id;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  v_dev_ms := case when (e.payload ->> 'updatedAt') ~ '^\d{10,15}$' then (e.payload ->> 'updatedAt')::numeric end;
  v_applied := case when jsonb_typeof(e.payload -> 'rsvpApplied') = 'array' then e.payload -> 'rsvpApplied' else '[]'::jsonb end;
  return jsonb_build_object(
    'cloud_updated_at', e.updated_at,
    'deleted_at', e.deleted_at,
    'device_updated_at', case when v_dev_ms is not null then to_timestamp(v_dev_ms / 1000) end,
    'version', e.version,
    'created_at', e.created_at,
    'payload_bytes', octet_length(e.payload::text),
    'guest_rows', case when jsonb_typeof(e.payload -> 'guests') = 'array' then jsonb_array_length(e.payload -> 'guests') else 0 end,
    'table_rows', case when jsonb_typeof(e.payload -> 'tables') = 'array' then jsonb_array_length(e.payload -> 'tables') else 0 end,
    'owner_last_sign_in', (select u.last_sign_in_at from auth.users u where u.id = e.user_id),
    'rsvp_last_at', (select max(r.created_at) from public.rsvp_responses r where r.event_id = e.id),
    'rsvp_not_applied', (select count(*) from public.rsvp_responses r where r.event_id = e.id
                           and not (v_applied ? r.id::text)),
    'generated_at', now());
end;
$$;
revoke all on function public.admin_event_sync_status(uuid) from public, anon;
grant execute on function public.admin_event_sync_status(uuid) to authenticated;

-- The guest list for a file the owner sends the customer — admin_event_guests'
-- rows plus the RSVP answer, and a 'guests.export' row in the log.
create or replace function public.admin_event_guests_export(p_id uuid, p_reason text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  e        public.events%rowtype;
  v_guests jsonb;
  v_audit  bigint;
begin
  perform public.admin_assert('write');
  select * into e from public.events where id = p_id;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  with t as (
    select x ->> 'id' as tid, coalesce(nullif(x ->> 'name', ''), x ->> 'id') as tname
      from jsonb_array_elements(case when jsonb_typeof(e.payload -> 'tables') = 'array'
                                     then e.payload -> 'tables' else '[]'::jsonb end) x
     where jsonb_typeof(x) = 'object'
  ), s as (
    select key as gid, value as tid
      from jsonb_each_text(case when jsonb_typeof(e.payload -> 'seating') = 'object'
                                then e.payload -> 'seating' else '{}'::jsonb end)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'name', g ->> 'name',
           'count', case when (g ->> 'count') ~ '^\d{1,3}$' then greatest((g ->> 'count')::int, 1) else 1 end,
           'side', g ->> 'side', 'group', g ->> 'group', 'phone', g ->> 'phone', 'rsvp', g ->> 'rsvp',
           'table', (select t.tname from s join t on t.tid = s.tid where s.gid = g ->> 'id' limit 1))
         order by o), '[]'::jsonb)
    into v_guests
    from jsonb_array_elements(case when jsonb_typeof(e.payload -> 'guests') = 'array'
                                   then e.payload -> 'guests' else '[]'::jsonb end) with ordinality as a(g, o)
   where jsonb_typeof(g) = 'object';

  v_audit := public.admin_log('guests.export', 'event', p_id::text, null,
               jsonb_build_object('guests', jsonb_array_length(v_guests)), p_reason);
  -- A binned event exports too ("נמחק לי האירוע, תשלחו לי את הרשימה").
  return jsonb_build_object('guests', v_guests, 'audit_id', v_audit, 'event_name', e.name, 'deleted_at', e.deleted_at,
    'labels', jsonb_build_object(
      'type', e.type,
      'sideLabels', case when jsonb_typeof(e.payload -> 'sideLabels') = 'object' then e.payload -> 'sideLabels' end,
      'coupleType', e.payload ->> 'coupleType', 'parentsType', e.payload ->> 'parentsType',
      'brideName', e.payload ->> 'brideName', 'groomName', e.payload ->> 'groomName'));
end;
$$;
revoke all on function public.admin_event_guests_export(uuid, text) from public, anon;
grant execute on function public.admin_event_guests_export(uuid, text) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261222100300_event_comanager.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- 195.7c — a second manager for an event (owner 22.12: "שתהיה להם את האופציה
-- להוסיף משתמש מנהל נוסף לאותו אירוע… הבן זוג… עד 2 מיילים, לא יותר").
--
-- WHAT
--
--   1. event_managers (event_id, user_id) — the second manager. The OWNER is
--      still events.user_id; this table holds the other one only, and a
--      unique index on event_id makes "at most 2 managers" structural: owner
--      + one row. Written only by the definer functions below.
--   2. event_manager_invites — the owner's invitation by email. The token is
--      random (two v4 uuids, 244 bits) and only its sha256 is stored; it is
--      shown once, to the owner, as a link. Single-use, 7 days, one open
--      invitation per event (a new one replaces the old). Accepting needs an
--      account whose CONFIRMED email is the invited one — by the link, or
--      from the app after signing in ("my_manager_invites"). Inviting never
--      looks at auth.users, so it cannot tell anyone whether an address has
--      an account.
--   3. RLS: the co-manager reads and updates the LIVE event (events policies
--      "co-managers read" / "co-managers update"), and everything that hangs
--      off it — RSVP answers, gifts, album, the family table, link views,
--      versions, and the event's files in storage — through my_event_ids()
--      (owner's live events + co-managed live events). The co-manager does NOT
--      delete the event or move it to the bin, and does not invite or remove:
--      only the owner. The co-manager can leave.
--      user_id of an event is never changed by a customer (it could not be
--      before either: the owner's WITH CHECK pinned it to themselves; the
--      co-manager's policy does not, so a trigger says it outright).
--   4. Account deletion: the co-manager's account → only their membership goes
--      (FK cascade). The owner's account → the event goes, as today, and its
--      membership and invitations with it (cascade from events).
--   5. Ceilings: a shared event stays the OWNER's — it does not count against
--      the co-manager's event cap (events_enforce_caps counts user_id = the
--      writer's own id) nor the co-manager's bin. A co-manager is in at most
--      20 events (so the app's read of "events shared with me" is never cut).
--   6. The admin panel: admin_event_managers() (read) and
--      admin_remove_event_manager() (write, admin_log). No direct-table
--      admin policy.
--
-- Idempotent — safe to run more than once. Verified by qa/eventComanagerSql.mjs.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1. Tables ────────────────────────────────────────────────────────────────
create table if not exists public.event_managers (
  event_id   uuid        not null references public.events(id) on delete cascade,
  user_id    uuid        not null references public.profiles(id) on delete cascade,
  added_at   timestamptz not null default now(),
  invited_by uuid        references public.profiles(id) on delete set null,
  primary key (event_id, user_id)
);
-- Owner + ONE: the second row for an event cannot exist.
create unique index if not exists event_managers_one_per_event on public.event_managers (event_id);
create index if not exists event_managers_user on public.event_managers (user_id);

alter table public.event_managers enable row level security;
revoke all on table public.event_managers from public, anon, authenticated;
grant select on table public.event_managers to authenticated;
grant select on table public.event_managers to service_role;
-- My own memberships only (the app reads them to fetch the shared events).
-- Who manages an event is read through event_managers_of(), with emails.
drop policy if exists event_managers_self_select on public.event_managers;
create policy event_managers_self_select on public.event_managers
  for select to authenticated
  using (user_id = (select auth.uid()));

create table if not exists public.event_manager_invites (
  id          uuid        primary key default gen_random_uuid(),
  event_id    uuid        not null references public.events(id) on delete cascade,
  email       text        not null check (char_length(email) between 3 and 254),
  token_hash  text        not null unique,
  invited_by  uuid        references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  accepted_by uuid        references public.profiles(id) on delete set null,
  revoked_at  timestamptz
);
-- One open invitation per event.
create unique index if not exists event_manager_invites_open on public.event_manager_invites (event_id)
  where accepted_at is null and revoked_at is null;
create index if not exists event_manager_invites_email on public.event_manager_invites (email)
  where accepted_at is null and revoked_at is null;

alter table public.event_manager_invites enable row level security;
-- Nobody reads it directly: the functions below are the only way in.
revoke all on table public.event_manager_invites from public, anon, authenticated;

-- ── 2. Helpers ───────────────────────────────────────────────────────────────
-- The events I manage, live only: mine, and the ones shared with me. Used by
-- the policies of everything that hangs off an event. A definer, so a policy
-- can use it without reading event_managers under its own RLS; it only ever
-- answers for the caller.
create or replace function public.my_event_ids()
returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  select e.id from public.events e
   where e.user_id = auth.uid() and e.deleted_at is null
  union all
  select e.id from public.event_managers m join public.events e on e.id = m.event_id
   where m.user_id = auth.uid() and e.deleted_at is null
$$;
revoke all on function public.my_event_ids() from public, anon;
grant execute on function public.my_event_ids() to authenticated;

create or replace function public.i_manage_event(p_event uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select auth.uid() is not null and exists (
    select 1 from public.events e
     where e.id = p_event and e.deleted_at is null
       and (e.user_id = auth.uid()
            or exists (select 1 from public.event_managers m where m.event_id = e.id and m.user_id = auth.uid())))
$$;
revoke all on function public.i_manage_event(uuid) from public, anon;
grant execute on function public.i_manage_event(uuid) to authenticated;

-- "d***@gmail.com": enough to recognise one's own address, not to read it.
create or replace function public.mask_email(p text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select case when p is null or position('@' in p) < 2 then null
              else left(p, 1) || '***' || substr(p, position('@' in p)) end
$$;
revoke all on function public.mask_email(text) from public, anon, authenticated;

-- ── 3. Policies ──────────────────────────────────────────────────────────────
-- The event itself: read and update, live rows only. Never insert (an event is
-- created by its owner) and never delete (only the owner bins it).
drop policy if exists "events: co-managers read" on public.events;
create policy "events: co-managers read" on public.events
  for select to authenticated
  using (deleted_at is null
         and id in (select m.event_id from public.event_managers m where m.user_id = (select auth.uid())));
drop policy if exists "events: co-managers update" on public.events;
create policy "events: co-managers update" on public.events
  for update to authenticated
  using (deleted_at is null
         and id in (select m.event_id from public.event_managers m where m.user_id = (select auth.uid())))
  with check (id in (select m.event_id from public.event_managers m where m.user_id = (select auth.uid())));

-- The owner stays the owner. A customer's write never moves an event to
-- another account (the admin's transfer, admin_transfer_event, is a definer
-- function: not `authenticated`). When an event DOES change hands, its second
-- manager and any open invitation go: the new owner did not choose them (and
-- a co-manager who receives the event is now its owner, not a second manager
-- of it). The new owner invites again if they want to.
create or replace function public.events_guard_owner()
returns trigger language plpgsql volatile set search_path = public, pg_temp as $$
begin
  if new.user_id is distinct from old.user_id then
    if current_user = 'authenticated' then
      raise exception 'an event''s owner cannot be changed here' using errcode = '42501';
    end if;
    delete from public.event_managers m where m.event_id = new.id;
    update public.event_manager_invites i set revoked_at = now()
     where i.event_id = new.id and i.accepted_at is null and i.revoked_at is null;
  end if;
  return new;
end $$;
revoke all on function public.events_guard_owner() from public, anon, authenticated;
drop trigger if exists trg_events_guard_owner on public.events;
create trigger trg_events_guard_owner
  before update of user_id on public.events
  for each row execute function public.events_guard_owner();

-- Everything that hangs off the event: "I manage it" instead of "I own it".
-- Roles narrowed to authenticated where they were public: for anon these were
-- always false (auth.uid() is null), and anon has no business in my_event_ids.
alter policy album_photos_owner_select on public.album_photos
  using (event_id in (select public.my_event_ids()));
alter policy album_photos_owner_update on public.album_photos
  using (event_id in (select public.my_event_ids()))
  with check (event_id in (select public.my_event_ids()));
alter policy album_photos_owner_delete on public.album_photos
  using (event_id in (select public.my_event_ids()));

alter policy cg_owner_all on public.collab_guests to authenticated
  using (event_id in (select public.my_event_ids()))
  with check (event_id in (select public.my_event_ids()));

alter policy gifts_owner_select on public.gifts to authenticated
  using (event_id in (select public.my_event_ids()));
alter policy gifts_owner_update on public.gifts
  using (event_id in (select public.my_event_ids()))
  with check (event_id in (select public.my_event_ids()));
alter policy gifts_owner_delete on public.gifts
  using (event_id in (select public.my_event_ids()));

alter policy guest_link_views_owner_select on public.guest_link_views
  using (event_id in (select public.my_event_ids()));

alter policy gs_owner_select on public.guest_submissions to authenticated
  using (event_id in (select public.my_event_ids()));
alter policy gs_owner_update on public.guest_submissions to authenticated
  using (event_id in (select public.my_event_ids()))
  with check (event_id in (select public.my_event_ids()));

alter policy rsvp_owner_select on public.rsvp_responses to authenticated
  using (event_id in (select public.my_event_ids()));
alter policy rsvp_owner_delete on public.rsvp_responses to authenticated
  using (event_id in (select public.my_event_ids()));

-- Versions: through the event as before (a binned event's stay hidden).
alter policy event_versions_owner_select on public.event_versions
  using (event_id in (select public.my_event_ids()));

-- The event's files. The folder is the event's id.
alter policy event_site_objects_select on storage.objects
  using (bucket_id = 'event-site' and (storage.foldername(name))[1] in (select id::text from public.my_event_ids() id));
alter policy event_site_objects_update on storage.objects
  using (bucket_id = 'event-site' and (storage.foldername(name))[1] in (select id::text from public.my_event_ids() id));
alter policy event_site_objects_delete on storage.objects
  using (bucket_id = 'event-site' and (storage.foldername(name))[1] in (select id::text from public.my_event_ids() id));
alter policy event_site_objects_insert on storage.objects
  with check (bucket_id = 'event-site'
              and (storage.foldername(name))[1] in (select id::text from public.my_event_ids() id)
              and public.site_folder_has_room((storage.foldername(name))[1]));
alter policy album_objects_select on storage.objects
  using (bucket_id = 'event-album' and (storage.foldername(name))[1] in (select id::text from public.my_event_ids() id));
alter policy album_objects_owner_delete on storage.objects
  using (bucket_id = 'event-album' and (storage.foldername(name))[1] in (select id::text from public.my_event_ids() id));
alter policy vendor_files_select on storage.objects
  using (bucket_id = 'vendor-files' and (storage.foldername(name))[1] in (select id::text from public.my_event_ids() id));
alter policy vendor_files_delete on storage.objects
  using (bucket_id = 'vendor-files' and (storage.foldername(name))[1] in (select id::text from public.my_event_ids() id));
alter policy vendor_files_insert on storage.objects
  with check (bucket_id = 'vendor-files'
              and array_length(storage.foldername(name), 1) = 2
              and (storage.foldername(name))[1] in (select id::text from public.my_event_ids() id)
              and public.vendor_folder_has_room((storage.foldername(name))[1]));

-- ── 4. Host functions that asked "do I own it" ───────────────────────────────
-- Same bodies as before; the ownership test is now "do I manage it".
create or replace function public.restore_event_version(p_version bigint)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not exists (select 1 from public.event_versions v
                  where v.id = p_version and public.i_manage_event(v.event_id)) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  return public.event_apply_version(p_version, 'owner');
end $$;
revoke all on function public.restore_event_version(bigint) from public, anon;
grant execute on function public.restore_event_version(bigint) to authenticated;

create or replace function public.event_features(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not (public.i_manage_event(p_event) or (
       public.is_admin() and exists (select 1 from public.events e where e.id = p_event))) then
    return null;
  end if;
  return coalesce((
    select jsonb_object_agg(c.key, coalesce(f.value, c.default_value))
      from public.flag_catalog c
      left join public.event_flags f on f.event_id = p_event and f.key = c.key), '{}'::jsonb);
end $$;
revoke all on function public.event_features(uuid) from public, anon;
grant execute on function public.event_features(uuid) to authenticated;

create or replace function public.claim_ai_event_call(call_kind text, for_event uuid, per_hour integer default 10)
returns integer language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  uid         uuid := auth.uid();
  cap         int;
  used_event  int;
  used_hour   int;
  used_global int;
  global_cap  int;
begin
  if uid is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  if call_kind is null or char_length(call_kind) = 0 or char_length(call_kind) > 64 then
    raise exception 'call kind required';
  end if;
  if for_event is null or not public.i_manage_event(for_event) then
    raise exception 'event not found' using errcode = 'P0002';
  end if;

  per_hour := greatest(1, least(coalesce(per_hour, 10), 100));

  -- Always the same order — user, event, global — so two claims cannot deadlock.
  perform pg_advisory_xact_lock(hashtextextended('ai:' || uid::text || ':' || call_kind, 0));
  perform pg_advisory_xact_lock(hashtextextended('ai:event:' || for_event::text || ':' || call_kind, 0));
  perform pg_advisory_xact_lock(hashtextextended('ai:global', 0));

  select ai_daily_global into global_cap from public.usage_caps();
  select count(*) into used_global from public.ai_usage
   where created_at > now() - interval '1 day';
  if used_global >= global_cap then
    raise exception 'global ai limit reached' using errcode = '53400',
      hint = 'שירות הזיהוי האוטומטי עמוס היום.';
  end if;

  select coalesce((select s.ai_per_event_cap from public.app_settings s
                    where s.id = '00000000-0000-0000-0000-000000000001'), 30)
       + coalesce((select b.extra from public.ai_event_bonus b where b.event_id = for_event), 0)
    into cap;
  -- Per EVENT, whoever of its two managers asks: the event's allowance is one.
  select count(*) into used_event from public.ai_usage
   where event_id = for_event and kind = call_kind;
  if used_event >= cap then
    raise exception 'event ai limit reached' using errcode = '53400';
  end if;

  select count(*) into used_hour from public.ai_usage
   where user_id = uid and kind = call_kind and created_at > now() - interval '1 hour';
  if used_hour >= per_hour then
    raise exception 'rate limit reached' using errcode = '53400';
  end if;

  insert into public.ai_usage (user_id, kind, event_id) values (uid, call_kind, for_event);
  return cap - used_event - 1;
end $$;
revoke all on function public.claim_ai_event_call(text, uuid, integer) from public, anon;
grant execute on function public.claim_ai_event_call(text, uuid, integer) to authenticated;

create or replace function public.mark_personal_link_viewed(token_type text, token_value text, guest_token text)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  r record;
begin
  select * into r from public.personal_link_guest(token_type, token_value, guest_token);
  if r.event_id is null then return; end if;
  -- A manager checking the link they are about to send is not the guest.
  if auth.uid() is not null and (auth.uid() = r.owner_id or public.i_manage_event(r.event_id)) then return; end if;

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
end $$;
revoke all on function public.mark_personal_link_viewed(text, text, text) from public;
grant execute on function public.mark_personal_link_viewed(text, text, text) to anon, authenticated;

-- The package of an event shared with me — its plan only, never the owner's
-- payment details (subscriptions' own policy is the owner's rows).
create or replace function public.shared_event_plans()
returns table (event_id uuid, plan text, status text, expires_at timestamptz, started_at timestamptz, is_manually_managed boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select s.event_id, s.plan, s.status, s.expires_at, s.started_at, s.is_manually_managed
    from public.subscriptions s
    join public.event_managers m on m.event_id = s.event_id and m.user_id = auth.uid()
    join public.events e on e.id = s.event_id and e.deleted_at is null and e.user_id = s.user_id
   where s.status in ('active', 'trialing')
   order by s.started_at desc
$$;
revoke all on function public.shared_event_plans() from public, anon;
grant execute on function public.shared_event_plans() to authenticated;

-- ── 5. Inviting, accepting, leaving ──────────────────────────────────────────
-- The caller's address, and whether they proved it.
create or replace function public.my_confirmed_email()
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select lower(btrim(u.email)) from auth.users u
   where u.id = auth.uid() and u.email_confirmed_at is not null and coalesce(btrim(u.email), '') <> ''
$$;
revoke all on function public.my_confirmed_email() from public, anon, authenticated;

create or replace function public.invite_event_manager(p_event uuid, p_email text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  uid   uuid := auth.uid();
  e     public.events%rowtype;
  mail  text := lower(btrim(coalesce(p_email, '')));
  tok   text;
  inv   public.event_manager_invites%rowtype;
  n     integer;
begin
  if uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into e from public.events where id = p_event and user_id = uid and deleted_at is null for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if char_length(mail) > 254 or mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invite_bad_email' using errcode = '22023';
  end if;
  if exists (select 1 from public.event_managers m where m.event_id = e.id) then
    raise exception 'manager_limit — an event has at most 2 managers' using errcode = '23505',
      hint = 'לאירוע כבר יש שני מנהלים.';
  end if;
  -- The owner's own address: they already manage it. (Their own address only —
  -- nothing here looks up anyone else's account.)
  if mail = (select lower(btrim(u.email)) from auth.users u where u.id = uid) then
    raise exception 'invite_self' using errcode = '22023';
  end if;
  -- Ten a day per event: a typo is fixed by inviting again, a flood is not.
  select count(*) into n from public.event_manager_invites i
   where i.event_id = e.id and i.created_at > now() - interval '1 day';
  if n >= 10 then
    raise exception 'invite_rate — too many invitations today' using errcode = '53400';
  end if;

  update public.event_manager_invites i set revoked_at = now()
   where i.event_id = e.id and i.accepted_at is null and i.revoked_at is null;
  tok := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.event_manager_invites (event_id, email, token_hash, invited_by)
  values (e.id, mail, encode(sha256(convert_to(tok, 'UTF8')), 'hex'), uid)
  returning * into inv;
  return jsonb_build_object('invite_id', inv.id, 'email', inv.email, 'expires_at', inv.expires_at, 'token', tok);
end $$;
revoke all on function public.invite_event_manager(uuid, text) from public, anon;
grant execute on function public.invite_event_manager(uuid, text) to authenticated;

-- Who manages the event — for either of its managers.
create or replace function public.event_managers_of(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid();
  e   public.events%rowtype;
begin
  if uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into e from public.events where id = p_event and deleted_at is null;
  if not found or not public.i_manage_event(e.id) then raise exception 'not found' using errcode = 'P0002'; end if;
  return jsonb_build_object(
    'event_id', e.id,
    'i_am_owner', e.user_id = uid,
    'managers', (
      select coalesce(jsonb_agg(x.j order by x.ord), '[]'::jsonb) from (
        select 0 as ord, jsonb_build_object('role', 'owner', 'email', u.email, 'is_me', e.user_id = uid) as j
          from auth.users u where u.id = e.user_id
        union all
        select 1, jsonb_build_object('role', 'manager', 'email', u.email, 'is_me', m.user_id = uid, 'since', m.added_at)
          from public.event_managers m join auth.users u on u.id = m.user_id
         where m.event_id = e.id) x),
    -- The open invitation is the owner's business.
    'invite', case when e.user_id = uid then (
      select jsonb_build_object('id', i.id, 'email', i.email, 'created_at', i.created_at, 'expires_at', i.expires_at,
                                'expired', i.expires_at <= now())
        from public.event_manager_invites i
       where i.event_id = e.id and i.accepted_at is null and i.revoked_at is null) end);
end $$;
revoke all on function public.event_managers_of(uuid) from public, anon;
grant execute on function public.event_managers_of(uuid) to authenticated;

-- What an invitation link is about, for the person holding it, signed in.
create or replace function public.event_manager_invite_peek(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  i  public.event_manager_invites%rowtype;
  e  public.events%rowtype;
  me text := public.my_confirmed_email();
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_token is null or char_length(p_token) <> 64 then raise exception 'invite_not_found' using errcode = 'P0002'; end if;
  select * into i from public.event_manager_invites where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  if not found then raise exception 'invite_not_found' using errcode = 'P0002'; end if;
  select * into e from public.events where id = i.event_id and deleted_at is null;
  if not found then raise exception 'invite_not_found' using errcode = 'P0002'; end if;
  return jsonb_build_object(
    'event_name', e.name, 'event_type', e.type, 'event_date', e.date,
    'owner_email', (select public.mask_email(u.email) from auth.users u where u.id = e.user_id),
    'email_hint', public.mask_email(i.email),
    'state', case when i.accepted_at is not null then 'used'
                  when i.revoked_at is not null then 'revoked'
                  when i.expires_at <= now() then 'expired' else 'open' end,
    'email_matches', me is not null and me = i.email,
    'email_confirmed', me is not null,
    'already_manager', public.i_manage_event(e.id));
end $$;
revoke all on function public.event_manager_invite_peek(text) from public, anon;
grant execute on function public.event_manager_invite_peek(text) to authenticated;

-- The open invitations to MY confirmed address — offered in the app after
-- signing in, so a link is not even needed.
create or replace function public.my_manager_invites()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', i.id, 'event_name', e.name, 'event_type', e.type, 'event_date', e.date,
           'owner_email', (select u.email from auth.users u where u.id = e.user_id),
           'expires_at', i.expires_at) order by i.created_at desc), '[]'::jsonb)
    from public.event_manager_invites i
    join public.events e on e.id = i.event_id and e.deleted_at is null
   where auth.uid() is not null
     and i.email = public.my_confirmed_email()
     and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
     and e.user_id <> auth.uid()
     and not exists (select 1 from public.event_managers m where m.event_id = e.id)
$$;
revoke all on function public.my_manager_invites() from public, anon;
grant execute on function public.my_manager_invites() to authenticated;

-- Accept — by the link's token, or by the invitation's id from the app. Either
-- way the signed-in account's confirmed address must be the invited one.
create or replace function public.accept_event_manager_invite(p_token text default null, p_invite uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid();
  me  text := public.my_confirmed_email();
  i   public.event_manager_invites%rowtype;
  e   public.events%rowtype;
  n   integer;
begin
  if uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_token is not null then
    select * into i from public.event_manager_invites
     where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') for update;
  elsif p_invite is not null then
    select * into i from public.event_manager_invites where id = p_invite for update;
  end if;
  if not found or i.id is null then raise exception 'invite_not_found' using errcode = 'P0002'; end if;
  -- By id, only the invited address may even learn that it exists.
  if p_token is null and (me is null or me <> i.email) then raise exception 'invite_not_found' using errcode = 'P0002'; end if;

  select * into e from public.events where id = i.event_id and deleted_at is null for update;
  if not found then raise exception 'invite_not_found' using errcode = 'P0002'; end if;
  -- Already in: the link opened twice, or on a second device.
  if e.user_id = uid or exists (select 1 from public.event_managers m where m.event_id = e.id and m.user_id = uid) then
    return jsonb_build_object('event_id', e.id, 'local_id', e.payload ->> 'localId', 'name', e.name, 'already', true);
  end if;
  if i.accepted_at is not null or i.revoked_at is not null then
    raise exception 'invite_used' using errcode = 'P0001';
  end if;
  if i.expires_at <= now() then raise exception 'invite_expired' using errcode = 'P0001'; end if;
  if me is null then raise exception 'invite_unconfirmed' using errcode = 'P0001'; end if;
  if me <> i.email then raise exception 'invite_email_mismatch' using errcode = 'P0001'; end if;
  if exists (select 1 from public.event_managers m where m.event_id = e.id) then
    raise exception 'manager_limit — an event has at most 2 managers' using errcode = '23505',
      hint = 'לאירוע כבר יש שני מנהלים.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('event_managers:' || uid::text, 0));
  select count(*) into n from public.event_managers m where m.user_id = uid;
  if n >= 20 then raise exception 'manager_cap — at most 20 shared events per account' using errcode = '53400'; end if;

  insert into public.event_managers (event_id, user_id, invited_by) values (e.id, uid, i.invited_by);
  update public.event_manager_invites set accepted_at = now(), accepted_by = uid where id = i.id;
  return jsonb_build_object('event_id', e.id, 'local_id', e.payload ->> 'localId', 'name', e.name, 'already', false);
end $$;
revoke all on function public.accept_event_manager_invite(text, uuid) from public, anon;
grant execute on function public.accept_event_manager_invite(text, uuid) to authenticated;

-- "לא תודה" — by the invited address only.
create or replace function public.decline_event_manager_invite(p_invite uuid)
returns boolean language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  me text := public.my_confirmed_email();
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  update public.event_manager_invites i set revoked_at = now()
   where i.id = p_invite and me is not null and i.email = me
     and i.accepted_at is null and i.revoked_at is null;
  if not found then raise exception 'invite_not_found' using errcode = 'P0002'; end if;
  return true;
end $$;
revoke all on function public.decline_event_manager_invite(uuid) from public, anon;
grant execute on function public.decline_event_manager_invite(uuid) to authenticated;

-- The owner: remove the second manager, and cancel an open invitation.
create or replace function public.remove_event_manager(p_event uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  nm integer;
  ni integer;
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not exists (select 1 from public.events e where e.id = p_event and e.user_id = auth.uid() and e.deleted_at is null) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  delete from public.event_managers m where m.event_id = p_event;
  get diagnostics nm = row_count;
  update public.event_manager_invites i set revoked_at = now()
   where i.event_id = p_event and i.accepted_at is null and i.revoked_at is null;
  get diagnostics ni = row_count;
  return jsonb_build_object('removed', nm, 'invites_cancelled', ni);
end $$;
revoke all on function public.remove_event_manager(uuid) from public, anon;
grant execute on function public.remove_event_manager(uuid) to authenticated;

-- The co-manager: leave. The event stays with its owner, untouched.
create or replace function public.leave_managed_event(p_event uuid)
returns boolean language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  delete from public.event_managers m where m.event_id = p_event and m.user_id = auth.uid();
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  return true;
end $$;
revoke all on function public.leave_managed_event(uuid) from public, anon;
grant execute on function public.leave_managed_event(uuid) to authenticated;

-- ── 6. The admin panel ───────────────────────────────────────────────────────
create or replace function public.admin_event_managers(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  e public.events%rowtype;
begin
  perform public.admin_assert('read');
  select * into e from public.events where id = p_event;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  return jsonb_build_object(
    'event_id', e.id,
    'owner', (select jsonb_build_object('user_id', u.id, 'email', u.email) from auth.users u where u.id = e.user_id),
    'managers', coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'email', u.email, 'since', m.added_at))
                            from public.event_managers m left join auth.users u on u.id = m.user_id
                           where m.event_id = e.id), '[]'::jsonb),
    'invite', (select jsonb_build_object('email', i.email, 'created_at', i.created_at, 'expires_at', i.expires_at)
                 from public.event_manager_invites i
                where i.event_id = e.id and i.accepted_at is null and i.revoked_at is null));
end $$;
revoke all on function public.admin_event_managers(uuid) from public, anon;
grant execute on function public.admin_event_managers(uuid) to authenticated;

create or replace function public.admin_remove_event_manager(p_event uuid, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  before_ jsonb;
  nm      integer;
  ni      integer;
  v_audit bigint;
begin
  perform public.admin_assert('write');
  if not exists (select 1 from public.events e where e.id = p_event) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  select jsonb_build_object('managers', coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'email', u.email)), '[]'::jsonb))
    into before_
    from public.event_managers m left join auth.users u on u.id = m.user_id where m.event_id = p_event;
  delete from public.event_managers m where m.event_id = p_event;
  get diagnostics nm = row_count;
  update public.event_manager_invites i set revoked_at = now()
   where i.event_id = p_event and i.accepted_at is null and i.revoked_at is null;
  get diagnostics ni = row_count;
  v_audit := public.admin_log('event.remove_manager', 'event', p_event::text, before_,
                              jsonb_build_object('removed', nm, 'invites_cancelled', ni), p_note);
  return jsonb_build_object('removed', nm, 'invites_cancelled', ni, 'audit_id', v_audit);
end $$;
revoke all on function public.admin_remove_event_manager(uuid, text) from public, anon;
grant execute on function public.admin_remove_event_manager(uuid, text) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261222100400_package_records.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20261222100400_package_records
-- WORKPLAN 195.8 (owner, 22.12): how many records a package was bought with,
-- and the admin changing that number for one event.
-- Depends on 20260524000000 (subscriptions), 20260928000000 (event_id on a
-- purchase), 20261213000100_admin_panel (admin_assert, admin_log,
-- event_entitlement_plan, is_admin).
--
-- 💬 "דני דין קנה את חבילת ה-300 רשומות… אני צריך להגדיל ל-400… האם אני יכול
--    להגדיל לו את הרשומות לאירוע שלו ספציפית?"
--
-- WHAT THIS IS
--   a. subscriptions.records — the number of records (rows of the guest list,
--      one phone each: src/data/pricingCurve.js recordsIn) the purchase was
--      bought for. NULL on every row written before this (there are none in
--      production on 22.12) and on an admin grant, which names no number.
--      THE ONE PLACE A PAYMENT WRITES IT: the payment webhook, in the same
--      insert that writes plan + event_id. The Stripe webhook is legacy and is
--      deliberately not changed; the Grow/Morning notifyUrl handler (WORKPLAN
--      41) sets it from the step the buyer chose, re-derived on the server.
--   b. event_record_overrides — the admin's number for ONE event, which wins
--      over the purchase. Admin-only: no policies, no grants; written only by
--      admin_set_event_records (admin_assert first, admin_log after).
--   c. event_records(event) — the owner of the event (or an admin) reads
--      { plan, purchased, override }; the browser turns that into the package's
--      record count with src/utils/packageRecords.js recordAllowance (the free
--      package's number lives there, beside the prices, not here).
--   d. admin_event_records(event) / admin_set_event_records(event, n, note).
--
-- WHAT THIS DOES NOT DO
--   Enforce anything. The gates are frozen (WORKPLAN 42, PLAN_GATES_ENFORCED
--   false); the number only drives the 90% / 95% notices. The server caps
--   (132) will read the same three values when they are built.
--
-- Safe to run more than once. Replayed twice by qa/packageRecordsSql.mjs.
-- =============================================================================

-- a. ──────────────────────────────────────────────────────────────────────────
alter table public.subscriptions
  add column if not exists records integer;
alter table public.subscriptions
  drop constraint if exists subscriptions_records_range;
alter table public.subscriptions
  add constraint subscriptions_records_range check (records is null or records between 1 and 100000);
comment on column public.subscriptions.records is
  'Records (guest-list rows) this purchase was bought for. Written by the payment webhook with plan + event_id (WORKPLAN 41/195.8); NULL = not recorded. An admin change for one event goes to event_record_overrides, never here.';

-- b. ──────────────────────────────────────────────────────────────────────────
create table if not exists public.event_record_overrides (
  event_id  uuid primary key references public.events (id) on delete cascade,
  records   integer not null check (records between 1 and 100000),
  note      text check (note is null or char_length(note) <= 500),
  set_by    uuid,
  set_at    timestamptz not null default now()
);
alter table public.event_record_overrides enable row level security;
revoke all on table public.event_record_overrides from public, anon, authenticated;

-- The purchase that gives the event its package, and its records. The same
-- choice as event_entitlement_plan (live row, the event's own or an admin comp
-- for the whole account, best plan first) — with the event's own row ahead of
-- an account-wide one, since only the event's row can name its size.
-- Internal: not granted.
create or replace function public.event_purchased_records(p_event uuid)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select s.records
    from public.events e
    join public.subscriptions s on s.user_id = e.user_id
   where e.id = p_event
     and s.status in ('active', 'trialing')
     and (s.expires_at is null or s.expires_at > now())
     and (s.event_id = e.id or (s.event_id is null and s.is_manually_managed is true))
     and s.plan in ('pro', 'enterprise')
   order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc,
            (s.event_id is not null) desc, s.created_at desc
   limit 1;
$$;
revoke all on function public.event_purchased_records(uuid) from public, anon, authenticated;

-- How many records the event's list holds, the rule of recordsIn(): one per
-- row, the declined left out. Internal: not granted.
create or replace function public.event_records_used(p_payload jsonb)
returns integer
language sql immutable set search_path = public, pg_temp
as $$
  select count(*)::int
    from jsonb_array_elements(case when jsonb_typeof(p_payload -> 'guests') = 'array'
                                   then p_payload -> 'guests' else '[]'::jsonb end) g
   where jsonb_typeof(g) = 'object'
     and coalesce(g ->> 'rsvp', '') <> 'declined';
$$;
revoke all on function public.event_records_used(jsonb) from public, anon, authenticated;

-- c. ──────────────────────────────────────────────────────────────────────────
-- The event's owner (or an admin) only; NULL for anyone else's event and for
-- an event that does not exist — the same answer, so it cannot probe ids.
create or replace function public.event_records(p_event uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if (select auth.uid()) is null or not exists (
       select 1 from public.events e
        where e.id = p_event and (e.user_id = (select auth.uid()) or public.is_admin())) then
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

-- d. ──────────────────────────────────────────────────────────────────────────
create or replace function public.admin_event_records(p_event uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  e public.events%rowtype;
begin
  perform public.admin_assert('read');
  select * into e from public.events where id = p_event;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'plan',      public.event_entitlement_plan(p_event),
    'purchased', public.event_purchased_records(p_event),
    'override',  (select o.records from public.event_record_overrides o where o.event_id = p_event),
    'note',      (select o.note    from public.event_record_overrides o where o.event_id = p_event),
    'set_at',    (select o.set_at  from public.event_record_overrides o where o.event_id = p_event),
    'used',      public.event_records_used(e.payload));
end;
$$;
revoke all on function public.admin_event_records(uuid) from public, anon;
grant execute on function public.admin_event_records(uuid) to authenticated;

-- p_records NULL removes the admin's number (back to what was bought).
create or replace function public.admin_set_event_records(p_event uuid, p_records integer, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_before jsonb;
  v_after  jsonb;
  v_note   text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
  v_audit  bigint;
begin
  perform public.admin_assert('write');
  if p_records is not null and (p_records < 1 or p_records > 100000) then
    raise exception 'מספר הרשומות צריך להיות בין 1 ל־100,000' using errcode = '22023';
  end if;
  if not exists (select 1 from public.events e where e.id = p_event) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('admin:records:' || p_event::text, 0));

  select jsonb_build_object('records', o.records, 'note', o.note) into v_before
    from public.event_record_overrides o where o.event_id = p_event;
  v_before := coalesce(v_before, jsonb_build_object('records', null, 'note', null));

  if p_records is null then
    delete from public.event_record_overrides where event_id = p_event;
    v_after := jsonb_build_object('records', null, 'note', null);
  else
    insert into public.event_record_overrides as o (event_id, records, note, set_by, set_at)
    values (p_event, p_records, v_note, (select auth.uid()), now())
    on conflict (event_id) do update
      set records = excluded.records, note = excluded.note, set_by = excluded.set_by, set_at = now();
    v_after := jsonb_build_object('records', p_records, 'note', v_note);
  end if;

  if (v_before -> 'records') is distinct from (v_after -> 'records') then
    v_audit := public.admin_log('records.set', 'event', p_event::text,
      v_before || jsonb_build_object('purchased', public.event_purchased_records(p_event)),
      v_after, p_note);
  end if;
  return jsonb_build_object(
    'override',  p_records,
    'purchased', public.event_purchased_records(p_event),
    'plan',      public.event_entitlement_plan(p_event),
    'audit_id',  v_audit);
end;
$$;
revoke all on function public.admin_set_event_records(uuid, integer, text) from public, anon;
grant execute on function public.admin_set_event_records(uuid, integer, text) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261222100410_event_comanager_records.sql
-- ═══════════════════════════════════════════════════════════════════════════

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

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261222100500_bin_admin_fixes.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- 195 review — fixes to the ADMIN functions that existed before 195 (the
-- functions 195.7a/b/c created were fixed in their own, not yet applied,
-- migrations). Each section names its review finding.
--
--   #4   the admin's counts and lists leave binned events out (and the
--        events list can show only them).
--   #13  events_enforce_caps measures the account ceiling over the event
--        OWNER's live events, so it holds for a co-manager's saves.
--   #11  admin_mark_feedback keeps each report's previous status; admin_undo
--        puts it back (an "in progress" report came back "open").
--
-- Every function keeps admin_assert first, admin_log for writes,
-- search_path = public, pg_temp, and its grants (revoke from public, anon;
-- grant to authenticated). Idempotent. Verified by qa/supportToolsSql.mjs,
-- qa/adminRpcSql.mjs and qa/eventHistorySql.mjs.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── #11 — the undo of "mark as handled" restores the status it had ──────────
create or replace function public.admin_mark_feedback(p_ids uuid[], p_seen boolean)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_ids    uuid[];
  v_audit  bigint;
  v_before jsonb;
begin
  perform public.admin_assert('write');
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 200 or p_seen is null then
    raise exception 'אפשר לסמן בין פנייה אחת ל־200 בבת אחת' using errcode = '22023';
  end if;
  -- Each row's status BEFORE, for the undo (195 review #11): seen is two
  -- states, status three — setting seen back turned "בטיפול" into "פתוח".
  select jsonb_object_agg(f.id::text, f.status) into v_before
    from public.feedback f where f.id = any (p_ids) and f.seen is distinct from p_seen;
  with u as (
    update public.feedback f set seen = p_seen
     where f.id = any (p_ids) and f.seen is distinct from p_seen
    returning f.id)
  select array_agg(id) into v_ids from u;

  if v_ids is not null then
    v_audit := public.admin_log('feedback.mark', 'feedback',
                 case when cardinality(v_ids) = 1 then v_ids[1]::text end,
                 jsonb_build_object('seen', not p_seen, 'status', coalesce(v_before, '{}'::jsonb)),
                 jsonb_build_object('seen', p_seen, 'count', cardinality(v_ids), 'ids', to_jsonb(v_ids)), null);
  end if;
  return jsonb_build_object('count', coalesce(cardinality(v_ids), 0), 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_mark_feedback(uuid[], boolean) from public, anon;
grant execute on function public.admin_mark_feedback(uuid[], boolean) to authenticated;

create or replace function public.admin_undo(p_audit_id bigint)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  a       public.admin_audit_log%rowtype;
  v_cur   jsonb;
  v_ids   uuid[];
  v_n     integer;
  v_audit bigint;
  k       text;
begin
  perform public.admin_assert('write');
  select * into a from public.admin_audit_log where id = p_audit_id for update;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if a.action not in ('ai_bonus.set', 'note.set', 'event_flag.set', 'caps.update', 'errors.mark', 'feedback.mark') then
    raise exception 'את הפעולה הזאת אי אפשר לבטל' using errcode = '22023';
  end if;
  if a.at < now() - interval '15 minutes' then
    return jsonb_build_object('conflict', true, 'reason', 'expired');
  end if;
  if exists (select 1 from public.admin_audit_log x
              where x.action = 'undo' and x.after ->> 'of' = a.id::text) then
    return jsonb_build_object('conflict', true, 'reason', 'already_undone');
  end if;

  if a.action = 'ai_bonus.set' then
    select jsonb_build_object('extra', b.extra, 'note', b.note) into v_cur
      from public.ai_event_bonus b where b.event_id = a.target_id::uuid for update;
    v_cur := coalesce(v_cur, jsonb_build_object('extra', 0, 'note', null));
    if (v_cur -> 'extra') is distinct from (a.after -> 'extra') then
      return jsonb_build_object('conflict', true, 'reason', 'changed');
    end if;
    if coalesce((a.before ->> 'extra')::int, 0) = 0 then
      delete from public.ai_event_bonus where event_id = a.target_id::uuid;
    else
      insert into public.ai_event_bonus (event_id, extra, note, created_at)
      values (a.target_id::uuid, (a.before ->> 'extra')::int, a.before ->> 'note', now())
      on conflict (event_id) do update set extra = excluded.extra, note = excluded.note, created_at = now();
    end if;

  elsif a.action = 'note.set' then
    select to_jsonb(n.body) into v_cur from public.admin_notes n
     where n.target_type = a.target_type and n.target_id = a.target_id::uuid for update;
    if coalesce(v_cur, 'null'::jsonb) is distinct from coalesce(a.after -> 'body', 'null'::jsonb) then
      return jsonb_build_object('conflict', true, 'reason', 'changed');
    end if;
    if a.before ->> 'body' is null then
      delete from public.admin_notes where target_type = a.target_type and target_id = a.target_id::uuid;
    else
      insert into public.admin_notes (target_type, target_id, body, updated_by, updated_at)
      values (a.target_type, a.target_id::uuid, a.before ->> 'body', auth.uid(), now())
      on conflict (target_type, target_id) do update
        set body = excluded.body, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
    end if;

  elsif a.action = 'event_flag.set' then
    select f.value into v_cur from public.event_flags f
     where f.event_id = a.target_id::uuid and f.key = a.after ->> 'key' for update;
    if coalesce(v_cur, 'null'::jsonb) is distinct from coalesce(a.after -> 'value', 'null'::jsonb) then
      return jsonb_build_object('conflict', true, 'reason', 'changed');
    end if;
    if coalesce(a.before -> 'value', 'null'::jsonb) = 'null'::jsonb then
      delete from public.event_flags where event_id = a.target_id::uuid and key = a.after ->> 'key';
    else
      insert into public.event_flags (event_id, key, value, set_by, set_at)
      values (a.target_id::uuid, a.after ->> 'key', a.before -> 'value', auth.uid(), now())
      on conflict (event_id, key) do update
        set value = excluded.value, set_by = excluded.set_by, set_at = excluded.set_at;
    end if;

  elsif a.action = 'caps.update' then
    select to_jsonb(s) into v_cur from public.app_settings s
     where s.id = '00000000-0000-0000-0000-000000000001' for update;
    for k in select jsonb_object_keys(a.after) loop
      if coalesce(v_cur -> k, 'null'::jsonb) is distinct from coalesce(a.after -> k, 'null'::jsonb) then
        return jsonb_build_object('conflict', true, 'reason', 'changed');
      end if;
    end loop;
    update public.app_settings set
      ai_daily_global_cap     = case when a.before ? 'ai_daily_global_cap' then (a.before ->> 'ai_daily_global_cap')::integer else ai_daily_global_cap end,
      ai_per_event_cap        = case when a.before ? 'ai_per_event_cap' then (a.before ->> 'ai_per_event_cap')::integer else ai_per_event_cap end,
      max_events_per_user     = case when a.before ? 'max_events_per_user' then (a.before ->> 'max_events_per_user')::integer else max_events_per_user end,
      max_event_payload_bytes = case when a.before ? 'max_event_payload_bytes' then (a.before ->> 'max_event_payload_bytes')::bigint else max_event_payload_bytes end,
      max_user_payload_bytes  = case when a.before ? 'max_user_payload_bytes' then (a.before ->> 'max_user_payload_bytes')::bigint else max_user_payload_bytes end,
      system_notes            = case when a.before ? 'system_notes' then a.before ->> 'system_notes' else system_notes end,
      updated_at              = now()
     where id = '00000000-0000-0000-0000-000000000001';

  elsif a.action in ('errors.mark', 'feedback.mark') then
    select array_agg(x::uuid) into v_ids from jsonb_array_elements_text(a.after -> 'ids') x;
    if a.action = 'errors.mark' then
      select count(*) into v_n from public.error_reports r
       where r.id = any (v_ids) and r.seen is distinct from (a.after ->> 'seen')::boolean;
    else
      select count(*) into v_n from public.feedback f
       where f.id = any (v_ids) and f.seen is distinct from (a.after ->> 'seen')::boolean;
    end if;
    if v_n > 0 then
      return jsonb_build_object('conflict', true, 'reason', 'changed');
    end if;
    if a.action = 'errors.mark' then
      update public.error_reports set seen = (a.before ->> 'seen')::boolean where id = any (v_ids);
    elsif jsonb_typeof(a.before -> 'status') = 'object' then
      -- 195 review #11: each report back to the status it HAD ("בטיפול"
      -- stayed "בטיפול"); seen follows through feedback_status_sync.
      update public.feedback f set status = a.before -> 'status' ->> f.id::text
       where f.id = any (v_ids) and a.before -> 'status' ? f.id::text;
    else
      update public.feedback set seen = (a.before ->> 'seen')::boolean where id = any (v_ids);
    end if;
  end if;

  v_audit := public.admin_log('undo', a.target_type, a.target_id, a.after,
               jsonb_build_object('of', a.id, 'action', a.action, 'restored', a.before), null);
  return jsonb_build_object('conflict', false, 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_undo(bigint) from public, anon;
grant execute on function public.admin_undo(bigint) to authenticated;

-- ── #4 — the admin's counts and lists leave the bin out ─────────────────────
-- A customer's DELETE is a soft delete since 195.7a, so every admin query
-- over public.events counted binned rows as live: the home screen's totals,
-- the events list and search, a customer's event count and "with / without
-- events", the grant-a-package choice, the ceilings screen and "near the
-- ceiling" (which the customer's own trigger measures over LIVE rows only).
-- Each now reads `deleted_at is null`. The events list says deleted_at on
-- every row and takes p_flag 'binned' ("בסל המחזור"); an exact id finds a
-- binned event too. A customer's binned events are in admin_deleted_events.
-- Co-managers (195.7c): every count here is of events the account OWNS
-- (events.user_id) — a shared event counts once, to its owner, as the
-- ceilings do.
--
-- The lists' first-page total ("select 1 … where <filters> limit 10001")
-- now carries deleted_at is null; with no other filter the planner reads it
-- as a Seq Scan under the Limit, which stops at 10,001 live rows — bounded
-- by the limit, not by the table (qa/adminRpcSql.mjs allows exactly that
-- shape). A partial index was tried and is not chosen reliably.

create or replace function public.admin_near_cap_users()
returns table (user_id uuid)
language sql stable security definer set search_path = public, pg_temp
as $$
  select e.user_id
    from public.events e
   cross join public.usage_caps() c
   where e.deleted_at is null
   group by e.user_id, c.max_events, c.max_user_bytes
  having count(*) >= ceil(c.max_events * 0.8)
      or sum(pg_column_size(e.payload)) >= c.max_user_bytes * 0.8;
$$;
revoke all on function public.admin_near_cap_users() from public, anon, authenticated;

create or replace function public.admin_overview()
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_today  date := (now() at time zone 'Asia/Jerusalem')::date;
  v_month  timestamptz := date_trunc('month', now() at time zone 'Asia/Jerusalem') at time zone 'Asia/Jerusalem';
  v_cap    integer;
  v_storage jsonb;
  v_purge  jsonb;
begin
  perform public.admin_assert('read');
  select c.ai_daily_global into v_cap from public.usage_caps() c;

  -- Storage and the nightly photo purge are read defensively: a missing grant
  -- or schema degrades to null, never to an error on the home screen.
  begin
    execute $q$select jsonb_build_object('objects', count(*),
                 'bytes', coalesce(sum(case when (o.metadata ->> 'size') ~ '^\d+$'
                                            then (o.metadata ->> 'size')::bigint end), 0))
                 from storage.objects o$q$ into v_storage;
  exception when others then v_storage := null;
  end;
  begin
    execute $q$select jsonb_build_object('last_run_at', d.start_time, 'last_status', d.status)
                 from cron.job_run_details d join cron.job j on j.jobid = d.jobid
                where j.jobname = 'purge-event-photos'
                order by d.start_time desc limit 1$q$ into v_purge;
  exception when others then v_purge := null;
  end;

  return jsonb_build_object(
    'users', jsonb_build_object(
      'total', (select count(*) from public.profiles),
      'week',  (select count(*) from public.profiles where created_at >= now() - interval '7 days'),
      'month', (select count(*) from public.profiles where created_at >= v_month)),
    'events', jsonb_build_object(
      'total',     (select count(*) from public.events where deleted_at is null),
      'week_new',  (select count(*) from public.events where deleted_at is null and created_at >= now() - interval '7 days'),
      'next30',    (select count(*) from public.events where deleted_at is null and public.safe_iso_date(date) between v_today and v_today + 30),
      'this_week', (select count(*) from public.events where deleted_at is null and public.safe_iso_date(date) between v_today and v_today + 7)),
    -- A live purchase by the entitlement rule (entitlement.js, 20260928000200):
    -- active or trialing, unexpired, AND attached — to an event, or account-wide
    -- as an admin comp. A paid row whose event was deleted grants nothing and is
    -- not counted; the purchases screen's header leaves it out too, and the two
    -- disagreed when it was counted here (review 13.12).
    'purchases', jsonb_build_object(
      'live',     (select count(*) from public.subscriptions s
                    where s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now())
                      and (s.event_id is not null or s.is_manually_managed)),
      'month',    (select count(*) from public.subscriptions s
                    where s.created_at >= v_month
                      and s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now())
                      and (s.event_id is not null or s.is_manually_managed)),
      'past_due', (select count(*) from public.subscriptions s
                    where s.payment_past_due
                      and s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now())
                      and (s.event_id is not null or s.is_manually_managed))),
    'queue', jsonb_build_object(
      'errors_unseen_groups', (select count(distinct public.admin_error_fp(r.kind, r.message, r.route))
                                 from public.error_reports r where r.seen = false),
      'feedback_unseen',      (select count(*) from public.feedback f where f.seen = false),
      -- The same rolling 24 hours claim_ai_event_call compares with the cap.
      'ai_today',             (select count(*) from public.ai_usage u where u.created_at > now() - interval '1 day'),
      'ai_cap',               v_cap,
      'ai_capped_events_7d',  (select count(*) from public.admin_ai_capped_events(7)),
      'near_cap_accounts',    (select count(*) from public.admin_near_cap_users())),
    'upcoming', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'date', x.date, 'days', x.sd - v_today) order by x.sd, x.id)
        from (select e.id, e.name, e.date, public.safe_iso_date(e.date) as sd
                from public.events e
               where public.safe_iso_date(e.date) >= v_today and e.deleted_at is null
               order by public.safe_iso_date(e.date), e.id
               limit 5) x), '[]'::jsonb),
    'recent_users', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'email', x.email, 'created_at', x.created_at,
                         'events', (select count(*) from public.events e where e.user_id = x.id and e.deleted_at is null))
                       order by x.created_at desc, x.id desc)
        from (select p.id, p.email, p.created_at from public.profiles p
               order by p.created_at desc, p.id desc limit 5) x), '[]'::jsonb),
    'storage', v_storage,
    'photo_purge', v_purge,
    'generated_at', now());
end;
$$;
revoke all on function public.admin_overview() from public, anon;
grant execute on function public.admin_overview() to authenticated;

create or replace function public.admin_list_users(
  p_q text default null, p_filter text default 'all', p_sort text default 'created',
  p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim   integer := public.admin_clamp(p_limit);
  v_pat   text := public.admin_like(p_q);
  v_id    uuid := public.admin_uuid(p_q);
  w       text[] := array['true'];
  v_where text;
  v_cur   text := 'true';
  v_rows  jsonb;
  v_last  jsonb;
  v_next  jsonb;
  v_total integer;
begin
  perform public.admin_assert('read');
  -- p_sort: 'created' only (the index is profiles(created_at desc, id desc)).

  if v_id is not null then
    w := w || format('p.id = %L::uuid', v_id);
  elsif v_pat is not null then
    w := w || format('(lower(p.email) like %1$L or lower(p.full_name) like %1$L)', v_pat);
  end if;

  w := w || case coalesce(p_filter, 'all')
    when 'week'        then $w$p.created_at >= now() - interval '7 days'$w$
    when 'with_events' then 'exists (select 1 from public.events e where e.user_id = p.id and e.deleted_at is null)'
    when 'no_events'   then 'not exists (select 1 from public.events e where e.user_id = p.id and e.deleted_at is null)'
    when 'paid'        then $w$exists (select 1 from public.subscriptions s
                                where s.user_id = p.id and s.status in ('active', 'trialing')
                                  and (s.expires_at is null or s.expires_at > now())
                                  and (s.event_id is not null or s.is_manually_managed is true)
                                  and s.plan in ('pro', 'enterprise'))$w$
    when 'admins'      then $w$p.role = 'admin'$w$
    when 'near_cap'    then 'p.id in (select n.user_id from public.admin_near_cap_users() n)'
    else 'true' end;
  v_where := array_to_string(w, ' and ');

  if p_cursor is not null then
    v_cur := format('(p.created_at, p.id) < (%L::timestamptz, %L::uuid)',
                    public.admin_cursor_ts(p_cursor), public.admin_cursor_id(p_cursor));
  end if;

  execute format($q$
    with page as (
      select p.id, p.created_at from public.profiles p
       where %1$s and %2$s
       order by p.created_at desc, p.id desc
       limit %3$s)
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', p.id, 'email', p.email, 'full_name', p.full_name, 'role', p.role,
             'created_at', p.created_at,
             'last_sign_in_at', u.last_sign_in_at,
             'email_confirmed_at', u.email_confirmed_at,
             'banned_until', u.banned_until,
             'event_count', (select count(*) from public.events e where e.user_id = p.id and e.deleted_at is null),
             'best_plan', public.account_best_plan(p.id))
           order by pg.created_at desc, pg.id desc), '[]'::jsonb)
      from page pg
      join public.profiles p on p.id = pg.id
      left join auth.users u on u.id = p.id
  $q$, v_where, v_cur, v_lim + 1) into v_rows;

  if jsonb_array_length(v_rows) > v_lim then
    v_last := v_rows -> (v_lim - 1);
    v_rows := v_rows - v_lim;
    v_next := jsonb_build_object('k', v_last -> 'created_at', 'id', v_last -> 'id');
  end if;

  if p_cursor is null then
    execute format('select count(*) from (select 1 from public.profiles p where %s limit 10001) t', v_where)
       into v_total;
  end if;

  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next,
    'total', least(v_total, 10000), 'total_capped', coalesce(v_total > 10000, false));
end;
$$;
revoke all on function public.admin_list_users(text, text, text, jsonb, integer) from public, anon;
grant execute on function public.admin_list_users(text, text, text, jsonb, integer) to authenticated;

create or replace function public.admin_user_detail(p_id uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Jerusalem')::date;
  v jsonb;
begin
  perform public.admin_assert('read');
  select jsonb_build_object(
           'id', p.id, 'email', p.email, 'full_name', p.full_name, 'role', p.role,
           'created_at', p.created_at,
           'last_sign_in_at', u.last_sign_in_at,
           'email_confirmed_at', u.email_confirmed_at,
           'banned_until', u.banned_until,
           'best_plan', public.account_best_plan(p.id))
    into v
    from public.profiles p left join auth.users u on u.id = p.id
   where p.id = p_id;
  if v is null then
    raise exception 'not found' using errcode = 'P0002';
  end if;

  return v || jsonb_build_object(
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date,
               'days', public.safe_iso_date(e.date) - v_today,
               'venue', e.venue, 'guest_count', e.guest_count, 'table_count', e.table_count,
               'seated_pct', e.seated_pct, 'updated_at', e.updated_at, 'created_at', e.created_at,
               'plan', public.event_entitlement_plan(e.id),
               'has_override', exists (select 1 from public.ai_event_bonus b where b.event_id = e.id)
                            or exists (select 1 from public.event_flags f where f.event_id = e.id))
             order by e.updated_at desc, e.id desc)
        from (select * from public.events x where x.user_id = p_id and x.deleted_at is null
               order by x.updated_at desc, x.id desc limit 200) e), '[]'::jsonb),
    'purchases', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id, 'event_id', s.event_id,
               'event_name', (select e.name from public.events e where e.id = s.event_id),
               'plan', s.plan, 'status', s.status,
               'is_manually_managed', s.is_manually_managed, 'payment_past_due', s.payment_past_due,
               'created_at', s.created_at, 'expires_at', s.expires_at,
               'live', s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now()))
             order by s.created_at desc, s.id desc)
        from (select * from public.subscriptions x where x.user_id = p_id
               order by x.created_at desc, x.id desc limit 100) s), '[]'::jsonb),
    'feedback', coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'message', left(f.message, 500),
               'route', f.route, 'created_at', f.created_at, 'seen', f.seen) order by f.created_at desc, f.id desc)
        from (select * from public.feedback x where x.user_id = p_id
               order by x.created_at desc, x.id desc limit 20) f), '[]'::jsonb),
    'errors', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind,
               'message', left(split_part(coalesce(r.message, ''), E'\n', 1), 200),
               'route', r.route, 'created_at', r.created_at, 'seen', r.seen,
               'fingerprint', public.admin_error_fp(r.kind, r.message, r.route)) order by r.created_at desc, r.id desc)
        from (select * from public.error_reports x where x.user_id = p_id
               order by x.created_at desc, x.id desc limit 20) r), '[]'::jsonb),
    'audit', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.id desc)
        from (select * from public.admin_audit_log x
               where (x.target_type = 'user' and x.target_id = p_id::text)
                  or (x.target_type = 'event' and x.target_id in
                        (select e.id::text from public.events e where e.user_id = p_id))
               order by x.id desc limit 20) a), '[]'::jsonb),
    'note', (select n.body from public.admin_notes n where n.target_type = 'user' and n.target_id = p_id));
end;
$$;
revoke all on function public.admin_user_detail(uuid) from public, anon;
grant execute on function public.admin_user_detail(uuid) to authenticated;

create or replace function public.admin_list_events(
  p_q text default null, p_when text default 'all', p_type text default null,
  p_flag text default null, p_owner uuid default null, p_sort text default 'updated',
  p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim   integer := public.admin_clamp(p_limit);
  v_today date := (now() at time zone 'Asia/Jerusalem')::date;
  v_pat   text := public.admin_like(p_q);
  v_id    uuid := public.admin_uuid(p_q);
  v_sort  text := case when p_sort in ('updated', 'date', 'created') then p_sort else 'updated' end;
  v_desc  boolean := false;
  w       text[] := array['true'];
  v_where text;
  v_cur   text := 'true';
  v_ord   text;
  v_k     date;
  v_b     integer;
  v_c0    text;
  v_c1    text;
  v_c2    text;
  v_page  text;
  v_cid   text;
  v_rows  jsonb;
  v_last  jsonb;
  v_next  jsonb;
  v_total integer;
begin
  perform public.admin_assert('read');

  if v_id is not null then
    w := w || format('(e.id = %1$L::uuid or e.user_id = %1$L::uuid)', v_id);
  elsif v_pat is not null then
    -- A union of three index-backed matches, not one OR across a join.
    w := w || format($w$e.id in (
        select x.id from public.events x where lower(x.name) like %1$L
        union select x.id from public.events x where lower(x.venue) like %1$L
        union select x.id from public.events x join public.profiles o on o.id = x.user_id
               where lower(o.email) like %1$L)$w$, v_pat);
  end if;

  w := w || case coalesce(p_when, 'all')
    when 'week'   then format('public.safe_iso_date(e.date) between %L::date and %L::date', v_today, v_today + 7)
    when '30d'    then format('public.safe_iso_date(e.date) between %L::date and %L::date', v_today, v_today + 30)
    when 'past'   then format('public.safe_iso_date(e.date) < %L::date', v_today)
    when 'nodate' then 'public.safe_iso_date(e.date) is null'
    else 'true' end;
  if p_type is not null and p_type <> '' then
    w := w || format('e.type = %L', p_type);
  end if;
  w := w || case coalesce(p_flag, '')
    when 'has_override' then '(exists (select 1 from public.ai_event_bonus b where b.event_id = e.id)
                               or exists (select 1 from public.event_flags f where f.event_id = e.id))'
    when 'ai_capped'    then 'e.id in (select c.event_id from public.admin_ai_capped_events(7) c)'
    else 'true' end;
  -- The bin (195 review #4): an event a customer deleted is not one of the
  -- system's events any more. Out of every list by default; "בסל המחזור"
  -- (p_flag 'binned') shows only those; an exact id finds it either way, and
  -- every row says deleted_at.
  if coalesce(p_flag, '') = 'binned' then
    w := w || 'e.deleted_at is not null'::text;
  elsif v_id is null then
    w := w || 'e.deleted_at is null'::text;
  end if;
  if p_owner is not null then
    w := w || format('e.user_id = %L::uuid', p_owner);
  end if;
  v_where := array_to_string(w, ' and ');

  -- Sort and keyset. `date` is upcoming first (spec §4.4); in the `past` view
  -- it runs most-recent first. In `all` it is three runs: upcoming ascending
  -- from today, then the past most-recent first, then undated. It used to be
  -- one ascending run, so the dashboard's "לכל האירועים" beside "אירועים
  -- קרובים" opened on events from years ago (review 13.12).
  -- Each run is its own index-backed slice of events (safe_iso_date(date), id)
  -- — one ORDER BY over a bucket expression read all 100,000 rows (Seq Scan,
  -- 1.7 s in qa/adminRpcSql.mjs scale). The cursor carries the run: {b, k, id};
  -- runs before it are skipped, runs after it start from their beginning.
  if v_sort = 'date' and coalesce(p_when, 'all') = 'all' then
    v_ord := format('case when %%1$ssd >= %1$L::date then 0 when %%1$ssd < %1$L::date then 1 else 2 end, '
                 || 'case when %%1$ssd >= %1$L::date then %%1$ssd end asc, '
                 || 'case when %%1$ssd < %1$L::date then %%1$ssd end desc, '
                 || 'case when %%1$ssd < %1$L::date then null else %%1$sid end asc, '
                 || 'case when %%1$ssd < %1$L::date then %%1$sid end desc', v_today);
    v_c0 := 'true'; v_c1 := 'true'; v_c2 := 'true';
    if p_cursor is not null then
      v_cid := public.admin_cursor_id(p_cursor);
      begin
        v_b := (p_cursor ->> 'b')::integer;
        v_k := (p_cursor ->> 'k')::date;
      exception when others then
        raise exception 'bad cursor' using errcode = '22023';
      end;
      if v_b is null or v_b not in (0, 1, 2) or (v_b < 2 and v_k is null) then
        raise exception 'bad cursor' using errcode = '22023';
      end if;
      if v_b = 0 then
        v_c0 := format('(public.safe_iso_date(e.date) > %1$L::date or (public.safe_iso_date(e.date) = %1$L::date and e.id > %2$L::uuid))', v_k, v_cid);
      elsif v_b = 1 then
        v_c0 := 'false';
        v_c1 := format('(public.safe_iso_date(e.date) < %1$L::date or (public.safe_iso_date(e.date) = %1$L::date and e.id < %2$L::uuid))', v_k, v_cid);
      else
        v_c0 := 'false'; v_c1 := 'false';
        v_c2 := format('e.id > %L::uuid', v_cid);
      end if;
    end if;
    v_page := format($p$
      select x.* from (
        (select e.id, e.updated_at, e.created_at, public.safe_iso_date(e.date) as sd from public.events e
          where %1$s and public.safe_iso_date(e.date) >= %2$L::date and %3$s
          order by public.safe_iso_date(e.date) asc, e.id asc limit %6$s)
        union all
        (select e.id, e.updated_at, e.created_at, public.safe_iso_date(e.date) as sd from public.events e
          where %1$s and public.safe_iso_date(e.date) < %2$L::date and %4$s
          order by public.safe_iso_date(e.date) desc, e.id desc limit %6$s)
        union all
        (select e.id, e.updated_at, e.created_at, public.safe_iso_date(e.date) as sd from public.events e
          where %1$s and public.safe_iso_date(e.date) is null and %5$s
          order by e.id asc limit %6$s)) x
      order by %7$s
      limit %6$s$p$, v_where, v_today, v_c0, v_c1, v_c2, v_lim + 1, format(v_ord, 'x.'));
  elsif v_sort = 'date' then
    v_desc := coalesce(p_when, 'all') = 'past';
    v_ord := case when v_desc then '%1$ssd desc nulls first, %1$sid desc'
                  else '%1$ssd asc nulls last, %1$sid asc' end;
    if p_cursor is not null then
      v_cid := public.admin_cursor_id(p_cursor);
      begin
        v_k := (p_cursor ->> 'k')::date;
      exception when others then
        raise exception 'bad cursor' using errcode = '22023';
      end;
      if v_desc then
        v_cur := format('(public.safe_iso_date(e.date) < %1$L::date or (public.safe_iso_date(e.date) = %1$L::date and e.id < %2$L::uuid))', v_k, v_cid);
      elsif v_k is null then
        v_cur := format('(public.safe_iso_date(e.date) is null and e.id > %L::uuid)', v_cid);
      else
        v_cur := format('(public.safe_iso_date(e.date) > %1$L::date or (public.safe_iso_date(e.date) = %1$L::date and e.id > %2$L::uuid) or public.safe_iso_date(e.date) is null)', v_k, v_cid);
      end if;
    end if;
  else
    v_ord := format('%%1$s%1$s desc, %%1$sid desc', v_sort || '_at');
    if p_cursor is not null then
      v_cur := format('(e.%1$s, e.id) < (%2$L::timestamptz, %3$L::uuid)', v_sort || '_at',
                      public.admin_cursor_ts(p_cursor), public.admin_cursor_id(p_cursor));
    end if;
  end if;

  if v_page is null then
    v_page := format('select e.id, e.updated_at, e.created_at, public.safe_iso_date(e.date) as sd
                        from public.events e where %s and %s order by %s limit %s',
                     v_where, v_cur, format(v_ord, ''), v_lim + 1);
  end if;

  execute format($q$
    with page as (%1$s)
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date,
             'days', pg.sd - %6$L::date,
             'venue', e.venue, 'owner_id', e.user_id, 'owner_email', o.email,
             'guest_count', e.guest_count, 'table_count', e.table_count, 'seated_pct', e.seated_pct,
             'rsvp_count', (select count(*) from public.rsvp_responses r where r.event_id = e.id),
             'plan', public.event_entitlement_plan(e.id),
             'has_override', exists (select 1 from public.ai_event_bonus b where b.event_id = e.id)
                          or exists (select 1 from public.event_flags f where f.event_id = e.id),
             'updated_at', e.updated_at, 'created_at', e.created_at, 'deleted_at', e.deleted_at)
           order by %5$s), '[]'::jsonb)
      from page pg
      join public.events e on e.id = pg.id
      left join public.profiles o on o.id = e.user_id
  $q$, v_page, null, null, null, format(v_ord, 'pg.'), v_today) into v_rows;

  if jsonb_array_length(v_rows) > v_lim then
    v_last := v_rows -> (v_lim - 1);
    v_rows := v_rows - v_lim;
    v_next := jsonb_build_object(
      'k', case v_sort when 'date' then to_jsonb(public.safe_iso_date(v_last ->> 'date'))
                       when 'created' then v_last -> 'created_at'
                       else v_last -> 'updated_at' end,
      'id', v_last -> 'id');
    if v_sort = 'date' and coalesce(p_when, 'all') = 'all' then
      v_next := v_next || jsonb_build_object('b',
        case when public.safe_iso_date(v_last ->> 'date') is null then 2
             when public.safe_iso_date(v_last ->> 'date') >= v_today then 0 else 1 end);
    end if;
  end if;

  if p_cursor is null then
    execute format('select count(*) from (select 1 from public.events e where %s limit 10001) t', v_where)
       into v_total;
  end if;

  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next,
    'total', least(v_total, 10000), 'total_capped', coalesce(v_total > 10000, false));
end;
$$;
revoke all on function public.admin_list_events(text, text, text, text, uuid, text, jsonb, integer) from public, anon;
grant execute on function public.admin_list_events(text, text, text, text, uuid, text, jsonb, integer) to authenticated;

create or replace function public.admin_search(p_q text)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_pat text := public.admin_like(p_q);
  v_id  uuid := public.admin_uuid(p_q);
begin
  perform public.admin_assert('read');
  if v_pat is null and v_id is null then
    return jsonb_build_object('users', '[]'::jsonb, 'events', '[]'::jsonb);
  end if;
  return jsonb_build_object(
    'users', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'email', x.email, 'full_name', x.full_name) order by x.created_at desc, x.id desc)
        from (select p.id, p.email, p.full_name, p.created_at from public.profiles p
               where (v_id is not null and p.id = v_id)
                  or (v_id is null and (lower(p.email) like v_pat or lower(p.full_name) like v_pat))
               order by p.created_at desc, p.id desc limit 5) x), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'date', x.date,
               'owner_email', (select p.email from public.profiles p where p.id = x.user_id),
               'deleted_at', x.deleted_at)
             order by x.updated_at desc, x.id desc)
        from (select e.id, e.name, e.date, e.user_id, e.updated_at, e.deleted_at from public.events e
               where (v_id is not null and e.id = v_id)
                  or (v_id is null and e.deleted_at is null and (lower(e.name) like v_pat or lower(e.venue) like v_pat))
               order by e.updated_at desc, e.id desc limit 5) x), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_search(text) from public, anon;
grant execute on function public.admin_search(text) to authenticated;

create or replace function public.admin_caps(p_probe jsonb default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  s public.app_settings%rowtype;
  v_impact jsonb := '{}'::jsonb;
  v_n bigint;
begin
  perform public.admin_assert('read');
  select * into s from public.app_settings where id = '00000000-0000-0000-0000-000000000001';

  if p_probe is not null and jsonb_typeof(p_probe) = 'object' then
    if jsonb_typeof(p_probe -> 'ai_per_event_cap') = 'number' then
      select count(distinct u.event_id) into v_n from (
        select u.event_id from public.ai_usage u where u.event_id is not null
         group by u.event_id, u.kind having count(*) >= (p_probe ->> 'ai_per_event_cap')::numeric) u;
      v_impact := v_impact || jsonb_build_object('ai_per_event_cap', v_n);
    end if;
    if jsonb_typeof(p_probe -> 'max_events_per_user') = 'number' then
      select count(*) into v_n from (
        select e.user_id from public.events e where e.deleted_at is null group by e.user_id
        having count(*) >= (p_probe ->> 'max_events_per_user')::numeric) x;
      v_impact := v_impact || jsonb_build_object('max_events_per_user', v_n);
    end if;
    if jsonb_typeof(p_probe -> 'max_event_payload_bytes') = 'number' then
      select count(*) into v_n from public.events e
       where e.deleted_at is null and pg_column_size(e.payload) > (p_probe ->> 'max_event_payload_bytes')::numeric / 4
         and octet_length(e.payload::text) > (p_probe ->> 'max_event_payload_bytes')::numeric;
      v_impact := v_impact || jsonb_build_object('max_event_payload_bytes', v_n);
    end if;
    if jsonb_typeof(p_probe -> 'max_user_payload_bytes') = 'number' then
      select count(*) into v_n from (
        select e.user_id from public.events e where e.deleted_at is null group by e.user_id
        having sum(pg_column_size(e.payload)) > (p_probe ->> 'max_user_payload_bytes')::numeric) x;
      v_impact := v_impact || jsonb_build_object('max_user_payload_bytes', v_n);
    end if;
    if jsonb_typeof(p_probe -> 'ai_daily_global_cap') = 'number' then
      v_impact := v_impact || jsonb_build_object('ai_daily_global_cap',
        case when (select count(*) from public.ai_usage u where u.created_at > now() - interval '1 day')
                  >= (p_probe ->> 'ai_daily_global_cap')::numeric then 1 else 0 end);
    end if;
  end if;

  return jsonb_build_object(
    'values', jsonb_build_object(
      'ai_daily_global_cap', s.ai_daily_global_cap,
      'ai_per_event_cap', s.ai_per_event_cap,
      'max_events_per_user', s.max_events_per_user,
      'max_event_payload_bytes', s.max_event_payload_bytes,
      'max_user_payload_bytes', s.max_user_payload_bytes,
      'system_notes', s.system_notes),
    'usage', jsonb_build_object(
      'ai_today', (select count(*) from public.ai_usage u where u.created_at > now() - interval '1 day'),
      'max_event_ai', coalesce((select max(n) from (select count(*) as n from public.ai_usage u
                                  where u.event_id is not null group by u.event_id, u.kind) k), 0),
      'max_events_one_user', coalesce((select max(n) from (select count(*) as n from public.events e
                                         where e.deleted_at is null group by e.user_id) k), 0),
      -- The cap measures the payload as TEXT. Sizing every row as text would
      -- unpack every payload, so the 50 largest by stored size are measured.
      'largest_event_bytes', coalesce((select max(octet_length(x.payload::text)) from (
                                select e.payload from public.events e where e.deleted_at is null
                                 order by pg_column_size(e.payload) desc limit 50) x), 0),
      'largest_user_bytes', coalesce((select max(n) from (select sum(pg_column_size(e.payload)) as n
                                        from public.events e where e.deleted_at is null group by e.user_id) k), 0)),
    'impact', case when p_probe is null then null else v_impact end,
    'updated_at', s.updated_at);
end;
$$;
revoke all on function public.admin_caps(jsonb) from public, anon;
grant execute on function public.admin_caps(jsonb) to authenticated;

-- ── #13 — the account ceiling holds for a co-manager's saves too ─────────────
-- events_enforce_caps is SECURITY INVOKER on purpose (current_user must be
-- the writer), so its sum of the account's stored bytes ran under the
-- WRITER's RLS. For the owner that is their live events — right. For the
-- second manager (195.7c) it is the shared event only: the owner's other
-- events counted as zero, and the owner's ceiling was never reached by
-- the partner's saves. The sum is now read by a definer helper, over the
-- OWNER's live events (exactly what the owner's RLS shows), and it answers
-- only for the caller's own account or the owner of an event the caller
-- co-manages (0 for anyone else) — it is not a way to read anyone's usage.
create or replace function public.event_owner_live_bytes(p_owner uuid, p_except uuid)
returns bigint language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  -- Anyone else gets 0: it tells them nothing, and the write it would have
  -- measured is refused by RLS anyway — with RLS's own error, as before
  -- (qa/migrationC.mjs: "insert for another user" byte-identical).
  if auth.uid() is null or (p_owner is distinct from auth.uid() and not exists (
       select 1 from public.events e join public.event_managers m on m.event_id = e.id
        where e.id = p_except and e.user_id = p_owner and m.user_id = auth.uid())) then
    return 0;
  end if;
  return (select coalesce(sum(pg_column_size(e.payload)), 0) from public.events e
           where e.user_id = p_owner and e.deleted_at is null and e.id is distinct from p_except);
end $$;
revoke all on function public.event_owner_live_bytes(uuid, uuid) from public, anon;
grant execute on function public.event_owner_live_bytes(uuid, uuid) to authenticated;

-- The body of 20261004000000_abuse_caps with (c) through the helper; (a) and
-- (b) unchanged.
create or replace function public.events_enforce_caps()
returns trigger language plpgsql volatile set search_path = public, pg_temp as $$
declare
  c        record;
  n        integer;
  new_size bigint;
  old_size bigint;
  stored   bigint;
begin
  if current_user <> 'authenticated' then
    return new;
  end if;

  select * into c from public.usage_caps();

  -- (a) How many events. Serialised per account, or two creates at 499 both
  -- pass. Under READ COMMITTED the count below is a new statement, so after
  -- the lock it sees the other create's committed row.
  if tg_op = 'INSERT' or new.user_id is distinct from old.user_id then
    perform pg_advisory_xact_lock(hashtextextended('events:' || coalesce(new.user_id::text, ''), 0));
    select count(*) into n from public.events
     where user_id = new.user_id and id is distinct from new.id;
    if n >= c.max_events and not public.is_admin() then
      raise exception 'event_quota:count — at most % events per account', c.max_events
        using hint = format('הגעתם למספר האירועים המרבי בחשבון (%s).', c.max_events);
    end if;
  end if;

  -- (b) One event's size — the text the client sent, as the preflight measures.
  new_size := coalesce(octet_length(new.payload::text), 0);
  if new_size > c.max_payload_bytes then
    if tg_op = 'UPDATE' then old_size := coalesce(octet_length(old.payload::text), 0); end if;
    if (tg_op = 'INSERT' or new_size > old_size) and not public.is_admin() then
      raise exception 'event_quota:size — payload is % bytes, the ceiling is %', new_size, c.max_payload_bytes
        using hint = 'האירוע גדול מכדי להישמר בענן.';
    end if;
  end if;

  -- (c) The account's total, as stored on disk (pg_column_size reads the
  -- stored, compressed size without unpacking any row) — the OWNER's account
  -- (195 review #13): read under the writer's RLS, a co-manager saw only the
  -- shared event itself, so the owner's other events summed to nothing and
  -- the ceiling never held for the second manager's saves.
  stored := public.event_owner_live_bytes(new.user_id, new.id);
  if stored + new_size > c.max_user_bytes then
    if tg_op = 'UPDATE' and old_size is null then old_size := coalesce(octet_length(old.payload::text), 0); end if;
    if (tg_op = 'INSERT' or new_size > old_size) and not public.is_admin() then
      raise exception 'event_quota:total — the account holds % bytes, the ceiling is %', stored + new_size, c.max_user_bytes
        using hint = case when new.user_id = auth.uid() then 'נגמר מקום האחסון בענן בחשבון.'
                          else 'נגמר מקום האחסון בענן בחשבון של מי שיצר את האירוע.' end;
    end if;
  end if;

  return new;
end; $$;
revoke all on function public.events_enforce_caps() from public, anon, authenticated;

drop trigger if exists trg_events_enforce_caps on public.events;
create trigger trg_events_enforce_caps
  before insert or update on public.events
  for each row execute function public.events_enforce_caps();

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261230100100_paid_event_lock.sql
-- ═══════════════════════════════════════════════════════════════════════════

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

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261230100200_leads.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20261230100200_leads
-- WORKPLAN 195 — the owner's decisions 16c/16d (the support assistant) and 17
-- (leads), 30.12.
--
-- Depends on 20260524000002 (app_settings), 20261213000100_admin_panel
-- (admin_assert, admin_log, admin_clamp, admin_cursor_*),
-- 20261214100200_package_advisor (advisor_salt — the day's salt is shared),
-- 20261222100100_event_history (events.deleted_at),
-- 20261222100300_event_comanager (event_managers).
--
-- WHAT THIS IS
--   a. leads — "לידים", separate from "תקלות ופניות" (support for account
--      holders). Three sources:
--        form   — the /feedback form sent WITHOUT an account, with a way to
--                 reach the sender (before this it went to feedback);
--        bot    — the package-help chat on the home/pricing page, when the
--                 visitor asked us to call back and ticked the consent box;
--        signup — an account that signed up and did not finish: no event,
--                 an event with no guests, or no purchase, N days after
--                 signing up (app_settings.leads_stalled_days, default 3).
--      Status: new / in_progress / closed / irrelevant
--      ("חדש / בטיפול / נסגר / לא רלוונטי", owner 30.12), and do_not_contact
--      ("ביקש/ה לא לפנות", owner 30.12 — the owner does call signups and
--      the people who left details, Privacy §10): an account so marked, or
--      one whose address a lead so marked holds, is never made a "signup"
--      lead again. Moving the row back to another status lifts it.
--   b. submit_lead — the ONLY way in for anon (and the submit-lead edge
--      function, as service_role). Throttled per address (a salted hash, the
--      package chat's daily salt), and globally per day. A double tap returns
--      the existing row with fresh = false.
--      lead_mail_result — service role: what happened to the mail to plan@.
--   c. admin_list_leads / admin_set_lead_status — the panel's "לידים" screen.
--      The signup rows are materialised by leads_sync_stalled() at the top of
--      admin_list_leads (computed in SQL, owner: "נרשם ולא סיים"); where the
--      account stopped is computed live, so it moves on when the account does.
--   d. claim_support_turn — the support assistant's ceiling (16c/16d): per
--      account per Israel day (support_bot_user_daily_cap, 30) and for
--      everyone per day (support_bot_daily_global_cap, 300). Counts only —
--      nothing anyone wrote is stored. support_bot_daily keeps two numbers a
--      day.
--
-- PRIVACY. A lead holds what the person typed on purpose (a contact, the
-- message / the chat they asked us to see) and nothing else; signup rows hold
-- only the account id and are deleted with the account (on delete cascade).
-- The throttle keeps md5(salt ‖ address) for a day, salt thrown away daily.
--
-- GRANTS. Every function: revoke from public, anon (and authenticated where
-- the caller is the service role or nobody); explicit grants. anon gets
-- submit_lead only. The tables: RLS on, no policy, all revoked.
--
-- Safe to run more than once. Verified on PostgreSQL 16 by qa/leadsSql.mjs.
-- =============================================================================


-- ── settings ────────────────────────────────────────────────────────────────

alter table public.app_settings
  add column if not exists leads_stalled_days            integer not null default 3,
  add column if not exists lead_ip_hourly_cap            integer not null default 3,
  add column if not exists lead_ip_daily_cap             integer not null default 10,
  add column if not exists lead_daily_global_cap         integer not null default 100,
  add column if not exists support_bot_user_daily_cap    integer not null default 30,
  add column if not exists support_bot_daily_global_cap  integer not null default 300;


-- ── a. the table ────────────────────────────────────────────────────────────

create table if not exists public.leads (
  id         uuid        primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  source     text        not null check (source in ('form', 'bot', 'signup')),
  contact    text,
  message    text,
  context    jsonb       not null default '{}'::jsonb,
  consent    boolean     not null default false,
  user_id    uuid        references auth.users(id) on delete cascade,
  status     text        not null default 'new' check (status in ('new', 'in_progress', 'closed', 'irrelevant', 'do_not_contact')),
  status_at  timestamptz,
  mail       jsonb,
  -- form / bot: someone to call; signup: the account.
  constraint leads_shape check (
    (source = 'signup' and user_id is not null)
    or (source in ('form', 'bot') and user_id is null and contact is not null))
);
-- The fifth status on a table made before it (a second run): the check by name.
alter table public.leads drop constraint if exists leads_status_check;
alter table public.leads
  add constraint leads_status_check check (status in ('new', 'in_progress', 'closed', 'irrelevant', 'do_not_contact'));
create index if not exists leads_status_idx on public.leads (status, created_at desc);
create index if not exists leads_created_idx on public.leads (created_at desc);
create unique index if not exists leads_one_per_signup on public.leads (user_id) where source = 'signup';

alter table public.leads enable row level security;
revoke all on table public.leads from public, anon, authenticated;

create table if not exists public.lead_throttle (
  k          text        not null,
  created_at timestamptz not null default now()
);
create index if not exists lead_throttle_k on public.lead_throttle (k, created_at);
alter table public.lead_throttle enable row level security;
revoke all on table public.lead_throttle from public, anon, authenticated;

-- status_at follows status, whoever writes it.
create or replace function public.leads_status_stamp()
returns trigger
language plpgsql set search_path = public, pg_temp
as $$
begin
  if new.status is distinct from old.status then
    new.status_at := now();
  end if;
  return new;
end;
$$;
revoke all on function public.leads_status_stamp() from public, anon, authenticated;

drop trigger if exists trg_leads_status_stamp on public.leads;
create trigger trg_leads_status_stamp
  before update on public.leads
  for each row execute function public.leads_status_stamp();


-- ── b. the way in ───────────────────────────────────────────────────────────

-- p_ip is taken ONLY from the service role (the submit-lead edge function,
-- which reads it off the gateway); from anon it is ignored and the address
-- comes from PostgREST's request.headers, as guest_throttle does. A caller
-- who forges the header buys at most the global daily ceiling.
create or replace function public.submit_lead(
  p_source  text,
  p_contact text,
  p_message text default null,
  p_context jsonb default null,
  p_consent boolean default false,
  p_ip      text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  d        date := (now() at time zone 'Asia/Jerusalem')::date;
  v_source text := lower(btrim(coalesce(p_source, '')));
  v_contact text := nullif(left(btrim(coalesce(p_contact, '')), 200), '');
  v_message text := nullif(left(btrim(coalesce(p_message, '')), 4000), '');
  v_digits text;
  v_ctx    jsonb := '{}'::jsonb;
  v_role   text := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '');
  h        json;
  ip       text;
  salt     text;
  kip      text;
  cap_h    integer; cap_d integer; cap_g integer;
  l        public.leads%rowtype;
begin
  if v_source not in ('form', 'bot') then
    return jsonb_build_object('ok', false, 'reason', 'bad_source');
  end if;
  if v_contact is null then
    return jsonb_build_object('ok', false, 'reason', 'no_contact');
  end if;
  v_digits := regexp_replace(v_contact, '[^0-9]', '', 'g');
  -- An address or a phone — nothing else is a way to get back to someone.
  if not (v_contact ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_digits) between 9 and 15) then
    return jsonb_build_object('ok', false, 'reason', 'bad_contact');
  end if;
  -- The chat asks for a phone, and only with the box ticked (owner 30.12:
  -- "טלפון רק בהסכמה").
  if v_source = 'bot' and (not coalesce(p_consent, false) or length(v_digits) not between 9 and 15
                           or v_contact ~ '@') then
    return jsonb_build_object('ok', false, 'reason', 'no_consent');
  end if;
  if v_source = 'form' and v_message is null then
    return jsonb_build_object('ok', false, 'reason', 'empty');
  end if;

  -- What may ride along, each bounded; anything else is dropped.
  if jsonb_typeof(p_context) = 'object' then
    select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) into v_ctx
      from (
        select 'kind' as k, to_jsonb(left(p_context ->> 'kind', 20)) as v where p_context ? 'kind' and p_context ->> 'kind' in ('bug', 'idea', 'other')
        union all select 'route', to_jsonb(left(p_context ->> 'route', 200)) where p_context ? 'route'
        union all select 'type', to_jsonb(left(p_context ->> 'type', 40)) where p_context ? 'type'
        union all select 'records', to_jsonb(left(p_context ->> 'records', 10)) where p_context ? 'records'
        union all select 'transcript', to_jsonb(left(p_context ->> 'transcript', 6000)) where p_context ? 'transcript'
      ) x where v is not null and v <> '""'::jsonb;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('leads', 0));

  -- Double tap: the same contact and words inside 10 minutes.
  select * into l from public.leads x
   where x.source = v_source and x.contact = v_contact and x.message is not distinct from v_message
     and x.created_at > now() - interval '10 minutes'
   order by x.created_at desc limit 1;
  if found then
    return jsonb_build_object('ok', true, 'id', l.id, 'fresh', false);
  end if;

  select coalesce(s.lead_ip_hourly_cap, 3), coalesce(s.lead_ip_daily_cap, 10), coalesce(s.lead_daily_global_cap, 100)
    into cap_h, cap_d, cap_g
    from (select 1) one
    left join public.app_settings s on s.id = '00000000-0000-0000-0000-000000000001';

  if (select count(*) from public.leads x where x.source in ('form', 'bot')
        and x.created_at >= (d::timestamp at time zone 'Asia/Jerusalem')) >= cap_g then
    return jsonb_build_object('ok', false, 'reason', 'throttled');
  end if;

  if v_role = 'service_role' then
    ip := nullif(btrim(left(coalesce(p_ip, ''), 100)), '');
  else
    begin
      h := nullif(current_setting('request.headers', true), '')::json;
    exception when others then
      h := null;
    end;
    ip := nullif(btrim(left(coalesce(
            h ->> 'cf-connecting-ip',
            nullif(split_part(coalesce(h ->> 'x-forwarded-for', ''), ',', 1), ''),
            h ->> 'x-real-ip', ''), 100)), '');
  end if;
  if ip like '%:%' then
    begin
      ip := network(set_masklen(ip::inet, 64))::text;
    exception when others then
      null;
    end;
  end if;

  delete from public.lead_throttle where created_at < now() - interval '1 day';
  if ip is not null then
    insert into public.advisor_salt (day, salt) values (d, gen_random_uuid()::text)
      on conflict (day) do nothing;
    select a.salt into salt from public.advisor_salt a where a.day = d;
    kip := md5('lead:' || salt || ':' || ip);
    if (select count(*) from public.lead_throttle t where t.k = kip and t.created_at > now() - interval '1 hour') >= cap_h
       or (select count(*) from public.lead_throttle t where t.k = kip) >= cap_d then
      return jsonb_build_object('ok', false, 'reason', 'throttled');
    end if;
    insert into public.lead_throttle (k) values (kip);
  end if;

  insert into public.leads (source, contact, message, context, consent)
  values (v_source, v_contact, v_message, v_ctx, coalesce(p_consent, false))
  returning * into l;

  return jsonb_build_object('ok', true, 'id', l.id, 'fresh', true, 'source', l.source,
                            'contact', l.contact, 'message', l.message, 'context', l.context,
                            'created_at', l.created_at);
end;
$$;
revoke all on function public.submit_lead(text, text, text, jsonb, boolean, text) from public;
grant execute on function public.submit_lead(text, text, text, jsonb, boolean, text) to anon, authenticated, service_role;

-- What happened to the mail to plan@ — once, by the edge function, within an
-- hour. sent | failed | skipped (no key).
create or replace function public.lead_mail_result(p_id uuid, p_mail text, p_reason text default null)
returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
begin
  if p_mail is null or p_mail not in ('sent', 'failed', 'skipped') then
    raise exception 'bad mail result' using errcode = '22023';
  end if;
  update public.leads
     set mail = jsonb_build_object('plan', p_mail, 'reason', nullif(left(btrim(coalesce(p_reason, '')), 60), ''), 'at', now())
   where id = p_id and mail is null and source in ('form', 'bot') and created_at > now() - interval '1 hour';
  return found;
end;
$$;
revoke all on function public.lead_mail_result(uuid, text, text) from public, anon, authenticated;
grant execute on function public.lead_mail_result(uuid, text, text) to service_role;


-- ── c. the panel ────────────────────────────────────────────────────────────

-- Where an account stopped, now. 'done' — it bought, or works on an event it
-- was added to as the second manager.
create or replace function public.lead_signup_stage(p_user uuid)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select case
    when exists (select 1 from public.subscriptions s where s.user_id = p_user and s.plan <> 'free') then 'done'
    when exists (select 1 from public.event_managers m where m.user_id = p_user) then 'done'
    when not exists (select 1 from public.events e where e.user_id = p_user and e.deleted_at is null) then 'no_event'
    when not exists (select 1 from public.events e where e.user_id = p_user and e.deleted_at is null and e.guest_count > 0) then 'no_guests'
    else 'no_purchase'
  end;
$$;
revoke all on function public.lead_signup_stage(uuid) from public, anon, authenticated;

-- The accounts that signed up N days ago or more (and at most 90 — an
-- account untouched for a quarter is not a lead any more) and have not
-- finished, as rows. Admins are not leads. A row, once made, stays (its
-- status is the admin's); its stage is computed when listed.
create or replace function public.leads_sync_stalled()
returns integer
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  n_days integer;
  v_n    integer;
begin
  select greatest(coalesce(s.leads_stalled_days, 3), 1) into n_days
    from (select 1) one
    left join public.app_settings s on s.id = '00000000-0000-0000-0000-000000000001';
  insert into public.leads (source, user_id, context)
  select 'signup', p.id, jsonb_build_object('days', n_days)
    from public.profiles p
   where p.role <> 'admin'
     and p.created_at <= now() - make_interval(days => n_days)
     and p.created_at > now() - interval '90 days'
     and public.lead_signup_stage(p.id) <> 'done'
     and not exists (select 1 from public.leads x where x.source = 'signup' and x.user_id = p.id)
     -- Asked not to be contacted through the form or the chat, with the
     -- address the account signed up with (do_not_contact). An account's own
     -- signup row so marked stays, and is never made again (the check above).
     and not exists (select 1 from public.leads x
                      where x.status = 'do_not_contact' and x.contact is not null
                        and lower(btrim(x.contact)) = lower(btrim(p.email)))
  on conflict do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.leads_sync_stalled() from public, anon, authenticated;

-- p_status: new | in_progress | closed | irrelevant | do_not_contact |
-- active (new + in_progress) | all. p_source: form | bot | signup | all. `summary` (counts
-- per status) comes with the first page.
create or replace function public.admin_list_leads(
  p_status text default 'active', p_source text default 'all',
  p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim   integer := public.admin_clamp(p_limit);
  v_st    text[];
  v_src   text[];
  v_k     timestamptz;
  v_kid   uuid;
  v_rows  jsonb;
  v_last  jsonb;
  v_next  jsonb;
  v_total integer;
  v_summary jsonb;
begin
  perform public.admin_assert('read');
  v_st := case coalesce(p_status, 'active')
            when 'active' then array['new', 'in_progress']
            when 'all' then array['new', 'in_progress', 'closed', 'irrelevant', 'do_not_contact']
            when 'new' then array['new']
            when 'in_progress' then array['in_progress']
            when 'closed' then array['closed']
            when 'irrelevant' then array['irrelevant']
            when 'do_not_contact' then array['do_not_contact']
          end;
  v_src := case coalesce(p_source, 'all')
             when 'all' then array['form', 'bot', 'signup']
             when 'form' then array['form']
             when 'bot' then array['bot']
             when 'signup' then array['signup']
           end;
  if v_st is null or v_src is null then
    raise exception 'מצב לא מוכר' using errcode = '22023';
  end if;
  if p_cursor is not null then
    v_k := public.admin_cursor_ts(p_cursor);
    begin
      v_kid := public.admin_cursor_id(p_cursor)::uuid;
    exception when invalid_text_representation then
      raise exception 'bad cursor' using errcode = '22023';
    end;
  end if;

  -- Only on the first page: a later page must see the rows the first one did.
  if p_cursor is null then
    perform public.leads_sync_stalled();
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'created_at', x.created_at, 'source', x.source,
           'contact', x.contact, 'message', x.message, 'context', x.context,
           'consent', x.consent, 'status', x.status, 'status_at', x.status_at, 'mail', x.mail,
           'user_id', x.user_id, 'user_email', p.email, 'signed_up_at', p.created_at,
           'stage', case when x.source = 'signup' then public.lead_signup_stage(x.user_id) end)
         order by x.created_at desc, x.id desc), '[]'::jsonb)
    into v_rows
    from (select * from public.leads l
           where l.status = any (v_st) and l.source = any (v_src)
             and (p_cursor is null or (l.created_at, l.id) < (v_k, v_kid))
           order by l.created_at desc, l.id desc
           limit v_lim + 1) x
    left join public.profiles p on p.id = x.user_id;

  if jsonb_array_length(v_rows) > v_lim then
    v_last := v_rows -> (v_lim - 1);
    v_rows := v_rows - v_lim;
    v_next := jsonb_build_object('k', v_last -> 'created_at', 'id', v_last -> 'id');
  end if;
  if p_cursor is null then
    select count(*) into v_total from (select 1 from public.leads l
      where l.status = any (v_st) and l.source = any (v_src) limit 10001) t;
    select jsonb_build_object(
             'new', count(*) filter (where l.status = 'new'),
             'in_progress', count(*) filter (where l.status = 'in_progress'),
             'closed', count(*) filter (where l.status = 'closed'),
             'irrelevant', count(*) filter (where l.status = 'irrelevant'),
             'do_not_contact', count(*) filter (where l.status = 'do_not_contact'))
      into v_summary from public.leads l where l.source = any (v_src);
  end if;
  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next, 'summary', v_summary,
    'total', least(v_total, 10000), 'total_capped', coalesce(v_total > 10000, false));
end;
$$;
revoke all on function public.admin_list_leads(text, text, jsonb, integer) from public, anon;
grant execute on function public.admin_list_leads(text, text, jsonb, integer) to authenticated;

-- Up to 200 at a time; `before` keeps each row's previous status in the log.
create or replace function public.admin_set_lead_status(p_ids uuid[], p_status text, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_before jsonb;
  v_ids    uuid[];
  v_audit  bigint;
begin
  perform public.admin_assert('write');
  if p_status is null or p_status not in ('new', 'in_progress', 'closed', 'irrelevant', 'do_not_contact') then
    raise exception 'מצב לא מוכר' using errcode = '22023';
  end if;
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 200 then
    raise exception 'אפשר לעדכן בין ליד אחד ל־200 בבת אחת' using errcode = '22023';
  end if;
  select jsonb_object_agg(l.id::text, l.status), array_agg(l.id)
    into v_before, v_ids
    from public.leads l where l.id = any (p_ids) and l.status is distinct from p_status;
  if v_ids is null then
    return jsonb_build_object('count', 0, 'audit_id', null);
  end if;
  update public.leads set status = p_status where id = any (v_ids);
  v_audit := public.admin_log('lead.status', 'lead',
               case when cardinality(v_ids) = 1 then v_ids[1]::text end,
               jsonb_build_object('status', v_before),
               jsonb_build_object('status', p_status, 'count', cardinality(v_ids), 'ids', to_jsonb(v_ids)), p_note);
  return jsonb_build_object('count', cardinality(v_ids), 'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_set_lead_status(uuid[], text, text) from public, anon;
grant execute on function public.admin_set_lead_status(uuid[], text, text) to authenticated;


-- ── d. the support assistant's ceiling ──────────────────────────────────────

create table if not exists public.support_bot_turns (
  user_id    uuid        not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists support_bot_turns_user on public.support_bot_turns (user_id, created_at);
create table if not exists public.support_bot_daily (
  day      date    primary key,
  answered integer not null default 0,
  refused  integer not null default 0
);
alter table public.support_bot_turns enable row level security;
alter table public.support_bot_daily enable row level security;
revoke all on table public.support_bot_turns from public, anon, authenticated;
revoke all on table public.support_bot_daily from public, anon, authenticated;

-- Under the caller's own JWT (the support-bot edge function passes it
-- through): the account is auth.uid(), never an argument.
create or replace function public.claim_support_turn()
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_uid  uuid := auth.uid();
  d      date := (now() at time zone 'Asia/Jerusalem')::date;
  since  timestamptz := (d::timestamp at time zone 'Asia/Jerusalem');
  cap_u  integer;
  cap_g  integer;
  used   integer;
  why    text;
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('support_bot', 0));
  -- Two days of memory, no more.
  delete from public.support_bot_turns where created_at < now() - interval '2 days';

  select coalesce(s.support_bot_user_daily_cap, 30), coalesce(s.support_bot_daily_global_cap, 300)
    into cap_u, cap_g
    from (select 1) one
    left join public.app_settings s on s.id = '00000000-0000-0000-0000-000000000001';

  insert into public.support_bot_daily (day) values (d) on conflict (day) do nothing;
  select a.answered into used from public.support_bot_daily a where a.day = d;
  if used >= cap_g then
    why := 'global';
  elsif (select count(*) from public.support_bot_turns t where t.user_id = v_uid and t.created_at >= since) >= cap_u then
    why := 'user_day';
  end if;
  if why is not null then
    update public.support_bot_daily set refused = refused + 1 where day = d;
    return jsonb_build_object('ok', false, 'reason', why);
  end if;
  insert into public.support_bot_turns (user_id) values (v_uid);
  update public.support_bot_daily set answered = answered + 1 where day = d;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.claim_support_turn() from public, anon;
grant execute on function public.claim_support_turn() to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261230100300_comanager_simple.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────────
-- 195 follow-up (owner's decisions 19, 20, 21 of 29–30.12) — the second
-- manager, simpler. Builds on 20261222100300_event_comanager (live).
--
-- WHAT
--
--   1. claim_my_manager_invites() — no link, no invitation screen, no accept
--      click (decision 20: "השני נכנס רגיל עם המייל שלו (מאומת) והאירוע מופיע
--      אוטומטית"). The app calls it on every read of the account's events:
--      every open invitation to the caller's CONFIRMED address is taken, with
--      the same rules as accept_event_manager_invite — not revoked, not taken,
--      the event live and someone else's, at most 2 managers per event, at
--      most 20 shared events per account. An unconfirmed address takes
--      nothing. The 7-day expiry does NOT apply here: the owner adds an
--      address and the partner may open an account weeks later; the address
--      itself is the proof, and the owner cancels from the card at any time.
--      (A link already sent keeps its 7 days — accept_event_manager_invite is
--      unchanged.) It also answers which of the caller's events are shared
--      (`shared`), so the app opens a live channel for those only.
--   2. event_sync_pings — one row per SHARED event, written by a trigger when
--      the event's version moves: version, who saved (updated_by), when. In
--      the supabase_realtime publication; RLS = the events I manage. The app
--      listens to it for its shared events and re-reads the one row through
--      the usual merge. The events table itself is NOT published: its rows
--      are large (the whole payload) and every account's saves would pass
--      through the realtime decoder; the pings are small and exist only for
--      events with a second manager.
--   3. events_guard_owner — an event moved (admin_transfer_event) TO its
--      second manager: the roles swap — the new owner is the old co-manager,
--      the old owner becomes the second manager; both stay (decision 19).
--      Moved to anyone else: as before — the second manager goes. Open
--      invitations go either way.
--   4. admin_transfer_event — same body, and says whether the roles were
--      swapped (return value and admin_log), and whether the old owner could
--      stay on: the swap holds the 20-shared-events ceiling of every other
--      way in — an old owner already managing 20 others' events is not added
--      (old_owner_kept false, reason 'shared_cap'; review of 30.12 #6).
--   5. A new second manager pings: an event_managers insert writes the
--      event's ping (updated_by null — nobody "updated" anything), and the
--      owner's app already listens to it, since `shared` (1.) also lists the
--      owner's events with an invitation still open. So the owner's open app
--      hears the partner's first save without waiting for its next read.
--
-- Idempotent — safe to run more than once. Verified by qa/comanagerSimpleSql.mjs.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1. The address is the invitation ─────────────────────────────────────────
create or replace function public.claim_my_manager_invites()
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  uid     uuid := auth.uid();
  me      text := public.my_confirmed_email();
  i       record;
  n       integer;
  claimed jsonb := '[]'::jsonb;
  capped  integer := 0;
begin
  if uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if me is not null then
    -- Same lock order as accept_event_manager_invite: invitation, event, account.
    for i in
      select inv.id, inv.event_id, inv.invited_by
        from public.event_manager_invites inv
        join public.events e on e.id = inv.event_id and e.deleted_at is null
       where inv.email = me
         and inv.accepted_at is null and inv.revoked_at is null
         and e.user_id <> uid
       order by inv.created_at
         for update of inv skip locked
    loop
      perform 1 from public.events e where e.id = i.event_id and e.deleted_at is null for update;
      if not found then continue; end if;
      if exists (select 1 from public.event_managers m where m.event_id = i.event_id) then continue; end if;
      perform pg_advisory_xact_lock(hashtextextended('event_managers:' || uid::text, 0));
      select count(*) into n from public.event_managers m where m.user_id = uid;
      if n >= 20 then capped := capped + 1; continue; end if;
      insert into public.event_managers (event_id, user_id, invited_by) values (i.event_id, uid, i.invited_by);
      update public.event_manager_invites set accepted_at = now(), accepted_by = uid where id = i.id;
      claimed := claimed || jsonb_build_array(jsonb_build_object(
        'event_id', i.event_id, 'name', (select e.name from public.events e where e.id = i.event_id)));
    end loop;
  end if;
  return jsonb_build_object(
    'claimed', claimed,
    'capped', capped,
    -- My live events that have a second manager — or an invitation still
    -- open, so the app is listening before the partner arrives (review of
    -- 30.12 #6) — and the live events I co-manage.
    'shared', (select coalesce(jsonb_agg(x.id), '[]'::jsonb) from (
        select e.id from public.events e
         where e.user_id = uid and e.deleted_at is null
           and (exists (select 1 from public.event_managers m where m.event_id = e.id)
                or exists (select 1 from public.event_manager_invites inv
                            where inv.event_id = e.id and inv.accepted_at is null and inv.revoked_at is null))
        union
        select m.event_id from public.event_managers m
          join public.events e on e.id = m.event_id and e.deleted_at is null
         where m.user_id = uid) x));
end $$;
revoke all on function public.claim_my_manager_invites() from public, anon;
grant execute on function public.claim_my_manager_invites() to authenticated;

-- ── 2. Live sync of shared events ────────────────────────────────────────────
create table if not exists public.event_sync_pings (
  event_id   uuid        primary key references public.events(id) on delete cascade,
  version    integer     not null,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
alter table public.event_sync_pings enable row level security;
revoke all on table public.event_sync_pings from public, anon, authenticated;
grant select on table public.event_sync_pings to authenticated;
grant select on table public.event_sync_pings to service_role;
-- Realtime delivers a change only to a subscriber this policy lets read it.
drop policy if exists event_sync_pings_managers_select on public.event_sync_pings;
create policy event_sync_pings_managers_select on public.event_sync_pings
  for select to authenticated
  using (event_id in (select public.my_event_ids()));

-- A definer: the saver (owner or co-manager) has no write grant on the table.
-- updated_by is the saver only when the saver manages THIS event (its owner
-- or its second manager); an admin action, a restore by support or a service
-- write leaves it null — the app says nothing for a null, and neither manager
-- learns an admin's account id (review of 30.12 #4).
create or replace function public.events_sync_ping()
returns trigger language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_by uuid := auth.uid();
begin
  if new.deleted_at is null
     and exists (select 1 from public.event_managers m where m.event_id = new.id) then
    if v_by is not null and v_by is distinct from new.user_id
       and not exists (select 1 from public.event_managers m where m.event_id = new.id and m.user_id = v_by) then
      v_by := null;
    end if;
    insert into public.event_sync_pings as p (event_id, version, updated_by, updated_at)
    values (new.id, new.version, v_by, now())
    on conflict (event_id) do update
      set version = excluded.version, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  end if;
  return null;
end $$;
revoke all on function public.events_sync_ping() from public, anon, authenticated;
drop trigger if exists trg_events_sync_ping on public.events;
create trigger trg_events_sync_ping
  after update on public.events
  for each row when (new.version is distinct from old.version)
  execute function public.events_sync_ping();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'event_sync_pings') then
    alter publication supabase_realtime add table public.event_sync_pings;
  end if;
end $$;

-- ── 3. A move to the second manager swaps the roles ──────────────────────────
create or replace function public.events_guard_owner()
returns trigger language plpgsql volatile set search_path = public, pg_temp as $$
begin
  if new.user_id is distinct from old.user_id then
    if current_user = 'authenticated' then
      raise exception 'an event''s owner cannot be changed here' using errcode = '42501';
    end if;
    if old.user_id is not null
       and exists (select 1 from public.event_managers m where m.event_id = new.id and m.user_id = new.user_id) then
      -- To its second manager: they own it now, and the old owner stays on as
      -- its second manager (owner 29.12, decision 19) — within the ceiling
      -- every other way in holds: at most 20 events shared with one account.
      -- Over it the old owner is not added (admin_transfer_event says so).
      delete from public.event_managers m where m.event_id = new.id;
      perform pg_advisory_xact_lock(hashtextextended('event_managers:' || old.user_id::text, 0));
      if (select count(*) from public.event_managers m where m.user_id = old.user_id) < 20 then
        insert into public.event_managers (event_id, user_id, invited_by)
        values (new.id, old.user_id, new.user_id)
        on conflict do nothing;
      end if;
    else
      -- To anyone else: the new owner did not choose the second manager.
      delete from public.event_managers m where m.event_id = new.id;
    end if;
    update public.event_manager_invites i set revoked_at = now()
     where i.event_id = new.id and i.accepted_at is null and i.revoked_at is null;
  end if;
  return new;
end $$;
revoke all on function public.events_guard_owner() from public, anon, authenticated;
drop trigger if exists trg_events_guard_owner on public.events;
create trigger trg_events_guard_owner
  before update of user_id on public.events
  for each row execute function public.events_guard_owner();

-- ── 4. The admin's transfer says when it swapped ─────────────────────────────
create or replace function public.admin_transfer_event(p_event uuid, p_to_email text, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  e       public.events%rowtype;
  v_to    uuid;
  v_to_em text;
  v_from_em text;
  v_role  text;
  v_subs  uuid[];
  v_audit bigint;
  c        record;
  v_n      integer;
  v_stored bigint;
  v_swap   boolean;
  v_kept   boolean;
begin
  perform public.admin_assert('write');
  select * into e from public.events where id = p_event for update;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if e.deleted_at is not null then
    raise exception 'האירוע בסל המחזור של הלקוח — מחזירים אותו קודם, ואז מעבירים' using errcode = '22023';
  end if;
  select p.id, p.email, p.role into v_to, v_to_em, v_role
    from public.profiles p where lower(p.email) = lower(btrim(coalesce(p_to_email, '')))
   limit 1;
  if v_to is null then
    raise exception 'אין חשבון עם המייל הזה — הלקוח צריך להירשם קודם' using errcode = '22023';
  end if;
  if v_to = e.user_id then
    raise exception 'האירוע כבר בחשבון הזה' using errcode = '22023';
  end if;
  if v_role = 'admin' then
    raise exception 'לא מעבירים אירוע לחשבון מנהל' using errcode = '22023';
  end if;
  -- The recipient's ceilings (195 review #9). Live events only, as
  -- events_enforce_caps counts them.
  select * into c from public.usage_caps();
  perform pg_advisory_xact_lock(hashtextextended('events:' || v_to::text, 0));
  select count(*), coalesce(sum(pg_column_size(x.payload)), 0) into v_n, v_stored
    from public.events x where x.user_id = v_to and x.deleted_at is null;
  if v_n >= c.max_events then
    raise exception 'בחשבון של הנמען כבר יש % אירועים — המקסימום לחשבון. מפנים שם מקום קודם (מחיקה או העברה), ואז מעבירים', v_n
      using errcode = '22023';
  end if;
  if v_stored + coalesce(pg_column_size(e.payload), 0) > c.max_user_bytes then
    raise exception 'אין בחשבון של הנמען מספיק מקום אחסון לאירוע הזה — מפנים שם מקום קודם, ואז מעבירים'
      using errcode = '22023';
  end if;
  select p.email into v_from_em from public.profiles p where p.id = e.user_id;
  -- To the event's second manager: events_guard_owner swaps the roles.
  v_swap := exists (select 1 from public.event_managers m where m.event_id = p_event and m.user_id = v_to);

  select coalesce(array_agg(s.id order by s.created_at, s.id), '{}') into v_subs
    from public.subscriptions s where s.event_id = p_event;
  update public.subscriptions set user_id = v_to where id = any (v_subs);
  update public.events set user_id = v_to where id = p_event;
  -- Did the old owner stay on? Not when they already manage 20 others' events.
  v_kept := v_swap and exists (select 1 from public.event_managers m
                                where m.event_id = p_event and m.user_id = e.user_id);

  v_audit := public.admin_log('event.transfer', 'event', p_event::text,
               jsonb_build_object('user_id', e.user_id, 'email', v_from_em, 'event_name', e.name,
                                  'subscriptions', to_jsonb(v_subs)),
               jsonb_build_object('user_id', v_to, 'email', v_to_em, 'roles_swapped', v_swap,
                                  'old_owner_kept', v_kept,
                                  'old_owner_not_kept', case when v_swap and not v_kept then 'shared_cap' end), p_note);
  return jsonb_build_object('to_user', v_to, 'to_email', v_to_em,
                            'subscriptions_moved', cardinality(v_subs), 'roles_swapped', v_swap,
                            'old_owner_kept', v_kept,
                            'audit_id', v_audit);
end;
$$;
revoke all on function public.admin_transfer_event(uuid, text, text) from public, anon;
grant execute on function public.admin_transfer_event(uuid, text, text) to authenticated;

-- ── 5. A new second manager pings ───────────────────────────────────────────
-- Every way a row reaches event_managers (claim, the link, the swap, the
-- admin): the event's ping moves, with nobody named, so the owner's open app
-- (listening since the invitation, 1.) re-reads the event and its managers.
create or replace function public.event_managers_ping()
returns trigger language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  insert into public.event_sync_pings as p (event_id, version, updated_by, updated_at)
  select e.id, e.version, null, now() from public.events e
   where e.id = new.event_id and e.deleted_at is null
  on conflict (event_id) do update
    set version = excluded.version, updated_by = null, updated_at = excluded.updated_at;
  return null;
end $$;
revoke all on function public.event_managers_ping() from public, anon, authenticated;
drop trigger if exists trg_event_managers_ping on public.event_managers;
create trigger trg_event_managers_ping
  after insert on public.event_managers
  for each row execute function public.event_managers_ping();

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261230100400_records_block.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20261230100400_records_block
-- WORKPLAN 195, the owner's decisions 24 / 25 / 27 / 27b / 27c / 28 (29–30.12).
-- Depends on 20261222100400_package_records (event_records, the overrides,
-- event_purchased_records, event_records_used), 20261222100410 (event_records
-- for the second manager), 20261222100300_event_comanager (event_managers,
-- i_manage_event), 20260724000000_collab_live_table (collab_guests).
--
-- 💬 27:  "חסימה ב-100% — חלה על כל החבילות, כולל החינמית… לא חוסמים את
--         המשתמש — רק הוספת רשומה חדשה… נאכף גם בשרת."
-- 💬 27b: "לא מגיע נספר תמיד. רשומה שנמחקה לפני שנשלחה לה הודעה — לא נספרת;
--         אחרי הודעה — נשארת בספירה לתמיד."
-- 💬 28:  "ברכישה לשמור גם סכום ששולם ומספר קבלה."
--
-- This lifts the freeze (WORKPLAN 42) for the RECORDS cap only, by the
-- owner's decision of 30.12. Every other gate stays off.
--
-- WHAT THIS DOES
--   a. subscriptions.amount_paid (agorot) + receipt_number — written by the
--      payment webhook in the same insert as plan / event_id / records.
--   b. event_used_records — the "נוצלה" mark: a guest-list row the system sent
--      a message to. One row per (event, guest id); it outlives the guest.
--      Written ONLY by mark_records_used(), the single hook the future
--      automatic sender calls (service role). Today nothing calls it.
--   c. The count (src/data/pricingCurve.js recordsIn + packageRecords.js
--      recordsCount): every row of the list, the declined INCLUDED, plus the
--      rows that were sent a message and later deleted. A row deleted before
--      any message is simply gone.
--   d. The allowance, as src/utils/packageRecords.js recordAllowance: the
--      admin's number → what was bought → the free package (100); a paid
--      package that names no number (an admin grant) has no cap.
--   e. trg_events_records_cap — a save of the event that ADDS records past the
--      allowance is refused (event_quota:records, a Hebrew hint). A save that
--      does not grow the count always passes: edits, seating, RSVP answers,
--      deletes, and an event already over its number after a downgrade.
--      Admins exempt. The second manager is held to the owner's event.
--   f. trg_collab_guests_records_cap — the family table cannot take a NEW row
--      once the event's records (list + used-and-deleted + table rows not yet
--      in the list) reach the allowance. Rows already on the list pass.
--   g. event_records() also answers `paid` (agorot, the purchase's
--      amount_paid) and `used_ids`; admin_event_records' `used` is the new
--      count. Same keys otherwise.
--
-- Idempotent. Replayed twice by qa/recordsBlockSql.mjs.
-- =============================================================================

-- a. ──────────────────────────────────────────────────────────────────────────
alter table public.subscriptions add column if not exists amount_paid integer;
alter table public.subscriptions add column if not exists receipt_number text;
alter table public.subscriptions drop constraint if exists subscriptions_amount_paid_range;
alter table public.subscriptions
  add constraint subscriptions_amount_paid_range check (amount_paid is null or amount_paid between 0 and 100000000);
alter table public.subscriptions drop constraint if exists subscriptions_receipt_number_len;
alter table public.subscriptions
  add constraint subscriptions_receipt_number_len check (receipt_number is null or char_length(receipt_number) between 1 and 100);
comment on column public.subscriptions.amount_paid is
  'What the buyer paid for this purchase, in AGOROT (₪1 = 100). Written by the payment webhook (Grow/Morning, WORKPLAN 41) in the same insert as plan + event_id + records (195 decision 28). NULL = not recorded (admin grants, rows before 30.12). An upgrade is priced as the new step minus this.';
comment on column public.subscriptions.receipt_number is
  'The receipt / tax-invoice number the payment provider issued for this purchase. Written by the payment webhook with amount_paid (195 decision 28). NULL = not recorded.';

-- b. ──────────────────────────────────────────────────────────────────────────
create table if not exists public.event_used_records (
  event_id uuid not null references public.events (id) on delete cascade,
  guest_id text not null check (char_length(guest_id) between 1 and 200),
  used_at  timestamptz not null default now(),
  primary key (event_id, guest_id)
);
alter table public.event_used_records enable row level security;
revoke all on table public.event_used_records from public, anon, authenticated;
comment on table public.event_used_records is
  'A guest-list row the system sent a message to ("נוצלה", 195 decision 27b). It keeps counting toward the package after the row is deleted. Written only by mark_records_used().';

-- c. ──────────────────────────────────────────────────────────────────────────
-- The free package's records — MUST equal src/utils/packageRecords.js
-- FREE_RECORDS (pinned by src/utils/recordsBlockSql.test.js).
create or replace function public.free_package_records()
returns integer language sql immutable set search_path = public, pg_temp
as $$ select 100 $$;
revoke all on function public.free_package_records() from public, anon, authenticated;

-- The guest ids of a payload, as text.
create or replace function public.payload_guest_ids(p_payload jsonb)
returns setof text language sql immutable set search_path = public, pg_temp
as $$
  select g ->> 'id'
    from jsonb_array_elements(case when jsonb_typeof(p_payload -> 'guests') = 'array'
                                   then p_payload -> 'guests' else '[]'::jsonb end) g
   where jsonb_typeof(g) = 'object' and g ? 'id';
$$;
revoke all on function public.payload_guest_ids(jsonb) from public, anon, authenticated;

-- Every row of the list, the declined included (27b). Was: the declined left out.
create or replace function public.event_records_used(p_payload jsonb)
returns integer
language sql immutable set search_path = public, pg_temp
as $$
  select count(*)::int
    from jsonb_array_elements(case when jsonb_typeof(p_payload -> 'guests') = 'array'
                                   then p_payload -> 'guests' else '[]'::jsonb end) g
   where jsonb_typeof(g) = 'object';
$$;
revoke all on function public.event_records_used(jsonb) from public, anon, authenticated;

-- Rows sent a message and no longer on this list.
create or replace function public.event_used_deleted(p_event uuid, p_payload jsonb)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select count(*)::int from public.event_used_records u
   where u.event_id = p_event
     and u.guest_id not in (select x from public.payload_guest_ids(p_payload) x where x is not null);
$$;
revoke all on function public.event_used_deleted(uuid, jsonb) from public, anon, authenticated;

-- THE count: live rows + used-then-deleted rows.
create or replace function public.event_records_count(p_event uuid, p_payload jsonb)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$ select public.event_records_used(p_payload) + public.event_used_deleted(p_event, p_payload) $$;
revoke all on function public.event_records_count(uuid, jsonb) from public, anon, authenticated;

-- d. ──────────────────────────────────────────────────────────────────────────
-- The purchase's amount (agorot): the same row event_purchased_records reads.
create or replace function public.event_purchased_amount(p_event uuid)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select s.amount_paid
    from public.events e
    join public.subscriptions s on s.user_id = e.user_id
   where e.id = p_event
     and s.status in ('active', 'trialing')
     and (s.expires_at is null or s.expires_at > now())
     and (s.event_id = e.id or (s.event_id is null and s.is_manually_managed is true))
     and s.plan in ('pro', 'enterprise')
   order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc,
            (s.event_id is not null) desc, s.created_at desc
   limit 1;
$$;
revoke all on function public.event_purchased_amount(uuid) from public, anon, authenticated;

-- The allowance of event p_event owned by p_owner. Read by owner id, not by
-- joining events, so it also answers for an event being INSERTED (no row yet:
-- only an account-wide comp can apply, and an override cannot exist).
-- NULL = no cap (a paid package that names no number).
create or replace function public.event_record_allowance(p_event uuid, p_owner uuid)
returns integer
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_override integer;
  v_plan     text;
  v_records  integer;
begin
  select o.records into v_override from public.event_record_overrides o where o.event_id = p_event;
  if v_override is not null then return v_override; end if;
  select s.plan, s.records into v_plan, v_records
    from public.subscriptions s
   where s.user_id = p_owner
     and s.status in ('active', 'trialing')
     and (s.expires_at is null or s.expires_at > now())
     and (s.event_id = p_event or (s.event_id is null and s.is_manually_managed is true))
     and s.plan in ('pro', 'enterprise')
   order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc,
            (s.event_id is not null) desc, s.created_at desc
   limit 1;
  if found then return v_records; end if;
  return public.free_package_records();
end;
$$;
revoke all on function public.event_record_allowance(uuid, uuid) from public, anon, authenticated;

-- b'. THE HOOK. The automatic sender (not built) calls this, with the service
-- role, for the rows it sent a message to — before or right after sending.
-- Only ids that are rows of the event's list now are marked; a row marked
-- twice keeps its first mark. Returns how many rows were newly marked.
create or replace function public.mark_records_used(p_event uuid, p_guest_ids text[])
returns integer
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_payload jsonb;
  n integer;
begin
  select e.payload into v_payload from public.events e where e.id = p_event;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  insert into public.event_used_records (event_id, guest_id)
  select p_event, x
    from (select distinct unnest(coalesce(p_guest_ids, '{}'::text[])) as x) ids
   where x is not null and char_length(x) between 1 and 200
     and x in (select y from public.payload_guest_ids(v_payload) y)
  on conflict (event_id, guest_id) do nothing;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.mark_records_used(uuid, text[]) from public, anon, authenticated;
grant execute on function public.mark_records_used(uuid, text[]) to service_role;

-- g. ──────────────────────────────────────────────────────────────────────────
-- 20261222100410's body (owner, admin, second manager), plus `paid` and
-- `used_ids`.
create or replace function public.event_records(p_event uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if (select auth.uid()) is null or not (
       exists (select 1 from public.events e
                where e.id = p_event and (e.user_id = (select auth.uid()) or public.is_admin()))
       or public.i_manage_event(p_event)) then
    return null;
  end if;
  return jsonb_build_object(
    'plan',      public.event_entitlement_plan(p_event),
    'purchased', public.event_purchased_records(p_event),
    'override',  (select o.records from public.event_record_overrides o where o.event_id = p_event),
    'paid',      public.event_purchased_amount(p_event),
    'used_ids',  coalesce((select jsonb_agg(u.guest_id order by u.guest_id)
                             from public.event_used_records u where u.event_id = p_event), '[]'::jsonb));
end;
$$;
revoke all on function public.event_records(uuid) from public, anon;
grant execute on function public.event_records(uuid) to authenticated;

-- 20261222100400's body; `used` is the count of 27b. Same keys.
create or replace function public.admin_event_records(p_event uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  e public.events%rowtype;
begin
  perform public.admin_assert('read');
  select * into e from public.events where id = p_event;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'plan',      public.event_entitlement_plan(p_event),
    'purchased', public.event_purchased_records(p_event),
    'override',  (select o.records from public.event_record_overrides o where o.event_id = p_event),
    'note',      (select o.note    from public.event_record_overrides o where o.event_id = p_event),
    'set_at',    (select o.set_at  from public.event_record_overrides o where o.event_id = p_event),
    'used',      public.event_records_count(p_event, e.payload));
end;
$$;
revoke all on function public.admin_event_records(uuid) from public, anon;
grant execute on function public.admin_event_records(uuid) to authenticated;

-- e. ──────────────────────────────────────────────────────────────────────────
-- Called by the INVOKER trigger below (current_user must stay the writer, as
-- in events_enforce_caps), so it is granted to authenticated. It answers only
-- for the caller's own account or an event the caller co-manages — NULL for
-- anyone else (RLS refuses their write anyway) and for admins (exempt).
-- Returns NULL when the write may go ahead, else { used, allowance }.
create or replace function public.event_records_refusal(p_event uuid, p_owner uuid, p_new jsonb, p_old jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_new   integer;
  v_old   integer;
  v_allow integer;
  v_row_owner uuid;
begin
  if (select auth.uid()) is null or public.is_admin() then return null; end if;
  select e.user_id into v_row_owner from public.events e where e.id = p_event;
  if found then
    if v_row_owner is distinct from p_owner then return null; end if;
    if p_owner is distinct from (select auth.uid()) and not exists (
         select 1 from public.event_managers m where m.event_id = p_event and m.user_id = (select auth.uid())) then
      return null;
    end if;
  elsif p_owner is distinct from (select auth.uid()) then
    return null;
  end if;
  v_new := public.event_records_count(p_event, p_new);
  if p_old is not null then
    v_old := public.event_records_count(p_event, p_old);
    if v_new <= v_old then return null; end if;   -- not adding: always passes
  end if;
  v_allow := public.event_record_allowance(p_event, p_owner);
  if v_allow is null or v_new <= v_allow then return null; end if;
  return jsonb_build_object('used', v_new, 'allowance', v_allow);
end;
$$;
revoke all on function public.event_records_refusal(uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.event_records_refusal(uuid, uuid, jsonb, jsonb) to authenticated;

create or replace function public.events_records_cap()
returns trigger language plpgsql volatile set search_path = public, pg_temp as $$
declare
  r jsonb;
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  -- The cheap way out first: the list did not change.
  if tg_op = 'UPDATE' and (new.payload -> 'guests') is not distinct from (old.payload -> 'guests') then
    return new;
  end if;
  r := public.event_records_refusal(new.id, new.user_id, new.payload,
                                    case when tg_op = 'UPDATE' then old.payload else null end);
  if r is not null then
    raise exception 'event_quota:records — the list holds % records, the package %', r ->> 'used', r ->> 'allowance'
      using hint = 'הגעתם למספר הרשומות בחבילה. כדי להוסיף עוד — מגדילים את החבילה.';
  end if;
  return new;
end; $$;
revoke all on function public.events_records_cap() from public, anon, authenticated;

drop trigger if exists trg_events_records_cap on public.events;
create trigger trg_events_records_cap
  before insert or update on public.events
  for each row execute function public.events_records_cap();

-- f. ──────────────────────────────────────────────────────────────────────────
-- Fires for every way a row reaches the family table (collab_upsert_by_token,
-- the owner's direct upsert). A BEFORE INSERT trigger fires for an ON CONFLICT
-- upsert of an existing row too, so an existing id passes first.
create or replace function public.collab_guests_records_cap()
returns trigger language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_owner   uuid;
  v_payload jsonb;
  v_allow   integer;
  v_used    integer;
begin
  if exists (select 1 from public.collab_guests c where c.id = new.id) then return new; end if;
  select e.user_id, e.payload into v_owner, v_payload from public.events e where e.id = new.event_id;
  if not found then return new; end if;   -- the FK answers
  -- A guest already on the list (the owner's app pushing its own row) is not new.
  if new.id::text in (select x from public.payload_guest_ids(v_payload) x where x is not null) then return new; end if;
  if public.is_admin() then return new; end if;
  v_allow := public.event_record_allowance(new.event_id, v_owner);
  if v_allow is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('collab:records:' || new.event_id::text, 0));
  v_used := public.event_records_count(new.event_id, v_payload)
          + (select count(*)::int from public.collab_guests c
              where c.event_id = new.event_id
                and c.id::text not in (select x from public.payload_guest_ids(v_payload) x where x is not null));
  if v_used >= v_allow then
    raise exception 'records full — the event holds % records, the package %', v_used, v_allow
      using hint = 'הרשימה הגיעה למספר הרשומות בחבילה של האירוע.';
  end if;
  return new;
end; $$;
revoke all on function public.collab_guests_records_cap() from public, anon, authenticated;

drop trigger if exists trg_collab_guests_records_cap on public.collab_guests;
create trigger trg_collab_guests_records_cap
  before insert on public.collab_guests
  for each row execute function public.collab_guests_records_cap();

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261230100500_followup_fixes.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20261230100500_followup_fixes
-- WORKPLAN 195 follow-up — the second review of the 30.12 tracks (findings
-- 1–3; 4 and 6 are fixed in place in 20261230100300, the paid half of 1 in
-- 20261230100100 — neither is in production yet).
-- Depends on 20261213000100_admin_panel, 20261222100100_event_history,
-- 20261222100200_support_tools, 20261222100400_package_records,
-- 20261222100500_bin_admin_fixes, 20261230100400_records_block.
--
-- 1. A package for ONE event never turns into a package for the whole account.
--    subscriptions.event_id is ON DELETE SET NULL (a purchase is an accounting
--    record and outlives its event), and "event_id null AND is_manually_managed"
--    was how every entitlement rule recognised an admin comp. So a package the
--    admin gave for one event (admin_grant_package with an event: manual,
--    event_id set) became an account-wide comp the night its event was purged
--    from the bin — every other event of the account went free → pro, 100 →
--    300 records. Measured on the code before this file (review scenario
--    purge.mjs).
--      a. subscriptions.scope 'event' | 'account' — what the row was granted
--         FOR, fixed at insert: 'account' only for a manual row with no event
--         (an admin comp), 'event' for everything else. Filled by a trigger
--         when the insert does not say; it cannot be changed afterwards, and a
--         check keeps 'account' to manual rows with no event. Backfilled: a
--         manual row with no event is 'account' unless the audit log shows it
--         was granted for an event.
--      b. subscriptions.event_deleted_at — when the row's event was deleted
--         for real (the FK set event_id null). The same trigger stamps it and
--         ENDS the row if it was still live (expires_at = now()), so it stops
--         granting at once, on every path a row loses its event: the bin's
--         purge, an account deletion, the service role. The row itself stays
--         — the record of the payment, for tax and refunds.
--      c. Every entitlement rule that read "event_id null and manual" reads
--         "event_id null and scope = 'account'" now: event_entitlement_plan,
--         account_best_plan, event_purchased_records, event_purchased_amount,
--         event_record_allowance, admin_list_purchases' "live". The client's
--         copy (src/utils/entitlement.js isAccountWide) the same.
--      d. admin_list_purchases and admin_user_detail answer scope and
--         event_deleted_at, so the panel says "האירוע נמחק" for such a row
--         and not "כל החשבון (ידני)".
--
-- 2. account_delete_begin (decision 13d: "מחיקת חשבון עם רכישה פעילה —
--    נשארת חסומה") blocked only provider purchases (is_manually_managed =
--    false) while event_paid_lock counts a package the admin gave for an event
--    as paid — until payments are live that is how a package is sold. Now any
--    live pro/enterprise row of the account with an event (manual or not), or
--    any live provider purchase, blocks it.
--
-- 3. restore_event_version (definer) wrote a version back past the records
--    cap (events_records_cap fires only for the `authenticated` role). Now
--    event_apply_version refuses, for the owner's path, a version whose
--    record count is above the event's allowance AND above what the list
--    holds now — the cap's own rule: a restore that does not grow the count
--    always passes. 'version_records' with a Hebrew hint the app shows. The
--    admin's restore stays exempt, as admins are from the cap.
--
-- Idempotent. Verified by qa/followupFixesSql.mjs (+ the 195 harnesses).
-- =============================================================================

-- ── 1a/1b. What a package was granted for, and when its event went ─────────────
alter table public.subscriptions add column if not exists scope text;
alter table public.subscriptions add column if not exists event_deleted_at timestamptz;

-- Backfill only rows that have no scope yet (a second run touches nothing).
update public.subscriptions s
   set scope = case
     when s.event_id is null and s.is_manually_managed
          and not exists (select 1 from public.admin_audit_log a
                           where a.action = 'package.grant'
                             and a.after ->> 'subscription_id' = s.id::text
                             and a.after ->> 'event_id' is not null)
       then 'account'
     else 'event' end
 where s.scope is null;
-- A manual row that lost its event before this file: it was a package for an
-- event, so it ends now, like the trigger below ends one from here on.
update public.subscriptions s
   set event_deleted_at = coalesce(s.event_deleted_at, now()),
       expires_at = now(), updated_at = now()
 where s.scope = 'event' and s.event_id is null and s.event_deleted_at is null
   and s.is_manually_managed
   and s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now());

alter table public.subscriptions alter column scope set not null;
alter table public.subscriptions drop constraint if exists subscriptions_scope_values;
alter table public.subscriptions
  add constraint subscriptions_scope_values check (scope in ('event', 'account'));
alter table public.subscriptions drop constraint if exists subscriptions_scope_account_shape;
alter table public.subscriptions
  add constraint subscriptions_scope_account_shape
  check (scope = 'event' or (event_id is null and is_manually_managed));
comment on column public.subscriptions.scope is
  'What the row was granted FOR, fixed at insert (195 follow-up): ''account'' = an admin comp for the whole account (manual, no event); ''event'' = a purchase or a package for one event. A row of scope ''event'' whose event was deleted grants nothing.';
comment on column public.subscriptions.event_deleted_at is
  'When the row''s event was deleted for real (event_id set null by the FK). The row is kept as the record of the payment; a live row is ended (expires_at) at that moment.';

create or replace function public.subscriptions_scope_guard()
returns trigger language plpgsql volatile set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    new.scope := coalesce(new.scope,
      case when new.event_id is null and new.is_manually_managed then 'account' else 'event' end);
    return new;
  end if;
  if new.scope is distinct from old.scope then
    raise exception 'subscriptions.scope is fixed when the row is written' using errcode = '22023';
  end if;
  -- The event went (ON DELETE SET NULL runs as this UPDATE): the row stops
  -- granting now, and says why.
  if old.event_id is not null and new.event_id is null then
    new.event_deleted_at := coalesce(new.event_deleted_at, now());
    if new.status in ('active', 'trialing') and (new.expires_at is null or new.expires_at > now()) then
      new.expires_at := now();
    end if;
    new.updated_at := now();
  end if;
  return new;
end $$;
revoke all on function public.subscriptions_scope_guard() from public, anon, authenticated;
drop trigger if exists trg_subscriptions_scope_guard on public.subscriptions;
create trigger trg_subscriptions_scope_guard
  before insert or update on public.subscriptions
  for each row execute function public.subscriptions_scope_guard();

-- ── 1c/1d. The rules read the scope ─────────────────────────────────────────
-- Same bodies as their last definitions; only the comp test (and, in the two
-- admin readers, two more keys) changed.
create or replace function public.event_entitlement_plan(p_event uuid)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce((
    select s.plan
      from public.events e
      join public.subscriptions s on s.user_id = e.user_id
     where e.id = p_event
       and s.status in ('active', 'trialing')
       and (s.expires_at is null or s.expires_at > now())
       and (s.event_id = e.id or (s.event_id is null and s.scope = 'account'))
       and s.plan in ('pro', 'enterprise')
     order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc
     limit 1), 'free');
$$;
revoke all on function public.event_entitlement_plan(uuid) from public, anon, authenticated;

create or replace function public.account_best_plan(p_user uuid)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce((
    select s.plan
      from public.subscriptions s
     where s.user_id = p_user
       and s.status in ('active', 'trialing')
       and (s.expires_at is null or s.expires_at > now())
       and (s.event_id is not null or s.scope = 'account')
       and s.plan in ('pro', 'enterprise')
     order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc
     limit 1), 'free');
$$;
revoke all on function public.account_best_plan(uuid) from public, anon, authenticated;

create or replace function public.event_purchased_records(p_event uuid)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select s.records
    from public.events e
    join public.subscriptions s on s.user_id = e.user_id
   where e.id = p_event
     and s.status in ('active', 'trialing')
     and (s.expires_at is null or s.expires_at > now())
     and (s.event_id = e.id or (s.event_id is null and s.scope = 'account'))
     and s.plan in ('pro', 'enterprise')
   order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc,
            (s.event_id is not null) desc, s.created_at desc
   limit 1;
$$;
revoke all on function public.event_purchased_records(uuid) from public, anon, authenticated;

create or replace function public.event_purchased_amount(p_event uuid)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select s.amount_paid
    from public.events e
    join public.subscriptions s on s.user_id = e.user_id
   where e.id = p_event
     and s.status in ('active', 'trialing')
     and (s.expires_at is null or s.expires_at > now())
     and (s.event_id = e.id or (s.event_id is null and s.scope = 'account'))
     and s.plan in ('pro', 'enterprise')
   order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc,
            (s.event_id is not null) desc, s.created_at desc
   limit 1;
$$;
revoke all on function public.event_purchased_amount(uuid) from public, anon, authenticated;

create or replace function public.event_record_allowance(p_event uuid, p_owner uuid)
returns integer
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_override integer;
  v_plan     text;
  v_records  integer;
begin
  select o.records into v_override from public.event_record_overrides o where o.event_id = p_event;
  if v_override is not null then return v_override; end if;
  select s.plan, s.records into v_plan, v_records
    from public.subscriptions s
   where s.user_id = p_owner
     and s.status in ('active', 'trialing')
     and (s.expires_at is null or s.expires_at > now())
     and (s.event_id = p_event or (s.event_id is null and s.scope = 'account'))
     and s.plan in ('pro', 'enterprise')
   order by case s.plan when 'enterprise' then 2 when 'pro' then 1 else 0 end desc,
            (s.event_id is not null) desc, s.created_at desc
   limit 1;
  if found then return v_records; end if;
  return public.free_package_records();
end;
$$;
revoke all on function public.event_record_allowance(uuid, uuid) from public, anon, authenticated;

create or replace function public.admin_list_purchases(
  p_filter text default 'all', p_cursor jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_lim   integer := public.admin_clamp(p_limit);
  -- `live` is the entitlement rule, as in admin_overview and the summary below:
  -- status and expiry, AND attached (an event, or an admin comp). `ended` is
  -- the status/expiry half only, so an orphan — a paid row whose event was
  -- deleted, still marked active — sits in neither chip: it is not a live
  -- package, and it did not end (review 13.12). "הכל" shows it.
  v_open  text := $l$(s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now()))$l$;
  v_live  text := $l$(s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now())
                      and (s.event_id is not null or s.scope = 'account'))$l$;
  v_where text;
  v_cur   text := 'true';
  v_rows  jsonb;
  v_last  jsonb;
  v_next  jsonb;
  v_total integer;
  v_sum   jsonb;
begin
  perform public.admin_assert('read');
  v_where := case coalesce(p_filter, 'all')
    when 'live'     then v_live
    when 'manual'   then 's.is_manually_managed'
    when 'past_due' then 's.payment_past_due and ' || v_live
    when 'ended'    then 'not ' || v_open
    else 'true' end;
  if p_cursor is not null then
    v_cur := format('(s.created_at, s.id) < (%L::timestamptz, %L::uuid)',
                    public.admin_cursor_ts(p_cursor), public.admin_cursor_id(p_cursor));
  end if;

  execute format($q$
    with page as (
      select s.id, s.created_at from public.subscriptions s
       where %1$s and %2$s
       order by s.created_at desc, s.id desc
       limit %3$s)
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', s.id, 'user_id', s.user_id, 'email', p.email,
             'event_id', s.event_id, 'event_name', e.name,
             'plan', s.plan, 'status', s.status,
             'display_status', case when s.status = 'cancelled' then 'cancelled'
                                    when s.status = 'expired' or (s.expires_at is not null and s.expires_at <= now()) then 'expired'
                                    when s.payment_past_due then 'past_due'
                                    else s.status end,
             'is_manually_managed', s.is_manually_managed, 'payment_past_due', s.payment_past_due,
             'scope', s.scope, 'event_deleted_at', s.event_deleted_at,
             'created_at', s.created_at, 'expires_at', s.expires_at)
           order by pg.created_at desc, pg.id desc), '[]'::jsonb)
      from page pg
      join public.subscriptions s on s.id = pg.id
      left join public.profiles p on p.id = s.user_id
      left join public.events e on e.id = s.event_id
  $q$, v_where, v_cur, v_lim + 1) into v_rows;

  if jsonb_array_length(v_rows) > v_lim then
    v_last := v_rows -> (v_lim - 1);
    v_rows := v_rows - v_lim;
    v_next := jsonb_build_object('k', v_last -> 'created_at', 'id', v_last -> 'id');
  end if;

  if p_cursor is null then
    execute format('select count(*) from (select 1 from public.subscriptions s where %s limit 10001) t', v_where)
       into v_total;
    -- Counted by the entitlement rule (entitlement.js): a row whose event was
    -- deleted (event_id null, not an admin comp) grants nothing, so it is not
    -- a live package (20260928000200).
    execute format($q$select jsonb_build_object(
        'pro_live', count(*) filter (where s.plan = 'pro'),
        'enterprise_live', count(*) filter (where s.plan = 'enterprise'))
        from public.subscriptions s
       where %s$q$, v_live) into v_sum;
  end if;

  return jsonb_build_object('rows', v_rows, 'next_cursor', v_next,
    'total', least(v_total, 10000), 'total_capped', coalesce(v_total > 10000, false),
    'summary', v_sum);
end;
$$;
revoke all on function public.admin_list_purchases(text, jsonb, integer) from public, anon;
grant execute on function public.admin_list_purchases(text, jsonb, integer) to authenticated;

create or replace function public.admin_user_detail(p_id uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Jerusalem')::date;
  v jsonb;
begin
  perform public.admin_assert('read');
  select jsonb_build_object(
           'id', p.id, 'email', p.email, 'full_name', p.full_name, 'role', p.role,
           'created_at', p.created_at,
           'last_sign_in_at', u.last_sign_in_at,
           'email_confirmed_at', u.email_confirmed_at,
           'banned_until', u.banned_until,
           'best_plan', public.account_best_plan(p.id))
    into v
    from public.profiles p left join auth.users u on u.id = p.id
   where p.id = p_id;
  if v is null then
    raise exception 'not found' using errcode = 'P0002';
  end if;

  return v || jsonb_build_object(
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date,
               'days', public.safe_iso_date(e.date) - v_today,
               'venue', e.venue, 'guest_count', e.guest_count, 'table_count', e.table_count,
               'seated_pct', e.seated_pct, 'updated_at', e.updated_at, 'created_at', e.created_at,
               'plan', public.event_entitlement_plan(e.id),
               'has_override', exists (select 1 from public.ai_event_bonus b where b.event_id = e.id)
                            or exists (select 1 from public.event_flags f where f.event_id = e.id))
             order by e.updated_at desc, e.id desc)
        from (select * from public.events x where x.user_id = p_id and x.deleted_at is null
               order by x.updated_at desc, x.id desc limit 200) e), '[]'::jsonb),
    'purchases', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id, 'event_id', s.event_id,
               'event_name', (select e.name from public.events e where e.id = s.event_id),
               'plan', s.plan, 'status', s.status,
               'is_manually_managed', s.is_manually_managed, 'payment_past_due', s.payment_past_due,
               'scope', s.scope, 'event_deleted_at', s.event_deleted_at,
               'created_at', s.created_at, 'expires_at', s.expires_at,
               'live', s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now()))
             order by s.created_at desc, s.id desc)
        from (select * from public.subscriptions x where x.user_id = p_id
               order by x.created_at desc, x.id desc limit 100) s), '[]'::jsonb),
    'feedback', coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'message', left(f.message, 500),
               'route', f.route, 'created_at', f.created_at, 'seen', f.seen) order by f.created_at desc, f.id desc)
        from (select * from public.feedback x where x.user_id = p_id
               order by x.created_at desc, x.id desc limit 20) f), '[]'::jsonb),
    'errors', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind,
               'message', left(split_part(coalesce(r.message, ''), E'\n', 1), 200),
               'route', r.route, 'created_at', r.created_at, 'seen', r.seen,
               'fingerprint', public.admin_error_fp(r.kind, r.message, r.route)) order by r.created_at desc, r.id desc)
        from (select * from public.error_reports x where x.user_id = p_id
               order by x.created_at desc, x.id desc limit 20) r), '[]'::jsonb),
    'audit', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.id desc)
        from (select * from public.admin_audit_log x
               where (x.target_type = 'user' and x.target_id = p_id::text)
                  or (x.target_type = 'event' and x.target_id in
                        (select e.id::text from public.events e where e.user_id = p_id))
               order by x.id desc limit 20) a), '[]'::jsonb),
    'note', (select n.body from public.admin_notes n where n.target_type = 'user' and n.target_id = p_id));
end;
$$;
revoke all on function public.admin_user_detail(uuid) from public, anon;
grant execute on function public.admin_user_detail(uuid) to authenticated;

-- ── 2. Account deletion with a live package stays blocked (13d) ────────────────
-- Same body as 20261222100200; only the purchase test changed.
create or replace function public.account_delete_begin(p_confirm text)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_email  text;
  v_created timestamptz;
  v_role   text;
  v_events jsonb;
  v_ids    uuid[];
  v_fb     uuid[];
  v_rsvp   bigint;
  v_files  bigint;
  v_audit  bigint;
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if p_confirm is null or btrim(p_confirm) <> 'מחיקה' then
    raise exception 'כדי למחוק, הקלידו את המילה: מחיקה' using errcode = '22023';
  end if;
  select u.email, u.created_at into v_email, v_created from auth.users u where u.id = v_uid;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  select p.role into v_role from public.profiles p where p.id = v_uid;
  if v_role = 'admin' then
    raise exception 'חשבון מנהל לא נמחק מכאן' using errcode = '22023';
  end if;
  -- A live package of the account: a provider purchase, or ANY live paid
  -- package for one of its events, the admin's included — event_paid_lock's
  -- rule (decision 13d; review of 30.12 #2). An account comp is a gift, not a
  -- purchase: it does not block.
  if exists (
       select 1 from public.subscriptions s
        where s.user_id = v_uid
          and (s.is_manually_managed = false
               or (s.event_id is not null and s.plan in ('pro', 'enterprise')))
          and s.status in ('active', 'trialing')
          and (s.expires_at is null or s.expires_at > now())) then
    raise exception 'יש בחשבון רכישה פעילה — כתבו לנו ונמחק את החשבון יחד איתכם' using errcode = '22023';
  end if;
  -- One open request at a time: a second tap while the first is running.
  if exists (select 1 from public.admin_audit_log a
              where a.action = 'user.self_delete' and a.target_id = v_uid::text
                and a.at > now() - interval '2 minutes'
                and not exists (select 1 from public.admin_audit_log d
                                 where d.after ->> 'of' = a.id::text)) then
    raise exception 'המחיקה כבר בתהליך — חכו רגע' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'date', e.date)
                            order by e.created_at, e.id), '[]'::jsonb),
         coalesce(array_agg(e.id), '{}')
    into v_events, v_ids
    from public.events e where e.user_id = v_uid;
  select coalesce(array_agg(f.id order by f.created_at, f.id), '{}') into v_fb
    from public.feedback f where f.user_id = v_uid;
  select count(*) into v_rsvp from public.rsvp_responses r where r.event_id = any (v_ids);
  begin
    select count(*) into v_files from public.admin_storage_paths_for_user(v_uid);
  exception when others then v_files := null;
  end;
  v_audit := public.admin_log('user.self_delete', 'user', v_uid::text,
               jsonb_build_object('email', v_email, 'created_at', v_created, 'events', v_events,
                 'counts', jsonb_build_object('events', cardinality(v_ids), 'rsvp', v_rsvp, 'files', v_files),
                 'feedback_count', cardinality(v_fb), 'feedback_ids', to_jsonb(v_fb)),
               null, 'הלקוח מחק את החשבון בעצמו');
  return jsonb_build_object('audit_id', v_audit);
end;
$$;
revoke all on function public.account_delete_begin(text) from public, anon, service_role;
grant execute on function public.account_delete_begin(text) to authenticated;

-- ── 3. A restored version keeps to the records cap ─────────────────────────
-- Same body as 20261222100100, with the payload built first and checked.
create or replace function public.event_apply_version(p_version bigint, p_actor text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v      public.event_versions%rowtype;
  e      public.events%rowtype;
  now_ms bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  new_v  integer;
  v_pay  jsonb;
  v_new  integer;
  v_old  integer;
  v_allow integer;
begin
  select * into v from public.event_versions where id = p_version;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  select * into e from public.events where id = v.event_id for update;
  if not found or e.deleted_at is not null then raise exception 'not found' using errcode = 'P0002'; end if;

  -- What the row will hold: the version, with the links as they are NOW,
  -- never as they were (one replaced because it leaked must not come back
  -- with an old copy).
  v_pay := (v.payload - 'tokens' - 'albumToken' - 'tokensRotatedAt' - 'tokenRotations' - 'localId')
           || jsonb_strip_nulls(jsonb_build_object(
                'localId',         coalesce(e.payload -> 'localId', v.payload -> 'localId'),
                'tokens',          e.payload -> 'tokens',
                'albumToken',      e.payload -> 'albumToken',
                'tokensRotatedAt', e.payload -> 'tokensRotatedAt',
                'tokenRotations',  e.payload -> 'tokenRotations'))
           || jsonb_build_object(
                'deletedRows', public.event_tombstones_after_restore(v.payload, e.payload, now_ms),
                'restoredAt',  now_ms,
                'updatedAt',   now_ms,
                'version',     e.version + 1);

  -- The records cap (20261230100400) holds for the host's restore too: this
  -- function is a definer, so trg_events_records_cap does not see it. Its
  -- own rule: a restore that does not grow the count always passes; one
  -- that does may not end above the allowance. The admin is exempt, as from
  -- the cap.
  if p_actor is distinct from 'admin' then
    v_allow := public.event_record_allowance(e.id, e.user_id);
    if v_allow is not null then
      v_new := public.event_records_count(e.id, v_pay);
      v_old := public.event_records_count(e.id, e.payload);
      if v_new > v_old and v_new > v_allow then
        raise exception 'version_records: the version holds % records, the package %', v_new, v_allow
          using errcode = 'P0001',
                hint = format('הגרסה הזו מכילה %s רשומות, יותר מהחבילה של האירוע (%s). כדי לשחזר אותה — מגדילים קודם את החבילה.', v_new, v_allow);
      end if;
    end if;
  end if;

  perform public.event_version_capture(e, 'before_restore', p_actor, v.payload);

  perform set_config('app.event_restore', 'on', true);
  update public.events
     set name = coalesce(v.name, e.name), type = coalesce(v.type, e.type), date = v.date, venue = v.venue,
         guest_count = v.guest_count, table_count = v.table_count, seated_pct = coalesce(v.seated_pct, 0),
         updated_at = now(),
         payload = v_pay
   where id = e.id
   returning version into new_v;
  perform set_config('app.event_restore', 'off', true);

  return jsonb_build_object('event_id', e.id, 'version', new_v, 'restored_from', v.created_at, 'restored_at', now_ms);
end $$;
revoke all on function public.event_apply_version(bigint, text) from public, anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261230100600_round3.sql
-- ═══════════════════════════════════════════════════════════════════════════

-- =============================================================================
-- Migration: 20261230100600_round3
-- WORKPLAN 195, round 3 — the owner's answers of 30.12 (evening).
-- Depends on 20261230100400_records_block (events_records_cap,
-- collab_guests_records_cap, event_records_refusal),
-- 20260930000100_purge_bad_dates (safe_iso_date).
--
-- 1. WALK-IN ON THE EVENT DAY (Q-walkin: "on the EVENT DAY the host may add
--    guests past the 100% records cap (door). Other days: block stays.")
--      a. event_day_open(date) — true from 00:00 of the event's date in
--         Asia/Jerusalem until 06:00 of the next day (events run past
--         midnight). Wall-clock arithmetic on the Israel time, never a fixed
--         number of milliseconds (bug class 2): the window is the same on the
--         nights the clocks move. The client's copy is
--         src/utils/packageRecords.js eventDayOpen — the same window, pinned
--         by src/utils/round3Sql.test.js.
--      b. events_records_cap — an UPDATE of an event whose date (the row being
--         saved, as the host's app sends it) is open today passes the records
--         cap. An INSERT does not: an event first saved on its own day is
--         held to its package, as the app holds an event that is not in the
--         cloud yet. The rows added count as records like any other
--         (event_records_count is unchanged), so the day after, the event is
--         simply over its number — every save that does not grow the list
--         still passes, as after a downgrade.
--      c. collab_guests_records_cap — on the event day a NEW family-table row
--         passes too (the event's stored date), so a row the host's app
--         pushes for a walk-in is never refused while the save of the list
--         was accepted.
--
-- 2. A CO-MANAGER INVITATION EXPIRES AFTER 14 DAYS (Q-invite: "pending
--    co-manager invite expires after 14 days; can be re-sent.")
--      a. event_manager_invites.expires_at defaults to 14 days from the
--         sending (was 7); every invitation still open is re-dated to
--         created_at + 14 days — the rule, whatever it said before.
--      b. claim_my_manager_invites (20261230100300) took an open invitation
--         however old ("the 7-day expiry does NOT apply here"). It ignores an
--         expired one now, and does not listen for it (`shared`). The link
--         (accept_event_manager_invite), the app's list (my_manager_invites)
--         and the owner's card (event_managers_of `expired`) already read
--         expires_at, so they follow the new date.
--      c. Re-sending is invite_event_manager as it is: it cancels the open
--         invitation and writes a new one — the clock starts again.
--
-- 3. A SIGNUP BECOMES A LEAD AFTER ONE DAY (Q-lead: "signup lead appears
--    after 1 DAY (not 3), still 90-day window, non-buyers.")
--      app_settings.leads_stalled_days defaults to 1, the row still on the
--      old default (3) moves to 1, and leads_sync_stalled's fallback (no
--      settings row) is 1. The 90-day window and the rule (lead_signup_stage:
--      a buyer or a second manager is 'done') are unchanged.
--
-- 4. THE SUPPORT ASSISTANT IS FOR PAID ACCOUNTS + THOSE THE ADMIN OPENS
--    (Q-bot access: "support bot only for accounts with a paid package +
--    accounts the admin opens from the panel. Free accounts get only the
--    contact form. Caps 30/user, 300/day stay as protection.")
--      a. support_bot_grants — one row per account the admin opened it for.
--         No per-account override existed (the overrides are per event:
--         event_flags, ai_event_bonus, event_record_overrides), so this is a
--         table of its own. RLS on, no policy, nothing granted.
--      b. support_bot_access(user) — internal: 'paid' (account_best_plan, the
--         entitlement rule: a live pro/enterprise package of the account's,
--         for an event or an account comp), 'granted' (the admin opened it),
--         'admin' (the panel's own accounts, to try it), else NULL.
--      c. my_support_bot_access() — the app asks it before showing "שאלו את
--         העוזר" (the client only hides; this is not the gate).
--      d. claim_support_turn — THE GATE: the support-bot function claims a
--         turn under the caller's JWT before any model call; an account
--         without access gets { ok: false, reason: 'no_access' } and nothing
--         is counted. The ceilings (30 a day per account, 300 for everyone)
--         are unchanged, after it.
--      e. admin_set_support_bot(user, enabled, note) — the panel's switch:
--         admin_assert('write'), one admin_log row 'user.support_bot' per
--         real change; admin_user_detail answers `support_bot` { access,
--         granted, granted_at }.
--
-- Idempotent. Verified by qa/round3Sql.mjs (+ the 195 harnesses).
-- =============================================================================

-- ── 1a. The event day ───────────────────────────────────────────────────────
create or replace function public.event_day_open(p_date text, p_at timestamptz default now())
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(public.safe_iso_date(p_date) in (
           (p_at at time zone 'Asia/Jerusalem')::date,
           ((p_at at time zone 'Asia/Jerusalem') - interval '6 hours')::date), false);
$$;
revoke all on function public.event_day_open(text, timestamptz) from public, anon;
-- events_records_cap runs as the writer (authenticated): it calls this.
grant execute on function public.event_day_open(text, timestamptz) to authenticated, service_role;
comment on function public.event_day_open(text, timestamptz) is
  'The event day (195 round 3, owner 30.12): from 00:00 of the date in Asia/Jerusalem until 06:00 of the next day. The records cap does not block adding guests then. Mirror: src/utils/packageRecords.js eventDayOpen.';

-- ── 1b. The list's save ─────────────────────────────────────────────────────
-- 20261230100400's body, with the event day before the refusal.
create or replace function public.events_records_cap()
returns trigger language plpgsql volatile set search_path = public, pg_temp as $$
declare
  r jsonb;
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  -- The cheap way out first: the list did not change.
  if tg_op = 'UPDATE' and (new.payload -> 'guests') is not distinct from (old.payload -> 'guests') then
    return new;
  end if;
  -- The event day (round 3): guests who came to the door are added past the
  -- package. They still count — tomorrow the event is over its number.
  if tg_op = 'UPDATE' and public.event_day_open(new.date) then
    return new;
  end if;
  r := public.event_records_refusal(new.id, new.user_id, new.payload,
                                    case when tg_op = 'UPDATE' then old.payload else null end);
  if r is not null then
    raise exception 'event_quota:records — the list holds % records, the package %', r ->> 'used', r ->> 'allowance'
      using hint = 'הגעתם למספר הרשומות בחבילה. כדי להוסיף עוד — מגדילים את החבילה.';
  end if;
  return new;
end; $$;
revoke all on function public.events_records_cap() from public, anon, authenticated;

-- ── 1c. The family table ────────────────────────────────────────────────────
-- 20261230100400's body, with the event day after the admin's exemption.
create or replace function public.collab_guests_records_cap()
returns trigger language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_owner   uuid;
  v_payload jsonb;
  v_date    text;
  v_allow   integer;
  v_used    integer;
begin
  if exists (select 1 from public.collab_guests c where c.id = new.id) then return new; end if;
  select e.user_id, e.payload, e.date into v_owner, v_payload, v_date from public.events e where e.id = new.event_id;
  if not found then return new; end if;   -- the FK answers
  -- A guest already on the list (the owner's app pushing its own row) is not new.
  if new.id::text in (select x from public.payload_guest_ids(v_payload) x where x is not null) then return new; end if;
  if public.is_admin() then return new; end if;
  if public.event_day_open(v_date) then return new; end if;   -- round 3: the event day
  v_allow := public.event_record_allowance(new.event_id, v_owner);
  if v_allow is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('collab:records:' || new.event_id::text, 0));
  v_used := public.event_records_count(new.event_id, v_payload)
          + (select count(*)::int from public.collab_guests c
              where c.event_id = new.event_id
                and c.id::text not in (select x from public.payload_guest_ids(v_payload) x where x is not null));
  if v_used >= v_allow then
    raise exception 'records full — the event holds % records, the package %', v_used, v_allow
      using hint = 'הרשימה הגיעה למספר הרשומות בחבילה של האירוע.';
  end if;
  return new;
end; $$;
revoke all on function public.collab_guests_records_cap() from public, anon, authenticated;

-- ── 2a. Fourteen days ───────────────────────────────────────────────────────
alter table public.event_manager_invites alter column expires_at set default now() + interval '14 days';
update public.event_manager_invites i
   set expires_at = i.created_at + interval '14 days'
 where i.accepted_at is null and i.revoked_at is null
   and i.expires_at is distinct from i.created_at + interval '14 days';
comment on column public.event_manager_invites.expires_at is
  'An open invitation is good for 14 days from the sending (195 round 3, owner 30.12). Re-sending (invite_event_manager) cancels it and writes a new one.';

-- ── 2b. The address claims only a live invitation ───────────────────────────
-- 20261230100300's body; the expiry is read in the claim and in `shared`.
create or replace function public.claim_my_manager_invites()
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  uid     uuid := auth.uid();
  me      text := public.my_confirmed_email();
  i       record;
  n       integer;
  claimed jsonb := '[]'::jsonb;
  capped  integer := 0;
begin
  if uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if me is not null then
    -- Same lock order as accept_event_manager_invite: invitation, event, account.
    for i in
      select inv.id, inv.event_id, inv.invited_by
        from public.event_manager_invites inv
        join public.events e on e.id = inv.event_id and e.deleted_at is null
       where inv.email = me
         and inv.accepted_at is null and inv.revoked_at is null
         and e.user_id <> uid
         and inv.expires_at > now()   -- round 3: 14 days, then the owner re-sends
       order by inv.created_at
         for update of inv skip locked
    loop
      perform 1 from public.events e where e.id = i.event_id and e.deleted_at is null for update;
      if not found then continue; end if;
      if exists (select 1 from public.event_managers m where m.event_id = i.event_id) then continue; end if;
      perform pg_advisory_xact_lock(hashtextextended('event_managers:' || uid::text, 0));
      select count(*) into n from public.event_managers m where m.user_id = uid;
      if n >= 20 then capped := capped + 1; continue; end if;
      insert into public.event_managers (event_id, user_id, invited_by) values (i.event_id, uid, i.invited_by);
      update public.event_manager_invites set accepted_at = now(), accepted_by = uid where id = i.id;
      claimed := claimed || jsonb_build_array(jsonb_build_object(
        'event_id', i.event_id, 'name', (select e.name from public.events e where e.id = i.event_id)));
    end loop;
  end if;
  return jsonb_build_object(
    'claimed', claimed,
    'capped', capped,
    -- My live events that have a second manager — or an invitation still
    -- open and not expired, so the app is listening before the partner
    -- arrives — and the live events I co-manage.
    'shared', (select coalesce(jsonb_agg(x.id), '[]'::jsonb) from (
        select e.id from public.events e
         where e.user_id = uid and e.deleted_at is null
           and (exists (select 1 from public.event_managers m where m.event_id = e.id)
                or exists (select 1 from public.event_manager_invites inv
                            where inv.event_id = e.id and inv.accepted_at is null and inv.revoked_at is null
                              and inv.expires_at > now()))
        union
        select m.event_id from public.event_managers m
          join public.events e on e.id = m.event_id and e.deleted_at is null
         where m.user_id = uid) x));
end $$;
revoke all on function public.claim_my_manager_invites() from public, anon;
grant execute on function public.claim_my_manager_invites() to authenticated;

-- ── 3. One day ──────────────────────────────────────────────────────────────
alter table public.app_settings alter column leads_stalled_days set default 1;
-- The row still on 20261230100200's default. A number the admin chose
-- (anything but 3) is left alone.
update public.app_settings set leads_stalled_days = 1
 where id = '00000000-0000-0000-0000-000000000001' and leads_stalled_days = 3;

-- 20261230100200's body; only the fallback (no settings row) is 1.
create or replace function public.leads_sync_stalled()
returns integer
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  n_days integer;
  v_n    integer;
begin
  select greatest(coalesce(s.leads_stalled_days, 1), 1) into n_days
    from (select 1) one
    left join public.app_settings s on s.id = '00000000-0000-0000-0000-000000000001';
  insert into public.leads (source, user_id, context)
  select 'signup', p.id, jsonb_build_object('days', n_days)
    from public.profiles p
   where p.role <> 'admin'
     and p.created_at <= now() - make_interval(days => n_days)
     and p.created_at > now() - interval '90 days'
     and public.lead_signup_stage(p.id) <> 'done'
     and not exists (select 1 from public.leads x where x.source = 'signup' and x.user_id = p.id)
     -- Asked not to be contacted through the form or the chat, with the
     -- address the account signed up with (do_not_contact). An account's own
     -- signup row so marked stays, and is never made again (the check above).
     and not exists (select 1 from public.leads x
                      where x.status = 'do_not_contact' and x.contact is not null
                        and lower(btrim(x.contact)) = lower(btrim(p.email)))
  on conflict do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.leads_sync_stalled() from public, anon, authenticated;

-- ── 4a. The accounts the admin opened it for ────────────────────────────────
create table if not exists public.support_bot_grants (
  user_id    uuid        primary key references auth.users (id) on delete cascade,
  granted_by uuid        references public.profiles (id) on delete set null,
  granted_at timestamptz not null default now(),
  note       text        check (note is null or char_length(note) <= 500)
);
alter table public.support_bot_grants enable row level security;
revoke all on table public.support_bot_grants from public, anon, authenticated;
comment on table public.support_bot_grants is
  'Accounts the admin opened the support assistant for (195 round 3, owner 30.12) — on top of every account with a live paid package. Written only by admin_set_support_bot().';

-- ── 4b. Who may use it ──────────────────────────────────────────────────────
create or replace function public.support_bot_access(p_user uuid)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select case
    when p_user is null then null
    when exists (select 1 from public.profiles p where p.id = p_user and p.role = 'admin') then 'admin'
    when public.account_best_plan(p_user) in ('pro', 'enterprise') then 'paid'
    when exists (select 1 from public.support_bot_grants g where g.user_id = p_user) then 'granted'
  end;
$$;
revoke all on function public.support_bot_access(uuid) from public, anon, authenticated;

-- ── 4c. The app asks ────────────────────────────────────────────────────────
create or replace function public.my_support_bot_access()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object('allowed', a is not null, 'why', a)
    from (select public.support_bot_access(auth.uid()) as a) x;
$$;
revoke all on function public.my_support_bot_access() from public, anon;
grant execute on function public.my_support_bot_access() to authenticated;

-- ── 4d. The gate ────────────────────────────────────────────────────────────
-- 20261230100200's body, with the access check first.
create or replace function public.claim_support_turn()
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_uid  uuid := auth.uid();
  d      date := (now() at time zone 'Asia/Jerusalem')::date;
  since  timestamptz := (d::timestamp at time zone 'Asia/Jerusalem');
  cap_u  integer;
  cap_g  integer;
  used   integer;
  why    text;
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  -- Round 3 (owner 30.12): a paid account, or one the admin opened it for.
  -- Anyone else gets the contact form; nothing is counted for them.
  if public.support_bot_access(v_uid) is null then
    return jsonb_build_object('ok', false, 'reason', 'no_access');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('support_bot', 0));
  -- Two days of memory, no more.
  delete from public.support_bot_turns where created_at < now() - interval '2 days';

  select coalesce(s.support_bot_user_daily_cap, 30), coalesce(s.support_bot_daily_global_cap, 300)
    into cap_u, cap_g
    from (select 1) one
    left join public.app_settings s on s.id = '00000000-0000-0000-0000-000000000001';

  insert into public.support_bot_daily (day) values (d) on conflict (day) do nothing;
  select a.answered into used from public.support_bot_daily a where a.day = d;
  if used >= cap_g then
    why := 'global';
  elsif (select count(*) from public.support_bot_turns t where t.user_id = v_uid and t.created_at >= since) >= cap_u then
    why := 'user_day';
  end if;
  if why is not null then
    update public.support_bot_daily set refused = refused + 1 where day = d;
    return jsonb_build_object('ok', false, 'reason', why);
  end if;
  insert into public.support_bot_turns (user_id) values (v_uid);
  update public.support_bot_daily set answered = answered + 1 where day = d;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.claim_support_turn() from public, anon;
grant execute on function public.claim_support_turn() to authenticated;

-- ── 4e. The panel's switch ──────────────────────────────────────────────────
create or replace function public.admin_set_support_bot(p_user uuid, p_enabled boolean, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_before boolean;
  v_audit  bigint;
begin
  perform public.admin_assert('write');
  if p_user is null or p_enabled is null then
    raise exception 'p_user and p_enabled are required' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('support_bot_grants:' || p_user::text, 0));
  v_before := exists (select 1 from public.support_bot_grants g where g.user_id = p_user);
  if v_before = p_enabled then
    return jsonb_build_object('enabled', p_enabled, 'changed', false, 'audit_id', null,
                              'access', public.support_bot_access(p_user));
  end if;
  if p_enabled then
    insert into public.support_bot_grants (user_id, granted_by, note)
    values (p_user, auth.uid(), nullif(left(btrim(coalesce(p_note, '')), 500), ''));
  else
    delete from public.support_bot_grants where user_id = p_user;
  end if;
  v_audit := public.admin_log('user.support_bot', 'user', p_user::text,
               jsonb_build_object('enabled', v_before), jsonb_build_object('enabled', p_enabled), p_note);
  return jsonb_build_object('enabled', p_enabled, 'changed', true, 'audit_id', v_audit,
                            'access', public.support_bot_access(p_user));
end;
$$;
revoke all on function public.admin_set_support_bot(uuid, boolean, text) from public, anon;
grant execute on function public.admin_set_support_bot(uuid, boolean, text) to authenticated;

-- 20261230100500's body, plus `support_bot`.
create or replace function public.admin_user_detail(p_id uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Jerusalem')::date;
  v jsonb;
begin
  perform public.admin_assert('read');
  select jsonb_build_object(
           'id', p.id, 'email', p.email, 'full_name', p.full_name, 'role', p.role,
           'created_at', p.created_at,
           'last_sign_in_at', u.last_sign_in_at,
           'email_confirmed_at', u.email_confirmed_at,
           'banned_until', u.banned_until,
           'best_plan', public.account_best_plan(p.id),
           -- Round 3: the support assistant — who may use it, and whether the
           -- admin opened it for this account (the panel's switch).
           'support_bot', jsonb_build_object(
             'access',     public.support_bot_access(p.id),
             'granted',    exists (select 1 from public.support_bot_grants g where g.user_id = p.id),
             'granted_at', (select g.granted_at from public.support_bot_grants g where g.user_id = p.id)))
    into v
    from public.profiles p left join auth.users u on u.id = p.id
   where p.id = p_id;
  if v is null then
    raise exception 'not found' using errcode = 'P0002';
  end if;

  return v || jsonb_build_object(
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'name', e.name, 'type', e.type, 'date', e.date,
               'days', public.safe_iso_date(e.date) - v_today,
               'venue', e.venue, 'guest_count', e.guest_count, 'table_count', e.table_count,
               'seated_pct', e.seated_pct, 'updated_at', e.updated_at, 'created_at', e.created_at,
               'plan', public.event_entitlement_plan(e.id),
               'has_override', exists (select 1 from public.ai_event_bonus b where b.event_id = e.id)
                            or exists (select 1 from public.event_flags f where f.event_id = e.id))
             order by e.updated_at desc, e.id desc)
        from (select * from public.events x where x.user_id = p_id and x.deleted_at is null
               order by x.updated_at desc, x.id desc limit 200) e), '[]'::jsonb),
    'purchases', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id, 'event_id', s.event_id,
               'event_name', (select e.name from public.events e where e.id = s.event_id),
               'plan', s.plan, 'status', s.status,
               'is_manually_managed', s.is_manually_managed, 'payment_past_due', s.payment_past_due,
               'scope', s.scope, 'event_deleted_at', s.event_deleted_at,
               'created_at', s.created_at, 'expires_at', s.expires_at,
               'live', s.status in ('active', 'trialing') and (s.expires_at is null or s.expires_at > now()))
             order by s.created_at desc, s.id desc)
        from (select * from public.subscriptions x where x.user_id = p_id
               order by x.created_at desc, x.id desc limit 100) s), '[]'::jsonb),
    'feedback', coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'message', left(f.message, 500),
               'route', f.route, 'created_at', f.created_at, 'seen', f.seen) order by f.created_at desc, f.id desc)
        from (select * from public.feedback x where x.user_id = p_id
               order by x.created_at desc, x.id desc limit 20) f), '[]'::jsonb),
    'errors', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind,
               'message', left(split_part(coalesce(r.message, ''), E'\n', 1), 200),
               'route', r.route, 'created_at', r.created_at, 'seen', r.seen,
               'fingerprint', public.admin_error_fp(r.kind, r.message, r.route)) order by r.created_at desc, r.id desc)
        from (select * from public.error_reports x where x.user_id = p_id
               order by x.created_at desc, x.id desc limit 20) r), '[]'::jsonb),
    'audit', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.id desc)
        from (select * from public.admin_audit_log x
               where (x.target_type = 'user' and x.target_id = p_id::text)
                  or (x.target_type = 'event' and x.target_id in
                        (select e.id::text from public.events e where e.user_id = p_id))
               order by x.id desc limit 20) a), '[]'::jsonb),
    'note', (select n.body from public.admin_notes n where n.target_type = 'user' and n.target_id = p_id));
end;
$$;
revoke all on function public.admin_user_detail(uuid) from public, anon;
grant execute on function public.admin_user_detail(uuid) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261230100700_support_bot_comanager.sql
-- ═══════════════════════════════════════════════════════════════════════════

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
