// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.117.2";
import { corsHeaders } from "../_shared/cors.js";
import { SHEET_MODEL, SHEET_SCHEMA, sheetPrompt, sheetSample, normalizeSheetMapping } from "../_shared/guestSheetMap.js";
// =============================================================================
// read-guest-sheet — Supabase Edge Function (WORKPLAN 153)
//
// Which column of a guest-list spreadsheet is which — called by the app ONLY
// when its own reader found no column of names (src/utils/guestSheetImport.js).
// The model sees the first 25 rows with the phone digits X'd out (masked by
// the app and again here) and answers with column numbers; the app reads
// every row itself.
//
// Request  (POST, JSON): { rows: string[][], eventId } — eventId is the event's
//          cloud id: AI use is capped per event (WORKPLAN 164).
// Response (JSON): { headerRow, columns: { name?, first?, last?, phone, count,
//          side, group, notes, companions }, note, remaining }
//
// Secret: ANTHROPIC_API_KEY (the same one detect-floor-plan uses).
// =============================================================================

function json(data: unknown, status = 200, cors: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// How long the model may take (14.12). Haiku answers a 25-row sample in a few
// seconds; without a limit a model that never answered held the host's
// "✦ AI מזהה את העמודות…" until the platform cut the function (150–400 s)
// with a body that is not ours, which the app showed in English.
// READ_SHEET_TIMEOUT_MS exists for qa/edgeFunctionsRun.mjs; not set in production.
const MODEL_TIMEOUT_MS = 30_000;

Deno.serve(async (req: Request) => {
  const cors = corsHeaders(req.headers.get("Origin"), Deno.env.get("APP_ORIGINS"));
  const reply = (data: unknown, status = 200) => json(data, status, cors);
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return reply({ error: "Unauthorized" }, 401);
  const supabaseUser = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_ANON_KEY") ?? "",
    { global: { headers: { Authorization: authHeader } } },
  );
  const { data: { user }, error: authError } = await supabaseUser.auth.getUser();
  if (authError || !user) return reply({ error: "Unauthorized" }, 401);

  // Everything free is checked before the claim, so a bad request never spends
  // one of the event's 30.
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) return reply({ error: "not_configured" }, 503);
  let rows: unknown, eventId: unknown;
  try {
    ({ rows, eventId } = await req.json() as { rows: unknown; eventId: unknown });
  } catch {
    return reply({ error: "invalid JSON body" }, 400);
  }
  if (typeof eventId !== "string" || !UUID.test(eventId)) return reply({ error: "invalid eventId" }, 400);
  const sample = sheetSample(rows as unknown[][]);
  if (sample.length < 2) return reply({ error: "no rows" }, 400);

  const { data: remaining, error: limitError } =
    await supabaseUser.rpc("claim_ai_event_call", { call_kind: "excel-import", for_event: eventId });
  if (limitError) {
    const msg = limitError.message ?? "";
    if (/event not found/i.test(msg)) {
      return reply({ error: "event_not_found", note: "האירוע עוד לא נשמר בחשבון. חכו רגע ונסו שוב." }, 404);
    }
    if (limitError.code === "53400" || /limit reached/i.test(msg)) {
      if (/event ai limit/i.test(msg)) {
        return reply({ error: "event_limit", note: "הגעתם למספר הקריאות של קבצים לאירוע הזה. כתבו לנו ונפתח לכם עוד." }, 429);
      }
      return reply({ error: "rate_limited", note: /global/i.test(msg)
        ? "השירות עמוס היום. נסו שוב מחר, או העתיקו את השמות מהקובץ והדביקו אותם."
        : "יותר מדי קבצים בשעה האחרונה. נסו שוב בעוד שעה." }, 429);
    }
    console.error("claim_ai_event_call failed:", limitError);
    return reply({ error: "Rate limit check failed" }, 503);
  }

  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: AbortSignal.timeout(Number(Deno.env.get("READ_SHEET_TIMEOUT_MS")) || MODEL_TIMEOUT_MS),
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: SHEET_MODEL,
        max_tokens: 2000,
        // A lookup, not a puzzle: no thinking, low effort.
        thinking: { type: "disabled" },
        output_config: { effort: "low", format: { type: "json_schema", schema: SHEET_SCHEMA } },
        messages: [{ role: "user", content: sheetPrompt(sample) }],
      }),
    });
    if (!res.ok) {
      console.error("Anthropic API error:", res.status, await res.text());
      return reply({ error: "model_unavailable", note: "הקריאה האוטומטית לא זמינה כרגע. נסו שוב בעוד כמה דקות." }, 502);
    }
    const result = await res.json() as any;
    const u = result.usage ?? {};
    console.log("read-guest-sheet usage:", JSON.stringify({ input: u.input_tokens ?? null, output: u.output_tokens ?? null }));
    if (result.stop_reason === "refusal") {
      console.error("read-guest-sheet refused:", JSON.stringify(result.stop_details ?? null));
      return reply({ error: "refused", note: "לא הצלחנו לקרוא את הקובץ. העתיקו את השמות והדביקו אותם." }, 422);
    }
    const text: string = (result.content ?? []).find((b: any) => b?.type === "text")?.text ?? "";
    let parsed: any;
    try { parsed = JSON.parse(text); } catch {
      console.error("read-guest-sheet: unreadable answer:", text);
      return reply({ error: "unreadable_result", note: "לא הצלחנו לקרוא את הקובץ. נסו את התבנית שלנו." }, 502);
    }
    const mapping = normalizeSheetMapping(parsed, sample);
    return reply({ ...mapping, remaining: typeof remaining === "number" ? remaining : null });
  } catch (err: any) {
    if (err?.name === "TimeoutError") {
      console.error("read-guest-sheet: the model did not answer in time");
      return reply({ error: "model_timeout", note: "הקריאה האוטומטית לוקחת יותר מדי זמן. נסו שוב בעוד רגע, או העתיקו את השמות והדביקו אותם." }, 504);
    }
    console.error("read-guest-sheet error:", err?.message ?? err);
    return reply({ error: "read_failed", note: "הקריאה נכשלה. נסו שוב בעוד רגע." }, 500);
  }
});
