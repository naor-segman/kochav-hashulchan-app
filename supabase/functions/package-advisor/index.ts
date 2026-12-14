// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.117.2";
import { corsHeaders } from "../_shared/cors.js";
import {
  ADVISOR_MODEL, ADVISOR_SCHEMA, advisorSystemBlocks, modelMessages,
  normalizeAdvisorAnswer, validateAdvisorRequest,
} from "../_shared/packageAdvisor.js";
// =============================================================================
// package-advisor — Supabase Edge Function (WORKPLAN 181 part 2)
//
// The short chat in "צריכים עזרה בבחירת החבילה?" on the home and pricing
// pages. ANONYMOUS visitors call it — no account — so it is the one AI call
// here that no sign-in stands in front of. What does:
//   • the request must come from the site itself (APP_ORIGINS);
//   • everything free is checked first: key configured, body shape, at most
//     6 visitor turns, 300 characters each (_shared/packageAdvisor.js);
//   • then ONE claim in Postgres, atomic, before the key is spent:
//     claim_advisor_turn — per address in the last hour and per Israel
//     calendar day, per conversation, and a global daily ceiling
//     (20261214100200_package_advisor). The ceilings are settings in
//     app_settings. All counts restart at midnight Israel time (the keys are
//     salted per day — see the migration), and the per-address ones are only
//     as good as the address the gateway passes (clientIp below).
// Nothing the visitor writes is stored or logged: the database keeps hashed
// counters that are unreadable after a day, and the log keeps token counts.
//
// Request  (POST, JSON): { session, messages: [{ role: "user"|"assistant", text }],
//          context: { type?, records? } } — the whole conversation each time
//          (the server keeps none), ending with the visitor's turn.
// Response (JSON): { answer, package: "free"|"auto"|"calls"|"none", handoff }
//          — or { error, note } with 4xx/5xx; the page then offers WhatsApp.
//
// Secrets: ANTHROPIC_API_KEY (the one detect-floor-plan and read-guest-sheet
// use) and the built-in SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY. No new one.
//
// Deploy WITHOUT JWT verification (verify_jwt = false, supabase/config.toml):
// a visitor has no session, and a publishable key is not a JWT. The checks
// above are the gate.
// =============================================================================

