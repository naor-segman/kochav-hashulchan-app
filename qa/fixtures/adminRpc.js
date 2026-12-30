/* Answers for every admin_* RPC, in the shapes the real functions return
 * (supabase/migrations/20261213000100_admin_panel.sql, spec §5.2 / §5.3).
 *
 * Used by qa/adminRpcMock.mjs (the browser harness: page.route dispatches each
 * /rest/v1/rpc/<name> call here) and by unit tests. A fixture that drifts from
 * the server is how a mocked screen passes while the real one breaks, so
 * qa/adminRpcSql.mjs compares the KEYS of every read fixture with the real
 * function's output on PostgreSQL, and qa/fixtures/adminRpc.test.js checks
 * there is exactly one fixture per granted function.
 *
 * makeAdminState() holds what the write fixtures change (the AI bonus, the
 * caps, notes, roles…), so a flow can write, read back and undo. Each call
 * gets `(args, state)`; args are the RPC body, exactly as supabase-js sends it.
 *
 * All data is invented. Names are plausible Hebrew; emails use example.com.
 */

const NOW = Date.parse("2026-12-13T09:00:00Z");
const ago = (days, hours = 0) => new Date(NOW - days * 864e5 - hours * 36e5).toISOString();
const dateIn = (days) => new Date(NOW + days * 864e5).toISOString().slice(0, 10);

export const ADMIN_ID = "a0000000-0000-4000-8000-000000000001";
export const ADMIN_EMAIL = "owner@example.com";

