import { SITE_THEMES } from "./eventSiteTemplates.js";

/**
 * Save-the-Date and the designed invitation.
 *
 * Both are the same object with a different `kind`, because they are the same
 * page at two moments: "keep the date" months out, "here are the details" a
 * few weeks out. Building one component for both keeps them visually part of
 * the same event instead of drifting into two unrelated designs — and it means
 * a theme change lands on both.
 *
 * They ride on the existing INVITE token rather than minting new ones, so no
 * migration and no new public RPC: `/save-the-date/:token` and
 * `/invitation/:token` both resolve through the same lookup the QR card uses.
 */

export const ANNOUNCEMENT_KINDS = [
  { key: "saveTheDate", label: "שמרו את התאריך",     route: "save-the-date", icon: "calendar" },
  { key: "invitation",  label: "הזמנה דיגיטלית",     route: "invitation",    icon: "mail" },
];

export const announcementRoute = kind =>
  ANNOUNCEMENT_KINDS.find(k => k.key === kind)?.route || "invitation";

/** Layout presets — how the headline sits over the photo. */
export const ANNOUNCEMENT_LAYOUTS = [
  { key: "center",  label: "ממורכז" },
  { key: "bottom",  label: "תחתון" },
  { key: "card",    label: "כרטיס" },
];

// Keyed by the Hebrew strings normalizeEvent actually stores (constants.js
// EVENT_TYPES) — English keys never matched, so a brit opened with
// "אתם מוזמנים לחתונה שלנו".
const HE = {
  "חתונה":        { a: "מתחתנים!",       b: "שמרו את התאריך" },
  "בר מצווה":     { a: "בר מצווה",       b: "שמרו את התאריך" },
  "בת מצווה":     { a: "בת מצווה",       b: "שמרו את התאריך" },
  // A brit is announced days ahead, not months — "שמרו את התאריך" would be
  // absurd on it, so both lines say the thing that is actually true.
  "ברית":         { a: "נולד לנו בן!",   b: "מוזמנים לברית" },
  "בריתה":        { a: "נולדה לנו בת!",  b: "מוזמנים לבריתה" },
  "חינה":         { a: "חינה",           b: "שמרו את התאריך" },
  "אירוס":        { a: "מתארסים!",       b: "שמרו את התאריך" },
  "אירוע עסקי":   { a: "אירוע חברה",     b: "שמרו את התאריך" },
  "יום הולדת":    { a: "יום הולדת",      b: "שמרו את התאריך" },
  "אירוע משפחתי": { a: "אירוע משפחתי",   b: "שמרו את התאריך" },
  "אחר":          { a: "",               b: "שמרו את התאריך" },
};

const INVITE_HE = {
  "חתונה":        "אתם מוזמנים לחתונה שלנו",
  "בר מצווה":     "אתם מוזמנים לחגוג איתנו",
  "בת מצווה":     "אתם מוזמנים לחגוג איתנו",
  "ברית":         "אתם מוזמנים לברית",
  "בריתה":        "אתם מוזמנים לבריתה",
  "חינה":         "אתם מוזמנים לחינה",
  "אירוס":        "אתם מוזמנים לאירוסין",
  "אירוע עסקי":   "אתם מוזמנים לאירוע",
  "יום הולדת":    "אתם מוזמנים לחגוג",
  "אירוע משפחתי": "אתם מוזמנים לאירוע המשפחתי",
  "אחר":          "אתם מוזמנים",
};

/** Blank-slate content for one announcement kind. */
export function defaultAnnouncement(kind, type) {
  const t = HE[type] || HE["אחר"];
  const isSave = kind === "saveTheDate";
  return {
    enabled:     false,
    themeKey:    "sky",
    fontKey:     "serif",
    layout:      isSave ? "center" : "card",
    photo:       null,
    // 151 — the host's own finished invitation (Canva and the like), instead
    // of the page designed here. `mode` is the host's choice; `ready` is the
    // file. The guest sees the file ONLY while both say so (readyInvitation),
    // so switching back to "design here" keeps the upload for a change of
    // mind and nothing the host typed is lost either way.
    mode:        "design",
    ready:       null,
    // Kept short on purpose: these pages are read in two seconds on a phone.
    headline:    isSave ? t.b : (INVITE_HE[type] || INVITE_HE["אחר"]),
    subheadline: isSave ? t.a : "",
    message:     "",
    showCountdown: isSave,
    // A Save-the-Date months out should not ask for an RSVP that isn't open;
    // the invitation is exactly the moment to ask.
    showRsvp:      !isSave,
    showSite:      true,
    showLocation:  !isSave,
  };
}