function json(data: unknown, status = 200, cors: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

const WHATSAPP = "כתבו לנו בוואטסאפ ונשמח לעזור.";

// How long the model may take (review 14.12; the bug read-guest-sheet had,
// fixed there in bc73ec4). Haiku answers a short turn in a few seconds.
// Without a limit a model that never answered kept the function running —
// and billed — until the platform cut it (150–400 s), long after the page
// had given up at 30 s (deadlineFor in src/lib/supabase.js). 25 s, under the
// page's 30, so the visitor gets OUR Hebrew note, not a client timeout.
// PACKAGE_ADVISOR_TIMEOUT_MS exists for qa/edgeFunctionsRun.mjs; not set in production.
const MODEL_TIMEOUT_MS = 25_000;

// The one retry of the claim on PGRST303 (below) waits this long first.
const CLAIM_RETRY_MS = 300;

/** The visitor's address, as Supabase's gateway passes it. Never stored: the
 *  database hashes it with a salt that is thrown away after a day.
 *
 *  ⚠️ NOT VERIFIED (review 14.12): whether the hosted gateway sets
 *  cf-connecting-ip, and whether it replaces or appends to an
 *  X-Forwarded-For the client sent. If the first X-Forwarded-For value is
 *  the client's own, a script can rotate it and skip the per-address
 *  ceilings — then only the global daily ceiling holds (a few shekels a day;
 *  it could also use up the day's turns and send real visitors to WhatsApp).
 *  Check once on the deployed function before relying on the per-address
 *  ceilings (WORKPLAN 181). */
function clientIp(h: Headers): string | null {
  const v = h.get("cf-connecting-ip") || (h.get("x-forwarded-for") ?? "").split(",")[0] || h.get("x-real-ip") || "";
  return v.trim().slice(0, 100) || null;
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  const appOrigins = Deno.env.get("APP_ORIGINS");
  const cors = corsHeaders(origin, appOrigins);
  const reply = (data: unknown, status = 200) => json(data, status, cors);
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);

  // Only the site's own pages. CORS alone constrains browsers; this also
  // turns away a bare script that sends no Origin. (One that forges it still
  // meets the ceilings below.)
  if (!cors["Access-Control-Allow-Origin"]) return reply({ error: "forbidden" }, 403);

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!apiKey || !serviceKey) return reply({ error: "not_configured", note: WHATSAPP }, 503);

  let body: unknown;
  try { body = await req.json(); } catch { return reply({ error: "invalid JSON body" }, 400); }
  const v = validateAdvisorRequest(body) as any;
  if (!v.ok) return reply({ error: v.error }, v.error === "too_long" ? 413 : 400);

  const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const claimTurn = () => admin.rpc("claim_advisor_turn", { p_ip: clientIp(req.headers), p_session: v.session });
  let { data: claim, error: claimError } = await claimTurn();
  // Live 15.12, twice in ~180 turns, each the first request after a pause:
  // 401 PGRST303 "JWT issued at future" — the token the gateway made is a
  // moment ahead of the database's clock. The claim never ran (it failed at
  // the token check), so trying again once is safe and counts the turn once.
  if (claimError?.code === "PGRST303") {
    console.error("claim_advisor_turn: PGRST303, retrying once");
    await new Promise((r) => setTimeout(r, CLAIM_RETRY_MS));
    ({ data: claim, error: claimError } = await claimTurn());
  }
  if (claimError) {
    // Not deployed yet, or the database is down: the page offers WhatsApp.
    console.error("claim_advisor_turn failed:", claimError.code ?? "", claimError.message ?? "");
    return reply({ error: "unavailable", note: WHATSAPP }, 503);
  }
  if (!claim?.ok) {
    return reply({ error: "limit", reason: String(claim?.reason ?? ""), note: "לשאלות נוספות — " + WHATSAPP }, 429);
  }

  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: AbortSignal.timeout(Number(Deno.env.get("PACKAGE_ADVISOR_TIMEOUT_MS")) || MODEL_TIMEOUT_MS),
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: ADVISOR_MODEL,
        max_tokens: 700,
        // A short answer from a page of facts: no thinking, low effort.
        thinking: { type: "disabled" },
        output_config: { effort: "low", format: { type: "json_schema", schema: ADVISOR_SCHEMA } },
        // Two blocks: rules + facts (cached, the same for everyone), then this
        // visitor (after the breakpoint). See advisorSystemBlocks.
        system: advisorSystemBlocks(v.context, undefined, v.messages),
        messages: modelMessages(v.messages),
      }),
    });
    if (!res.ok) {
      // The status and Anthropic's body go to the log; never the visitor's words.
      console.error("Anthropic API error:", res.status, await res.text());
      return reply({ error: "model_unavailable", note: WHATSAPP }, 502);
    }
    const result = await res.json() as any;
    const u = result.usage ?? {};
    console.log("package-advisor usage:", JSON.stringify({
      input: u.input_tokens ?? null, output: u.output_tokens ?? null,
      cache_read: u.cache_read_input_tokens ?? null, cache_write: u.cache_creation_input_tokens ?? null,
    }));
    if (result.stop_reason === "refusal") {
      console.error("package-advisor refused:", JSON.stringify(result.stop_details?.category ?? null));
      return reply({ error: "refused", note: WHATSAPP }, 422);
    }
    const text: string = (result.content ?? []).find((b: any) => b?.type === "text")?.text ?? "";
    let parsed: unknown = null;
    try { parsed = JSON.parse(text); } catch { /* handled below */ }
    const out = normalizeAdvisorAnswer(parsed);
    if (!out) {
      console.error("package-advisor: unreadable answer", result.stop_reason ?? "");
      return reply({ error: "unreadable_result", note: WHATSAPP }, 502);
    }
    return reply(out);
  } catch (err: any) {
    if (err?.name === "TimeoutError") {
      console.error("package-advisor: the model did not answer in time");
      return reply({ error: "model_timeout", note: "התשובה מתעכבת. " + WHATSAPP }, 504);
    }
    console.error("package-advisor error:", err?.name ?? "error");
    return reply({ error: "failed", note: WHATSAPP }, 500);
  }
});
