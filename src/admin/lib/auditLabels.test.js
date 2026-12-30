import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { AUDIT_LABELS, auditLabel } from "./auditLabels.js";

/* Every action the migration can write to admin_audit_log has a Hebrew label
 * (176, spec §10.5) — read from the migration itself, so a new admin_log('…')
 * without a label fails here instead of showing "package.grant" to the owner. */
const sql = readFileSync(new URL("../../../supabase/migrations/20261213000100_admin_panel.sql", import.meta.url), "utf8");
const ops2 = readFileSync(new URL("../../../supabase/migrations/20261214200100_admin_ops_2.sql", import.meta.url), "utf8");
// 195.7b redefines finish (its begin list grows) and logs new actions.
const support = readFileSync(new URL("../../../supabase/migrations/20261222100200_support_tools.sql", import.meta.url), "utf8");
// 195.7a — the version restore and the undelete.
const history = readFileSync(new URL("../../../supabase/migrations/20261222100100_event_history.sql", import.meta.url), "utf8");
const records = readFileSync(new URL("../../../supabase/migrations/20261222100400_package_records.sql", import.meta.url), "utf8");   // 195.8
const paidLock = readFileSync(new URL("../../../supabase/migrations/20261230100100_paid_event_lock.sql", import.meta.url), "utf8");  // 13b
const round3 = readFileSync(new URL("../../../supabase/migrations/20261230100600_round3.sql", import.meta.url), "utf8");  // 195 round 3
// admin_user_action_begin logs 'user.' || p_action — a dynamic name the
// literal regex sees as "user."; the real names come from finish's list of
// begin actions, and each of those also gets a '.done' and a '.failed' row.
const beginList = (src) => (src.match(/b\.action not in \(([^)]*)\)/)?.[1] ?? "").match(/'([\w.]+)'/g)?.map((s) => s.slice(1, -1)) ?? [];
const beginActions = beginList(ops2);
const supportBegin = beginList(support);
const finishActions = beginActions.flatMap((a) => [`${a}.done`, `${a}.failed`]);
const logged = [...(sql + ops2 + history + support + records + paidLock + round3).matchAll(/admin_log\('([\w.]+)'/g)].map((m) => m[1]).filter((a) => !a.endsWith("."))
  .concat(beginActions, finishActions, supportBegin, supportBegin.flatMap((a) => [`${a}.done`, `${a}.failed`]));
const recorded = (sql.match(/p_action not in \(([^)]*)\)/)?.[1] ?? "").match(/'([\w.]+)'/g)?.map((s) => s.slice(1, -1)) ?? [];

