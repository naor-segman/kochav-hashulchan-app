import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { FIXTURES, makeAdminState, answerRpc, IDS } from "./adminRpc.js";

/* The admin RPC fixtures (176, spec §10.3) stay one-to-one with the functions
 * the migration grants, and behave like the server where a flow depends on it
 * (write → read back → undo, the stale-write conflict, PGRST202 when not
 * migrated). Their KEYS are compared with the real functions' output on
 * PostgreSQL by qa/adminRpcSql.mjs. */

const sql = readFileSync(new URL("../../supabase/migrations/20261213000100_admin_panel.sql", import.meta.url), "utf8");
const granted = [...new Set([...sql.matchAll(/grant execute on function public\.(admin_\w+)\(/g)].map(m => m[1]))].sort();

describe("qa/fixtures/adminRpc.js", () => {
  it("has exactly one fixture per admin function the migration grants", () => {
    expect(granted.length).toBe(27);
    expect(Object.keys(FIXTURES).sort()).toEqual(granted);
  });

  it("answers PGRST202 for everything in notMigrated mode, and for an unknown name", () => {
    const s = makeAdminState();
    expect(answerRpc("admin_overview", {}, s, { notMigrated: true })).toMatchObject({ status: 404, body: { code: "PGRST202" } });
    expect(answerRpc("admin_nope", {}, s)).toMatchObject({ status: 404, body: { code: "PGRST202" }, unmocked: true });
  });

  it("an AI bonus written is read back, and undo restores it", () => {
    const s = makeAdminState();
    const ev = IDS.events[0];
    const w = answerRpc("admin_set_ai_bonus", { p_event: ev, p_extra: 20, p_note: "x" }, s);
    expect(w.status).toBe(200);
    expect(answerRpc("admin_event_detail", { p_id: ev }, s).body.ai.bonus).toBe(20);
    expect(answerRpc("admin_undo", { p_audit_id: w.body.audit_id }, s).body.conflict).toBe(false);
    expect(answerRpc("admin_event_detail", { p_id: ev }, s).body.ai.bonus).toBe(10);
    expect(answerRpc("admin_undo", { p_audit_id: w.body.audit_id }, s).body).toEqual({ conflict: true, reason: "already_undone" });
  });

  it("out of bounds is a 22023 with the server's Hebrew message", () => {
    const r = answerRpc("admin_set_ai_bonus", { p_event: IDS.events[0], p_extra: 5000 }, makeAdminState());
    expect(r).toMatchObject({ status: 400, body: { code: "22023", message: "התוספת צריכה להיות בין 0 ל־1000" } });
  });

  it("a stale caps write is a conflict; a fresh one changes the value", () => {
    const s = makeAdminState();
    expect(answerRpc("admin_set_caps", { p_values: { ai_per_event_cap: 40 }, p_expected_updated_at: "2000-01-01" }, s).body.conflict).toBe(true);
    const ok = answerRpc("admin_set_caps", { p_values: { ai_per_event_cap: 40 }, p_expected_updated_at: s.capsUpdatedAt }, s);
    expect(ok.body.conflict).toBe(false);
    expect(answerRpc("admin_caps", {}, s).body.values.ai_per_event_cap).toBe(40);
  });

  it("removing yourself, or the last admin, is refused with the server's message", () => {
    const s = makeAdminState();
    expect(answerRpc("admin_set_role", { p_email: "owner@example.com", p_role: "user" }, s)).toMatchObject({ status: 403, body: { code: "42501" } });
    expect(answerRpc("admin_set_role", { p_email: "nobody@example.com", p_role: "admin" }, s).body.message).toMatch(/להירשם קודם/);
  });

  it("a paid purchase cannot be revoked here", () => {
    const s = makeAdminState();
    const paid = s.purchases.find(p => !p.is_manually_managed);
    expect(answerRpc("admin_revoke_package", { p_subscription: paid.id }, s)).toMatchObject({ status: 403, body: { message: "paid purchases are refunded through the provider" } });
  });

  it("no fixture invents a revenue figure (there is no price column to sum)", () => {
    const s = makeAdminState();
    const text = JSON.stringify(Object.keys(FIXTURES).filter(n => !/^admin_(set|grant|revoke|mark|record|undo|event_guests)/.test(n))
      .map(n => answerRpc(n, { p_id: n === "admin_user_detail" ? IDS.customers[1] : IDS.events[0], p_q: "דנה" }, s).body));
    expect(text).not.toMatch(/revenue|₪|"price"/i);
  });
});
