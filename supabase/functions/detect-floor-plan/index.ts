// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.117.2";
import { corsHeaders } from "../_shared/cors.js";
import { DETECT_MODEL, DETECTION_SCHEMA, detectionPrompt, normalizeDetection } from "../_shared/floorPlanDetect.js";
// =============================================================================
// detect-floor-plan — Supabase Edge Function
//
// Uses the Anthropic API (vision) to read a venue floor plan: every table with
// its shape, seats, printed number, size and angle, and the fixtures (dance
// floor, stage, bar…) — so the app can redraw the hall 1:1 in its own symbols
// (WORKPLAN 158). Prompt, schema and normalizer: ../_shared/floorPlanDetect.js.
//
// Request  (POST, JSON): { imageBase64, mimeType, width?, height?, eventId } —
//          the pixel size of the image as sent (without it positions are asked
//          in percent), and the cloud id of the event it is for: AI use is
//          capped per event (WORKPLAN 164, claim_ai_event_call).
// Response (JSON): { tables: [{ index, seats, x, y, shape, label, len, wid,
//          angle, seatsEstimated, confidence }], elements: [{ kind, label, x, y,
//          len, wid, angle }], planType, aspect, totalDetected, note, remaining }
//          — x/y/len/wid in percent; the first four table fields are the shape
//          older clients read.
//
// Required Edge Function secret (set in Supabase Dashboard → Settings → Edge Functions):
//   ANTHROPIC_API_KEY — sk-ant-api03-…
//
// Deploy:
//   supabase functions deploy detect-floor-plan
// =============================================================================

