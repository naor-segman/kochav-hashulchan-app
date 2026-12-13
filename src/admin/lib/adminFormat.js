// ── Date / number formatting for the admin panel ──────────────────────────────
//
// One copy. AdminEventsScreen and AdminEventDetailScreen each carried their own
// `formatDate` + `formatRelative`, character for character, and both carried
// the same two bugs:
//
//   1. `Math.floor((Date.now() - t) / 86_400_000)` — fixed-millisecond day
//      arithmetic. Israel changes its clocks inside every wedding season, so
//      across a DST transition the difference is 23 or 25 hours and the count
//      is off by one. CLAUDE.md bug class 2.
//   2. Worse: "היום" / "אתמול" were derived from that elapsed-hours number, not
//      from the calendar. A row touched YESTERDAY at 23:50 is nine hours old,
//      so `days === 0`, so it read "היום".
//
// Both are fixed the way src/utils/dateFormat.js daysUntil() already does it:
// take LOCAL calendar parts off each end, rebuild them as UTC midnights, and
// subtract. UTC has no transition, so the division is exact.

/** Calendar days between two instants, by local calendar date. 0 = same day. */
export function calendarDaysAgo(iso, now = new Date()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const then  = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((today - then) / 86_400_000);
}

/** `DD.MM.YYYY`. Accepts a date-only `YYYY-MM-DD` or a full timestamp. */
export function formatDate(iso) {
  if (!iso) return "—";
  // A bare YYYY-MM-DD parses as UTC midnight and lands on the previous day
  // east of Greenwich, so it is anchored to local midnight first.
  const d = new Date(String(iso) + (String(iso).includes("T") ? "" : "T00:00:00"));
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString("he-IL", { day: "2-digit", month: "2-digit", year: "numeric" });
}

/** `DD.MM.YYYY, HH:MM`. Always render inside dir="ltr" — a numeric date and
 *  time is an LTR expression; keep it out of the RTL line's ordering. */
export function formatDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("he-IL", {
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}

/**
 * "היום" · "אתמול" · "לפני 3 ימים" · "לפני שבוע" · "לפני שבועיים" · a date.
 *
 * Hebrew has a dual, and it does not say "1 weeks": the old version rendered
 * `לפני 1 שבועות` for the whole 7–13 day band, i.e. on most rows of a table
 * that is sorted by recency.
 */
export function formatRelative(iso, now = new Date()) {
  if (!iso) return "—";
  const days = calendarDaysAgo(iso, now);
  if (days === null) return String(iso);
  if (days <  0) return formatDate(iso);   // clock skew / future timestamp
  if (days === 0) return "היום";
  if (days === 1) return "אתמול";
  // The dual again: "לפני 2 ימים" is not Hebrew anyone says (176).
  if (days === 2) return "לפני יומיים";
  if (days <  7) return `לפני ${days} ימים`;
  if (days < 30) {
    const weeks = Math.floor(days / 7);
    if (weeks === 1) return "לפני שבוע";
    if (weeks === 2) return "לפני שבועיים";
    return `לפני ${weeks} שבועות`;
  }
  return formatDate(iso);
}

/** Hebrew count phrase with a correct singular. `1 פעילים` was on every plan
 *  card that had exactly one subscriber. */
export function countPhrase(n, { none, one, many }) {
  if (n === 0) return none;
  if (n === 1) return one;
  return many.replace("%n", n.toLocaleString());
}

// "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 …) Safari/605" → "Safari · iPhone".
// The full string stays in the row's title attribute.
export function shortAgent(ua = "") {
  const browser =
    /EdgA?\//.test(ua)                        ? "Edge"
    : /OPR\//.test(ua)                        ? "Opera"
    : /Chrome\//.test(ua) && !/Chromium/.test(ua) ? "Chrome"
    : /Firefox\//.test(ua)                    ? "Firefox"
    : /Safari\//.test(ua)                     ? "Safari"
    : "דפדפן";
  const device =
    /iPhone/.test(ua)  ? "iPhone"
    : /iPad/.test(ua)  ? "iPad"
    : /Android/.test(ua) ? "אנדרואיד"
    : /Macintosh/.test(ua) ? "מק"
    : /Windows/.test(ua)   ? "Windows"
    : "";
  return device ? `${browser} · ${device}` : browser;
}

// ── Added for the new panel (176) ────────────────────────────────────────────

/** "היום" · "מחר" · "בעוד יומיים" · "בעוד 12 ימים" · "אתמול" · "לפני יומיים" ·
 *  "לפני 3 ימים". `days` is the server's own count of Jerusalem calendar days
 *  (spec §5.2: safe_iso_date against the Jerusalem date), so nothing here
 *  does date arithmetic. null → "" (no date). */
export function daysPhrase(days) {
  if (days === null || days === undefined || !Number.isFinite(Number(days))) return "";
  const d = Number(days);
  if (d === 0) return "היום";
  if (d === 1) return "מחר";
  if (d === 2) return "בעוד יומיים";
  if (d > 2) return `בעוד ${d.toLocaleString("he-IL")} ימים`;
  if (d === -1) return "אתמול";
  if (d === -2) return "לפני יומיים";
  return `לפני ${Math.abs(d).toLocaleString("he-IL")} ימים`;
}

/** "עכשיו" · "לפני דקה" · "לפני 4 דקות" · "לפני שעה" · "לפני שעתיים" · "לפני 5 שעות",
 *  then the calendar wording of formatRelative. For "עודכן לפני X". */
export function formatAgo(when, now = new Date()) {
  if (!when) return "";
  const t = when instanceof Date ? when.getTime() : Date.parse(when);
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, Math.round((now.getTime() - t) / 1000));
  if (s < 45) return "עכשיו";
  const m = Math.round(s / 60);
  if (m <= 1) return "לפני דקה";
  if (m === 2) return "לפני שתי דקות";
  if (m < 60) return `לפני ${m} דקות`;
  const h = Math.floor(m / 60);
  if (h === 1) return "לפני שעה";
  if (h === 2) return "לפני שעתיים";
  if (h < 24) return `לפני ${h} שעות`;
  return formatRelative(new Date(t).toISOString(), now);
}

