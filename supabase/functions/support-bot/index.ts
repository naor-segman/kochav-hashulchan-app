import { createClient } from "https://esm.sh/@supabase/supabase-js@2.117.2";
import { handleSupportBot } from "../_shared/supportBot.js";

// =============================================================================
// support-bot — Supabase Edge Function (WORKPLAN 195, owner's decisions 16c/16d)
//
// The bot's character that floats in the app: a signed-in customer's question,
// answered by Claude Sonnet from the app's own help content. The logic is in
// ../_shared/supportBot.js (tested in supabase/tests/supportBot.test.js);
// why a sibling of package-advisor and not an extension of it is written
// there.
//
// Request  (POST, JSON ≤ 32 KB): { messages: [{ role, text }], screen? } with
//   the customer's `Authorization: Bearer <jwt>` — the whole conversation each
//   time (the server keeps none), ending with the customer's turn.
// Response: 200 { answer, handoff } · 4xx/5xx { error, handoff: true }.
//
// Deploy (the lead, after 20261230100200_leads is applied):
//   supabase functions deploy support-bot
// `verify_jwt = true` in supabase/config.toml.
//
// Secrets — NONE new: ANTHROPIC_API_KEY (the one package-advisor uses),
//   APP_ORIGINS (unset → https://plan.unica-events.co.il), and the
//   auto-injected SUPABASE_URL / SUPABASE_ANON_KEY.
// Nothing the customer writes is stored or logged; the log keeps token counts.
// =============================================================================

const URL_ = Deno.env.get("SUPABASE_URL") ?? "";
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const NO_SESSION = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

Deno.serve((req: Request) => handleSupportBot(req, {
  env: {
    ANTHROPIC_API_KEY: Deno.env.get("ANTHROPIC_API_KEY") ?? "",
    APP_ORIGINS: Deno.env.get("APP_ORIGINS") ?? "",
    // For qa/edgeFunctionsRun.mjs; not set in production.
    SUPPORT_BOT_TIMEOUT_MS: Deno.env.get("SUPPORT_BOT_TIMEOUT_MS") ?? "",
  },
  userClient: (authHeader: string) => createClient(URL_, ANON, {
    global: { headers: { Authorization: authHeader } },
    auth: NO_SESSION,
  }),
}));