// CORS: the request's Origin is echoed only when it is in APP_ORIGINS — this
// answered `*` to every site until audit 3.10 (S6). See _shared/cors.js.
function json(data: unknown, status = 200, cors: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

Deno.serve(async (req: Request) => {
  const cors = corsHeaders(req.headers.get("Origin"), Deno.env.get("APP_ORIGINS"));
  const reply = (data: unknown, status = 200) => json(data, status, cors);

  if (req.method === "OPTIONS") {
    return new Response(null, { headers: cors });
  }

  // Every call spends the project's Anthropic key, so it has to belong to a
  // real signed-in user. Without this the endpoint was callable by anyone
  // holding the anon key — which ships in the browser bundle — from any origin,
  // in a loop, billed to us. The two billing functions already do exactly this.
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return reply({ error: "Unauthorized" }, 401);

  const supabaseUser = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_ANON_KEY") ?? "",
    { global: { headers: { Authorization: authHeader } } },
  );
  const { data: { user }, error: authError } = await supabaseUser.auth.getUser();
  if (authError || !user) return reply({ error: "Unauthorized" }, 401);

  // Everything that can be checked for free is checked BEFORE the claim (audit
  // 3.10, S4). The claim used to come first, so a request with no key
  // configured, no body or an oversized image still spent one of the host's
  // detections — and a missing key burned every host's daily quota.
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) {
    return reply({ error: "ANTHROPIC_API_KEY is not configured for this environment." }, 503);
  }

  let imageBase64: string, mimeType: string, width: unknown, height: unknown, eventId: unknown;
  try {
    ({ imageBase64, mimeType, width, height, eventId } =
      await req.json() as { imageBase64: string; mimeType: string; width?: unknown; height?: unknown; eventId?: unknown });
  } catch {
    return reply({ error: "invalid JSON body" }, 400);
  }
  if (!imageBase64 || !mimeType) {
    return reply({ error: "imageBase64 and mimeType are required" }, 400);
  }
  // ~8MB of base64 is a generous venue sketch and a hard stop on someone
  // pushing arbitrarily large bodies through a paid vision model.
  if (imageBase64.length > 8_000_000) {
    return reply({ error: "image too large" }, 413);
  }
  if (!ALLOWED_TYPES.has(mimeType)) {
    return reply({ error: `Unsupported MIME type: ${mimeType}` }, 400);
  }
  // The pixel size of the image AS SENT. Optional — a client from before 158
  // sends none, and the prompt then asks for percentages instead of pixels.
  const size = {
    width:  Number.isInteger(width)  ? width as number  : undefined,
    height: Number.isInteger(height) ? height as number : undefined,
  };

  // A signed-in user can still call this in a loop, and the only limit in front
  // of it was `canUseAI(plan)` — which runs in the BROWSER. A client-side gate
  // is a UI affordance, not a limit: this endpoint is reachable with curl and a
  // valid session. The count lives in Postgres, the check is atomic with the
  // insert, and the claim happens BEFORE the key is spent — not after, which
  // would rate-limit the response and still pay for the request.
  //
  // WORKPLAN 164 (owner, 10.12): the cap is per EVENT, for its whole life — 30
  // detections — never per day. Every request names its event; the old
  // per-user path (claim_ai_call) is gone (12.12 — the app that sends the
  // event has been live since 10.12, and nothing has used the old path since
  // 9.12). A request without one is told the event is not saved yet.
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (eventId === undefined || eventId === null || eventId === "") {
    return reply({ error: "event_not_found",
      note: "האירוע עוד לא נשמר בחשבון. חכו רגע ונסו שוב." }, 404);
  }
  if (!(typeof eventId === "string" && UUID.test(eventId))) {
    return reply({ error: "invalid eventId" }, 400);
  }
  const { data: remaining, error: limitError } =
    await supabaseUser.rpc("claim_ai_event_call", { call_kind: "detect-floor-plan", for_event: eventId });
  if (limitError && /event not found/i.test(limitError.message ?? "")) {
    return reply({ error: "event_not_found",
      note: "האירוע עוד לא נשמר בחשבון. חכו רגע ונסו שוב." }, 404);
  }
  if (limitError) {
    // 53400 is the code claim_ai_event_call raises at a ceiling. Anything else is a
    // real failure (function not deployed, database down) and must not be
    // reported to the host as "you have used your quota".
    const atLimit = limitError.code === "53400" ||
      /limit reached/i.test(limitError.message ?? "");
    if (atLimit) {
      // Two ceilings, two sentences: the host's own (10 an hour, 30 a day) and
      // the service-wide daily one (20261004000000_abuse_caps), which waiting
      // an hour does not lift.
      const global = /global/i.test(limitError.message ?? "");
      // The event's own share: stopped, and told to write to us — never asked
      // to pay. We open more for that event (ai_event_bonus).
      if (/event ai limit/i.test(limitError.message ?? "")) {
        return reply({ error: "event_limit",
          note: "הגעתם למספר הזיהויים לאירוע הזה. כתבו לנו ונפתח לכם עוד." }, 429);
      }
      return reply({ error: "rate_limited", note: global
        ? "שירות הזיהוי האוטומטי עמוס היום. נסו שוב מחר, או מקמו את השולחנות ידנית."
        : "יותר מדי בקשות זיהוי. נסו שוב בעוד שעה." }, 429);
    }
    console.error("claim_ai_event_call failed:", limitError);
    return reply({ error: "Rate limit check failed" }, 503);
  }

  try {
    const anthropicResponse = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key":         apiKey,
        "anthropic-version": "2023-06-01",
        "content-type":      "application/json",
      },
      body: JSON.stringify({
        // 158 (9.12): measured on 13 real maps, Opus 5.5 was the only model
        // that read the dense and the technical plans close to the truth and
        // told a symbol sheet from a hall; Haiku returned "tables" off both.
        // Thinking is always on for it; effort is set explicitly because its
        // default (medium) is not the same as other models' (high).
        model: DETECT_MODEL,
        // A ceiling, not a reservation — billed as generated. It covers the
        // model's thinking as well as the answer, and an answer now carries
        // shape, number, size and angle per table: ~3k tokens for 56 tables,
        // so a 200-table hall needs ~11k before any thinking. (At 2048 the old
        // answer was cut around 55 tables and reported as "unreadable".)
        max_tokens: 32000,
        output_config: {
          effort: "medium",
          // Structured output: the answer is guaranteed to parse against the
          // schema, so the fence-stripping and "unreadable" path below is for
          // a refusal or a cut answer only.
          format: { type: "json_schema", schema: DETECTION_SCHEMA },
        },
        messages: [{
          role: "user",
          content: [
            {
              type:   "image",
              source: { type: "base64", media_type: mimeType as any, data: imageBase64 },
            },
            { type: "text", text: detectionPrompt(size.width, size.height) },
          ],
        }],
      }),
    });

    if (!anthropicResponse.ok) {
      const errBody = await anthropicResponse.text();
      // The status and body (a bad key, an overloaded model) go to the log —
      // where 13.8's misconfigured key was finally found — not to the caller
      // (audit 3.10, S5). The host gets a sentence; the owner reads the log.
      console.error("Anthropic API error:", anthropicResponse.status, errBody);
      return reply({ error: "model_unavailable",
                    note: "הזיהוי האוטומטי לא זמין כרגע. נסו שוב בעוד כמה דקות." }, 502);
    }

    const result = await anthropicResponse.json() as any;

    // The only place the real cost of a detection is visible. An image's token
    // count depends on its pixel dimensions, so it cannot be predicted from the
    // code — without this line every cost figure is an estimate.
    const u = result.usage ?? {};
    console.log("detect-floor-plan usage:", JSON.stringify({
      input: u.input_tokens ?? null, output: u.output_tokens ?? null,
    }));

    // Truncation has to be caught before the parse, because it does not look
    // like truncation by the time it gets there — it looks like malformed JSON,
    // and reporting it that way sends the host looking for a problem with their
    // image when the problem is that the answer did not fit.
    if (result.stop_reason === "max_tokens") {
      console.error("detect-floor-plan truncated at max_tokens", u.output_tokens);
      return reply({ error: "too_many_tables",
                    note: "האולם גדול מכדי לזהות אותו בבת אחת. אפשר לצלם אותו בחלקים ולזהות כל חלק בנפרד." }, 422);
    }

    // A refusal carries no answer to read. Said plainly rather than as "an
    // unreadable result", which sends the host looking at their image.
    if (result.stop_reason === "refusal") {
      console.error("detect-floor-plan refused:", JSON.stringify(result.stop_details ?? null));
      return reply({ error: "refused",
                    note: "לא הצלחנו לקרוא את התמונה הזו. נסו תמונה אחרת של המפה, או מקמו את השולחנות ידנית." }, 422);
    }

    // The FIRST text block, not content[0]: with thinking on, content[0] is a
    // thinking block and the answer comes after it.
    const rawText: string =
      (result.content ?? []).find((b: any) => b?.type === "text")?.text ?? "";

    let parsed: any;
    try {
      const cleaned = rawText.replace(/```json?\n?/g, "").replace(/```\n?/g, "").trim();
      parsed = JSON.parse(cleaned);
    } catch {
      console.error("JSON parse failed on Anthropic response:", rawText);
      // The model's raw text stays in the log: it is not the caller's to read.
      return reply({ error: "unreadable_result",
                    note: "לא הצלחנו לקרוא את תוצאת הזיהוי. נסו תמונה ברורה יותר." }, 502);
    }

    const det = normalizeDetection(parsed, size);

    // `remaining` lets the screen say how many detections are left instead of
    // only saying "no" once the ceiling is hit.
    return reply({ ...det, totalDetected: det.tables.length,
                  remaining: typeof remaining === "number" ? remaining : null });

  } catch (err: any) {
    console.error("detect-floor-plan error:", err?.message ?? err);
    return reply({ error: "detect_failed", note: "הזיהוי נכשל. נסו שוב בעוד רגע." }, 500);
  }
});