const U = (n) => `u0000000-0000-4000-8000-${String(n).padStart(12, "0")}`.replace(/^u/, "c");
const E = (n) => `e0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const CUSTOMERS = [
  { id: ADMIN_ID, email: ADMIN_EMAIL, full_name: "בעל המערכת", role: "admin", created_at: ago(120), last_sign_in_at: ago(0, 1), email_confirmed_at: ago(120), banned_until: null, event_count: 1, best_plan: "free" },
  { id: U(1), email: "dana.cohen@example.com", full_name: "דנה כהן", role: "user", created_at: ago(2), last_sign_in_at: ago(0, 3), email_confirmed_at: ago(2), banned_until: null, event_count: 2, best_plan: "pro" },
  { id: U(2), email: "yossi.levi@example.com", full_name: "יוסי לוי", role: "user", created_at: ago(9), last_sign_in_at: ago(4), email_confirmed_at: ago(9), banned_until: null, event_count: 1, best_plan: "free" },
  { id: U(3), email: "romi@example.com", full_name: null, role: "user", created_at: ago(30), last_sign_in_at: null, email_confirmed_at: null, banned_until: null, event_count: 0, best_plan: "free" },
  { id: U(4), email: "office@example.com", full_name: "רכזת אירועים", role: "user", created_at: ago(61), last_sign_in_at: ago(20), email_confirmed_at: ago(61), banned_until: null, event_count: 1, best_plan: "enterprise" },
];

const EVENTS = [
  { id: E(1), name: "החתונה של דנה ויוסי", type: "חתונה", date: dateIn(12), days: 12, venue: "אולמי הגן", owner_id: U(1), owner_email: "dana.cohen@example.com", guest_count: 312, table_count: 31, seated_pct: 82, rsvp_count: 140, plan: "pro", has_override: true, updated_at: ago(0, 2), created_at: ago(2) },
  { id: E(2), name: "בר המצווה של איתי", type: "בר מצווה", date: dateIn(40), days: 40, venue: null, owner_id: U(1), owner_email: "dana.cohen@example.com", guest_count: 180, table_count: 18, seated_pct: 0, rsvp_count: 0, plan: "free", has_override: false, updated_at: ago(1), created_at: ago(1) },
  { id: E(3), name: "ברית של משפחת לוי", type: "ברית", date: null, days: null, venue: "בית הכנסת", owner_id: U(2), owner_email: "yossi.levi@example.com", guest_count: 60, table_count: 6, seated_pct: 50, rsvp_count: 12, plan: "free", has_override: false, updated_at: ago(4), created_at: ago(9) },
  { id: E(4), name: "כנס לקוחות 2027", type: "אירוע עסקי", date: dateIn(-3), days: -3, venue: "מרכז הכנסים", owner_id: U(4), owner_email: "office@example.com", guest_count: 420, table_count: 42, seated_pct: 100, rsvp_count: 390, plan: "enterprise", has_override: false, updated_at: ago(20), created_at: ago(61) },
  { id: E(5), name: "אירוע בדיקה", type: "חתונה", date: dateIn(100), days: 100, venue: null, owner_id: ADMIN_ID, owner_email: ADMIN_EMAIL, guest_count: 3, table_count: 1, seated_pct: 0, rsvp_count: 0, plan: "free", has_override: false, updated_at: ago(30), created_at: ago(100) },
];

const PURCHASES = [
  { id: "50000000-0000-4000-8000-000000000001", user_id: U(1), email: "dana.cohen@example.com", event_id: E(1), event_name: "החתונה של דנה ויוסי", plan: "pro", status: "active", display_status: "active", is_manually_managed: true, payment_past_due: false, scope: "event", event_deleted_at: null, created_at: ago(1), expires_at: null },
  { id: "50000000-0000-4000-8000-000000000002", user_id: U(4), email: "office@example.com", event_id: E(4), event_name: "כנס לקוחות 2027", plan: "enterprise", status: "active", display_status: "active", is_manually_managed: false, payment_past_due: false, scope: "event", event_deleted_at: null, created_at: ago(60), expires_at: null },
  { id: "50000000-0000-4000-8000-000000000003", user_id: U(2), email: "yossi.levi@example.com", event_id: null, event_name: null, plan: "pro", status: "cancelled", display_status: "cancelled", is_manually_managed: true, payment_past_due: false, scope: "account", event_deleted_at: null, created_at: ago(8), expires_at: ago(7) },
  // Paid, and its event was deleted: still "active" in the table, grants nothing (20260928000200).
  { id: "50000000-0000-4000-8000-000000000004", user_id: U(4), email: "office@example.com", event_id: null, event_name: null, plan: "pro", status: "active", display_status: "active", is_manually_managed: false, payment_past_due: false, scope: "event", event_deleted_at: ago(30), created_at: ago(90), expires_at: null },
];
/** What admin_list_purchases' summary and admin_overview count as live: the entitlement rule. */
const grants = (p) => p.display_status === "active" && (p.event_id || p.scope === "account");

const ERROR_GROUPS = [
  { id: "9b1d0a3f6c2e4b8a9d7f1e2c3b4a5d6e", fingerprint: "9b1d0a3f6c2e4b8a9d7f1e2c3b4a5d6e", message: "Object.hasOwn is not a function", kind: "render", route_norm: "/", count: 3, users: 0, first_at: "2026-08-31T12:35:16Z", last_at: "2026-09-03T21:46:57Z", unseen: 3,
    sample_stack: "TypeError: Object.hasOwn is not a function\n    at index-abc.js:1:2345", sample_agent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3945.130 Safari/537.36", routes: ["/"] },
];

const FEEDBACK = [
  { id: "f0000000-0000-4000-8000-000000000001", kind: "idea", message: "אפשר להוסיף כפתור הדפסה לרשימת השולחנות?", contact: "dana.cohen@example.com", route: "/events/x/tables", created_at: ago(0, 5), seen: false, user_id: U(1), user_email: "dana.cohen@example.com" },
  { id: "f0000000-0000-4000-8000-000000000002", kind: "bug", message: "הדף לא נטען בטלפון", contact: null, route: "/rsvp/abc", created_at: ago(3), seen: true, user_id: null, user_email: null },
];
/* 195.7b — what a report adds (20261222100200_support_tools): the event, the
   device, the mail's fate. One signed-in problem report, sent from an event. */
const REPORTS = [
  { id: "f0000000-0000-4000-8000-000000000003", kind: "bug", message: "השולחנות נעלמו אחרי שסידרתי את ההושבה", contact: "050-1234567", route: "/events/x/seating", created_at: ago(0, 1), seen: false, user_id: U(1), user_email: "dana.cohen@example.com",
    user_agent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile/15E148 Safari/604.1", device: "iPhone · Safari · 390×844",
    event_id: E(1), event_name: "החתונה של דנה ויוסי", mail: { support: "skipped", customer: "skipped", reason: "no_key", at: ago(0, 1) } },
];
/* 195 (17) — 20261230100200_leads: one of each source. */
const LEADS = [
  { id: "1ead0000-0000-4000-8000-000000000001", created_at: ago(0, 2), source: "form", contact: "michal.l@example.com", message: "מתכננים חתונה ל־400 איש בקיץ, אפשר לדבר?",
    context: { kind: "other", route: "/feedback" }, consent: false, status: "new", status_at: null, mail: { plan: "skipped", reason: "no_key", at: ago(0, 2) },
    user_id: null, user_email: null, signed_up_at: null, stage: null },
  { id: "1ead0000-0000-4000-8000-000000000002", created_at: ago(0, 6), source: "bot", contact: "052-7654321", message: "יש הנחה לבר מצווה?",
    context: { type: "בר מצווה", records: "220", transcript: "אתם: יש הנחה לבר מצווה?\nאנחנו: על הנחות נשמח לענות בוואטסאפ." }, consent: true, status: "new", status_at: null,
    mail: { plan: "sent", reason: null, at: ago(0, 6) }, user_id: null, user_email: null, signed_up_at: null, stage: null },
  { id: "1ead0000-0000-4000-8000-000000000003", created_at: ago(1), source: "signup", contact: null, message: null, context: { days: 1 }, consent: false,
    status: "in_progress", status_at: ago(0, 20), mail: null, user_id: U(2), user_email: "yossi.levi@example.com", signed_up_at: ago(9), stage: "no_purchase" },
];

const ALL_REPORTS = [...REPORTS, ...FEEDBACK.map((f) => ({ ...f, user_agent: null, device: null, event_id: null, event_name: null, mail: null }))];

/** Generated customers for paging flows ("הצגת עוד 50"): bulk-0 … bulk-(n-1), newest first after the named ones. */
function bulkCustomers(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: `b0000000-0000-4000-8000-${String(i).padStart(12, "0")}`, email: `bulk${i}@example.com`, full_name: `לקוח ${i}`, role: "user",
    created_at: ago(70 + i / 24), last_sign_in_at: null, email_confirmed_at: ago(70), banned_until: null, event_count: 0, best_plan: "free",
  }));
}

/**
 * The mutable part: what the write fixtures change.
 *   bulkCustomers  n extra customers, so a list has more than one page
 *   quiet          nothing waits: every error and feedback seen, no AI-capped event
 */
/* The switch catalog ships EMPTY in production (spec D3): a switch exists only
   with its server reader. Tests and the browser harness pass `catalog: true`
   to get two invented keys, so the three-position control and the number
   control can be driven without a real switch. */
const TEST_CATALOG = [
  { key: "test_switch", kind: "bool", default_value: false, label_he: "מתג בדיקה", help_he: "מתג שקיים רק בבדיקות.", guest_visible: false, min_int: null, max_int: null },
  { key: "test_number", kind: "int", default_value: 10, label_he: "מספר בדיקה", help_he: "מספר שקיים רק בבדיקות.", guest_visible: false, min_int: 0, max_int: 50 },
];

/* admin_health in the four states the health screen judges (spec night2
   §2.3): ok (a fresh ok heartbeat, 200 from pg_net), failed (a 500 newer than
   the last ok heartbeat), stale (the heartbeat is two days old), unknown (no
   heartbeat, no cron, no pg_net). `notMigrated` is answerRpc's option. */
export const HEALTH_VARIANTS = ["ok", "failed", "stale", "unknown"];
const ORPHANS = { folders: 1, objects: 7, bytes: 377000 };

export function makeAdminState({ bulkCustomers: bulk = 0, quiet = false, catalog = false, admins = null,
  health = "ok", mfaEnrolled = [], notice = null, templates = null } = {}) {
  return {
    // 20261214200100_admin_ops_2
    health: HEALTH_VARIANTS.includes(health) ? health : "ok",
    // A quiet day is quiet everywhere: the owner has MFA and no orphaned files.
    mfaEnrolled: quiet ? [...new Set([...mfaEnrolled, ADMIN_ID])] : [...mfaEnrolled],
    banned: {},
    deleted: [],
    orphans: quiet ? { folders: 0, objects: 0, bytes: 0 } : { ...ORPHANS },
    notice: { id: 1, active: false, kind: "info", message: "", link_url: null, link_label: null, starts_at: null, ends_at: null,
      version: 0, updated_at: ago(10), updated_by: null, ...(notice ?? {}) },
    templates: (templates ?? [
      { id: "70000000-0000-4000-8000-000000000001", name: "חתונה קלאסית", type: "חתונה", icon: "💍", description: "שולחנות עגולים של 10", sort_order: 1, is_active: true, created_at: ago(40), updated_at: ago(40) },
      { id: "70000000-0000-4000-8000-000000000002", name: "בר מצווה", type: "בר מצווה", icon: null, description: null, sort_order: 2, is_active: false, created_at: ago(30), updated_at: ago(5) },
    ]).map((t) => ({ ...t })),
    catalog: catalog ? TEST_CATALOG.map((c) => ({ ...c })) : [],
    extraCustomers: bulkCustomers(bulk),
    queuePatch: quiet ? { ai_capped_events_7d: 0, near_cap_accounts: 0 } : {},
    auditSeq: 100,
    audit: [
      { id: 99, at: ago(0, 6), actor: ADMIN_ID, actor_email: ADMIN_EMAIL, action: "package.grant", target_type: "event", target_id: E(1), before: null, after: { plan: "pro", event_id: E(1) }, note: "פיצוי על תקלה" },
    ],
    bonus: { [E(1)]: { extra: 10, note: "ביקשה בוואטסאפ" } },
    // 20261222100100_event_history (195.7a): per event, its versions; per
    // customer, the events in the bin.
    versions: {},
    // 20261222100300_event_comanager (195.7c): the second manager per event.
    managers: { [E(1)]: [{ user_id: U(2), email: "yossi.levi@example.com", since: ago(5) }] },
    // 20261230100600_round3: accounts the admin opened the support assistant for.
    supportBot: {},
    bin: { [U(1)]: [{ id: E(90), name: "החינה של דנה", type: "חינה", date: "2027-02-20", guest_count: 64, table_count: 7,
      deleted_at: ago(3), purge_at: ago(-27), restorable: true }] },
    // 20261222100400_package_records (195.8): the admin's number per event.
    records: {},
    flags: {},
    notes: {},
    caps: { ai_daily_global_cap: 300, ai_per_event_cap: 30, max_events_per_user: 500, max_event_payload_bytes: 8000000, max_user_payload_bytes: 100000000, system_notes: null },
    capsUpdatedAt: "2026-12-10T08:00:00.123456+00:00",
    admins: admins ?? [ADMIN_ID],
    feedbackSeen: Object.fromEntries(ALL_REPORTS.map((f) => [f.id, quiet ? true : f.seen])),
    // 195.7b: the three statuses; `seen` above follows them (done ⇔ seen).
    feedbackStatus: Object.fromEntries(ALL_REPORTS.map((f) => [f.id, quiet || f.seen ? "done" : "open"])),
    // 195 (17): lead id → status.
    leadStatus: Object.fromEntries(LEADS.map((l) => [l.id, l.status])),
    owners: {},       // event id → { id, email } after a transfer
    rotations: [],    // [event id, key] — admin_rotate_event_link
    errorsSeen: quiet ? Object.fromEntries(ERROR_GROUPS.map((g) => [g.fingerprint, true])) : {},
    purchases: PURCHASES.map((p) => ({ ...p })),
  };
}

/* Paging the way the admin_list_* functions do it: a cursor {k, id} names the
   last row shown; the next page starts after it; `total` only on the first page. */
const page = (rows, { limit = 50, cursor = null } = {}) => {
  const lim = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const start = cursor?.id ? rows.findIndex((r) => r.id === cursor.id) + 1 : 0;
  const out = rows.slice(start, start + lim);
  const last = out[out.length - 1];
  return {
    rows: out,
    next_cursor: start + lim < rows.length && last ? { k: last.created_at ?? last.updated_at ?? null, id: last.id } : null,
    total: cursor ? null : rows.length,
    total_capped: false,
  };
};
const audit = (state, action, target_type, target_id, before, after, note = null) => {
  const row = { id: ++state.auditSeq, at: new Date().toISOString(), actor: ADMIN_ID, actor_email: ADMIN_EMAIL, action, target_type, target_id, before, after, note };
  state.audit.unshift(row);
  return row.id;
};
const like = (q, ...fields) => (r) => !q || q.length < 2 || fields.some((f) => String(r[f] ?? "").toLowerCase().includes(q.toLowerCase()));
const invalid = (message) => { const e = new Error(message); e.rpc = { status: 400, body: { code: "22023", message, details: null, hint: null } }; throw e; };
const forbidden = (message) => { const e = new Error(message); e.rpc = { status: 403, body: { code: "42501", message, details: null, hint: null } }; throw e; };
const notFound = () => { const e = new Error("not found"); e.rpc = { status: 404, body: { code: "P0002", message: "not found", details: null, hint: null } }; throw e; };

const recordsUsedFor = (eventId) => (eventId === E(1) ? 270 : eventId === E(2) ? 12 : 0);
const usedFor = (eventId) => (eventId === E(1) ? 38 : eventId === E(2) ? 4 : 0);

export const FIXTURES = {
  // ── reads ──────────────────────────────────────────────────────────────────
  // mfa_enrolled follows the state (night2 §2.4: MFA off is a red queue row).
  admin_whoami: (_a, s) => ({ user_id: ADMIN_ID, role: "admin", email: ADMIN_EMAIL, aal: "aal1", mfa_enrolled: !!s?.mfaEnrolled?.includes(ADMIN_ID) }),

  admin_overview: (_a, s) => ({
    users: { total: CUSTOMERS.length, week: 1, month: 2 },
    events: { total: EVENTS.length, week_new: 2, next30: 1, this_week: 0 },
    purchases: { live: s.purchases.filter(grants).length, month: 1, past_due: 0 },
    queue: {
      errors_unseen_groups: ERROR_GROUPS.filter((g) => !s.errorsSeen[g.fingerprint]).length,
      feedback_unseen: Object.values(s.feedbackSeen).filter((v) => !v).length,
      ai_today: 41, ai_cap: s.caps.ai_daily_global_cap, ai_capped_events_7d: 1, near_cap_accounts: 0,
      ...(s.queuePatch ?? {}),
    },
    upcoming: EVENTS.filter((e) => e.days !== null && e.days >= 0).sort((a, b) => a.days - b.days).slice(0, 5)
      .map(({ id, name, date, days }) => ({ id, name, date, days })),
    recent_users: CUSTOMERS.slice().sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 5)
      .map(({ id, email, created_at, event_count }) => ({ id, email, created_at, events: event_count })),
    storage: { objects: 214, bytes: 187654321 },
    photo_purge: { last_run_at: ago(0, 7), last_status: "succeeded" },
    generated_at: new Date(NOW).toISOString(),
  }),

  admin_list_users: (a = {}, s) => {
    let rows = [...CUSTOMERS, ...(s.extraCustomers ?? [])].filter((c) => !s.deleted.includes(c.id))
      .map((c) => ({ ...c, role: s.admins.includes(c.id) ? "admin" : "user", banned_until: s.banned[c.id] ?? c.banned_until })).filter(like(a.p_q, "email", "full_name"));
    const f = a.p_filter || "all";
    if (f === "week") rows = rows.filter((r) => Date.parse(r.created_at) > NOW - 7 * 864e5);
    if (f === "with_events") rows = rows.filter((r) => r.event_count > 0);
    if (f === "no_events") rows = rows.filter((r) => r.event_count === 0);
    if (f === "paid") rows = rows.filter((r) => r.best_plan !== "free");
    if (f === "admins") rows = rows.filter((r) => r.role === "admin");
    if (f === "near_cap") rows = [];
    rows = rows.slice().sort((x, y) => y.created_at.localeCompare(x.created_at) || y.id.localeCompare(x.id));
    return page(rows, { limit: a.p_limit ?? 50, cursor: a.p_cursor });
  },

  admin_user_detail: (a = {}, s) => {
    const c = [...CUSTOMERS, ...(s.extraCustomers ?? [])].find((x) => x.id === a.p_id && !s.deleted.includes(x.id));
    if (!c) notFound();
    const profile = { ...c, banned_until: s.banned[c.id] ?? c.banned_until,
      email: s.emails?.[c.id] ?? c.email, email_confirmed_at: s.confirmed?.[c.id] ?? c.email_confirmed_at };
    delete profile.event_count;
    return {
      ...profile,
      role: s.admins.includes(c.id) ? "admin" : "user",
      events: EVENTS.filter((e) => (s.owners?.[e.id]?.id ?? e.owner_id) === c.id).map((e) => {
        const row = { ...e };
        for (const k of ["owner_id", "owner_email", "rsvp_count"]) delete row[k];
        return row;
      }),
      purchases: s.purchases.filter((p) => p.user_id === c.id).map((p) => ({
        id: p.id, event_id: p.event_id, event_name: p.event_name, plan: p.plan, status: p.status,
        is_manually_managed: p.is_manually_managed, payment_past_due: p.payment_past_due,
        scope: p.scope, event_deleted_at: p.event_deleted_at,
        created_at: p.created_at, expires_at: p.expires_at, live: p.display_status === "active" })),
      feedback: FEEDBACK.filter((f) => f.user_id === c.id).map(({ id, kind, message, route, created_at }) => ({ id, kind, message, route, created_at, seen: s.feedbackSeen[id] })),
      // The keys admin_user_detail's errors arm sends (checked against
      // production read-only, 14.12): one row for Dana so the screens and the
      // timeline have an error line to draw.
      errors: c.id === U(1) ? [{ id: "e1000000-0000-4000-8000-000000000001", kind: "render", message: "Object.hasOwn is not a function",
        route: "/events/x/tables", created_at: ago(1, 3), seen: false, fingerprint: ERROR_GROUPS[0].fingerprint }] : [],
      audit: s.audit.filter((r) => (r.target_type === "user" && r.target_id === c.id) || EVENTS.some((e) => e.owner_id === c.id && r.target_id === e.id)).slice(0, 20),
      note: s.notes[`user:${c.id}`] ?? null,
      // 20261230100600_round3 — the support assistant: who may use it
      // (support_bot_access: admin / paid / granted / null) and the admin's switch.
      support_bot: {
        access: s.admins.includes(c.id) ? "admin" : c.best_plan !== "free" ? "paid" : s.supportBot[c.id] ? "granted" : null,
        granted: !!s.supportBot[c.id],
        granted_at: s.supportBot[c.id]?.granted_at ?? null,
      },
    };
  },

  admin_list_events: (a = {}, s) => {
    // 195 review #4: binned events are out of the list unless "בסל המחזור"
    // (p_flag binned) asks for them; every row says deleted_at.
    if (a.p_flag === "binned") {
      const binned = Object.entries(s?.bin ?? {}).flatMap(([owner, list]) => list.map((b) => {
        const c = CUSTOMERS.find((x) => x.id === owner);
        return { id: b.id, name: b.name, type: b.type, date: b.date, days: null, venue: null, owner_id: owner, owner_email: c?.email ?? null,
          guest_count: b.guest_count, table_count: b.table_count, seated_pct: 0, rsvp_count: 0, plan: "free", has_override: false,
          updated_at: b.deleted_at, created_at: b.deleted_at, deleted_at: b.deleted_at };
      }));
      return page(binned, { limit: a.p_limit ?? 50, cursor: a.p_cursor });
    }
    let rows = EVENTS.filter(like(a.p_q, "name", "venue", "owner_email")).map((e) => ({ ...e, deleted_at: null }));
    const w = a.p_when || "all";
    if (w === "week") rows = rows.filter((r) => r.days !== null && r.days >= 0 && r.days <= 7);
    if (w === "30d") rows = rows.filter((r) => r.days !== null && r.days >= 0 && r.days <= 30);
    if (w === "past") rows = rows.filter((r) => r.days !== null && r.days < 0);
    if (w === "nodate") rows = rows.filter((r) => r.days === null);
    if (a.p_type) rows = rows.filter((r) => r.type === a.p_type);
    if (a.p_flag === "has_override") rows = rows.filter((r) => r.has_override);
    if (a.p_flag === "ai_capped") rows = rows.filter((r) => r.id === E(1));
    if (a.p_owner) rows = rows.filter((r) => r.owner_id === a.p_owner);
    // As the server orders it: upcoming from today ascending, then the past most
    // recent first, then undated (in "past" the server runs most recent first).
    const bucket = (r) => (r.days === null ? 2 : r.days >= 0 ? 0 : 1);
    if (a.p_sort === "date") rows = rows.slice().sort((x, y) => bucket(x) - bucket(y)
      || (bucket(x) === 1 || w === "past" ? (y.date ?? "").localeCompare(x.date ?? "") : (x.date ?? "").localeCompare(y.date ?? "")));
    if (a.p_sort === "created") rows = rows.slice().sort((x, y) => y.created_at.localeCompare(x.created_at));
    return page(rows, { limit: a.p_limit ?? 50, cursor: a.p_cursor });
  },

  admin_event_detail: (a = {}, s) => {
    const e = EVENTS.find((x) => x.id === a.p_id);
    if (!e) notFound();
    const ownerId = s.owners?.[e.id]?.id ?? e.owner_id;
    const owner = [...CUSTOMERS, ...(s.extraCustomers ?? [])].find((c) => c.id === ownerId);
    const bonus = s.bonus[e.id];
    return {
      id: e.id, name: e.name, type: e.type, date: e.date, days: e.days, venue: e.venue,
      guest_count: e.guest_count, table_count: e.table_count, seated_pct: e.seated_pct, version: 14,
      created_at: e.created_at, updated_at: e.updated_at, local_id: "loc-" + e.id.slice(-4),
      owner: { id: owner.id, email: owner.email, full_name: owner.full_name },
      plan: { plan: e.plan, source: e.plan === "free" ? null : e.id === E(1) ? "manual" : "paid" },
      tokens: { rsvp: true, invite: true, gift: false, hostess: true, collab: false, album: true },
      guest_tokens: { invite: "inv-" + e.id.slice(-4), rsvp: "rsvp-" + e.id.slice(-4), gift: null, album: "alb-" + e.id.slice(-4) },
      site_enabled: true,
      counts: { rsvp_yes: 98, rsvp_yes_guests: 140, rsvp_no: 21, rsvp_total: e.rsvp_count, submissions: 7, gifts: 0, album_photos: 23, collab_rows: 0 },
      ai: { by_kind: [{ kind: "detect-floor-plan", used: usedFor(e.id) }, { kind: "excel-import", used: 2 }], cap: s.caps.ai_per_event_cap, bonus: bonus?.extra ?? 0, bonus_note: bonus?.note ?? null },
      tables: Array.from({ length: Math.min(e.table_count, 12) }, (_, i) => ({ id: "t" + (i + 1), name: "שולחן " + (i + 1), capacity: i === 11 ? 12 : 10, shape: i % 4 === 3 ? "rect" : "round", seated: i < 8 ? 10 : i === 8 ? 6 : i === 10 ? 11 : 0 })),
      payload_bytes: 412345,
      payload_cap: s.caps.max_event_payload_bytes,
      flags: s.catalog.map((c) => {
        const f = s.flags[`${e.id}:${c.key}`];
        return { key: c.key, label_he: c.label_he, help_he: c.help_he, kind: c.kind, min_int: c.min_int, max_int: c.max_int,
          default: c.default_value, value: f ? f.value : null, effective: f ? f.value : c.default_value, note: f?.note ?? null, set_at: f?.set_at ?? null };
      }),
      note: s.notes[`event:${e.id}`] ?? null,
      audit: s.audit.filter((r) => r.target_type === "event" && r.target_id === e.id).slice(0, 5),
    };
  },

  admin_event_guests: (a = {}, s) => {
    if (!EVENTS.some((e) => e.id === a.p_id)) notFound();
    const id = audit(s, "guests.view", "event", a.p_id, null, { guests: 3 }, a.p_reason ?? null);
    return { guests: [
      { name: "טל שוורץ", count: 2, side: "bride", group: "משפחה", phone: "0501234567", table: "שולחן 1" },
      { name: "רון לוי", count: 1, side: "groom", group: "חברים", phone: "0529876543", table: "שולחן 1" },
      { name: "נועה גל", count: 3, side: "bride", group: "עבודה", phone: null, table: null },
    ], audit_id: id,
    labels: { type: EVENTS.find((e) => e.id === a.p_id).type, sideLabels: null, coupleType: "bride-groom", parentsType: null, brideName: "דנה", groomName: "יוסי" } };
  },

  admin_event_guests_export: (a = {}, s) => {
    if (!EVENTS.some((e) => e.id === a.p_id)) notFound();
    const view = FIXTURES.admin_event_guests({ p_id: a.p_id }, s);
    s.audit.shift();   // the view's own row — this one logs an export instead
    const id = audit(s, "guests.export", "event", a.p_id, null, { guests: view.guests.length }, a.p_reason ?? null);
    const rsvp = ["confirmed", "pending", "declined"];
    return { guests: view.guests.map((g, i) => ({ ...g, rsvp: rsvp[i % 3] })), audit_id: id,
      event_name: EVENTS.find((e) => e.id === a.p_id).name, deleted_at: null, labels: view.labels };
  },

  admin_list_purchases: (a = {}, s) => {
    let rows = s.purchases;
    const f = a.p_filter || "all";
    if (f === "live") rows = rows.filter((p) => p.display_status === "active");
    if (f === "manual") rows = rows.filter((p) => p.is_manually_managed);
    if (f === "past_due") rows = rows.filter((p) => p.display_status === "past_due");
    if (f === "ended") rows = rows.filter((p) => p.display_status !== "active");
    const live = s.purchases.filter(grants);
    return { ...page(rows, { limit: a.p_limit ?? 50, cursor: a.p_cursor }), summary: { pro_live: live.filter((p) => p.plan === "pro").length, enterprise_live: live.filter((p) => p.plan === "enterprise").length } };
  },

  admin_caps: (a = {}, s) => ({
    values: { ...s.caps },
    usage: { ai_today: 41, max_event_ai: 38, max_events_one_user: 2, largest_event_bytes: 1480000, largest_user_bytes: 2300000 },
    // How many are already past a proposed value, from the fixture's own data.
    impact: a.p_probe ? Object.fromEntries(Object.entries(a.p_probe).map(([k, v]) => [k,
      k === "ai_per_event_cap" ? EVENTS.filter((e) => usedFor(e.id) >= v).length
      : k === "max_events_per_user" ? CUSTOMERS.filter((c) => c.event_count >= v).length
      : k === "max_event_payload_bytes" ? (1480000 > v ? 1 : 0)
      : k === "max_user_payload_bytes" ? (2300000 > v ? 1 : 0)
      : k === "ai_daily_global_cap" ? (41 >= v ? 1 : 0) : 0])) : null,
    updated_at: s.capsUpdatedAt,
  }),

  admin_list_overrides: (a = {}, s) => page([
    ...Object.entries(s.bonus).map(([eventId, b]) => {
      const e = EVENTS.find((x) => x.id === eventId);
      return { id: `${eventId}:ai_bonus`, event_id: eventId, event_name: e?.name ?? null, owner_id: e?.owner_id ?? null, owner_email: e?.owner_email ?? null,
        key: "ai_bonus", label: "זיהויי AI נוספים", value: b.extra, note: b.note, set_by_email: ADMIN_EMAIL, set_at: b.set_at ?? ago(0, 6) };
    }),
    ...Object.entries(s.flags).map(([k, f]) => {
      const [eventId, key] = k.split(":");
      const e = EVENTS.find((x) => x.id === eventId);
      return { id: k, event_id: eventId, event_name: e?.name ?? null, owner_id: e?.owner_id ?? null, owner_email: e?.owner_email ?? null,
        key, label: s.catalog.find((c) => c.key === key)?.label_he ?? key, value: f.value, note: f.note, set_by_email: ADMIN_EMAIL, set_at: f.set_at };
    }),
  ].sort((x, y) => String(y.set_at).localeCompare(String(x.set_at))), { limit: a.p_limit ?? 50, cursor: a.p_cursor }),

  admin_error_groups: (a = {}, s) => {
    const rows = ERROR_GROUPS.map((g) => ({ ...g, unseen: s.errorsSeen[g.fingerprint] ? 0 : g.count }));
    const seen = a.p_seen === undefined ? false : a.p_seen;
    return page(seen === null ? rows : rows.filter((g) => (seen ? g.unseen === 0 : g.unseen > 0)), { limit: a.p_limit ?? 50, cursor: a.p_cursor });
  },

  admin_list_feedback: (a = {}, s) => {
    const rows = FEEDBACK.map((f) => ({ ...f, seen: s.feedbackSeen[f.id] }));
    const seen = a.p_seen === undefined ? false : a.p_seen;
    return page(seen === null ? rows : rows.filter((f) => f.seen === seen), { limit: a.p_limit ?? 50, cursor: a.p_cursor });
  },

  // 195.7b — the "תקלות ופניות" screen.
  admin_list_reports: (a = {}, s) => {
    const want = { active: ["open", "in_progress"], all: ["open", "in_progress", "done"], open: ["open"], in_progress: ["in_progress"], done: ["done"] }[a.p_status ?? "active"];
    if (!want) invalid("מצב לא מוכר");
    // 195 review #11: a report about an event in the bin says so.
    const inBin = (id) => !!id && Object.values(s.bin).some((list) => list.some((b) => b.id === id));
    // eslint-disable-next-line no-unused-vars -- `seen` is not in this function's answer
    const rows = ALL_REPORTS.map(({ seen, ...f }) => ({ ...f, status: s.feedbackStatus[f.id], status_at: null,
      event_exists: !!f.event_id && !inBin(f.event_id), event_in_bin: inBin(f.event_id) }))
      .filter((f) => want.includes(f.status)).sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)));
    const all = Object.values(s.feedbackStatus);
    return { ...page(rows, { limit: a.p_limit ?? 50, cursor: a.p_cursor }),
      summary: a.p_cursor ? null : { open: all.filter((x) => x === "open").length, in_progress: all.filter((x) => x === "in_progress").length, done: all.filter((x) => x === "done").length } };
  },

  // 195 (17) — the "לידים" screen.
  admin_list_leads: (a = {}, s) => {
    const want = { active: ["new", "in_progress"], all: ["new", "in_progress", "closed", "irrelevant", "do_not_contact"], new: ["new"], in_progress: ["in_progress"],
      closed: ["closed"], irrelevant: ["irrelevant"], do_not_contact: ["do_not_contact"] }[a.p_status ?? "active"];
    const src = { all: ["form", "bot", "signup"], form: ["form"], bot: ["bot"], signup: ["signup"] }[a.p_source ?? "all"];
    if (!want || !src) invalid("מצב לא מוכר");
    const rows = LEADS.map((l) => ({ ...l, status: s.leadStatus[l.id] })).filter((l) => want.includes(l.status) && src.includes(l.source));
    const all = LEADS.filter((l) => src.includes(l.source)).map((l) => s.leadStatus[l.id]);
    const n = (st) => all.filter((x) => x === st).length;
    return { ...page(rows, { limit: a.p_limit ?? 50, cursor: a.p_cursor }),
      summary: a.p_cursor ? null : { new: n("new"), in_progress: n("in_progress"), closed: n("closed"), irrelevant: n("irrelevant"), do_not_contact: n("do_not_contact") } };
  },

  admin_set_lead_status: (a = {}, s) => {
    if (!["new", "in_progress", "closed", "irrelevant", "do_not_contact"].includes(a.p_status)) invalid("מצב לא מוכר");
    if (!Array.isArray(a.p_ids) || a.p_ids.length === 0 || a.p_ids.length > 200) invalid("אפשר לעדכן בין ליד אחד ל־200 בבת אחת");
    const ids = a.p_ids.filter((id) => id in s.leadStatus && s.leadStatus[id] !== a.p_status);
    if (!ids.length) return { count: 0, audit_id: null };
    const before = Object.fromEntries(ids.map((id) => [id, s.leadStatus[id]]));
    ids.forEach((id) => { s.leadStatus[id] = a.p_status; });
    return { count: ids.length, audit_id: audit(s, "lead.status", "lead", ids.length === 1 ? ids[0] : null, { status: before }, { status: a.p_status, count: ids.length, ids }, a.p_note ?? null) };
  },

  admin_event_sync_status: (a = {}) => {
    const e = EVENTS.find((x) => x.id === a.p_id);
    if (!e) notFound();
    return { cloud_updated_at: e.updated_at, deleted_at: null, device_updated_at: e.updated_at, version: 42, created_at: e.created_at, payload_bytes: 148000,
      guest_rows: Math.round(e.guest_count / 2), table_rows: e.table_count, owner_last_sign_in: ago(0, 3),
      rsvp_last_at: e.rsvp_count ? ago(0, 4) : null, rsvp_not_applied: e.rsvp_count ? 2 : 0, generated_at: new Date(NOW).toISOString() };
  },

  admin_ai_usage: (a = {}) => {
    const days = Math.min(Math.max(a.p_days ?? 14, 1), 90);
    return {
      days,
      daily: Array.from({ length: Math.min(days, 14) }, (_, i) => [
        { day: new Date(NOW - i * 864e5).toISOString().slice(0, 10), kind: "detect-floor-plan", calls: (i * 7) % 11 },
        { day: new Date(NOW - i * 864e5).toISOString().slice(0, 10), kind: "excel-import", calls: i % 3 },
      ]).flat(),
      top_events: [{ event_id: E(1), name: EVENTS[0].name, owner_id: U(1), owner_email: "dana.cohen@example.com", calls: 40 }],
      top_users: [{ user_id: U(1), email: "dana.cohen@example.com", calls: 44 }],
    };
  },

  admin_list_audit: (a = {}, s) => {
    const prefixes = a.p_action_prefix ? String(a.p_action_prefix).split(",").map((x) => x.trim()).filter(Boolean) : null;
    const rows = s.audit.filter((r) => (!prefixes || prefixes.some((p) => r.action.startsWith(p)))
      && (!a.p_target_type || r.target_type === a.p_target_type) && (!a.p_target_id || r.target_id === a.p_target_id));
    return { ...page(rows, { limit: a.p_limit ?? 50, cursor: a.p_cursor }), total: null };
  },

  admin_list_admins: (_a, s) => CUSTOMERS.filter((c) => s.admins.includes(c.id))
    .map(({ id, email, full_name, created_at, last_sign_in_at }) => ({ id, email, full_name, created_at, last_sign_in_at, is_me: id === ADMIN_ID,
      // 20261214200100: a verified MFA factor exists (s.mfaEnrolled lists them).
      mfa_enrolled: (s.mfaEnrolled ?? []).includes(id) })),

  admin_search: (a = {}) => {
    const q = String(a.p_q ?? "");
    if (q.trim().length < 2) return { users: [], events: [] };
    return {
      users: CUSTOMERS.filter(like(q, "email", "full_name")).slice(0, 5).map(({ id, email, full_name }) => ({ id, email, full_name })),
      events: EVENTS.filter(like(q, "name", "venue")).slice(0, 5).map(({ id, name, date, owner_email }) => ({ id, name, date, owner_email, deleted_at: null })),
    };
  },

  // 20261222100400_package_records (195.8). E(1) is a paid event bought for
  // 300 records with 270 on the list (the 90% line); the rest are as plain.
  admin_event_records: (a = {}, s) => {
    const e = EVENTS.find((x) => x.id === a.p_event);
    if (!e) notFound();
    const o = s.records[e.id];
    return { plan: e.plan, purchased: e.id === E(1) ? 300 : null,
      override: o?.records ?? null, note: o?.note ?? null, set_at: o?.set_at ?? null, used: recordsUsedFor(e.id) };
  },

  // ── writes ─────────────────────────────────────────────────────────────────
  // 20261230100600_round3 — the panel's switch for the support assistant.
  admin_set_support_bot: (a = {}, s) => {
    if (!a.p_user || typeof a.p_enabled !== "boolean") invalid("p_user and p_enabled are required");
    const c = [...CUSTOMERS, ...(s.extraCustomers ?? [])].find((x) => x.id === a.p_user && !s.deleted.includes(x.id));
    if (!c) notFound();
    const before = !!s.supportBot[c.id];
    const access = () => (s.admins.includes(c.id) ? "admin" : c.best_plan !== "free" ? "paid" : s.supportBot[c.id] ? "granted" : null);
    if (before === a.p_enabled) return { enabled: a.p_enabled, changed: false, audit_id: null, access: access() };
    if (a.p_enabled) s.supportBot[c.id] = { granted_at: new Date().toISOString() }; else delete s.supportBot[c.id];
    const id = audit(s, "user.support_bot", "user", c.id, { enabled: before }, { enabled: a.p_enabled }, a.p_note ?? null);
    return { enabled: a.p_enabled, changed: true, audit_id: id, access: access() };
  },

  admin_set_event_records: (a = {}, s) => {
    const n = a.p_records;
    if (n !== null && (!Number.isInteger(n) || n < 1 || n > 100000)) invalid("מספר הרשומות צריך להיות בין 1 ל־100,000");
    const e = EVENTS.find((x) => x.id === a.p_event);
    if (!e) notFound();
    const before = { records: s.records[e.id]?.records ?? null, note: s.records[e.id]?.note ?? null };
    const after = n === null ? { records: null, note: null } : { records: n, note: a.p_note ?? null };
    if (n === null) delete s.records[e.id]; else s.records[e.id] = { ...after, set_at: new Date().toISOString() };
    const id = before.records !== after.records ? audit(s, "records.set", "event", e.id, before, after, a.p_note ?? null) : null;
    return { override: n, purchased: e.id === E(1) ? 300 : null, plan: e.plan, audit_id: id };
  },

  admin_set_ai_bonus: (a = {}, s) => {
    const extra = a.p_extra;
    if (!Number.isInteger(extra) || extra < 0 || extra > 1000) invalid("התוספת צריכה להיות בין 0 ל־1000");
    if (!EVENTS.some((e) => e.id === a.p_event)) notFound();
    const before = s.bonus[a.p_event] ?? { extra: 0, note: null };
    const after = extra === 0 ? { extra: 0, note: null } : { extra, note: a.p_note ?? null };
    if (extra === 0) delete s.bonus[a.p_event]; else s.bonus[a.p_event] = { ...after, set_at: new Date().toISOString() };
    const id = before.extra !== after.extra || before.note !== after.note ? audit(s, "ai_bonus.set", "event", a.p_event, before, after, a.p_note ?? null) : null;
    return { extra, used: usedFor(a.p_event), cap: s.caps.ai_per_event_cap + extra, audit_id: id };
  },

  admin_set_caps: (a = {}, s) => {
    if (a.p_expected_updated_at !== s.capsUpdatedAt) return { conflict: true, updated_at: s.capsUpdatedAt };
    const bounds = { ai_daily_global_cap: [1, 5000, "זיהויי AI ביום: בין 1 ל־5000"], ai_per_event_cap: [1, 1000, "זיהויי AI לאירוע: בין 1 ל־1000"],
      max_events_per_user: [1, 10000, "אירועים לחשבון: בין 1 ל־10000"], max_event_payload_bytes: [1e6, 32e6, "גודל אירוע: בין 1 ל־32 MB"],
      max_user_payload_bytes: [1e7, 2e9, "נפח לחשבון: בין 10 ל־2000 MB"] };
    const before = {}, after = {};
    for (const [k, v] of Object.entries(a.p_values ?? {})) {
      if (k === "system_notes") { if (s.caps[k] !== (v || null)) { before[k] = s.caps[k]; after[k] = v || null; } continue; }
      if (!bounds[k]) invalid(`הגדרה לא מוכרת: ${k}`);
      if (!Number.isInteger(v) || v < bounds[k][0] || v > bounds[k][1]) invalid(bounds[k][2]);
      if (s.caps[k] !== v) { before[k] = s.caps[k]; after[k] = v; }
    }
    if (!Object.keys(after).length) return { conflict: false, changed: {}, updated_at: s.capsUpdatedAt, audit_id: null };
    Object.assign(s.caps, after);
    s.capsUpdatedAt = new Date().toISOString();
    return { conflict: false, changed: after, updated_at: s.capsUpdatedAt, audit_id: audit(s, "caps.update", "settings", "app_settings", before, after) };
  },

  admin_set_note: (a = {}, s) => {
    if (!["user", "event"].includes(a.p_type)) invalid("סוג יעד לא מוכר");
    const body = String(a.p_body ?? "").trim() || null;
    if (body && body.length > 2000) invalid("הערה: עד 2000 תווים");
    const k = `${a.p_type}:${a.p_id}`;
    const before = s.notes[k] ?? null;
    if (body) s.notes[k] = body; else delete s.notes[k];
    return { body, audit_id: before !== body ? audit(s, "note.set", a.p_type, a.p_id, { body: before }, { body }) : null };
  },

  admin_set_event_flag: (a = {}, s) => {
    const c = s.catalog.find((x) => x.key === a.p_key);
    if (!c) invalid("מתג לא מוכר");
    if (!EVENTS.some((e) => e.id === a.p_event)) notFound();
    const v = a.p_value === undefined ? null : a.p_value;
    if (v !== null) {
      if (c.kind === "bool" && typeof v !== "boolean") invalid("ערך לא תקין למתג הזה");
      if (c.kind === "int" && (!Number.isInteger(v) || (c.min_int !== null && v < c.min_int) || (c.max_int !== null && v > c.max_int))) {
        if (!Number.isInteger(v)) invalid("ערך לא תקין למתג הזה");
        invalid(`הערך מחוץ לטווח (${c.min_int ?? "…"} עד ${c.max_int ?? "…"})`);
      }
    }
    const k = `${a.p_event}:${a.p_key}`;
    const before = s.flags[k]?.value ?? null;
    if (v === null) delete s.flags[k]; else s.flags[k] = { value: v, note: a.p_note ?? null, set_at: new Date().toISOString() };
    const id = before !== v ? audit(s, "event_flag.set", "event", a.p_event, { key: a.p_key, value: before }, { key: a.p_key, value: v }, a.p_note ?? null) : null;
    return { key: a.p_key, value: v, effective: v ?? c.default_value, audit_id: id };
  },

  admin_grant_package: (a = {}, s) => {
    if (!["pro", "enterprise"].includes(a.p_plan)) invalid("אפשר לתת רק את החבילות בתשלום");
    const c = CUSTOMERS.find((x) => x.id === a.p_user);
    if (!c) notFound();
    const ev = a.p_event ? EVENTS.find((e) => e.id === a.p_event) : null;
    if (a.p_event && ev?.owner_id !== c.id) invalid("האירוע לא שייך ללקוח הזה");
    const id = `50000000-0000-4000-8000-${String(s.purchases.length + 1).padStart(12, "0")}`;
    s.purchases.unshift({ id, user_id: c.id, email: c.email, event_id: ev?.id ?? null, event_name: ev?.name ?? null, plan: a.p_plan, status: "active", display_status: "active",
      is_manually_managed: true, payment_past_due: false, scope: ev ? "event" : "account", event_deleted_at: null, created_at: new Date().toISOString(), expires_at: a.p_expires_at ?? null });
    return { id, audit_id: audit(s, "package.grant", ev ? "event" : "user", ev?.id ?? c.id, null, { subscription_id: id, plan: a.p_plan, event_id: ev?.id ?? null }, a.p_note ?? null) };
  },

  admin_revoke_package: (a = {}, s) => {
    const p = s.purchases.find((x) => x.id === a.p_subscription);
    if (!p) notFound();
    if (!p.is_manually_managed) forbidden("paid purchases are refunded through the provider");
    if (p.display_status !== "active") invalid("החבילה כבר לא פעילה");
    Object.assign(p, { status: "cancelled", display_status: "cancelled", expires_at: new Date().toISOString() });
    return { id: p.id, audit_id: audit(s, "package.revoke", p.event_id ? "event" : "user", p.event_id ?? p.user_id, { status: "active" }, { status: "cancelled" }, a.p_note ?? null) };
  },

  admin_mark_errors: (a = {}, s) => {
    const g = ERROR_GROUPS.find((x) => x.fingerprint === a.p_fingerprint);
    if (!g || !!s.errorsSeen[g.fingerprint] === a.p_seen) return { count: 0, audit_id: null };
    s.errorsSeen[g.fingerprint] = a.p_seen;
    return { count: g.count, audit_id: audit(s, "errors.mark", "error_group", g.fingerprint, { seen: !a.p_seen }, { seen: a.p_seen, count: g.count }) };
  },

  admin_set_report_status: (a = {}, s) => {
    if (!["open", "in_progress", "done"].includes(a.p_status)) invalid("מצב לא מוכר");
    if (!Array.isArray(a.p_ids) || a.p_ids.length === 0 || a.p_ids.length > 200) invalid("אפשר לעדכן בין פנייה אחת ל־200 בבת אחת");
    const ids = a.p_ids.filter((id) => id in s.feedbackStatus && s.feedbackStatus[id] !== a.p_status);
    if (!ids.length) return { count: 0, audit_id: null };
    const before = Object.fromEntries(ids.map((id) => [id, s.feedbackStatus[id]]));
    ids.forEach((id) => { s.feedbackStatus[id] = a.p_status; s.feedbackSeen[id] = a.p_status === "done"; });
    return { count: ids.length, audit_id: audit(s, "feedback.status", "feedback", ids.length === 1 ? ids[0] : null, { status: before }, { status: a.p_status, count: ids.length, ids }, a.p_note ?? null) };
  },

  admin_rotate_event_link: (a = {}, s) => {
    if (!["rsvp", "invite", "gift", "hostess", "collab", "album"].includes(a.p_key)) invalid("קישור לא מוכר");
    if (!EVENTS.some((e) => e.id === a.p_event)) notFound();
    // admin_event_detail's `tokens`: gift and collab were never made.
    if (a.p_key === "collab" || a.p_key === "gift") invalid("לאירוע הזה עוד אין קישור כזה — אין מה להחליף");
    s.rotations.push([a.p_event, a.p_key]);
    return { key: a.p_key, version: 43, audit_id: audit(s, "event.rotate_link", "event", a.p_event, { key: a.p_key }, { key: a.p_key, rotated_at_ms: Date.now() }, a.p_note ?? null) };
  },

  admin_transfer_event: (a = {}, s) => {
    const e = EVENTS.find((x) => x.id === a.p_event);
    if (!e) notFound();
    const to = [...CUSTOMERS, ...(s.extraCustomers ?? [])].find((c) => c.email.toLowerCase() === String(a.p_to_email ?? "").trim().toLowerCase() && !s.deleted.includes(c.id));
    if (!to) invalid("אין חשבון עם המייל הזה — הלקוח צריך להירשם קודם");
    const from = s.owners[e.id] ?? { id: e.owner_id, email: e.owner_email };
    if (to.id === from.id) invalid("האירוע כבר בחשבון הזה");
    if (s.admins.includes(to.id)) invalid("לא מעבירים אירוע לחשבון מנהל");
    s.owners[e.id] = { id: to.id, email: to.email };
    // To the event's second manager the roles swap (20261230100300, decision 19);
    // to anyone else the second manager goes.
    const swap = (s.managers[e.id] ?? []).some((m) => m.user_id === to.id);
    s.managers[e.id] = swap ? [{ user_id: from.id, email: from.email, since: new Date().toISOString() }] : [];
    const subs = s.purchases.filter((p) => p.event_id === e.id);
    subs.forEach((p) => { p.user_id = to.id; p.email = to.email; });
    return { to_user: to.id, to_email: to.email, subscriptions_moved: subs.length, roles_swapped: swap, old_owner_kept: swap,
      audit_id: audit(s, "event.transfer", "event", e.id, { user_id: from.id, email: from.email, event_name: e.name, subscriptions: subs.map((p) => p.id) },
        { user_id: to.id, email: to.email, roles_swapped: swap, old_owner_kept: swap, old_owner_not_kept: null }, a.p_note ?? null) };
  },

  // 20261230100100 (13b–13c): into the owner's bin; a second delete finds nothing.
  admin_delete_event: (a = {}, s) => {
    const e = EVENTS.find((x) => x.id === a.p_event);
    if (!e) notFound();
    s.adminDeleted = s.adminDeleted ?? [];
    if (s.adminDeleted.includes(e.id)) notFound();
    s.adminDeleted.push(e.id);
    const paid = e.plan !== "free";
    // The event's own live packages end with it (20261230100100, review of 30.12).
    const ended = s.purchases.filter((p) => p.event_id === e.id && p.display_status === "active");
    for (const p of ended) { p.status = "cancelled"; p.display_status = "cancelled"; p.expires_at = new Date().toISOString(); }
    return { event_id: e.id, paid, packages_cancelled: ended.length,
      audit_id: audit(s, "event.delete", "event", e.id, { name: e.name, date: e.date, user_id: e.owner_id, paid },
        { deleted_at: new Date().toISOString(), packages_cancelled: ended.map((p) => p.id) }, a.p_note ?? null) };
  },

  admin_mark_feedback: (a = {}, s) => {
    const ids = (a.p_ids ?? []).filter((id) => id in s.feedbackSeen && s.feedbackSeen[id] !== a.p_seen);
    if (!a.p_ids?.length || a.p_ids.length > 200) invalid("אפשר לסמן בין פנייה אחת ל־200 בבת אחת");
    ids.forEach((id) => { s.feedbackSeen[id] = a.p_seen; s.feedbackStatus[id] = a.p_seen ? "done" : "open"; });
    return { count: ids.length, audit_id: ids.length ? audit(s, "feedback.mark", "feedback", ids.length === 1 ? ids[0] : null, { seen: !a.p_seen }, { seen: a.p_seen, count: ids.length, ids }) : null };
  },

  admin_set_role: (a = {}, s) => {
    const c = CUSTOMERS.find((x) => x.email.toLowerCase() === String(a.p_email ?? "").trim().toLowerCase());
    if (!c) invalid("אין חשבון עם המייל הזה — הם צריכים להירשם קודם");
    const isAdmin = s.admins.includes(c.id);
    if ((a.p_role === "admin") === isAdmin) return { id: c.id, role: a.p_role, changed: false, audit_id: null };
    if (a.p_role === "user") {
      if (c.id === ADMIN_ID) forbidden("אי אפשר להסיר את עצמכם מהניהול");
      if (s.admins.length <= 1) forbidden("זה המנהל האחרון — אי אפשר להסיר אותו");
      s.admins = s.admins.filter((x) => x !== c.id);
    } else s.admins.push(c.id);
    return { id: c.id, role: a.p_role, changed: true, audit_id: audit(s, "role.set", "user", c.id, { role: isAdmin ? "admin" : "user" }, { role: a.p_role }, a.p_note ?? null) };
  },

  admin_record_action: (a = {}, s) => {
    if (!["user.reset_email", "user.resend_confirm"].includes(a.p_action)) invalid("פעולה לא מוכרת");
    return { audit_id: audit(s, a.p_action, "user", a.p_target_id, null, null, a.p_note ?? null) };
  },

  admin_undo: (a = {}, s) => {
    const row = s.audit.find((r) => r.id === a.p_audit_id);
    if (!row) notFound();
    if (!["ai_bonus.set", "note.set", "event_flag.set", "caps.update", "errors.mark", "feedback.mark"].includes(row.action)) invalid("את הפעולה הזאת אי אפשר לבטל");
    if (s.audit.some((r) => r.action === "undo" && r.after?.of === row.id)) return { conflict: true, reason: "already_undone" };
    if (row.action === "ai_bonus.set") {
      const cur = s.bonus[row.target_id]?.extra ?? 0;
      if (cur !== row.after.extra) return { conflict: true, reason: "changed" };
      if (row.before.extra === 0) delete s.bonus[row.target_id]; else s.bonus[row.target_id] = { ...row.before };
    } else if (row.action === "caps.update") {
      if (Object.entries(row.after).some(([k, v]) => s.caps[k] !== v)) return { conflict: true, reason: "changed" };
      Object.assign(s.caps, row.before);
      s.capsUpdatedAt = new Date().toISOString();
    } else if (row.action === "note.set") {
      const k = `${row.target_type}:${row.target_id}`;
      if ((s.notes[k] ?? null) !== row.after.body) return { conflict: true, reason: "changed" };
      if (row.before.body) s.notes[k] = row.before.body; else delete s.notes[k];
    } else if (row.action === "event_flag.set") {
      const k = `${row.target_id}:${row.after.key}`;
      if ((s.flags[k]?.value ?? null) !== row.after.value) return { conflict: true, reason: "changed" };
      if (row.before.value === null) delete s.flags[k]; else s.flags[k] = { value: row.before.value, note: null, set_at: new Date().toISOString() };
    } else if (row.action === "errors.mark") {
      s.errorsSeen[row.target_id] = row.before.seen;
    } else if (row.action === "feedback.mark") {
      (row.after.ids ?? []).forEach((id) => { s.feedbackSeen[id] = row.before.seen; s.feedbackStatus[id] = row.before.seen ? "done" : "open"; });
    }
    return { conflict: false, audit_id: audit(s, "undo", row.target_type, row.target_id, row.after, { of: row.id, action: row.action, restored: row.before }) };
  },

  // ── 20261214200100_admin_ops_2 ────────────────────────────────────────────
  admin_site_notice: (_a, s) => ({ ...s.notice, shown_now: noticeShown(s.notice) }),

  admin_set_site_notice: (a = {}, s) => {
    const p = a.p ?? {};
    if (typeof p !== "object" || Array.isArray(p)) invalid("לא נשלחו ערכים");
    if (a.p_expected_version === null || a.p_expected_version === undefined) invalid("חסרה גרסת ההודעה — טענו מחדש");
    for (const k of Object.keys(p)) if (!NOTICE_KEYS.includes(k)) invalid(`שדה לא מוכר: ${k}`);
    if (s.notice.version !== a.p_expected_version) return { conflict: true, version: s.notice.version };
    const n = { ...s.notice };
    if ("active" in p) { if (typeof p.active !== "boolean") invalid("פעילה: כן או לא"); n.active = p.active; }
    if ("kind" in p) { if (!["info", "warning", "maintenance"].includes(p.kind)) invalid("סוג ההודעה לא מוכר"); n.kind = p.kind; }
    if ("message" in p) { n.message = String(p.message ?? "").trim(); if ([...n.message].length > 240) invalid("ההודעה ארוכה מדי: עד 240 תווים"); }
    if ("link_url" in p) {
      n.link_url = String(p.link_url ?? "").trim() || null;
      if (n.link_url && !(n.link_url.startsWith("https://plan.unica-events.co.il/") || n.link_url === "mailto:plansupport@unica-events.co.il")) invalid("קישור רק לדף באתר או למייל התמיכה");
    }
    if ("link_label" in p) { n.link_label = String(p.link_label ?? "").trim() || null; if (n.link_label && [...n.link_label].length > 40) invalid("טקסט הקישור: עד 40 תווים"); }
    for (const k of ["starts_at", "ends_at"]) {
      if (k in p) {
        const v = String(p[k] ?? "").trim();
        if (v && Number.isNaN(Date.parse(v))) invalid("תאריך לא תקין");
        // As PostgREST renders a timestamptz: "+00:00", not ".000Z" — the
        // screen once compared the two as strings (review 14.12).
        n[k] = v ? new Date(v).toISOString().replace(/\.\d{3}Z$/, "+00:00") : null;
      }
    }
    if (n.starts_at && n.ends_at && Date.parse(n.ends_at) <= Date.parse(n.starts_at)) invalid("מועד הסיום צריך להיות אחרי מועד ההתחלה");
    if (!n.link_url) n.link_label = null;
    if (n.active && !n.message) invalid("הודעה פעילה צריכה טקסט");
    const pub = ({ id: _i, updated_at: _u, updated_by: _b, ...rest }) => rest;
    const before = pub(s.notice);
    Object.assign(n, { version: s.notice.version + 1, updated_at: new Date().toISOString(), updated_by: ADMIN_ID });
    s.notice = n;
    const id = audit(s, "notice.set", "notice", "1", before, pub(n));
    return { conflict: false, notice: { ...n, shown_now: noticeShown(n) }, audit_id: id };
  },

  // The edge function calls this one, under the admin's JWT; the browser
  // never does. It is here because the migration grants it to authenticated.
  admin_user_action_begin: (a = {}, s) => {
    const r = beginGuards(a.p_action, a.p_user, a.p_confirm_email, s);
    if (r.error) r.error();
    return r.ok;
  },

  admin_health: (_a, s) => healthFixture(s),

  admin_list_templates: (_a, s) => s.templates.slice()
    .sort((x, y) => x.sort_order - y.sort_order || x.created_at.localeCompare(y.created_at) || x.id.localeCompare(y.id))
    .map((t) => ({ ...t })),

  admin_save_template: (a = {}, s) => {
    const p = a.p ?? {};
    for (const k of Object.keys(p)) if (!["id", "name", "type", "icon", "description", "sort_order", "is_active"].includes(k)) invalid(`שדה לא מוכר: ${k}`);
    const cur = p.id ? s.templates.find((t) => t.id === p.id) : null;
    if (p.id && !cur) notFound();
    if (cur && !a.p_expected_updated_at) invalid("חסר זמן העדכון האחרון — טענו מחדש");
    if (cur && cur.updated_at !== a.p_expected_updated_at) return { conflict: true, updated_at: cur.updated_at };
    const t = cur ? { ...cur } : { id: `70000000-0000-4000-8000-${String(s.templates.length + 100).padStart(12, "0")}`, name: null, type: "חתונה", icon: null, description: null, sort_order: 0, is_active: true, created_at: new Date().toISOString() };
    if ("name" in p) t.name = String(p.name ?? "").trim();
    if (!t.name || [...t.name].length > 80) invalid("שם התבנית: בין 1 ל־80 תווים");
    if ("type" in p) t.type = String(p.type ?? "").trim();
    if (!t.type || [...t.type].length > 40) invalid("סוג האירוע: בין 1 ל־40 תווים");
    if ("icon" in p) t.icon = String(p.icon ?? "").trim() || null;
    if (t.icon && [...t.icon].length > 4) invalid("סמל: עד 4 תווים");
    if ("description" in p) t.description = String(p.description ?? "").trim() || null;
    if (t.description && [...t.description].length > 300) invalid("תיאור: עד 300 תווים");
    if ("sort_order" in p) {
      if (!Number.isInteger(p.sort_order) || p.sort_order < 0 || p.sort_order > 9999) invalid("סדר הצגה: מספר שלם בין 0 ל־9999");
      t.sort_order = p.sort_order;
    }
    if ("is_active" in p) { if (typeof p.is_active !== "boolean") invalid("פעילה: כן או לא"); t.is_active = p.is_active; }
    t.updated_at = new Date(Math.max(Date.now(), Date.parse(cur?.updated_at ?? 0) + 1)).toISOString();
    if (!cur) t.created_at = t.updated_at;
    s.templates = cur ? s.templates.map((x) => (x.id === t.id ? t : x)) : [...s.templates, t];
    const id = audit(s, "template.save", "template", t.id, cur ? { ...cur } : null, { ...t });
    return { conflict: false, template: { ...t }, audit_id: id };
  },

  admin_delete_template: (a = {}, s) => {
    const cur = s.templates.find((t) => t.id === a.p_id);
    if (!cur) notFound();
    s.templates = s.templates.filter((t) => t.id !== a.p_id);
    return { audit_id: audit(s, "template.delete", "template", cur.id, { ...cur }, null) };
  },
};

const NOTICE_KEYS = ["active", "kind", "message", "link_url", "link_label", "starts_at", "ends_at"];
const noticeShown = (n, now = Date.now()) => !!(n.active && n.message.trim() &&
  (!n.starts_at || Date.parse(n.starts_at) <= now) && (!n.ends_at || Date.parse(n.ends_at) > now));

function healthFixture(s) {
  // The purge verdict is judged against the BROWSER's clock (purgeHealth(h,
  // Date.now())), so these times run on the live clock, not the fixed NOW:
  // anchored to NOW, "ok" turned "stale" 26 h after 13.12 09:00 and the
  // dashboard flows went red on the morning of the 14th with no code change
  // (qa/adminRpcMock.mjs, found 14.12 03:00).
  const ago = (days, hours = 0) => new Date(Date.now() - days * 864e5 - hours * 36e5).toISOString();
  const v = s.health;
  const unknown = v === "unknown";
  const heartbeat = unknown ? null
    : v === "stale" ? { ok: true, at: ago(2, 1), detail: { files_removed: 3, events: 1, scanned: 1, failures: 0 } }
      : { ok: true, at: v === "failed" ? ago(1, 8) : ago(0, 8), detail: { files_removed: 12, events: 2, scanned: 2, failures: 0 } };
  const http = unknown ? null
    : v === "failed" ? [{ at: ago(0, 8), status_code: 500, error: null }, { at: ago(1, 8), status_code: 200, error: null }]
      : v === "stale" ? [] : [{ at: ago(0, 8), status_code: 200, error: null }, { at: ago(1, 8), status_code: 200, error: null }];
  return {
    purge: { heartbeat, cron_last: unknown ? null : { at: ago(0, 8), status: "succeeded" }, http },
    storage: [
      { bucket: "event-album", objects: 0, bytes: 0 },
      { bucket: "event-site", objects: 214, bytes: 187654321 },
      { bucket: "vendor-files", objects: 3, bytes: 912000 },
    ],
    orphans: { ...s.orphans },
    db_bytes: 13421772,
    accounts: { unconfirmed_48h: 1, last_customer_sign_in: ago(0, 3) },
    notice: { active_now: noticeShown(s.notice), kind: s.notice.active ? s.notice.kind : null, ends_at: s.notice.active ? s.notice.ends_at : null },
    generated_at: new Date(NOW).toISOString(),
  };
}

const findCustomer = (id, s) => [...CUSTOMERS, ...(s.extraCustomers ?? [])].find((c) => c.id === id && !s.deleted.includes(c.id));
const bannedNow = (c, s) => { const b = s.banned[c.id] ?? c.banned_until; return !!b && Date.parse(b) > Date.now(); };

/* admin_user_action_begin's refusals, in the server's words (20261214200100).
   {ok} is the begin answer; {error} throws the matching PostgREST error. */
function beginGuards(action, user, email, s, newEmail = null) {
  if (!["ban", "unban", "delete", "cleanup_orphans", "confirm_email", "change_email"].includes(action)) return { error: () => invalid("פעולה לא מוכרת") };
  if (action === "cleanup_orphans") {
    if (user) return { error: () => invalid("ניקוי קבצים לא שייך ללקוח מסוים") };
    return { ok: { audit_id: audit(s, "storage.cleanup_orphans", "storage", null, { objects: s.orphans.objects, bytes: s.orphans.bytes }, null), email: null, event_ids: [], feedback_ids: [] } };
  }
  const c = user ? findCustomer(user, s) : null;
  if (!user) return { error: () => invalid("חסר הלקוח") };
  if (!c) return { error: () => notFound() };
  if (c.id === ADMIN_ID) return { error: () => invalid("לא ניתן לבצע את הפעולה על החשבון שלכם") };
  if (s.admins.includes(c.id) && action !== "confirm_email") return { error: () => invalid("לא ניתן לבצע את הפעולה על מנהל — קודם מורידים אותו מניהול") };
  const current = s.emails?.[c.id] ?? c.email;
  if (String(email ?? "").trim().toLowerCase() !== current.toLowerCase()) return { error: () => invalid("האימייל שהוקלד לא תואם") };
  // 195.7b (20261222100200_support_tools).
  if (action === "confirm_email") {
    if (s.confirmed?.[c.id] ?? c.email_confirmed_at) return { error: () => invalid("האימייל כבר מאושר") };
    return { ok: { audit_id: audit(s, "user.confirm_email", "user", c.id, { email: current, email_confirmed_at: null }, null), email: current, event_ids: [], feedback_ids: [] } };
  }
  if (action === "change_email") {
    const to = String(newEmail ?? "").trim().toLowerCase();
    if (to.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return { error: () => invalid("כתובת המייל החדשה לא תקינה") };
    if (to === current.toLowerCase()) return { error: () => invalid("זו כבר הכתובת של הלקוח") };
    if ([...CUSTOMERS, ...(s.extraCustomers ?? [])].some((x) => x.id !== c.id && (s.emails?.[x.id] ?? x.email).toLowerCase() === to)) return { error: () => invalid("כבר יש חשבון עם המייל הזה") };
    return { ok: { audit_id: audit(s, "user.change_email", "user", c.id, { email: current, new_email: to }, null), email: current, new_email: to, event_ids: [], feedback_ids: [] } };
  }
  if (action === "ban" && bannedNow(c, s)) return { error: () => invalid("החשבון כבר חסום") };
  if (action === "unban" && !bannedNow(c, s)) return { error: () => invalid("החשבון לא חסום") };
  if (action === "delete" && s.purchases.some((p) => p.user_id === c.id && !p.is_manually_managed && p.display_status === "active" && (!p.expires_at || Date.parse(p.expires_at) > Date.now()))) {
    return { error: () => invalid("ללקוח יש רכישה פעילה בתשלום — לא מוחקים חשבון עם רכישה פעילה") };
  }
  const events = EVENTS.filter((e) => e.owner_id === c.id);
  const feedback = FEEDBACK.filter((f) => f.user_id === c.id).map((f) => f.id);
  const before = { email: c.email, role: "user", banned_until: s.banned[c.id] ?? c.banned_until, created_at: c.created_at,
    events: events.map(({ id, name, date }) => ({ id, name, date })), counts: { events: events.length, rsvp: events.reduce((n, e) => n + (e.rsvp_count ?? 0), 0), files: 0 },
    feedback_count: feedback.length, feedback_ids: feedback };
  return { ok: { audit_id: audit(s, `user.${action}`, "user", c.id, before, null), email: c.email, event_ids: events.map((e) => e.id), feedback_ids: feedback } };
}

/* The admin-user-action edge function (spec night2 §4.1), answered like the
   real one for the browser harness's route stub on functions/v1/admin-user-action.
   Modes: ok (the real behaviour: guards, then the state change and the two
   audit rows) · notDeployed (the platform's 404) · mfa · forbidden · invalid ·
   notMigrated · failed. Returns {status, body}; never 404 except notDeployed. */
export const FUNCTION_MODES = ["ok", "notDeployed", "mfa", "forbidden", "invalid", "notMigrated", "failed"];

export function answerAdminFunction(body, state, { mode = "ok" } = {}) {
  if (mode === "notDeployed") return { status: 404, body: { code: "NOT_FOUND", message: "Requested function was not found" } };
  if (mode === "mfa") return { status: 403, body: { code: "mfa" } };
  if (mode === "forbidden") return { status: 403, body: { code: "forbidden" } };
  if (mode === "invalid") return { status: 422, body: { code: "invalid", message: "האימייל שהוקלד לא תואם" } };
  if (mode === "notMigrated") return { status: 503, body: { code: "not_migrated" } };
  if (mode === "failed") return { status: 500, body: { code: "failed", message: "הפעולה לא הושלמה", files_removed: 0 } };
  const b = body && typeof body === "object" ? body : {};
  if (!["ban", "unban", "delete", "cleanup_orphans", "confirm_email", "change_email"].includes(b.action)) return { status: 400, body: { code: "bad_request" } };
  if (b.action === "change_email" && typeof b.new_email !== "string") return { status: 400, body: { code: "bad_request" } };
  const r = beginGuards(b.action, b.user_id ?? null, b.confirm_email, state, b.new_email);
  if (r.error) {
    try { r.error(); } catch (e) {
      const code = e.rpc?.body?.code;
      return code === "P0002" ? { status: 422, body: { code: "not_found" } } : { status: 422, body: { code: "invalid", message: e.rpc?.body?.message ?? "" } };
    }
  }
  const auditId = r.ok.audit_id;
  let files = 0;
  if (b.action === "ban") state.banned[b.user_id] = new Date(Date.now() + 876000 * 36e5).toISOString();
  if (b.action === "unban") state.banned[b.user_id] = null;
  if (b.action === "delete") state.deleted.push(b.user_id);
  if (b.action === "cleanup_orphans") { files = state.orphans.objects; state.orphans = { folders: 0, objects: 0, bytes: 0 }; }
  if (b.action === "confirm_email") state.confirmed = { ...(state.confirmed ?? {}), [b.user_id]: new Date().toISOString() };
  if (b.action === "change_email") state.emails = { ...(state.emails ?? {}), [b.user_id]: r.ok.new_email };
  const begin = state.audit.find((x) => x.id === auditId);
  audit(state, `${begin.action}.done`, begin.target_type, begin.target_id, null, { of: auditId, ok: true, files_removed: files, error: null });
  return { status: 200, body: { ok: true, action: b.action, files_removed: files } };
}

/** The body PostgREST sends when a function is not on the server yet. */
/* 195.7a — the event history RPCs. */
function versionsOf(s, id) {
  if (!s.versions[id]) {
    s.versions[id] = [
      { id: 503, created_at: ago(0, 2), reason: "deletion", actor: "system", guest_count: 312, guest_rows: 141, table_count: 30, seated_rows: 120, size: 61234 },
      { id: 502, created_at: ago(0, 9), reason: "auto", actor: "system", guest_count: 320, guest_rows: 145, table_count: 30, seated_rows: 130, size: 62000 },
      { id: 501, created_at: ago(2), reason: "big_change", actor: "system", guest_count: 340, guest_rows: 152, table_count: 32, seated_rows: 140, size: 64100 },
    ];
  }
  return s.versions[id];
}
Object.assign(FIXTURES, {
  admin_event_versions: (a = {}, s) => {
    if (!EVENTS.some((x) => x.id === a.p_event)) notFound();
    return { event_id: a.p_event, deleted_at: null, purge_at: null, versions: versionsOf(s, a.p_event) };
  },
  admin_restore_event_version: (a = {}, s) => {
    const owner = Object.keys(s.versions).find((id) => s.versions[id].some((v) => v.id === a.p_version));
    if (!owner) notFound();
    const v = s.versions[owner].find((x) => x.id === a.p_version);
    s.versions[owner].unshift({ ...v, id: Math.max(...s.versions[owner].map((x) => x.id)) + 1, created_at: new Date().toISOString(), reason: "before_restore", actor: "admin" });
    s.auditSeq += 1;
    s.audit.unshift({ id: s.auditSeq, at: new Date().toISOString(), actor: ADMIN_ID, actor_email: ADMIN_EMAIL, action: "event.restore_version", target_type: "event", target_id: owner, before: { version_id: a.p_version }, after: null, note: a.p_note ?? null });
    return { event_id: owner, version: 15, restored_from: v.created_at, restored_at: Date.now(), audit_id: s.auditSeq };
  },
  admin_deleted_events: (a = {}, s) => (s.bin[a.p_user] ?? []).map((e) => ({ ...e })),
  admin_restore_deleted_event: (a = {}, s) => {
    const user = Object.keys(s.bin).find((u) => s.bin[u].some((e) => e.id === a.p_event));
    if (!user) notFound();
    s.bin[user] = s.bin[user].filter((e) => e.id !== a.p_event);
    s.auditSeq += 1;
    s.audit.unshift({ id: s.auditSeq, at: new Date().toISOString(), actor: ADMIN_ID, actor_email: ADMIN_EMAIL, action: "event.undelete", target_type: "event", target_id: a.p_event, before: null, after: null, note: a.p_note ?? null });
    return { event_id: a.p_event, audit_id: s.auditSeq };
  },
});

/* 195.7c — the event's second manager. */
Object.assign(FIXTURES, {
  admin_event_managers: (a = {}, s) => {
    const ev = EVENTS.find((x) => x.id === a.p_event);
    if (!ev) notFound();
    return { event_id: ev.id, owner: { user_id: ev.owner_id, email: ev.owner_email },
      managers: (s.managers[ev.id] ?? []).map((m) => ({ ...m })), invite: null };
  },
  admin_remove_event_manager: (a = {}, s) => {
    if (!EVENTS.some((x) => x.id === a.p_event)) notFound();
    const before = s.managers[a.p_event] ?? [];
    s.managers[a.p_event] = [];
    s.auditSeq += 1;
    s.audit.unshift({ id: s.auditSeq, at: new Date().toISOString(), actor: ADMIN_ID, actor_email: ADMIN_EMAIL, action: "event.remove_manager", target_type: "event", target_id: a.p_event,
      before: { managers: before.map((m) => ({ user_id: m.user_id, email: m.email })) }, after: { removed: before.length, invites_cancelled: 0 }, note: a.p_note ?? null });
    return { removed: before.length, invites_cancelled: 0, audit_id: s.auditSeq };
  },
});

export function notMigratedBody(name) {
  return { code: "PGRST202", details: "Searched for the function public." + name + " with parameter or with a single unnamed json/jsonb parameter, but no matches were found in the schema cache.",
    hint: null, message: `Could not find the function public.${name} without parameters in the schema cache` };
}

/**
 * Answer one RPC as PostgREST would: {status, body}. Unknown names answer
 * PGRST202 like a real server without the migration (and `unmocked` says so).
 */
export function answerRpc(name, args, state, { notMigrated = false } = {}) {
  const fn = FIXTURES[name];
  if (notMigrated || !fn) return { status: 404, body: notMigratedBody(name), unmocked: !fn && !notMigrated };
  try {
    return { status: 200, body: fn(args ?? {}, state) ?? null };
  } catch (e) {
    if (e.rpc) return e.rpc;
    return { status: 500, body: { code: "XX000", message: String(e.message), details: null, hint: null } };
  }
}

export const IDS = { ADMIN_ID, customers: CUSTOMERS.map((c) => c.id), events: EVENTS.map((e) => e.id), E, U };
