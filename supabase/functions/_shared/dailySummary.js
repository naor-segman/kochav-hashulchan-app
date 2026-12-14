/**
 * The host's daily summary (WORKPLAN 166) — one computation for the card on
 * the event's front page and for the evening push the server sends.
 *
 * 💬 Owner 13.12: "לא לטלפון שלי, לטלפון של המשתמש או לאפליקציה, אני רוצה
 * שהוא יקבל סיכום יומי של מה שנעשה וכמה אישורי הגעה או כל מידע חשוב".
 *
 * Plain JavaScript with no imports, like guestSheetMap.js beside it: the Deno
 * function (send-daily-summary) and the app (DailySummaryCard) both import it,
 * so the card and the notification can never say two different things.
 *
 * DATES (bug class 2). "Since yesterday" is the same WALL-CLOCK time yesterday
 * in Israel, not "24 hours ago": on the night the clocks change the window is
 * 23 or 25 hours, and "the task is due tomorrow" is a calendar fact counted on
 * Israel's calendar whatever zone the device or the server is in. No
 * `new Date("YYYY-MM-DD")`, no `toISOString().slice(0, 10)`, no `n * 86400000`
 * on a local instant.
 */

const TZ = "Asia/Jerusalem";
const PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ, hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
});

/** Israel's wall clock at an instant: { y, m, d, h, mi, s } (m is 1–12). */
export function jerusalemParts(at = new Date()) {
  const p = {};
  for (const x of PARTS.formatToParts(at)) p[x.type] = x.value;
  return {
    y: Number(p.year), m: Number(p.month), d: Number(p.day),
    // Some engines print midnight as "24" even with h23.
    h: Number(p.hour) % 24, mi: Number(p.minute), s: Number(p.second),
  };
}

const pad = (n) => String(n).padStart(2, "0");
const isoOf = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

