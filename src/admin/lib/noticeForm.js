// The admin's notice form (WORKPLAN 176, spec night2 §2.2): the draft the
// screen edits, its checks, the payload admin_set_site_notice takes, and the
// Israel-time window.
//
// Times: the owner types the window in ISRAEL time, whatever the browser's own
// zone says. A `datetime-local` value is "YYYY-MM-DDTHH:mm" with no zone; it is
// read as local parts and converted through Asia/Jerusalem, never with
// `new Date("YYYY-MM-DD…")` (CLAUDE.md bug class 2) and never with a fixed
// offset — Israel moves its clocks twice a year.

import { NOTICE_KINDS, NOTICE_MAX, NOTICE_LABEL_MAX, NOTICE_SITE_PREFIX, NOTICE_SUPPORT_MAILTO } from "../../utils/siteNotice.js";

export { NOTICE_MAX, NOTICE_LABEL_MAX, NOTICE_SITE_PREFIX, NOTICE_SUPPORT_MAILTO };
export const NOTICE_TZ = "Asia/Jerusalem";
export const KIND_LABELS = { info: "מידע", warning: "אזהרה", maintenance: "עבודות תחזוקה" };
/** The keys admin_set_site_notice accepts — nothing else is ever sent. */
export const NOTICE_KEYS = ["active", "kind", "message", "link_url", "link_label", "starts_at", "ends_at"];

