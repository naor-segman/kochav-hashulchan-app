import { createClient } from "https://esm.sh/@supabase/supabase-js@2.117.2";
import { handleAccountDelete } from "../_shared/accountDelete.js";

// =============================================================================
// account-delete — Supabase Edge Function (WORKPLAN 195.7b)
//
// "מחיקת החשבון" in the customer's account screen. The account deleted is
// always the CALLER's own (from the JWT — there is no user id in the body).
// The logic is in ../_shared/accountDelete.js (tested in
// supabase/tests/accountDelete.test.js); the guards are in SQL
// (account_delete_begin, migration 20261222100200_support_tools).
//
// Request  (POST, JSON ≤ 512 B): { confirm: "מחיקה" } with the customer's JWT.
// Response: 200 { ok, files_removed } · 400 · 401 · 413 · 422 invalid (Hebrew) ·
//   503 not_migrated · 500. Never 404.
//
// Deploy (the lead, after 20261222100200_support_tools is applied):
//   supabase functions deploy account-delete
// `verify_jwt = true` in supabase/config.toml.
//
// Secrets — none new. APP_ORIGINS as the other signed-in functions (unset →
// https://plan.unica-events.co.il); SUPABASE_* auto-injected.
// =============================================================================

const URL_ = Deno.env.get("SUPABASE_URL") ?? "";
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const NO_SESSION = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

Deno.serve((req: Request) => handleAccountDelete(req, {
  env: { APP_ORIGINS: Deno.env.get("APP_ORIGINS") ?? "" },
  userClient: (authHeader: string) => createClient(URL_, ANON, {
    global: { headers: { Authorization: authHeader } },
    auth: NO_SESSION,
  }),
  serviceClient: () => createClient(URL_, SERVICE, { auth: NO_SESSION }),
}));
