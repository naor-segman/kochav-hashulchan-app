import { describe, it, expect } from "vitest";
import { askAdvisor, newConversationId } from "./packageAdvisorClient.js";

/* 181 part 2 — the page must work before the function is deployed: every
 * failure is `{ ok: false }`, never a throw. */
const req = { session: "conv-1234abcd", messages: [{ role: "user", text: "היי" }], context: {} };
const httpError = (status, body) => ({ context: { status, json: async () => body } });
const client = (impl) => ({ functions: { invoke: impl } });

describe("askAdvisor (181)", () => {
  it("no Supabase in this build → WhatsApp", async () => {
    expect(await askAdvisor(null, req)).toEqual({ ok: false, capped: false });
  });
  it("calls package-advisor with the request, and returns the answer", async () => {
    let seen;
    const res = await askAdvisor(client(async (name, opts) => { seen = [name, opts.body]; return { data: { answer: " שלום ", package: "free", handoff: false }, error: null }; }), req);
    expect(seen).toEqual(["package-advisor", req]);
    expect(res).toEqual({ ok: true, answer: "שלום", package: "free", handoff: false });
  });
  it("a ceiling is told apart from everything else", async () => {
    expect(await askAdvisor(client(async () => ({ data: null, error: httpError(429, { error: "limit", note: "x" }) })), req)).toEqual({ ok: false, capped: true });
    expect(await askAdvisor(client(async () => ({ data: null, error: httpError(503, { error: "unavailable" }) })), req)).toEqual({ ok: false, capped: false });
  });
  it("not deployed (404 with no body), a throw, or an empty answer → WhatsApp, never a throw", async () => {
    expect(await askAdvisor(client(async () => ({ data: null, error: { message: "Failed to send a request", context: { status: 404, json: async () => { throw new Error("no body"); } } } })), req)).toEqual({ ok: false, capped: false });
    expect(await askAdvisor(client(async () => { throw new Error("offline"); }), req)).toEqual({ ok: false, capped: false });
    expect(await askAdvisor(client(async () => ({ data: { answer: "  " }, error: null })), req)).toEqual({ ok: false, capped: false });
  });
  it("a conversation id the server accepts", () => {
    expect(newConversationId()).toMatch(/^[A-Za-z0-9-]{8,64}$/);
  });
});
