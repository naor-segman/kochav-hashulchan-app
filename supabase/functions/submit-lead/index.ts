import { createClient } from "https://esm.sh/@supabase/supabase-js@2.117.2";
import { handleLeadSubmit } from "../_shared/leadSubmit.js";
import { makeResendSender } from "../_shared/resend.js";

// =============================================================================
// submit-lead — Supabase Edge Function (WORKPLAN 195, owner's decision 17)
//
// A new lead from the site, without an account: the /feedback form sent
// signed out with a contact, or the package chat's "נחזור אליכם" (a phone, the
// consent box ticked). Saved for the panel's "לידים" and emailed to plan@.
// The logic is in ../_shared/leadSubmit.js (supabase/tests/leadSubmit.test.js).
//
// Request  (POST, JSON ≤ 16 KB): { source: "form"|"bot", contact, message?,
//   context?: { kind?, route?, type?, records?, transcript? }, consent? }
// Response: 200 { ok, id, duplicate?, mail? } · 400 · 403 · 413 · 429 · 503 · 500.
//
// Deploy (the lead, after 20261230100200_leads is applied):
//   supabase functions deploy submit-lead
// `verify_jwt = false` in supabase/config.toml (a visitor has no session).
//
// Secrets — NONE new:
//   RESEND_API_KEY — optional; else Vault's resend_api_key (summary_email_key).
//                    Neither set: the lead is saved, mail is skipped and logged.
//   APP_ORIGINS    — unset → https://plan.unica-events.co.il.
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY — auto-injected.
// =============================================================================

const URL_ = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

Deno.serve((req: Request) => handleLeadSubmit(req, {
  env: { APP_ORIGINS: Deno.env.get("APP_ORIGINS") ?? "", RESEND_API_KEY: Deno.env.get("RESEND_API_KEY") ?? "" },
  serviceClient: () => (SERVICE ? createClient(URL_, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } }) : null),
  makeSender: makeResendSender,
}));