/** Israel's calendar date at an instant, "YYYY-MM-DD". */
export function jerusalemDay(at = new Date()) {
  const p = jerusalemParts(at);
  return isoOf(p.y, p.m, p.d);
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Calendar days from `a` to `b` (both "YYYY-MM-DD"); null when either is not one. */
export function daysBetween(a, b) {
  const ma = ISO.exec(String(a ?? "").trim()), mb = ISO.exec(String(b ?? "").trim());
  if (!ma || !mb) return null;
  const ta = Date.UTC(+ma[1], +ma[2] - 1, +ma[3]);
  const tb = Date.UTC(+mb[1], +mb[2] - 1, +mb[3]);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return null;
  // UTC has no transitions, so the division is exact.
  return Math.round((tb - ta) / 86400000);
}

/** The offset of Israel from UTC at instant `t` (ms), whole seconds. */
function offsetAt(t) {
  const p = jerusalemParts(new Date(t));
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(t / 1000) * 1000;
}

/**
 * The instant at which Israel's wall clock reads y-m-d h:mi:s. A wall time
 * that does not exist (the hour skipped in spring) lands within that hour;
 * one that happens twice (autumn) gives one of the two.
 */
export function jerusalemInstant(y, m, d, h = 0, mi = 0, s = 0) {
  const wall = Date.UTC(y, m - 1, d, h, mi, s);
  let t = wall - offsetAt(wall);
  t = wall - offsetAt(t);
  return new Date(t);
}

/**
 * The summary's window: from this wall-clock time YESTERDAY in Israel up to
 * `now`, and Israel's date today (`day`) — the key for "once a day".
 */
export function summaryWindow(now = new Date()) {
  const p = jerusalemParts(now);
  const y = new Date(Date.UTC(p.y, p.m - 1, p.d - 1));   // calendar arithmetic
  const since = jerusalemInstant(y.getUTCFullYear(), y.getUTCMonth() + 1, y.getUTCDate(), p.h, p.mi, p.s);
  return { since, until: now, day: isoOf(p.y, p.m, p.d) };
}

// ── The pieces ─────────────────────────────────────────────────────────────

const ms = (v) => {
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number") return Number.isFinite(v) ? v : NaN;
  if (typeof v === "string" && v) return new Date(v).getTime();
  return NaN;
};

/** An answer's status, as rsvpApply.respStatus reads it. */
const statusOf = (r) => (r?.status === "yes" || r?.status === "no" || r?.status === "maybe")
  ? r.status : (r?.attending ? "yes" : "no");

/** Who gave an answer: the guest a personal link names, else the phone, else the name. */
function respondentKey(r) {
  if (typeof r?.guest_id === "string" && r.guest_id) return "g:" + r.guest_id;
  const digits = String(r?.phone ?? "").replace(/\D/g, "");
  if (digits.length >= 9) return "p:" + digits.slice(-9);
  const name = String(r?.guest_name ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  return name ? "n:" + name : null;
}

/** What a vendor still owes — vendorConstants.amountDue over parseAmount (parity-tested). */
function amount(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const n = parseFloat(String(v ?? "").replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}
export function vendorOwed(v) {
  const price = amount(v?.price), paid = amount(v?.paid);
  if (v?.payment === "paid" && !(paid > 0)) return 0;
  return Math.max(0, price - paid);
}

const seatsOf = (g) => Math.max(1, Number(g?.count) || 1);

/** Vendor balances are worth a line only in the last stretch. */
export const VENDOR_DAYS = 14;
/** Tasks due today, tomorrow and the day after. */
export const DUE_DAYS = 2;

/**
 * The summary of one event over [since, now].
 *
 * @param {object}   a
 * @param {object}   a.event      the event (app shape: guests, tasks, vendors, seating, date, name)
 * @param {object[]} [a.responses] rows of rsvp_responses (created_at, status/attending, guests_count, guest_id, phone, guest_name)
 * @param {Map|object[]|null} [a.views] personal-link views (138): a Map guest id → { firstViewedAt },
 *                    or rows { guest_id, first_viewed_at }; null when unknown
 * @param {Date}     [a.now]
 * @param {Date}     [a.since]     defaults to summaryWindow(now).since
 */
export function computeDailySummary({ event, responses = [], views = null, now = new Date(), since } = {}) {
  const ev = event && typeof event === "object" ? event : {};
  const from = ms(since ?? summaryWindow(now).since);
  const to = ms(now);
  const inWindow = (t) => Number.isFinite(t) && t >= from && t <= to;
  const today = jerusalemDay(now);

  // Answers: each respondent's LATEST answer inside the window. Someone who
  // said "yes" and then "no" today is one "no".
  const latest = new Map();
  for (const r of Array.isArray(responses) ? responses : []) {
    const t = ms(r?.created_at);
    if (!inWindow(t)) continue;
    const k = respondentKey(r);
    if (!k) continue;
    const prev = latest.get(k);
    if (!prev || t >= prev.t) latest.set(k, { t, r });
  }
  const rsvp = { yes: 0, no: 0, maybe: 0, yesPeople: 0 };
  for (const { r } of latest.values()) {
    const st = statusOf(r);
    rsvp[st]++;
    if (st === "yes") rsvp.yesPeople += Math.max(1, Number(r.guests_count) || 1);
  }
  rsvp.total = rsvp.yes + rsvp.no + rsvp.maybe;

  // Still to answer: the list's rows with no answer — less any row a personal
  // link has answered for since (the RSVP screen applies those when opened).
  const guests = (Array.isArray(ev.guests) ? ev.guests : []).filter((g) => g && typeof g === "object");
  const answeredIds = new Set((Array.isArray(responses) ? responses : [])
    .map((r) => (typeof r?.guest_id === "string" ? r.guest_id : null)).filter(Boolean));
  const pendingRows = guests.filter((g) => (!g.rsvp || g.rsvp === "pending") && !answeredIds.has(g.id));
  const pending = { rows: pendingRows.length, people: pendingRows.reduce((n, g) => n + seatsOf(g), 0) };

  // Personal links opened for the first time in the window.
  let newViews = null;
  if (views instanceof Map) {
    newViews = 0;
    for (const v of views.values()) if (inWindow(ms(v?.firstViewedAt))) newViews++;
  } else if (Array.isArray(views)) {
    newViews = views.filter((v) => inWindow(ms(v?.first_viewed_at ?? v?.firstViewedAt))).length;
  }

  // Tasks: done in the window; due in the next days; overdue.
  const tasks = (Array.isArray(ev.tasks) ? ev.tasks : []).filter((t) => t && typeof t === "object");
  const tasksDone = tasks.filter((t) => t.status === "done" && inWindow(ms(t.doneAt))).length;
  const open = tasks.filter((t) => t.status !== "done");
  const dueSoon = open
    .map((t) => ({ title: String(t.title ?? "").trim() || "משימה", due: t.due, inDays: daysBetween(today, t.due) }))
    .filter((t) => t.inDays != null && t.inDays >= 0 && t.inDays <= DUE_DAYS)
    .sort((a, b) => a.inDays - b.inDays);
  const overdue = open.filter((t) => { const d = daysBetween(today, t.due); return d != null && d < 0; }).length;

  // The event's own clock.
  const daysLeft = daysBetween(today, ev.date);

  // Balances left with booked vendors, in the last two weeks.
  const vendorsOwed = daysLeft != null && daysLeft >= 0 && daysLeft <= VENDOR_DAYS
    ? (Array.isArray(ev.vendors) ? ev.vendors : []).filter((v) => v && v.status === "booked" && vendorOwed(v) > 0).length
    : 0;

  // Seating, by eventHelpers.seatingTotals' rule (the declined need no chair).
  const seating = ev.seating && typeof ev.seating === "object" ? ev.seating : {};
  const active = guests.filter((g) => g.rsvp !== "declined");
  const seats = active.reduce((n, g) => n + seatsOf(g), 0);
  const seated = active.filter((g) => seating[g.id]).reduce((n, g) => n + seatsOf(g), 0);

  const hasNews = rsvp.total > 0 || (newViews ?? 0) > 0 || tasksDone > 0;
  return {
    day: today,
    eventName: String(ev.name ?? "").trim(),
    daysLeft,
    rsvp,
    pending,
    newViews,
    tasksDone,
    dueSoon,
    overdue,
    vendorsOwed,
    seating: { seats, seated, pct: seats > 0 ? Math.round((seated / seats) * 100) : 0 },
    hasNews,
  };
}

/** Something worth showing at all: news, or a task due within the next days. */
export function hasSomething(s) {
  return !!s && (s.hasNews || s.dueSoon.length > 0);
}

/** Worth a notification: news, or a task due today or tomorrow. */
export function shouldNotify(s) {
  return !!s && (s.hasNews || s.dueSoon.some((t) => t.inDays <= 1));
}

// ── Words ──────────────────────────────────────────────────────────────────
// Numbers always next to a Hebrew word, never "a/b" (bug class 7).

const whenWord = (n) => (n === 0 ? "היום" : n === 1 ? "מחר" : "בעוד יומיים");

/**
 * The card's lines: `news` (what happened) and `ahead` (what matters next),
 * each { key, label, value?, tone? }.
 */
export function summaryLines(s) {
  const news = [];
  if (s.rsvp.yes) news.push({ key: "yes", label: "אישרו הגעה", value: s.rsvp.yes,
    note: s.rsvp.yesPeople !== s.rsvp.yes ? `${s.rsvp.yesPeople} אורחים` : null, tone: "ok" });
  if (s.rsvp.no) news.push({ key: "no", label: "לא מגיעים", value: s.rsvp.no });
  if (s.rsvp.maybe) news.push({ key: "maybe", label: "אולי", value: s.rsvp.maybe });
  if (s.newViews) news.push({ key: "views", label: "פתחו את הקישור האישי", value: s.newViews });
  if (s.tasksDone) news.push({ key: "done", label: "משימות שסומנו כבוצעו", value: s.tasksDone });

  const ahead = [];
  s.dueSoon.slice(0, 3).forEach((t, i) => ahead.push({ key: "due:" + i, label: `${whenWord(t.inDays)}: ${t.title}`, tone: t.inDays === 0 ? "warn" : null }));
  if (s.dueSoon.length > 3) ahead.push({ key: "due-more", label: `ועוד ${s.dueSoon.length - 3} משימות בימים הקרובים` });
  if (s.overdue) ahead.push({ key: "overdue", label: s.overdue === 1 ? "משימה אחת שעבר הזמן שלה" : `${s.overdue} משימות שעבר הזמן שלהן`, tone: "warn" });
  if (s.pending.rows) ahead.push({ key: "pending", label: "עוד לא ענו", value: s.pending.rows,
    note: s.pending.people !== s.pending.rows ? `${s.pending.people} אורחים` : null });
  if (s.vendorsOwed) ahead.push({ key: "owed", label: s.vendorsOwed === 1 ? "ספק אחד עם יתרה לתשלום" : `${s.vendorsOwed} ספקים עם יתרה לתשלום` });
  if (s.seating.seats > 0 && s.seating.pct < 100) ahead.push({ key: "seating", label: "שובצו בהושבה", value: `${s.seating.pct}%` });
  return { news, ahead };
}

const short = (s) => {
  const bits = [];
  if (s.rsvp.yes) bits.push(`${s.rsvp.yes} אישרו`);
  if (s.rsvp.no) bits.push(`${s.rsvp.no} לא מגיעים`);
  if (s.rsvp.maybe) bits.push(`${s.rsvp.maybe} אולי`);
  if (s.newViews) bits.push(`${s.newViews} פתחו את ההזמנה`);
  if (s.tasksDone) bits.push(`${s.tasksDone} משימות בוצעו`);
  return bits;
};

/**
 * The evening notification for one host: { title, body, url, tag }. One event
 * names itself in the title; several share one notification, a line each.
 *
 * @param {{ summary: object, url: string }[]} items events worth notifying about
 */
export function pushMessage(items) {
  const list = (Array.isArray(items) ? items : []).filter((x) => x && x.summary);
  if (!list.length) return null;
  if (list.length === 1) {
    const { summary: s, url } = list[0];
    const bits = short(s);
    const next = s.dueSoon.find((t) => t.inDays <= 1);
    if (next) bits.push(`${whenWord(next.inDays)}: ${next.title}`);
    if (s.pending.rows) bits.push(`${s.pending.rows} עוד לא ענו`);
    return {
      title: `${s.eventName || "האירוע שלכם"} — סיכום היום`,
      body: clip(bits.join(" · ")),
      url,
      tag: "daily-summary",
    };
  }
  const lines = list.slice(0, 3).map(({ summary: s }) => {
    const bits = short(s);
    const next = s.dueSoon.find((t) => t.inDays <= 1);
    if (!bits.length && next) bits.push(`${whenWord(next.inDays)}: ${next.title}`);
    return `${s.eventName || "אירוע"}: ${bits.join(", ")}`;
  });
  if (list.length > 3) lines.push(`ועוד ${list.length - 3} אירועים`);
  return { title: "סיכום היום", body: clip(lines.join("\n")), url: "/app", tag: "daily-summary" };
}

const clip = (t) => (t.length > 240 ? t.slice(0, 239) + "…" : t);

/**
 * What a sent summary said, to compare with tomorrow's: an evening with
 * nothing new must not repeat yesterday's notification word for word.
 */
export function summaryFingerprint(message) {
  return message ? `${message.title}\n${message.body}` : "";
}
