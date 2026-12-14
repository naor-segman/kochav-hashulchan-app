/* global Deno */
// Server for qa/excelAiOffline.mjs — runs read-guest-sheet's REAL handler
// behind a REAL HTTP listener on 127.0.0.1, so the app's own supabase-js
// client (in Node) calls it exactly as it calls the live function. Every
// request the handler makes OUT (Supabase auth, the AI claim, Anthropic) is
// answered here, from the scenario Node set last. Nothing leaves the machine.
// Not run on its own.
//
//   deno run -A excelAiOffline.deno.js <port>      (from the rewritten copy)

const port = Number(Deno.args[0]);
for (const [k, v] of Object.entries({
  SUPABASE_URL: "http://supabase.test", SUPABASE_ANON_KEY: "anon", APP_ORIGINS: "https://plan.unica-events.co.il",
  ANTHROPIC_API_KEY: "sk-test", READ_SHEET_TIMEOUT_MS: "800",
})) Deno.env.set(k, v);

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// What a Messages API reply looks like (structured output: the JSON is the
// text block; with thinking disabled there is no thinking block before it).
const message = (text, extra = {}) => ({
  id: "msg_01QAexcelAiOffline", type: "message", role: "assistant", model: "claude-haiku-5-5",
  content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null, stop_details: null,
  usage: { input_tokens: 1873, output_tokens: 61, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, service_tier: "standard" },
  ...extra,
});

let scenario = { claim: null, model: { kind: "answer", text: "{}" } };
let last = null;

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const u = new URL(url);
  const key = `${(init.method || "GET").toUpperCase()} ${u.host}${u.pathname}`;
  last.calls.push(key);
  if (u.host === "supabase.test" && u.pathname === "/auth/v1/user") {
    return json({ id: "11111111-1111-4111-8111-111111111111", email: "host@x.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" });
  }
  if (u.host === "supabase.test" && u.pathname === "/rest/v1/rpc/claim_ai_event_call") {
    last.rpc = JSON.parse(init.body);
    const c = scenario.claim;
    return c ? json(c.body, c.status) : json(29);
  }
  if (u.host === "api.anthropic.com") {
    last.sent = JSON.parse(init.body);
    last.headers = Object.fromEntries(new Headers(init.headers).entries());
    const m = scenario.model;
    if (m.kind === "answer") return json(message(m.text));
    if (m.kind === "message") return json({ ...message(""), ...m.message });
    if (m.kind === "status") return json(m.body, m.status);
    if (m.kind === "hang") {
      return new Promise((_, reject) => {
        const sig = init.signal;
        if (sig?.aborted) return reject(sig.reason);
        sig?.addEventListener("abort", () => reject(sig.reason));
      });
    }
    if (m.kind === "throw") throw new TypeError("connection reset");
  }
  last.unexpected = key;
  return json({ error: "unexpected request in the harness: " + key }, 599);
};
void realFetch;

let handler;
Deno.serve = ((orig) => (a, b) => {
  // The function's own Deno.serve(handler): keep the handler, open nothing.
  if (typeof a === "function") { handler = a; return { finished: Promise.resolve(), shutdown() {}, ref() {}, unref() {}, addr: {} }; }
  return orig(a, b);
})(Deno.serve.bind(Deno));
await import("./read-guest-sheet/index.ts");

Deno.serve({ port, hostname: "127.0.0.1", onListen: () => console.log(`READY ${port}`) }, async (req) => {
  const { pathname } = new URL(req.url);
  if (pathname === "/__scenario") { scenario = await req.json(); return json({ ok: true }); }
  if (pathname === "/__last") return json(last);
  if (pathname === "/functions/v1/read-guest-sheet") {
    last = { calls: [], rpc: null, sent: null, headers: null, unexpected: null, request: { method: req.method, headers: Object.fromEntries(req.headers.entries()) } };
    const body = await req.clone().text();
    last.request.body = body;
    return handler(req);
  }
  return json({ error: "no such path" }, 404);
});
