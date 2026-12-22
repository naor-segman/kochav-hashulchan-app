import { createClient } from "https://esm.sh/@supabase/supabase-js@2.117.2";
import { handleAdminUserAction } from "../_shared/adminUserAction.js";

// =============================================================================
// admin-user-action — Supabase Edge Function (WORKPLAN 176, spec night2 §4.1)
//
// Block, unblock or delete a customer, or remove orphaned files, from the
// admin panel. All the logic is in ../_shared/adminUserAction.js (unit-tested
// in supabase/tests/adminUserAction.test.js); this only builds the clients.
//
// Request  (POST, JSON ≤ 2 KB): { action: "ban" | "unban" | "delete" |
//   "cleanup_orphans" | "confirm_email" | "change_email" (195.7b),
//   user_id?, confirm_email?, note?, new_email? } with the admin's own
//   `Authorization: Bearer <jwt>`.
// Response: 200 { ok, action, files_removed } · 401 auth · 403 forbidden/mfa ·
//   422 invalid/not_found · 503 not_migrated · 500 failed. Never 404.
//
// Who may: decided in SQL by admin_user_action_begin under the CALLER's JWT
// (admin_assert('write'), aal2 once a factor is verified). The service-role
// client only acts after that, and admin_user_action_finish records the result.
//
// Deploy (the lead, after 20261214200100_admin_ops_2 is applied; the two
// email actions need 20261222100200_support_tools):
//   supabase functions deploy admin-user-action
// `verify_jwt = true` in supabase/config.toml.
//
// Secrets:
//   ADMIN_ORIGINS              — comma-separated origins allowed by CORS (D6).
//                                Optional since 14.12: unset → DEFAULT_ADMIN_ORIGINS
//                                below. The origins are public (CORS is not the
//                                guard here — the JWT + admin_assert are), and the
//                                dashboard's secret form failed for the owner.
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY — auto-injected
// =============================================================================

const URL_ = Deno.env.get("SUPABASE_URL") ?? "";
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const NO_SESSION = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

// The panel's own site, its domain-to-be, and /admin on the customer site
// (removed from here once the panel's domain works — spec D6 phase C).
const DEFAULT_ADMIN_ORIGINS =
  "https://unica-plan-admin.netlify.app,https://admin.plan.unica-events.co.il,https://plan.unica-events.co.il";

Deno.serve((req: Request) => handleAdminUserAction(req, {
  env: { ADMIN_ORIGINS: Deno.env.get("ADMIN_ORIGINS") || DEFAULT_ADMIN_ORIGINS },
  userClient: (authHeader: string) => createClient(URL_, ANON, {
    global: { headers: { Authorization: authHeader } },
    auth: NO_SESSION,
  }),
  serviceClient: () => createClient(URL_, SERVICE, { auth: NO_SESSION }),
}));
