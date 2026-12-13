import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { AUDIT_LABELS, auditLabel } from "./auditLabels.js";

/* Every action the migration can write to admin_audit_log has a Hebrew label
 * (176, spec §10.5) — read from the migration itself, so a new admin_log('…')
 * without a label fails here instead of showing "package.grant" to the owner. */
const sql = readFileSync(new URL("../../../supabase/migrations/20261213000100_admin_panel.sql", import.meta.url), "utf8");
const logged = [...sql.matchAll(/admin_log\('([\w.]+)'/g)].map((m) => m[1]);
const recorded = (sql.match(/p_action not in \(([^)]*)\)/)?.[1] ?? "").match(/'([\w.]+)'/g)?.map((s) => s.slice(1, -1)) ?? [];

describe("auditLabels", () => {
  it("read the migration (an empty list would pass anything)", () => {
    expect(logged.length).toBeGreaterThanOrEqual(10);
    expect(recorded).toEqual(["user.reset_email", "user.resend_confirm"]);
  });
  it("labels every action the server writes", () => {
    const missing = [...new Set([...logged, ...recorded])].filter((a) => !(a in AUDIT_LABELS));
    expect(missing).toEqual([]);
  });
  it("an unknown action is a neutral phrase, never the raw key", () => {
    expect(auditLabel("something.new")).toBe("פעולה אחרת");
    expect(auditLabel("toString")).toBe("פעולה אחרת");
  });
});

describe("auditChange — before → after in words, never a bare number line", async () => {
  const { auditChange, auditTargetLink } = await import("./auditLabels.js");
  const rows = [
    [{ action: "package.grant", after: { plan: "pro", event_id: "e1" } }, "ניתנה „רץ אוטומטי” לאירוע"],
    [{ action: "package.revoke", before: { plan: "enterprise" }, after: { plan: "enterprise" } }, "בוטלה „הכל עלינו — כולל שיחות”"],
    [{ action: "ai_bonus.set", before: { extra: 10 }, after: { extra: 15 } }, "תוספת זיהויים: מ־10 ל־15"],
    [{ action: "caps.update", before: { ai_daily_global_cap: 300, max_event_payload_bytes: 8e6 }, after: { ai_daily_global_cap: 400, max_event_payload_bytes: 12e6 } },
      "זיהויי AI ביום, לכל המערכת: מ־300 ל־400 · גודל אירוע: מ־8 מגה־בייט ל־12 מגה־בייט"],
    [{ action: "event_flag.set", before: { key: "k", value: null }, after: { key: "k", value: true } }, "k: מ־ברירת המחדל ל־פתוח"],
    [{ action: "role.set", before: { role: "user", email: "a@x.co" }, after: { role: "admin", email: "a@x.co" } }, "a@x.co: מ־לקוח ל־מנהל"],
    [{ action: "errors.mark", after: { seen: true, count: 3 } }, "3 דיווחים סומנו כנקראו"],
    [{ action: "guests.view", after: { guests: 312 } }, "הוצגו 312 שורות אורחים"],
    [{ action: "undo", after: { action: "ai_bonus.set" } }, "בוטל: זיהויי AI נוספים לאירוע"],
  ];
  it("each action reads as a sentence", () => {
    for (const [row, want] of rows) expect(auditChange(row), row.action).toBe(want);
  });
  it("covers every action the server writes that carries a change", () => {
    const silent = new Set(["user.reset_email", "user.resend_confirm"]);
    const missing = [...new Set(logged)].filter((a) => !silent.has(a) && auditChange({ action: a, before: {}, after: {} }) === "");
    expect(missing).toEqual([]);
  });
  it("no line is digits-slash-digits or a numbers-only arrow", () => {
    for (const [row] of rows) expect(auditChange(row)).not.toMatch(/\d\s*(\/|→)\s*\d/);
  });
  it("links a target to its screen", () => {
    expect(auditTargetLink({ target_type: "event", target_id: "e1" })).toBe("/admin/events/e1");
    expect(auditTargetLink({ target_type: "settings", target_id: "app_settings" })).toBe("/admin/limits");
    expect(auditTargetLink({ target_type: "nope" })).toBeNull();
  });
});

// Replaces activityConfig.test.js's metaSummary (WORKPLAN 114, deleted with the
// activity screen in track 4): a row that changed many fields must not show
// three and drop the rest silently.
describe("auditChange — a change to many fields names every one", async () => {
  const { auditChange } = await import("./auditLabels.js");
  const { CAPS } = await import("./capsConfig.js");
  it("caps.update touching all five caps and the notes reads all six", () => {
    const before = Object.fromEntries(CAPS.map((c) => [c.key, 1]));
    const after = Object.fromEntries(CAPS.map((c) => [c.key, 2]));
    const line = auditChange({ action: "caps.update", before: { ...before, system_notes: "" }, after: { ...after, system_notes: "x" } });
    for (const c of CAPS) expect(line, c.key).toContain(c.label);
    expect(line).toContain("ההערות לעצמכם עודכנו");
    expect(line.split(" · ")).toHaveLength(CAPS.length + 1);
  });
});

