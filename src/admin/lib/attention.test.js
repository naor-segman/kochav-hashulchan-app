import { describe, it, expect } from "vitest";
import { buildAttentionItems } from "./attention.js";

/* "מחכה לכם" (176, spec §4.1): only real conditions, each linking to where
 * it is dealt with; a quiet system yields nothing. */
const quiet = { purchases: { past_due: 0 }, queue: { errors_unseen_groups: 0, feedback_unseen: 0, ai_today: 10, ai_cap: 300, ai_capped_events_7d: 0, near_cap_accounts: 0 } };

describe("buildAttentionItems", () => {
  it("a quiet system → no rows (the screen says 'הכל בסדר')", () => {
    expect(buildAttentionItems(quiet)).toEqual([]);
    expect(buildAttentionItems(null)).toEqual([]);
    expect(buildAttentionItems({})).toEqual([]);
  });
  it("each condition → one row, to its screen, red before warn", () => {
    const items = buildAttentionItems({ purchases: { past_due: 2 }, queue: { errors_unseen_groups: 1, feedback_unseen: 3, ai_today: 240, ai_cap: 300, ai_capped_events_7d: 1, near_cap_accounts: 4 } });
    expect(items.map((i) => [i.id, i.severity, i.to])).toEqual([
      ["errors", "red", "/admin/errors"],
      ["past_due", "red", "/admin/purchases?f=past_due"],
      ["feedback", "warn", "/admin/feedback"],
      ["ai_today", "warn", "/admin/limits"],
      ["ai_capped", "warn", "/admin/events?flag=ai_capped"],
      ["near_cap", "warn", "/admin/customers?f=near_cap"],
    ]);
    expect(items.find((i) => i.id === "ai_today").text).toBe("זיהויי ה־AI היום קרובים למגבלה היומית: 240 מתוך 300");
    expect(items.find((i) => i.id === "feedback").text).toBe("3 פניות חדשות מלקוחות");
    expect(items.find((i) => i.id === "errors").text).toMatch(/^סוג שגיאה חדש אחד/);
  });
  it("AI: under 80% of the cap is not a row; at the cap it is red", () => {
    expect(buildAttentionItems({ queue: { ai_today: 239, ai_cap: 300 } })).toEqual([]);
    expect(buildAttentionItems({ queue: { ai_today: 300, ai_cap: 300 } })[0]).toMatchObject({ id: "ai_today", severity: "red" });
    expect(buildAttentionItems({ queue: { ai_today: 50, ai_cap: null } })).toEqual([]);
  });
  it("numbers are in words with spaces, never 'a/b'", () => {
    const all = buildAttentionItems({ purchases: { past_due: 1200 }, queue: { errors_unseen_groups: 2, feedback_unseen: 1, ai_today: 4000, ai_cap: 5000, ai_capped_events_7d: 2, near_cap_accounts: 1 } });
    for (const i of all) expect(i.text).not.toMatch(/\d\/\d/);
    expect(all.find((i) => i.id === "past_due").text).toBe("1,200 רכישות שהתשלום עליהן נכשל");
  });
});
