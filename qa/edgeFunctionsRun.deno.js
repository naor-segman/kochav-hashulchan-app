// Driver for qa/edgeFunctionsRun.mjs — runs ONE Supabase function's handler in
// Deno with every outbound request (Supabase, Anthropic, Stripe) answered by a
// stub, and prints one JSON line per scenario. Not run on its own.
//
//   deno run -A edgeFunctionsRun.deno.js <function-name>   (from the rewritten copy)

const fnName = Deno.args[0];
const ENV = {
  SUPABASE_URL: "http://supabase.test", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service",
  APP_ORIGINS: "https://plan.unica-events.co.il", ANTHROPIC_API_KEY: "sk-test",
  STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_test", STRIPE_PRO_PRICE_ID: "price_pro",
};
const setEnv = (over = {}) => {
  for (const [k, v] of Object.entries({ ...ENV, ...over })) v === null ? Deno.env.delete(k) : Deno.env.set(k, v);
};
setEnv();

const SECRET = "SECRET-DETAIL-7f3a";          // must never reach a caller
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const HANG = Symbol("hang");
const HARNESS_WAIT_MS = 4000;   // a scenario still running after this is reported as hung
let calls = [];
let sent = null;          // the body of the last request to Anthropic
let rpc = null;           // the body of the last AI claim (164)
let route = () => null;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const u = new URL(url);
  const key = `${(init.method || (input instanceof Request ? input.method : "GET")).toUpperCase()} ${u.host}${u.pathname}`;
  calls.push(key);
  if (key.includes("anthropic")) { try { sent = JSON.parse(init.body); } catch { sent = null; } }
  if (key.includes("/rpc/claim_")) { try { rpc = JSON.parse(init.body); } catch { rpc = null; } }
  const r = await route(key, init);
  // "hang": the upstream never answers — only the caller's AbortSignal ends it,
  // the way a real fetch ends (153, 14.12: a model that does not answer).
  if (r === HANG) {
    return new Promise((_, reject) => {
      const sig = init.signal;
      if (sig?.aborted) return reject(sig.reason);
      sig?.addEventListener("abort", () => reject(sig.reason));
    });
  }
  if (r instanceof Error) throw r;
  if (r) return r;
  if (key.includes("/auth/v1/user")) return json({ id: "11111111-1111-4111-8111-111111111111", email: "host@x.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" });
  if (key.includes("/rpc/claim_ai_call") || key.includes("/rpc/claim_ai_event_call")) return json(29);
  if (key.includes("/rpc/claim_advisor_turn")) return json({ ok: true, remaining: 399 });
  return json({});
};

let handler;
Deno.serve = (h) => { handler = typeof h === "function" ? h : h.handler; return { finished: Promise.resolve(), shutdown() {}, ref() {}, unref() {}, addr: {} }; };
await import(`./${fnName}/index.ts`);

const ORIGIN = "https://plan.unica-events.co.il";
async function scenario(name, { method = "POST", body = "{}", origin = ORIGIN, headers = {}, env = {}, routes = () => null } = {}) {
  setEnv(env);
  calls = [];
  sent = null;
  rpc = null;
  route = routes;
  const h = new Headers({ "content-type": "application/json", Authorization: "Bearer jwt", ...headers });
  if (origin) h.set("Origin", origin);
  let res;
  const t0 = Date.now();
  try {
    let timer;
    res = await Promise.race([
      handler(new Request("http://fn.test/", { method, headers: h, body: method === "OPTIONS" ? undefined : body })),
      new Promise((resolve) => { timer = setTimeout(() => resolve(HANG), HARNESS_WAIT_MS); }),
    ]);
    clearTimeout(timer);
  } catch (e) {
    console.log(JSON.stringify({ name, threw: String(e) }));
    return;
  }
  if (res === HANG) { console.log(JSON.stringify({ name, hung: true, ms: Date.now() - t0, calls })); return; }
  const text = await res.text();
  console.log(JSON.stringify({
    name, status: res.status, body: text, ms: Date.now() - t0, acao: res.headers.get("access-control-allow-origin"),
    vary: res.headers.get("vary"), calls, rpc, leaked: text.includes(SECRET),
    sent: sent && { model: sent.model, max_tokens: sent.max_tokens, output_config: sent.output_config,
                    prompt: (typeof sent.messages?.[0]?.content === "string" ? sent.messages[0].content
                      : sent.messages?.[0]?.content?.find?.((b) => b.type === "text")?.text) ?? null,
                    thinking: sent.thinking ?? null,
                    system: typeof sent.system === "string" ? sent.system
                      : Array.isArray(sent.system) ? sent.system.map((b) => b?.text ?? "").join("\n\n") : null,
                    // package-advisor sends system as blocks (prompt caching, 14.12)
                    systemBlocks: Array.isArray(sent.system)
                      ? sent.system.map((b) => ({ cache: b?.cache_control?.type ?? null, text: b?.text ?? "" })) : null,
                    roles: Array.isArray(sent.messages) ? sent.messages.map((m) => m.role) : null },
  }));
}

