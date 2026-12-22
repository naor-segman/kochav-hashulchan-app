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
    expect(items.find((i) => i.id === "feedback").text).toBe("3 תקלות ופניות עוד לא טופלו");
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

describe("buildAttentionItems — health, MFA, orphans, the notice (spec night2 §2.4)", () => {
  const NOW = Date.parse("2026-12-14T08:00:00Z");
  const ago = (h) => new Date(NOW - h * 36e5).toISOString();
  const health = (over = {}) => ({
    purge: { heartbeat: { ok: true, at: ago(7), detail: { files_removed: 3 } }, cron_last: { at: ago(7), status: "succeeded" }, http: [] },
    orphans: { folders: 0, objects: 0, bytes: 0 }, notice: { active_now: false, kind: null, ends_at: null }, ...over,
  });
  const ids = (items) => items.map((i) => [i.id, i.severity, i.to]);

  it("a healthy system adds nothing; no health and an unknown MFA add nothing", () => {
    expect(buildAttentionItems(quiet, { health: health(), whoami: { mfaEnrolled: true }, now: NOW })).toEqual([]);
    expect(buildAttentionItems(quiet, { health: null, whoami: { mfaEnrolled: null }, now: NOW })).toEqual([]);
  });
  it("a failed purge is a red row to the health screen; a stale one too", () => {
    const failed = health({ purge: { heartbeat: { ok: false, at: ago(7) }, cron_last: null, http: [] } });
    expect(ids(buildAttentionItems(quiet, { health: failed, now: NOW }))).toEqual([["purge", "red", "/admin/health"]]);
    expect(buildAttentionItems(quiet, { health: failed, now: NOW })[0].text).toBe("הניקוי הלילי של התמונות נכשל");
    const stale = health({ purge: { heartbeat: { ok: true, at: ago(50) }, cron_last: null, http: [] } });
    expect(buildAttentionItems(quiet, { health: stale, now: NOW })[0].text).toBe("הניקוי הלילי לא רץ יותר מיממה");
  });
  it("cron 'succeeded' with no heartbeat is not a green light — and an unknown verdict is no row", () => {
    const unknown = health({ purge: { heartbeat: null, cron_last: null, http: null } });
    expect(buildAttentionItems(quiet, { health: unknown, now: NOW })).toEqual([]);
  });
  it("MFA off is red, to settings#mfa", () => {
    const items = buildAttentionItems(quiet, { whoami: { mfaEnrolled: false }, now: NOW });
    expect(ids(items)).toEqual([["mfa", "red", "/admin/settings#mfa"]]);
    expect(items[0].text).toBe("הכניסה לפאנל לא מוגנת בשני שלבים — מפעילים בהגדרות (2 דקות)");
  });
  it("orphans and an active notice are normal rows; the notice names its end in Israel time", () => {
    const items = buildAttentionItems(quiet, { health: health({ orphans: { objects: 7 }, notice: { active_now: true, kind: "maintenance", ends_at: "2026-12-14T09:00:00Z" } }), now: NOW });
    expect(ids(items)).toEqual([["orphans", "warn", "/admin/health"], ["notice", "warn", "/admin/notice"]]);
    expect(items[0].text).toBe("7 קבצים שלא שייכים לאף אירוע");
    expect(items[1].text).toBe("הודעה מוצגת ללקוחות עד 14.12.2026 בשעה 11:00");
    expect(buildAttentionItems(quiet, { health: health({ orphans: { objects: 1 }, notice: { active_now: true } }), now: NOW }).map((i) => i.text))
      .toEqual(["קובץ אחד שלא שייך לאף אירוע", "הודעה מוצגת ללקוחות"]);
  });
  it("red rows come before the overview's own warn rows", () => {
    const items = buildAttentionItems({ ...quiet, queue: { ...quiet.queue, feedback_unseen: 1 } }, { whoami: { mfaEnrolled: false }, now: NOW });
    expect(items.map((i) => i.id)).toEqual(["mfa", "feedback"]);
  });
});