const PARTS = new Intl.DateTimeFormat("en-CA", {
  timeZone: NOTICE_TZ, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
function israelParts(ms) {
  const o = {};
  for (const p of PARTS.formatToParts(new Date(ms))) if (p.type !== "literal") o[p.type] = Number(p.value);
  return o;
}
/** Israel's offset from UTC at an instant, in ms (+2 h or +3 h). */
function offsetAt(ms) {
  const p = israelParts(ms);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** "2026-12-14T09:00" typed in Israel time → an ISO instant, or null. */
export function israelLocalToIso(local) {
  const m = LOCAL_RE.exec(String(local ?? "").trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  // Two passes: the offset at the guess, then at the answer (a DST edge).
  let t = wall - offsetAt(wall);
  t = wall - offsetAt(t);
  const back = israelParts(t);
  if (back.year !== y || back.month !== mo || back.day !== d) return null;   // 31.02 and the like
  return new Date(t).toISOString();
}

/** An ISO instant → "YYYY-MM-DDTHH:mm" as a clock in Israel shows it ("" for none). */
export function isoToIsraelLocal(iso) {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const p = israelParts(t);
  const z = (n) => String(n).padStart(2, "0");
  return `${p.year}-${z(p.month)}-${z(p.day)}T${z(p.hour)}:${z(p.minute)}`;
}

/** "14.12.2026 בשעה 09:00" in Israel time — the date and the time as two LTR pieces. */
export function israelWhen(iso) {
  const l = isoToIsraelLocal(iso);
  if (!l) return null;
  const [date, time] = l.split("T");
  const [y, mo, d] = date.split("-");
  return { date: `${d}.${mo}.${y}`, time };
}

const chars = (s) => [...String(s ?? "")].length;

/** The server's row → the form's draft. */
export function draftFromNotice(n) {
  const url = n?.link_url ?? "";
  const linkMode = url === NOTICE_SUPPORT_MAILTO ? "mail" : url.startsWith(NOTICE_SITE_PREFIX) ? "page" : "none";
  return {
    active: !!n?.active,
    kind: NOTICE_KINDS.includes(n?.kind) ? n.kind : "info",
    message: n?.message ?? "",
    linkMode,
    linkPath: linkMode === "page" ? url.slice(NOTICE_SITE_PREFIX.length) : "",
    linkLabel: linkMode === "none" ? "" : (n?.link_label ?? ""),
    startsLocal: isoToIsraelLocal(n?.starts_at),
    endsLocal: isoToIsraelLocal(n?.ends_at),
  };
}

/** The draft's link, or null. */
export function draftLinkUrl(d) {
  if (d.linkMode === "mail") return NOTICE_SUPPORT_MAILTO;
  if (d.linkMode === "page") return NOTICE_SITE_PREFIX + String(d.linkPath ?? "").trim().replace(/^\/+/, "");
  return null;
}

/** The first thing wrong with the draft, in Hebrew, or null. */
export function draftError(d) {
  const msg = String(d.message ?? "").trim();
  if (chars(msg) > NOTICE_MAX) return `ההודעה ארוכה מדי: עד ${NOTICE_MAX} תווים.`;
  if (d.active && !msg) return "הודעה שמוצגת צריכה טקסט.";
  if (d.linkMode === "page") {
    const path = String(d.linkPath ?? "").trim().replace(/^\/+/, "");
    if (!path) return "חסרה כתובת הדף באתר.";
    if (/[\s"'<>\\]/.test(path) || /^[a-z][\w+.-]*:/i.test(path)) return "כתובת הדף לא תקינה — רק החלק שאחרי שם האתר, בלי רווחים.";
  }
  if (d.linkMode !== "none" && chars(String(d.linkLabel ?? "").trim()) > NOTICE_LABEL_MAX) return `טקסט הקישור: עד ${NOTICE_LABEL_MAX} תווים.`;
  if (d.startsLocal && !israelLocalToIso(d.startsLocal)) return "מועד ההתחלה לא תקין.";
  if (d.endsLocal && !israelLocalToIso(d.endsLocal)) return "מועד הסיום לא תקין.";
  if (d.startsLocal && d.endsLocal && Date.parse(israelLocalToIso(d.endsLocal)) <= Date.parse(israelLocalToIso(d.startsLocal))) {
    return "מועד הסיום צריך להיות אחרי מועד ההתחלה.";
  }
  return null;
}

/** The draft → admin_set_site_notice's `p` (only the whitelisted keys). */
export function payloadFromDraft(d) {
  const link = draftLinkUrl(d);
  return {
    active: !!d.active,
    kind: d.kind,
    message: String(d.message ?? "").trim(),
    link_url: link,
    link_label: link ? (String(d.linkLabel ?? "").trim() || null) : null,
    starts_at: d.startsLocal ? israelLocalToIso(d.startsLocal) : null,
    ends_at: d.endsLocal ? israelLocalToIso(d.endsLocal) : null,
  };
}

/** A saved row → the same `p` — what "undo" re-saves. */
export function payloadFromNotice(n) {
  return Object.fromEntries(NOTICE_KEYS.map((k) => [k, k === "active" ? !!n?.[k] : (n?.[k] ?? (k === "message" ? "" : null))]));
}

/**
 * Two payloads say the same thing. The window is compared as instants: the
 * server sends "2026-12-14T07:00:00+00:00", the draft builds
 * "2026-12-14T07:00:00.000Z" — as strings they differ, and a notice with a
 * window looked edited the moment the screen opened ("שמירה" lit, a save
 * bumped the version and re-showed it to every customer who had closed it;
 * review 14.12).
 */
export function samePayload(a, b) {
  return NOTICE_KEYS.every((k) => {
    const x = a?.[k] ?? null, y = b?.[k] ?? null;
    if (k === "starts_at" || k === "ends_at") {
      if (x === null || y === null) return x === y;
      return Date.parse(x) === Date.parse(y);
    }
    return x === y;
  });
}

/** What the customers would get from this draft — for the live preview. */
export function previewNotice(d) {
  const link = draftLinkUrl(d);
  return {
    version: 0,
    kind: d.kind,
    message: String(d.message ?? "").trim(),
    link_url: link,
    link_label: link ? String(d.linkLabel ?? "").trim() : null,
    ends_at: null,
  };
}

/** Saved or drafted, the window in instants: { start, end } in ms or null. */
function windowOf(n) {
  const start = n?.starts_at ? Date.parse(n.starts_at) : null;
  const end = n?.ends_at ? Date.parse(n.ends_at) : null;
  return { start: Number.isNaN(start) ? null : start, end: Number.isNaN(end) ? null : end };
}

/**
 * The status line for a saved row:
 *   shown      "מוצגת עכשיו ללקוחות"
 *   off        "כבויה"
 *   scheduled  "מתוזמנת ל־…"
 *   expired    "פג תוקף"
 */
export function noticeStatus(n, now = Date.now()) {
  if (!n?.active || !String(n?.message ?? "").trim()) return { key: "off" };
  const { start, end } = windowOf(n);
  if (end !== null && end <= now) return { key: "expired" };
  if (start !== null && start > now) return { key: "scheduled", at: n.starts_at };
  return { key: "shown" };
}

/** True when the draft's end is already behind us — "פג תוקף — לא מוצגת ללקוחות". */
export function draftExpired(d, now = Date.now()) {
  const end = d.endsLocal ? israelLocalToIso(d.endsLocal) : null;
  return !!end && Date.parse(end) <= now;
}

/** One line for the before/after of the confirm: shown or not, the text, the window. */
export function noticeSummary(p) {
  const shown = p.active && String(p.message ?? "").trim() ? "מוצגת" : "לא מוצגת";
  const text = String(p.message ?? "").trim();
  const from = israelWhen(p.starts_at), to = israelWhen(p.ends_at);
  const win = from || to
    ? ` · ${from ? `מ־${from.date} ${from.time}` : ""}${from && to ? " " : ""}${to ? `עד ${to.date} ${to.time}` : ""}`
    : "";
  return { shown, kind: KIND_LABELS[p.kind] ?? "", text, win };
}