/** "1,240" — Hebrew locale grouping; "—" for anything that is not a number. */
export function formatCount(n) {
  if (n === null || n === undefined || n === "" || !Number.isFinite(Number(n))) return "—";
  return Number(n).toLocaleString("he-IL");
}

/** "187.7 MB" / "412 KB". Decimal units, the same ones the server caps use. */
export function formatBytes(n) {
  if (!Number.isFinite(Number(n))) return "—";
  const b = Number(n);
  if (b >= 1e9) return `${(b / 1e9).toLocaleString("he-IL", { maximumFractionDigits: 1 })} GB`;
  if (b >= 1e6) return `${(b / 1e6).toLocaleString("he-IL", { maximumFractionDigits: 1 })} MB`;
  if (b >= 1e3) return `${Math.round(b / 1e3).toLocaleString("he-IL")} KB`;
  return `${b.toLocaleString("he-IL")} B`;
}

/** "3.11" — day.month, for dense card lines ("נרשם 3.11"). */
export function formatShortDate(iso) {
  if (!iso) return "—";
  const d = new Date(String(iso) + (String(iso).includes("T") ? "" : "T00:00:00"));
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.getDate()}.${d.getMonth() + 1}`;
}

/** Days → "לפני יומיים" etc. on a sign-in timestamp; null → "לא נכנסו עדיין". */
export function signInPhrase(iso, now = new Date()) {
  if (!iso) return "לא נכנסו עדיין";
  return formatRelative(iso, now);
}

/** A phone with only its last four digits: "05X-XXX-4567" for an Israeli
 *  mobile, "XXX-4567" for anything else; "" when there is no number. The
 *  guest list on the event screen shows this until "הצגת טלפון" (176, §4.5). */
export function maskPhone(raw) {
  const d = String(raw ?? "").replace(/\D/g, "");
  if (d.length < 4) return d ? "XXX" : "";
  const last = d.slice(-4);
  if (/^05\d{8}$/.test(d)) return `05X-XXX-${last}`;
  if (/^9725\d{8}$/.test(d)) return `+972-5X-XXX-${last}`;
  return `XXX-${last}`;
}