// Every request names its event since 12.12 (164: the per-user path is gone).
const img = JSON.stringify({ imageBase64: "aGVsbG8=", mimeType: "image/jpeg", eventId: "33333333-3333-4333-8333-333333333333" });
const imgNoEvent = JSON.stringify({ imageBase64: "aGVsbG8=", mimeType: "image/jpeg" });
const anthropicOk = (text) => json({ content: [{ type: "text", text }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } });
// 158: Opus 5.5 thinks first, so the answer is NOT content[0].
const anthropicThought = (text) => json({ content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } });
const RICH = JSON.stringify({
  plan_type: "event_hall",
  tables: [
    { shape: "rect", seats: 12, seats_estimated: false, label: "7", x: 250, y: 200, length: 40, width: 100, angle: 90, confidence: "high" },
    { shape: "hexagon", seats: 10, seats_estimated: false, label: null, x: 500, y: 400, length: 60, width: 60, angle: 0, confidence: "low" },
  ],
  fixtures: [{ kind: "dancefloor", label: "רחבת ריקודים", x: 500, y: 600, length: 300, width: 200, angle: 0 },
             { kind: "piano", label: "פסנתר", x: 900, y: 100, length: 50, width: 40, angle: 0 }],
  note: null,
});
const stripeErr = () => json({ error: { type: "invalid_request_error", message: `No such customer: ${SECRET}` } }, 400);

if (fnName === "detect-floor-plan") {
  await scenario("no-key", { body: img, env: { ANTHROPIC_API_KEY: null } });
  await scenario("bad-json", { body: "{not json" });
  await scenario("no-fields", { body: "{}" });
  await scenario("too-large", { body: JSON.stringify({ imageBase64: "A".repeat(8_000_001), mimeType: "image/jpeg" }) });
  await scenario("bad-mime", { body: JSON.stringify({ imageBase64: "aGVsbG8=", mimeType: "text/html" }) });
  await scenario("ok", { body: img, routes: (k) => k.includes("anthropic") ? anthropicOk('{"tables":[{"index":1,"seats":10,"x":10,"y":10}]}') : null });
  await scenario("ok-rich", { body: JSON.stringify({ imageBase64: "aGVsbG8=", mimeType: "image/jpeg", width: 1000, height: 800, eventId: "33333333-3333-4333-8333-333333333333" }),
    routes: (k) => k.includes("anthropic") ? anthropicThought(RICH) : null });
  await scenario("refusal", { body: img, routes: (k) => k.includes("anthropic")
    ? json({ content: [], stop_reason: "refusal", stop_details: { type: "refusal", category: null, explanation: SECRET }, usage: {} }) : null });
  await scenario("user-limit", { body: img, routes: (k) => k.includes("claim_ai_event_call") ? json({ code: "53400", message: "rate limit reached" }, 400) : null });
  // 164 — the claim per event
  const EV = "33333333-3333-4333-8333-333333333333";
  const imgEv = JSON.stringify({ imageBase64: "aGVsbG8=", mimeType: "image/jpeg", eventId: EV });
  await scenario("event-ok", { body: imgEv, routes: (k) => k.includes("anthropic") ? anthropicOk('{"tables":[]}') : null });
  await scenario("event-limit", { body: imgEv, routes: (k) => k.includes("claim_ai_event_call") ? json({ code: "53400", message: "event ai limit reached" }, 400) : null });
  await scenario("event-not-found", { body: imgEv, routes: (k) => k.includes("claim_ai_event_call") ? json({ code: "P0002", message: "event not found" }, 400) : null });
  await scenario("no-event", { body: imgNoEvent, routes: (k) => k.includes("anthropic") ? anthropicOk('{"tables":[]}') : null });
  await scenario("event-bad-id", { body: JSON.stringify({ imageBase64: "aGVsbG8=", mimeType: "image/jpeg", eventId: "x'; drop" }) });
  await scenario("global-limit", { body: img, routes: (k) => k.includes("claim_ai_event_call") ? json({ code: "53400", message: "global ai limit reached" }, 400) : null });
  await scenario("model-garbage", { body: img, routes: (k) => k.includes("anthropic") ? anthropicOk(`not json ${SECRET}`) : null });
  await scenario("model-down", { body: img, routes: (k) => k.includes("anthropic") ? json({ error: { message: SECRET } }, 401) : null });
  await scenario("throws", { body: img, routes: (k) => k.includes("anthropic") ? new Error(SECRET) : null });
  await scenario("options-app", { method: "OPTIONS" });
  await scenario("options-evil", { method: "OPTIONS", origin: "https://evil.example" });
  await scenario("post-evil", { body: img, origin: "https://evil.example", routes: (k) => k.includes("anthropic") ? anthropicOk('{"tables":[]}') : null });
}

