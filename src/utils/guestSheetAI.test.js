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
