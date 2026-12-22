import { createClient } from "https://esm.sh/@supabase/supabase-js@2.117.2";
import { handleProblemReport } from "../_shared/problemReport.js";
import { makeResendSender } from "../_shared/resend.js";

// =============================================================================
// report-problem — Supabase Edge Function (WORKPLAN 195.7b)
//
// A signed-in customer's "דווחו על תקלה": the report is saved (the panel's
// "תקלות ופניות"), an email goes to plansupport@, and the customer gets an
// automatic "קיבלנו" at the account's own confirmed address. The logic is in
// ../_shared/problemReport.js (tested in supabase/tests/problemReport.test.js).
//
// Request  (POST, JSON ≤ 8 KB): { kind, message, contact?, route?, device?,
//   user_agent?, event_id? } with the customer's `Authorization: Bearer <jwt>`.
// Response: 200 { ok, id, duplicate?, mail } · 400 · 401 · 413 · 429 throttled ·
//   503 not_migrated · 500. Never 404.
//
// Deploy (the lead, after 20261222100200_support_tools is applied):
//   supabase functions deploy report-problem
// `verify_jwt = true` in supabase/config.toml.
//
// Secrets — NONE new:
//   RESEND_API_KEY — optional; else Vault's resend_api_key (summary_email_key).
//                    Neither set: the report is saved, mail is skipped and logged.
//   APP_ORIGINS    — the CORS list the other signed-in functions use; unset →
//                    https://plan.unica-events.co.il.
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY — auto-injected
// =============================================================================

const URL_ = Deno.env.get("SUPABASE_URL") ?? "";
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const NO_SESSION = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

Deno.serve((req: Request) => handleProblemReport(req, {
  env: { APP_ORIGINS: Deno.env.get("APP_ORIGINS") ?? "", RESEND_API_KEY: Deno.env.get("RESEND_API_KEY") ?? "" },
  userClient: (authHeader: string) => createClient(URL_, ANON, {
    global: { headers: { Authorization: authHeader } },
    auth: NO_SESSION,
  }),
  serviceClient: () => createClient(URL_, SERVICE, { auth: NO_SESSION }),
  makeSender: makeResendSender,
}));