if (fnName === "read-guest-sheet") {
  const EV = "33333333-3333-4333-8333-333333333333";
  // Raw phones on purpose: the function must mask them again before the model.
  const rows = [["#", "עמודה 1", "עמודה 2"], ["1", "דנה כהן", "050-1234567"], ["2", "יוסי לוי", "052-7654321"]];
  const body = JSON.stringify({ rows, eventId: EV });
  const answer = JSON.stringify({ header_row: 0, columns: { name: 1, first_name: null, last_name: null, phone: 2, count: null, side: null, group: null, notes: null, companions: null }, note: null });
  await scenario("no-key", { body, env: { ANTHROPIC_API_KEY: null } });
  await scenario("bad-json", { body: "{not json" });
  await scenario("no-event", { body: JSON.stringify({ rows }) });
  await scenario("one-row", { body: JSON.stringify({ rows: [rows[0]], eventId: EV }) });
  await scenario("ok", { body, routes: (k) => k.includes("anthropic") ? anthropicOk(answer) : null });
  await scenario("event-limit", { body, routes: (k) => k.includes("claim_ai_event_call") ? json({ code: "53400", message: "event ai limit reached" }, 400) : null });
  await scenario("refusal", { body, routes: (k) => k.includes("anthropic")
    ? json({ content: [], stop_reason: "refusal", stop_details: { type: "refusal", explanation: SECRET }, usage: {} }) : null });
  await scenario("model-garbage", { body, routes: (k) => k.includes("anthropic") ? anthropicOk(`not json ${SECRET}`) : null });
  await scenario("model-down", { body, routes: (k) => k.includes("anthropic") ? json({ error: { message: SECRET } }, 401) : null });
  // 14.12 — the model never answers. The live platform cuts a function at its
  // wall-clock limit (150–400 s) with a body that is not ours.
  await scenario("model-hangs", { body, env: { READ_SHEET_TIMEOUT_MS: "300" }, routes: (k) => k.includes("anthropic") ? HANG : null });
  setEnv({ READ_SHEET_TIMEOUT_MS: null });
  await scenario("options-app", { method: "OPTIONS" });
  await scenario("options-evil", { method: "OPTIONS", origin: "https://evil.example" });
}

if (fnName === "create-checkout-session") {
  const body = JSON.stringify({ plan: "pro", returnUrl: `${ORIGIN}/events/x`, eventId: "22222222-2222-4222-8222-222222222222" });
  const db = (k) => k.includes("/rest/v1/events") ? json({ id: "22222222-2222-4222-8222-222222222222", name: "e" })
    : k.includes("/rest/v1/subscriptions") ? json([])
    : k.includes("/rest/v1/profiles") ? json({ stripe_customer_id: "cus_1", email: "host@x.test" }) : null;
  await scenario("stripe-error", { body, routes: (k) => db(k) ?? (k.includes("stripe.com") ? stripeErr() : null) });
  await scenario("stripe-throws", { body, routes: (k) => db(k) ?? (k.includes("stripe.com") ? new Error(SECRET) : null) });
  // Configuration and input errors (audit 3.10, leftovers): the plan value is
  // the caller's own, and a secret's NAME is the deployment's business.
  await scenario("bad-plan", { body: JSON.stringify({ plan: SECRET, returnUrl: `${ORIGIN}/events/x`, eventId: "22222222-2222-4222-8222-222222222222" }) });
  await scenario("no-origins", { body, env: { APP_ORIGINS: null } });
  await scenario("no-price", { body, env: { STRIPE_PRO_PRICE_ID: null } });
  await scenario("recurring-price", { body, routes: (k) => db(k) ?? (k.includes("stripe.com/v1/prices") ? json({ id: "price_pro", object: "price", recurring: { interval: "month" } }) : null) });
  setEnv();
  await scenario("options-app", { method: "OPTIONS" });
  await scenario("options-evil", { method: "OPTIONS", origin: "https://evil.example" });
}

