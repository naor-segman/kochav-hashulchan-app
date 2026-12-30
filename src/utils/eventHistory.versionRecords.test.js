import { describe, it, expect, vi } from "vitest";

/* Review of 30.12 #3: restoring a version with more records than the package
 * is refused by the server (20261230100500, 'version_records' + a Hebrew
 * hint). The screen shows historyErrorNote(err) — it must be that sentence,
 * not "בדקו את החיבור". */
let rpcAnswer;
vi.mock("../lib/supabase.js", () => ({
  isSupabaseConfigured: true,
  supabase: { rpc: async () => rpcAnswer },
}));
const { restoreEventVersion, historyErrorNote } = await import("./eventHistory.js");

// Worded unlike the client's fallback, so the test sees which one was shown.
const HINT = "הגרסה הזו מכילה 150 רשומות — מעל החבילה (100).";

describe("a version over the package's records", () => {
  it("says the server's sentence, with the numbers", async () => {
    rpcAnswer = { data: null, error: { code: "P0001", message: "version_records: the version holds 150 records, the package 100", hint: HINT } };
    const err = await restoreEventVersion(7).catch((e) => e);
    expect(historyErrorNote(err)).toBe(HINT);
  });

  it("says it from the message alone when no hint came", () => {
    const note = historyErrorNote({ code: "P0001", message: "version_records: the version holds 120 records, the package 100" });
    expect(note).toContain("120 רשומות");
    expect(note).toContain("(100)");
  });

  it("anything else is unchanged", () => {
    expect(historyErrorNote({ code: "P0002" })).toBe("זה כבר לא נמצא — ייתכן שזה השתנה במכשיר אחר. רעננו את הדף.");
  });
});
