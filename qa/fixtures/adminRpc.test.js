import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { FIXTURES, makeAdminState, answerRpc, IDS, answerAdminFunction, FUNCTION_MODES, HEALTH_VARIANTS } from "./adminRpc.js";

/* The admin RPC fixtures (176, spec §10.3) stay one-to-one with the functions
 * the migration grants, and behave like the server where a flow depends on it
 * (write → read back → undo, the stale-write conflict, PGRST202 when not
 * migrated). Their KEYS are compared with the real functions' output on
 * PostgreSQL by qa/adminRpcSql.mjs. */

// Every admin function a migration grants to `authenticated` — the ones the
// panel can call. The service-role-only ones (admin_user_action_finish, the
// path listers) are the edge function's, never the browser's.
const MIGS = ["20261213000100_admin_panel.sql", "20261214200100_admin_ops_2.sql", "20261222100100_event_history.sql", "20261222100200_support_tools.sql",
  "20261222100300_event_comanager.sql", "20261222100400_package_records.sql", "20261230100100_paid_event_lock.sql", "20261230100200_leads.sql",
  "20261230100600_round3.sql"];
const sql = MIGS.map((f) => readFileSync(new URL(`../../supabase/migrations/${f}`, import.meta.url), "utf8")).join("\n");
const granted = [...new Set([...sql.matchAll(/grant execute on function public\.(admin_\w+)\([^)]*\) to ([\w, ]+);/g)]
  .filter(m => m[2].split(/,\s*/).includes("authenticated")).map(m => m[1]))].sort();

