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
  { id: "50000000-0000-4000-8000-000000000001", user_id: U(1), email: "dana.cohen@example.com", event_id: E(1), event_name: "החתונה של דנה ויוסי", plan: "pro", status: "active", display_status: "active", is_manually_managed: true, payment_past_due: false, created_at: ago(1), expires_at: null },
  { id: "50000000-0000-4000-8000-000000000002", user_id: U(4), email: "office@example.com", event_id: E(4), event_name: "כנס לקוחות 2027", plan: "enterprise", status: "active", display_status: "active", is_manually_managed: false, payment_past_due: false, created_at: ago(60), expires_at: null },
  { id: "50000000-0000-4000-8000-000000000003", user_id: U(2), email: "yossi.levi@example.com", event_id: null, event_name: null, plan: "pro", status: "cancelled", display_status: "cancelled", is_manually_managed: true, payment_past_due: false, created_at: ago(8), expires_at: ago(7) },
  // Paid, and its event was deleted: still "active" in the table, grants nothing (20260928000200).
  { id: "50000000-0000-4000-8000-000000000004", user_id: U(4), email: "office@example.com", event_id: null, event_name: null, plan: "pro", status: "active", display_status: "active", is_manually_managed: false, payment_past_due: false, created_at: ago(90), expires_at: null },
];
/** What admin_list_purchases' summary and admin_overview count as live: the entitlement rule. */
const grants = (p) => p.display_status === "active" && (p.event_id || p.is_manually_managed);

const ERROR_GROUPS = [
  { id: "9b1d0a3f6c2e4b8a9d7f1e2c3b4a5d6e", fingerprint: "9b1d0a3f6c2e4b8a9d7f1e2c3b4a5d6e", message: "Object.hasOwn is not a function", kind: "render", route_norm: "/", count: 3, users: 0, first_at: "2026-08-31T12:35:16Z", last_at: "2026-09-03T21:46:57Z", unseen: 3,
    sample_stack: "TypeError: Object.hasOwn is not a function\n    at index-abc.js:1:2345", sample_agent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3945.130 Safari/537.36", routes: ["/"] },
];

const FEEDBACK = [
  { id: "f0000000-0000-4000-8000-000000000001", kind: "idea", message: "אפשר להוסיף כפתור הדפסה לרשימת השולחנות?", contact: "dana.cohen@example.com", route: "/events/x/tables", created_at: ago(0, 5), seen: false, user_id: U(1), user_email: "dana.cohen@example.com" },
  { id: "f0000000-0000-4000-8000-000000000002", kind: "bug", message: "הדף לא נטען בטלפון", contact: null, route: "/rsvp/abc", created_at: ago(3), seen: true, user_id: null, user_email: null },
];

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

export function makeAdminState({ bulkCustomers: bulk = 0, quiet = false, catalog = false, admins = null } = {}) {
  return {
    catalog: catalog ? TEST_CATALOG.map((c) => ({ ...c })) : [],
    extraCustomers: bulkCustomers(bulk),
    queuePatch: quiet ? { ai_capped_events_7d: 0, near_cap_accounts: 0 } : {},
    auditSeq: 100,
    audit: [
      { id: 99, at: ago(0, 6), actor: ADMIN_ID, actor_email: ADMIN_EMAIL, action: "package.grant", target_type: "event", target_id: E(1), before: null, after: { plan: "pro", event_id: E(1) }, note: "פיצוי על תקלה" },
    ],
    bonus: { [E(1)]: { extra: 10, note: "ביקשה בוואטסאפ" } },
    flags: {},
    notes: {},
    caps: { ai_daily_global_cap: 300, ai_per_event_cap: 30, max_events_per_user: 500, max_event_payload_bytes: 8000000, max_user_payload_bytes: 100000000, system_notes: null },
    capsUpdatedAt: "2026-12-10T08:00:00.123456+00:00",
    admins: admins ?? [ADMIN_ID],
    feedbackSeen: Object.fromEntries(FEEDBACK.map((f) => [f.id, quiet ? true : f.seen])),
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

const usedFor = (eventId) => (eventId === E(1) ? 38 : eventId === E(2) ? 4 : 0);

export const FIXTURES = {
  // ── reads ──────────────────────────────────────────────────────────────────
  admin_whoami: () => ({ user_id: ADMIN_ID, role: "admin", email: ADMIN_EMAIL, aal: "aal1", mfa_enrolled: false }),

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
    let rows = [...CUSTOMERS, ...(s.extraCustomers ?? [])].map((c) => ({ ...c, role: s.admins.includes(c.id) ? "admin" : "user" })).filter(like(a.p_q, "email", "full_name"));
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
    const c = [...CUSTOMERS, ...(s.extraCustomers ?? [])].find((x) => x.id === a.p_id);
    if (!c) notFound();
    const profile = { ...c };
    delete profile.event_count;
    return {
      ...profile,
      role: s.admins.includes(c.id) ? "admin" : "user",
      events: EVENTS.filter((e) => e.owner_id === c.id).map((e) => {
        const row = { ...e };
        for (const k of ["owner_id", "owner_email", "rsvp_count"]) delete row[k];
        return row;
      }),
      purchases: s.purchases.filter((p) => p.user_id === c.id).map((p) => ({
        id: p.id, event_id: p.event_id, event_name: p.event_name, plan: p.plan, status: p.status,
        is_manually_managed: p.is_manually_managed, payment_past_due: p.payment_past_due,
        created_at: p.created_at, expires_at: p.expires_at, live: p.display_status === "active" })),
      feedback: FEEDBACK.filter((f) => f.user_id === c.id).map(({ id, kind, message, route, created_at }) => ({ id, kind, message, route, created_at, seen: s.feedbackSeen[id] })),
      errors: [],
      audit: s.audit.filter((r) => (r.target_type === "user" && r.target_id === c.id) || EVENTS.some((e) => e.owner_id === c.id && r.target_id === e.id)).slice(0, 20),
      note: s.notes[`user:${c.id}`] ?? null,
    };
  },

  admin_list_events: (a = {}) => {
    let rows = EVENTS.filter(like(a.p_q, "name", "venue", "owner_email"));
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
    const owner = CUSTOMERS.find((c) => c.id === e.owner_id);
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
      events: EVENTS.filter(like(q, "name", "venue")).slice(0, 5).map(({ id, name, date, owner_email }) => ({ id, name, date, owner_email })),
    };
  },

  // ── writes ─────────────────────────────────────────────────────────────────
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
      is_manually_managed: true, payment_past_due: false, created_at: new Date().toISOString(), expires_at: a.p_expires_at ?? null });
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

  admin_mark_feedback: (a = {}, s) => {
    const ids = (a.p_ids ?? []).filter((id) => id in s.feedbackSeen && s.feedbackSeen[id] !== a.p_seen);
    if (!a.p_ids?.length || a.p_ids.length > 200) invalid("אפשר לסמן בין פנייה אחת ל־200 בבת אחת");
    ids.forEach((id) => { s.feedbackSeen[id] = a.p_seen; });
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
      (row.after.ids ?? []).forEach((id) => { s.feedbackSeen[id] = row.before.seen; });
    }
    return { conflict: false, audit_id: audit(s, "undo", row.target_type, row.target_id, row.after, { of: row.id, action: row.action, restored: row.before }) };
  },
};

/** The body PostgREST sends when a function is not on the server yet. */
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