if (fnName === "purge-event-photos") {
  const PURGE = "purge-secret-0123456789";
  const ev = "33333333-3333-4333-8333-333333333333";
  const due = (k) => k.includes("/rpc/photo_purge_due")
    ? json([{ event_id: ev, urls: [`http://supabase.test/storage/v1/object/public/event-site/${ev}/a.jpg`] }]) : null;
  const opt = { headers: { "x-purge-secret": PURGE }, env: { PURGE_SECRET: PURGE }, origin: null };
  await scenario("due-fails", { ...opt, routes: (k) => k.includes("/rpc/photo_purge_due") ? json({ code: "XX000", message: SECRET }, 500) : null });
  await scenario("remove-fails", { ...opt, routes: (k) => due(k) ?? (k.includes("/storage/v1/object") ? json({ statusCode: "500", error: SECRET, message: SECRET }, 500) : null) });
  await scenario("finalize-fails", { ...opt, routes: (k) => due(k) ?? (k.includes("/storage/v1/object") ? json([]) : k.includes("/rpc/photo_purge_finalize") ? json({ code: "XX000", message: SECRET }, 500) : null) });
  await scenario("purge-ok", { ...opt, routes: (k) => due(k) ?? (k.includes("/storage/v1/object") ? json([]) : null) });
  // 195.7a — the recycle bin: an event deleted 30 days ago loses its files, then the row.
  const binEv = "44444444-4444-4444-8444-444444444444";
  const noPhotos = (k) => k.includes("/rpc/photo_purge_due") ? json([]) : null;
  const binDue = (k) => noPhotos(k) ?? (k.includes("/rpc/event_bin_purge_due") ? json([{ event_id: binEv, objects: [
    { bucket: "event-site", name: `${binEv}/cover.jpg` }, { bucket: "vendor-files", name: `${binEv}/v1/quote.pdf` },
    { bucket: "event-site", name: `${ev}/not-this-event.jpg` }, { bucket: "avatars", name: `${binEv}/x.jpg` }] }]) : null);
  const binFin = (k) => k.includes("/rpc/event_bin_purge_finalize") ? json(true) : null;
  await scenario("bin-ok", { ...opt, routes: (k) => binDue(k) ?? binFin(k) ?? (k.includes("/storage/v1/object") ? json([]) : null) });
  await scenario("bin-remove-fails", { ...opt, routes: (k) => binDue(k) ?? binFin(k) ?? (k.includes("/storage/v1/object/vendor-files") ? json({ statusCode: "500", error: SECRET, message: SECRET }, 500) : k.includes("/storage/v1/object") ? json([]) : null) });
  await scenario("bin-not-migrated", { ...opt, routes: (k) => noPhotos(k) ?? (k.includes("/rpc/event_bin_purge_due") ? json({ code: "PGRST202", message: "not found" }, 404) : null) ?? (k.includes("/storage/v1/object") ? json([]) : null) });
}

if (fnName === "create-billing-portal") {
  const body = JSON.stringify({ returnUrl: `${ORIGIN}/account` });
  const db = (k) => k.includes("/rest/v1/profiles") ? json({ stripe_customer_id: "cus_1" }) : null;
  await scenario("stripe-error", { body, routes: (k) => db(k) ?? (k.includes("stripe.com") ? stripeErr() : null) });
  await scenario("options-app", { method: "OPTIONS" });
  await scenario("options-evil", { method: "OPTIONS", origin: "https://evil.example" });
}

if (fnName === "stripe-webhook") {
  await scenario("bad-signature", { body: '{"id":"evt_1"}', origin: null, headers: { "stripe-signature": `t=1,v1=${SECRET}` } });
}