describe("qa/fixtures/adminRpc.js", () => {
  it("has exactly one fixture per admin function the migrations grant to authenticated", () => {
    expect(granted.length).toBe(52);   // admin_delete_event (195.13c) + 34 + the event history's four (195.7a) + 6 support tools (195.7b) + the second manager's two (195.7c) + admin_event_records, admin_set_event_records (195.8) + admin_list_leads, admin_set_lead_status (195, 17) + admin_set_support_bot (195 round 3)
    expect(granted).not.toContain("admin_user_action_finish");
    expect(Object.keys(FIXTURES).sort()).toEqual(granted);
  });

  it("admin_set_support_bot (195 round 3): opens and closes the assistant for an account, one audit row per real change", () => {
    const s = makeAdminState();
    const yossi = IDS.customers[2] ?? IDS.U(2);
    expect(answerRpc("admin_user_detail", { p_id: yossi }, s).body.support_bot).toEqual({ access: null, granted: false, granted_at: null });
    const on = answerRpc("admin_set_support_bot", { p_user: yossi, p_enabled: true, p_note: "לקוח חשוב" }, s);
    expect(on.body).toMatchObject({ enabled: true, changed: true, access: "granted" });
    expect(answerRpc("admin_user_detail", { p_id: yossi }, s).body.support_bot).toMatchObject({ access: "granted", granted: true });
    expect(answerRpc("admin_set_support_bot", { p_user: yossi, p_enabled: true }, s).body).toMatchObject({ changed: false, audit_id: null });
    expect(answerRpc("admin_set_support_bot", { p_user: yossi, p_enabled: false }, s).body).toMatchObject({ enabled: false, changed: true, access: null });
    expect(answerRpc("admin_user_detail", { p_id: IDS.U(1) }, s).body.support_bot.access).toBe("paid");
    expect(answerRpc("admin_set_support_bot", { p_user: yossi }, s)).toMatchObject({ status: 400, body: { code: "22023" } });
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

  it("records (195.8): a number written is read back, the same number again logs nothing, null clears", () => {
    const s = makeAdminState();
    const ev = IDS.events[0];
    expect(answerRpc("admin_event_records", { p_event: ev }, s).body).toMatchObject({ purchased: 300, override: null, used: 270 });
    const w = answerRpc("admin_set_event_records", { p_event: ev, p_records: 400, p_note: "x" }, s);
    expect(w.body.audit_id).toBeTypeOf("number");
    expect(answerRpc("admin_event_records", { p_event: ev }, s).body.override).toBe(400);
    expect(answerRpc("admin_set_event_records", { p_event: ev, p_records: 400 }, s).body.audit_id).toBeNull();
    answerRpc("admin_set_event_records", { p_event: ev, p_records: null }, s);
    expect(answerRpc("admin_event_records", { p_event: ev }, s).body.override).toBeNull();
    expect(answerRpc("admin_set_event_records", { p_event: ev, p_records: 0 }, s)).toMatchObject({ status: 400, body: { code: "22023" } });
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

  // ── 20261214200100_admin_ops_2 and the admin-user-action function ──────────
  it("the notice: a save bumps the version, a stale one conflicts, and undo re-saves the before", () => {
    const st = makeAdminState();
    const n0 = answerRpc("admin_site_notice", {}, st).body;
    expect(n0).toMatchObject({ version: 0, active: false, shown_now: false });
    const w = answerRpc("admin_set_site_notice", { p: { active: true, kind: "maintenance", message: "  עבודות הלילה " }, p_expected_version: 0 }, st);
    expect(w.body).toMatchObject({ conflict: false, notice: { version: 1, message: "עבודות הלילה", shown_now: true } });
    expect(answerRpc("admin_set_site_notice", { p: { active: false }, p_expected_version: 0 }, st).body).toEqual({ conflict: true, version: 1 });
    expect(answerRpc("admin_set_site_notice", { p: { active: false, message: "" }, p_expected_version: 1 }, st).body.notice.shown_now).toBe(false);
    expect(st.audit.filter(r => r.action === "notice.set")).toHaveLength(2);
  });
  it("the notice refuses what the server refuses, in its words", () => {
    const st = makeAdminState();
    const bad = (p) => answerRpc("admin_set_site_notice", { p, p_expected_version: 0 }, st);
    expect(bad({ message: "א".repeat(241) }).body.message).toBe("ההודעה ארוכה מדי: עד 240 תווים");
    expect(bad({ link_url: "https://evil.example/" }).body.code).toBe("22023");
    expect(bad({ starts_at: "2027-01-02T10:00:00Z", ends_at: "2027-01-02T09:00:00Z" }).body.message).toMatch(/אחרי/);
    expect(bad({ active: true, message: " " }).body.message).toBe("הודעה פעילה צריכה טקסט");
  });
  it("admin_health answers every variant, and only `unknown` lacks a heartbeat", () => {
    for (const v of HEALTH_VARIANTS) {
      const h = answerRpc("admin_health", {}, makeAdminState({ health: v })).body;
      expect(Object.keys(h).sort(), v).toEqual(["accounts", "db_bytes", "generated_at", "notice", "orphans", "purge", "storage"]);
      expect(h.purge.heartbeat === null, v).toBe(v === "unknown");
    }
    expect(answerRpc("admin_health", {}, makeAdminState({ health: "failed" })).body.purge.http[0].status_code).toBe(500);
    expect(answerRpc("admin_health", {}, makeAdminState(), { notMigrated: true }).body.code).toBe("PGRST202");
  });
  it("templates: save inserts and updates with a conflict check; delete removes", () => {
    const st = makeAdminState();
    const [t1] = answerRpc("admin_list_templates", {}, st).body;
    expect(answerRpc("admin_save_template", { p: { id: t1.id, is_active: false }, p_expected_updated_at: "2000-01-01" }, st).body.conflict).toBe(true);
    const up = answerRpc("admin_save_template", { p: { id: t1.id, is_active: false }, p_expected_updated_at: t1.updated_at }, st).body;
    expect(up).toMatchObject({ conflict: false, template: { id: t1.id, is_active: false, name: t1.name } });
    const ins = answerRpc("admin_save_template", { p: { name: " חדשה ", sort_order: 3 }, p_expected_updated_at: null }, st).body;
    expect(ins.template.name).toBe("חדשה");
    expect(answerRpc("admin_list_templates", {}, st).body).toHaveLength(3);
    expect(answerRpc("admin_save_template", { p: { name: "" } }, st).body.code).toBe("22023");
    answerRpc("admin_delete_template", { p_id: ins.template.id }, st);
    expect(answerRpc("admin_list_templates", {}, st).body).toHaveLength(2);
    expect(st.audit.map(r => r.action).filter(a => a.startsWith("template."))).toEqual(["template.delete", "template.save", "template.save"]);
  });
  it("admin_list_admins carries mfa_enrolled from the state", () => {
    expect(answerRpc("admin_list_admins", {}, makeAdminState()).body[0].mfa_enrolled).toBe(false);
    expect(answerRpc("admin_list_admins", {}, makeAdminState({ mfaEnrolled: [IDS.ADMIN_ID] })).body[0].mfa_enrolled).toBe(true);
  });
  it("the function, ok mode: ban → the detail says banned → unban; delete removes the customer; two audit rows each", () => {
    const st = makeAdminState();
    const dana = IDS.customers[1];
    const email = "dana.cohen@example.com";
    expect(answerAdminFunction({ action: "ban", user_id: dana, confirm_email: email }, st)).toEqual({ status: 200, body: { ok: true, action: "ban", files_removed: 0 } });
    expect(Date.parse(answerRpc("admin_user_detail", { p_id: dana }, st).body.banned_until)).toBeGreaterThan(Date.now());
    expect(answerAdminFunction({ action: "ban", user_id: dana, confirm_email: email }, st)).toEqual({ status: 422, body: { code: "invalid", message: "החשבון כבר חסום" } });
    expect(answerAdminFunction({ action: "unban", user_id: dana, confirm_email: email }, st).status).toBe(200);
    expect(answerRpc("admin_user_detail", { p_id: dana }, st).body.banned_until).toBeNull();
    expect(answerAdminFunction({ action: "delete", user_id: dana, confirm_email: email }, st).status).toBe(200);
    expect(answerRpc("admin_user_detail", { p_id: dana }, st).status).toBe(404);
    expect(answerRpc("admin_list_users", {}, st).body.rows.some(r => r.id === dana)).toBe(false);
    expect(st.audit.slice(0, 6).map(r => r.action)).toEqual(["user.delete.done", "user.delete", "user.unban.done", "user.unban", "user.ban.done", "user.ban"]);
  });
  it("the function refuses the admin himself, another admin, a wrong email and a paid purchase", () => {
    const st = makeAdminState({ admins: [IDS.ADMIN_ID, IDS.customers[2]] });
    expect(answerAdminFunction({ action: "ban", user_id: IDS.ADMIN_ID, confirm_email: "owner@example.com" }, st).body.message).toMatch(/החשבון שלכם/);
    expect(answerAdminFunction({ action: "ban", user_id: IDS.customers[2], confirm_email: "yossi.levi@example.com" }, st).body.message).toMatch(/מנהל/);
    expect(answerAdminFunction({ action: "ban", user_id: IDS.customers[1], confirm_email: "x@example.com" }, st).body.message).toBe("האימייל שהוקלד לא תואם");
    expect(answerAdminFunction({ action: "delete", user_id: IDS.customers[4], confirm_email: "office@example.com" }, st).body.message).toMatch(/רכישה פעילה/);
  });
  it("cleanup_orphans empties the orphan line on the health screen", () => {
    const st = makeAdminState();
    expect(answerAdminFunction({ action: "cleanup_orphans" }, st).body.files_removed).toBe(7);
    expect(answerRpc("admin_health", {}, st).body.orphans.objects).toBe(0);
  });
  it("every non-ok mode answers what the real function answers — 404 only when not deployed", () => {
    const want = { notDeployed: 404, mfa: 403, forbidden: 403, invalid: 422, notMigrated: 503, failed: 500 };
    for (const m of FUNCTION_MODES.filter(m => m !== "ok")) expect(answerAdminFunction({ action: "ban" }, makeAdminState(), { mode: m }).status, m).toBe(want[m]);
  });
});
