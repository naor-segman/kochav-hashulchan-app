import { describe, it, expect, vi } from "vitest";
import { sampleOf, requestSheetMapping } from "./guestSheetAI.js";
import { readGuestSheet } from "./guestSheetImport.js";

/* 153 — the AI step, only when the code found no column of names. */
const EV = "33333333-3333-4333-8333-333333333333";
const sheet = [
  ["רשימה"], [],
  ["#", "עמודה 1", "עמודה 2", "עמודה 3"],
  [1, "דנה כהן", "050-1234567", 2],
  [2, "יוסי לוי", "052-7654321", 3],
];

describe("sampleOf", () => {
  it("leaves empty rows out, and remembers where each sample row sits in the sheet", () => {
    const { rows, at } = sampleOf(sheet);
    expect(rows[1]).toEqual(["#", "עמודה 1", "עמודה 2", "עמודה 3"]);
    expect(at).toEqual([0, 2, 3, 4]);
    expect(JSON.stringify(rows)).not.toContain("1234567");
  });
});

describe("requestSheetMapping", () => {
  const sb = (result) => ({ functions: { invoke: vi.fn(async () => result) } });
  it("sends the masked sample and the event; the header row comes back in the sheet's numbering", async () => {
    const client = sb({ data: { headerRow: 1, columns: { name: 1, phone: 2, count: 3 }, note: null }, error: null });
    const m = await requestSheetMapping(client, sheet, EV);
    const [, { body }] = client.functions.invoke.mock.calls[0];
    expect(body.eventId).toBe(EV);
    expect(JSON.stringify(body.rows)).not.toMatch(/1234567|7654321/);
    expect(m).toEqual({ ok: true, columns: { name: 1, phone: 2, count: 3 }, headerRow: 2, note: null });
    // and the code reads every row with it
    const res = readGuestSheet(sheet, {}, m);
    expect(res.rows).toEqual([
      { name: "דנה כהן", phone: "0501234567", count: 2, companions: [] },
      { name: "יוסי לוי", phone: "0527654321", count: 3, companions: [] },
    ]);
  });
  it("no cloud id: nothing is sent", async () => {
    const client = sb({ data: {}, error: null });
    expect((await requestSheetMapping(client, sheet, null)).ok).toBe(false);
    expect(client.functions.invoke).not.toHaveBeenCalled();
  });
  it("the event's cap: the function's note, as a warning", async () => {
    const error = { context: { status: 429, json: async () => ({ error: "event_limit", note: "הגעתם למספר" }) } };
    expect(await requestSheetMapping(sb({ data: null, error }), sheet, EV)).toEqual({ ok: false, level: "warn", message: "הגעתם למספר" });
  });
  it("an answer with no name column is not a success", async () => {
    expect((await requestSheetMapping(sb({ data: { headerRow: null, columns: { phone: 2 } }, error: null }), sheet, EV)).ok).toBe(false);
  });
});

/* 14.12 — every way the call can fail, as supabase-js really hands it over
 * (FunctionsHttpError carries the Response; FunctionsFetchError the transport
 * error). The host reads Hebrew, never "Edge Function returned a non-2xx". */
describe("requestSheetMapping — failures, in Hebrew", async () => {
  const { FunctionsHttpError, FunctionsFetchError } = await import("@supabase/supabase-js");
  const sb = (result) => ({ functions: { invoke: vi.fn(async () => result) } });
  const httpErr = (status, body, type = "application/json") =>
    new FunctionsHttpError(new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": type } }));
  const english = /Edge Function|non-2xx|Failed to|Unauthorized|not_configured|invalid|fetch/i;
  const hebrew = /[א-ת]/;

  it("asks supabase-js to give up after 45 s (the function itself gives up at 30)", async () => {
    const client = sb({ data: { headerRow: 1, columns: { name: 1 }, note: null }, error: null });
    await requestSheetMapping(client, sheet, EV);
    expect(client.functions.invoke.mock.calls[0][1].timeout).toBe(45_000);
  });

  for (const [what, error, level] of [
    ["the platform cut the function (546, an HTML body)", httpErr(546, "<html>WORKER_LIMIT</html>", "text/html"), "err"],
    ["a gateway timeout with no body", httpErr(504, ""), "err"],
    ["the network, or the client's own timeout", new FunctionsFetchError(new DOMException("The operation was aborted.", "AbortError")), "err"],
    ["the key is not set on the server (503 not_configured, no note)", httpErr(503, { error: "not_configured" }), "err"],
  ]) {
    it(`${what}: a Hebrew sentence, nothing of the transport`, async () => {
      const m = await requestSheetMapping(sb({ data: null, error }), sheet, EV);
      expect(m.ok).toBe(false);
      expect(m.level).toBe(level);
      expect(m.message).toMatch(hebrew);
      expect(m.message).not.toMatch(english);
    });
  }

  it("a signed-out session (401): sign in again", async () => {
    const m = await requestSheetMapping(sb({ data: null, error: httpErr(401, { error: "Unauthorized" }) }), sheet, EV);
    expect(m.message).toMatch(/התחברו/);
    expect(m.message).not.toMatch(english);
  });

  it("the client itself throws: still Hebrew", async () => {
    const client = { functions: { invoke: vi.fn(async () => { throw new TypeError("Failed to fetch"); }) } };
    const m = await requestSheetMapping(client, sheet, EV);
    expect(m).toMatchObject({ ok: false, level: "err" });
    expect(m.message).toMatch(hebrew);
    expect(m.message).not.toMatch(english);
  });

  for (const [code, status, level] of [
    ["model_timeout", 504, "warn"], ["event_limit", 429, "warn"], ["rate_limited", 429, "warn"], ["event_not_found", 404, "warn"],
    ["refused", 422, "warn"], ["unreadable_result", 502, "warn"], ["model_unavailable", 502, "err"], ["read_failed", 500, "err"],
  ]) {
    it(`${code}: the function's own Hebrew note, as ${level}`, async () => {
      const note = `הערה של ${code}`;
      const m = await requestSheetMapping(sb({ data: null, error: httpErr(status, { error: code, note }) }), sheet, EV);
      expect(m).toEqual({ ok: false, level, message: note });
    });
  }
});