if (fnName === "package-advisor") {
  // 181 part 2 — anonymous visitors. VISITOR-TEXT marks what they wrote: it
  // may reach the model, never the log.
  const conv = (extra = {}) => JSON.stringify({
    session: "conv-1234abcd",
    messages: [{ role: "user", text: "היי VISITOR-TEXT-9c1" }, { role: "assistant", text: "שלום! איך אפשר לעזור?" }, { role: "user", text: "איזו חבילה מתאימה לחתונה? VISITOR-TEXT-9c1" }],
    context: { type: "חתונה", records: "320" }, ...extra,
  });
  const fwd = { "x-forwarded-for": "203.0.113.7, 10.0.0.1" };
  const answer = JSON.stringify({ answer: "לחתונה של 320 רשומות הייתי ממליץ על רץ אוטומטי.", package: "auto", handoff: false });
  await scenario("options-app", { method: "OPTIONS" });
  await scenario("options-evil", { method: "OPTIONS", origin: "https://evil.example" });
  await scenario("get", { method: "GET", body: null });
  await scenario("no-origin", { body: conv(), origin: null, headers: fwd });
  await scenario("post-evil", { body: conv(), origin: "https://evil.example", headers: fwd });
  await scenario("no-key", { body: conv(), env: { ANTHROPIC_API_KEY: null } });
  await scenario("no-service-key", { body: conv(), env: { SUPABASE_SERVICE_ROLE_KEY: null } });
  await scenario("bad-json", { body: "{not json" });
  await scenario("bad-session", { body: conv({ session: "x" }) });
  await scenario("too-long", { body: JSON.stringify({ session: "conv-1234abcd", messages: [{ role: "user", text: "א".repeat(301) }] }) });
  await scenario("too-many", { body: JSON.stringify({ session: "conv-1234abcd", messages: Array.from({ length: 13 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", text: "ש" })) }) });
  await scenario("ok", { body: conv(), headers: fwd, routes: (k) => k.includes("anthropic") ? anthropicOk(answer) : null });
  await scenario("claim-missing", { body: conv(), headers: fwd, routes: (k) => k.includes("claim_advisor_turn")
    ? json({ code: "PGRST202", message: `Could not find the function ${SECRET}` }, 404) : null });
  await scenario("limit", { body: conv(), headers: fwd, routes: (k) => k.includes("claim_advisor_turn") ? json({ ok: false, reason: "ip_hour" }) : null });
  // 15.12 — live, twice in ~180 turns: the first claim after a pause came
  // back 401 PGRST303 "JWT issued at future" (a clock a moment apart). The
  // function retries that one code once; anything else is not retried.
  const jwtFuture = () => json({ code: "PGRST303", details: null, hint: null, message: "JWT issued at future" }, 401);
  let jwtFails = 0;
  await scenario("claim-jwt-once", { body: conv(), headers: fwd, routes: (k) => k.includes("claim_advisor_turn") && jwtFails++ === 0 ? jwtFuture()
    : k.includes("anthropic") ? anthropicOk(answer) : null });
  await scenario("claim-jwt-twice", { body: conv(), headers: fwd, routes: (k) => k.includes("claim_advisor_turn") ? jwtFuture() : null });
  await scenario("refusal", { body: conv(), routes: (k) => k.includes("anthropic")
    ? json({ content: [], stop_reason: "refusal", stop_details: { type: "refusal", category: null, explanation: SECRET }, usage: {} }) : null });
  await scenario("model-garbage", { body: conv(), routes: (k) => k.includes("anthropic") ? anthropicOk(`not json ${SECRET}`) : null });
  await scenario("model-empty", { body: conv(), routes: (k) => k.includes("anthropic") ? anthropicOk('{"answer":"   ","package":"auto","handoff":false}') : null });
  await scenario("model-down", { body: conv(), routes: (k) => k.includes("anthropic") ? json({ error: { message: SECRET } }, 401) : null });
  await scenario("throws", { body: conv(), routes: (k) => k.includes("anthropic") ? new Error(SECRET) : null });
  // Review 14.12 — the model never answers (the read-guest-sheet bug, bc73ec4).
  await scenario("model-hangs", { body: conv(), env: { PACKAGE_ADVISOR_TIMEOUT_MS: "300" }, routes: (k) => k.includes("anthropic") ? HANG : null });
  setEnv({ PACKAGE_ADVISOR_TIMEOUT_MS: null });
}
