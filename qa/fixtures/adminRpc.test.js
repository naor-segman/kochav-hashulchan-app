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

  it("'by event date' in 'all' orders like the server: upcoming from today, then the past most recent first, then undated (review 13.12)", () => {
    const rows = FIXTURES.admin_list_events({ p_when: "all", p_sort: "date" }, makeAdminState()).rows;
    const days = rows.map((r) => r.days);
    const firstPast = days.findIndex((d) => d !== null && d < 0);
    const firstNull = days.indexOf(null);
    expect(firstPast).toBeGreaterThan(0);
    expect(days.slice(0, firstPast)).toEqual([...days.slice(0, firstPast)].sort((a, b) => a - b));
    expect(days.slice(0, firstPast).every((d) => d >= 0)).toBe(true);
    expect(days.slice(firstPast, firstNull).every((d) => d < 0)).toBe(true);
    expect(days.slice(firstNull).every((d) => d === null)).toBe(true);
  });

  it("no fixture invents a revenue figure (there is no price column to sum)", () => {
    const s = makeAdminState();
    const text = JSON.stringify(Object.keys(FIXTURES).filter(n => !/^admin_(set|grant|revoke|mark|record|undo|event_guests)/.test(n))
      .map(n => answerRpc(n, { p_id: n === "admin_user_detail" ? IDS.customers[1] : IDS.events[0], p_q: "דנה" }, s).body));
    expect(text).not.toMatch(/revenue|₪|"price"/i);
  });

  it("pages like the server: a cursor continues after the last row, total only on the first page (176 track 2)", () => {
    const s = makeAdminState({ bulkCustomers: 120 });
    const p1 = answerRpc("admin_list_users", { p_limit: 50 }, s).body;
    expect(p1.rows).toHaveLength(50);
    expect(p1.total).toBe(125);
    const p2 = answerRpc("admin_list_users", { p_limit: 50, p_cursor: p1.next_cursor }, s).body;
    expect(p2.total).toBeNull();
    expect(p2.rows[0].id).not.toBe(p1.rows[49].id);
    const p3 = answerRpc("admin_list_users", { p_limit: 50, p_cursor: p2.next_cursor }, s).body;
    expect(p3.rows).toHaveLength(25);
    expect(p3.next_cursor).toBeNull();
    const ids = [...p1.rows, ...p2.rows, ...p3.rows].map((r) => r.id);
    expect(new Set(ids).size).toBe(125);
  });

  it("quiet mode leaves nothing in the overview's queue", () => {
    const q = answerRpc("admin_overview", {}, makeAdminState({ quiet: true })).body.queue;
    expect([q.errors_unseen_groups, q.feedback_unseen, q.ai_capped_events_7d, q.near_cap_accounts]).toEqual([0, 0, 0, 0]);
  });
});