export function defaultAnnouncements(type) {
  return {
    saveTheDate: defaultAnnouncement("saveTheDate", type),
    invitation:  defaultAnnouncement("invitation", type),
  };
}

/* ── 151: a ready-made invitation the host uploads ───────────────────────── */

/** What the host may upload, and how big. The image is re-encoded before it
 *  is stored (longest edge READY_IMAGE_MAX_PX), so its limit is on what the
 *  phone can decode, not on what is kept; a PDF is stored as it is, so its
 *  limit is the bucket's (supabase/migrations/20261212000000). */
export const READY_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const READY_PDF_TYPE = "application/pdf";
export const READY_IMAGE_MAX_BYTES = 25 * 1024 * 1024;
export const READY_PDF_MAX_BYTES = 10 * 1024 * 1024;
export const READY_IMAGE_MAX_PX = 2400;

/** "image" | "pdf" | null — by the type the browser reports, then by the
 *  name (some phones hand a PDF from the Files app over with an empty type). */
export function readyKindOf(file) {
  const type = String(file?.type || "").toLowerCase();
  const name = String(file?.name || "").toLowerCase();
  if (type === READY_PDF_TYPE || (!type && name.endsWith(".pdf"))) return "pdf";
  if (READY_IMAGE_TYPES.includes(type) || (!type && /\.(jpe?g|png|webp)$/.test(name))) return "image";
  return null;
}

/* The address a guest's browser is handed. Host-controlled, and it ends up in
   an <a href> — so only a web address, or (for an image kept on the device
   before the event reached the cloud) an embedded image. Never `javascript:`. */
const WEB_URL = /^https?:\/\/[^\s"'<>]+$/i;
const DATA_IMAGE = /^data:image\/(jpeg|png|webp);base64,[a-z0-9+/=]+$/i;

/** A stored ready file, or null for anything that is not one. */
export function normalizeReadyFile(r) {
  if (!r || typeof r !== "object") return null;
  const kind = r.kind === "pdf" ? "pdf" : r.kind === "image" ? "image" : null;
  const src = typeof r.src === "string" ? r.src.trim() : "";
  if (!kind || !src) return null;
  if (!(WEB_URL.test(src) || (kind === "image" && DATA_IMAGE.test(src)))) return null;
  const dim = (v) => (Number.isInteger(v) && v > 0 && v < 100000 ? v : null);
  return {
    kind, src,
    name: typeof r.name === "string" ? r.name.slice(0, 120) : "",
    width: dim(r.width), height: dim(r.height),
  };
}

/** The file the guest sees instead of the designed page, or null. */
export function readyInvitation(ann) {
  if (!ann || ann.mode !== "ready") return null;
  return normalizeReadyFile(ann.ready);
}

/** Fill gaps on a stored announcement without overwriting real values. */
export function normalizeAnnouncement(a, kind, type) {
  const def = defaultAnnouncement(kind, type);
  if (!a || typeof a !== "object") return def;
  const bool = (v, d) => (typeof v === "boolean" ? v : d);
  return {
    enabled:       bool(a.enabled, def.enabled),
    themeKey:      Object.hasOwn(SITE_THEMES, a.themeKey ?? "") ? a.themeKey : def.themeKey,
    fontKey:       a.fontKey ?? def.fontKey,
    layout:        ANNOUNCEMENT_LAYOUTS.some(l => l.key === a.layout) ? a.layout : def.layout,
    photo:         a.photo ?? null,
    mode:          a.mode === "ready" ? "ready" : "design",
    ready:         normalizeReadyFile(a.ready),
    headline:      a.headline    ?? def.headline,
    subheadline:   a.subheadline ?? def.subheadline,
    message:       a.message     ?? def.message,
    showCountdown: bool(a.showCountdown, def.showCountdown),
    showRsvp:      bool(a.showRsvp,      def.showRsvp),
    showSite:      bool(a.showSite,      def.showSite),
    showLocation:  bool(a.showLocation,  def.showLocation),
  };
}

export function normalizeAnnouncements(anns, type) {
  const src = (anns && typeof anns === "object") ? anns : {};
  return {
    saveTheDate: normalizeAnnouncement(src.saveTheDate, "saveTheDate", type),
    invitation:  normalizeAnnouncement(src.invitation,  "invitation",  type),
  };
}
