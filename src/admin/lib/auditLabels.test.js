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
