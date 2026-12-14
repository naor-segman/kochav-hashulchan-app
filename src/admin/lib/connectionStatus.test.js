import { describe, it, expect } from "vitest";
import { connectionRows, PANEL_DOMAIN } from "./connectionStatus.js";

/* "מה מחובר" reads real state (spec night2 §2.5, 176). */
const row = (rows, key) => rows.find((r) => r.key === key);
const NOW = Date.parse("2026-12-14T10:00:00Z");

describe("connectionRows", () => {
  it("the panel domain: active only on the panel's own host", () => {
    expect(row(connectionRows({ hostname: PANEL_DOMAIN }), "domain")).toMatchObject({ state: "פעיל", tone: "ok", host: PANEL_DOMAIN });
    expect(row(connectionRows({ hostname: "ADMIN.plan.unica-events.co.il" }), "domain").tone).toBe("ok");
    const tmp = row(connectionRows({ hostname: "unica-plan-admin.netlify.app" }), "domain");
    expect(tmp).toMatchObject({ state: "פועל בכתובת הזמנית — הדומיין מחכה להגדרה", tone: "warn", host: "unica-plan-admin.netlify.app" });
    // The customer site's /admin (phase A) is not the panel's domain either.
    expect(row(connectionRows({ hostname: "plan.unica-events.co.il" }), "domain").tone).toBe("warn");
  });

  it("MFA from whoami; unknown → no row (never a guess)", () => {
    expect(row(connectionRows({ mfaEnrolled: true }), "mfa")).toMatchObject({ state: "מופעלת", tone: "ok" });
    expect(row(connectionRows({ mfaEnrolled: false }), "mfa")).toMatchObject({ state: "לא מופעלת", tone: "warn", to: "#mfa" });
    expect(row(connectionRows({ mfaEnrolled: null }), "mfa")).toBeUndefined();
    expect(row(connectionRows({}), "mfa")).toBeUndefined();
  });

  it("the notice: shown / scheduled / expired / off; notMigrated → no row; loading → no row", () => {
    const n = (over) => row(connectionRows({ notice: { data: { active: true, message: "x", ...over }, error: null }, now: NOW }), "notice");
    expect(n({}).state).toBe("מוצגת עכשיו ללקוחות");
    expect(n({ starts_at: "2026-12-15T10:00:00Z" }).state).toBe("מתוזמנת");
    expect(n({ ends_at: "2026-12-13T10:00:00Z" }).state).toBe("פג תוקף — לא מוצגת");
    expect(n({ active: false }).state).toBe("אין הודעה פעילה");
    expect(row(connectionRows({ notice: { data: null, error: { kind: "notMigrated" } } }), "notice")).toBeUndefined();
    expect(row(connectionRows({ notice: { data: null, error: null } }), "notice")).toBeUndefined();
    expect(row(connectionRows({ notice: { data: null, error: { kind: "network" } } }), "notice").state).toBe("לא הצלחנו לבדוק");
  });

  it("payments and emails stay stated facts; payments stays not connected (41 frozen)", () => {
    const rows = connectionRows({});
    expect(row(rows, "payments")).toMatchObject({ tone: "warn" });
    expect(row(rows, "payments").state).toMatch(/לא מחובר/);
    expect(row(rows, "emails").tone).toBe("ok");
    expect(rows.map((r) => r.key).slice(0, 4)).toEqual(["db", "payments", "emails", "domain"]);
  });
});