describe("auditLabels", () => {
  it("read the migration (an empty list would pass anything)", () => {
    expect(logged.length).toBeGreaterThanOrEqual(10);
    expect(recorded).toEqual(["user.reset_email", "user.resend_confirm"]);
  });
  it("read admin_ops_2: the four begin actions, their finish rows, the notice and templates", () => {
    expect(beginActions).toEqual(["user.ban", "user.unban", "user.delete", "storage.cleanup_orphans"]);
    expect(finishActions).toHaveLength(8);
    for (const a of ["notice.set", "template.save", "template.delete", "storage.cleanup_orphans"]) expect(logged).toContain(a);
    // the dynamic name in begin is exactly 'user.' || one of the user actions
    expect(ops2).toMatch(/admin_log\('user\.' \|\| p_action/);
    expect(ops2).toMatch(/b\.action \|\| case when p_ok then '\.done' else '\.failed' end/);
  });
  it("read the support migration (195.7b): finish takes the three new actions too", () => {
    expect(supportBegin).toEqual([...beginActions, "user.confirm_email", "user.change_email", "user.self_delete"]);
    for (const a of ["feedback.status", "event.rotate_link", "event.transfer", "guests.export", "user.self_delete"]) expect(logged).toContain(a);
  });
  it("read the event history migration's two actions", () => {
    for (const a of ["event.restore_version", "event.undelete"]) expect(logged).toContain(a);
  });
  it("read the paid-event lock migration's admin delete (13b)", () => {
    expect(logged).toContain("event.delete");
  });
  it("read round 3's switch for the support assistant", () => {
    expect(logged).toContain("user.support_bot");
  });
  it("labels every action the server writes, the finish rows' .done / .failed included", () => {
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
    [{ action: "records.set", before: { records: null, purchased: 300 }, after: { records: 400 } }, "רשומות לאירוע: מ־ברירת המחדל ל־400 רשומות"],
    [{ action: "records.set", before: { records: 400 }, after: { records: null } }, "רשומות לאירוע: מ־400 רשומות ל־ברירת המחדל"],
    [{ action: "caps.update", before: { ai_daily_global_cap: 300, max_event_payload_bytes: 8e6 }, after: { ai_daily_global_cap: 400, max_event_payload_bytes: 12e6 } },
      "זיהויי AI ביום, לכל המערכת: מ־300 ל־400 · גודל אירוע: מ־8 מגה־בייט ל־12 מגה־בייט"],
    [{ action: "event_flag.set", before: { key: "k", value: null }, after: { key: "k", value: true } }, "k: מ־ברירת המחדל ל־פתוח"],
    [{ action: "role.set", before: { role: "user", email: "a@x.co" }, after: { role: "admin", email: "a@x.co" } }, "a@x.co: מ־לקוח ל־מנהל"],
    [{ action: "errors.mark", after: { seen: true, count: 3 } }, "3 דיווחים סומנו כנקראו"],
    [{ action: "guests.view", after: { guests: 312 } }, "הוצגו 312 שורות אורחים"],
    [{ action: "undo", after: { action: "ai_bonus.set" } }, "בוטל: זיהויי AI נוספים לאירוע"],
    [{ action: "notice.set", before: { active: false }, after: { active: true } }, "ההודעה הופעלה"],
    [{ action: "notice.set", before: { active: true }, after: { active: true } }, "ההודעה עודכנה"],
    [{ action: "user.delete", before: { email: "a@x.co", counts: { events: 2 } } }, "בקשה למחוק את a@x.co, 2 אירועים"],
    [{ action: "user.ban", before: { email: "a@x.co" } }, "בקשה לחסום את a@x.co"],
    [{ action: "user.delete.done", after: { of: 1, ok: true, files_removed: 7 } }, "בוצע, 7 קבצים נמחקו"],
    [{ action: "user.delete.failed", after: { of: 1, ok: false, files_removed: 3, error: "remove event-site: boom" } }, "לא הושלם, 3 קבצים כבר נמחקו"],
    [{ action: "user.ban.failed", after: { of: 1, ok: false, files_removed: 0, error: "auth: x" } }, "לא הושלם"],
    [{ action: "storage.cleanup_orphans", before: { objects: 7, bytes: 377000 } }, "7 קבצים לניקוי"],
    [{ action: "template.save", before: null, after: { name: "חתונה" } }, "נוספה התבנית „חתונה”"],
    [{ action: "template.save", before: { name: "חתונה", is_active: true }, after: { name: "חתונה", is_active: false } }, "„חתונה” הושבתה"],
    [{ action: "template.delete", before: { name: "חתונה" } }, "נמחקה התבנית „חתונה”"],
    [{ action: "feedback.status", after: { status: "in_progress", count: 2 } }, "2 פניות סומנו „בטיפול”"],
    [{ action: "user.change_email", before: { email: "a@x.co", new_email: "b@x.co" } }, "מ־a@x.co ל־b@x.co"],
    [{ action: "event.rotate_link", after: { key: "rsvp" } }, "הוחלף הקישור „אישור הגעה” — הישן הפסיק לעבוד"],
    [{ action: "event.transfer", before: { email: "a@x.co" }, after: { email: "b@x.co" } }, "מ־a@x.co ל־b@x.co"],
    [{ action: "guests.export", after: { guests: 40 } }, "ירד קובץ עם 40 שורות אורחים"],
    [{ action: "user.self_delete", before: { email: "a@x.co", counts: { events: 1 } } }, "a@x.co, 1 אירועים"],
    [{ action: "event.restore_version", before: { version_id: 7, version_at: "2026-12-22T10:05:00Z" } }, "לגרסה מ־22.12.2026, 12:05"],
    [{ action: "event.undelete", before: { deleted_at: "2026-12-20T10:00:00Z" } }, "האירוע חזר לרשימת האירועים של הלקוח"],
    [{ action: "event.delete", before: { paid: true } }, "עבר לאירועים שנמחקו — היה לו חבילה פעילה"],
    [{ action: "event.delete", before: { paid: false } }, "עבר לאירועים שנמחקו של הלקוח"],
    [{ action: "user.support_bot", before: { enabled: false }, after: { enabled: true } }, "העוזר האוטומטי נפתח ללקוח"],
    [{ action: "user.support_bot", before: { enabled: true }, after: { enabled: false } }, "העוזר האוטומטי נסגר ללקוח"],
  ];
  it("each action reads as a sentence", () => {
    for (const [row, want] of rows) expect(auditChange(row), row.action).toBe(want);
  });
  it("covers every action the server writes that carries a change (finish rows included)", () => {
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
    expect(auditTargetLink({ target_type: "template", target_id: "t1" })).toBe("/admin/templates");
    expect(auditTargetLink({ target_type: "notice", target_id: "1" })).toBe("/admin/notice");
    expect(auditTargetLink({ target_type: "storage", target_id: null })).toBe("/admin/health");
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

