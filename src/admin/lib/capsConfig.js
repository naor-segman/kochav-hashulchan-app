/* The five server caps the owner controls (176, spec §4.8): what each one
   is in words, its bounds, the unit it is typed in, and which number of
   admin_caps().usage sits beside it.

   The bounds are the server's (admin_set_caps in
   20261213000100_admin_panel.sql — capsConfig.test.js reads them from the
   migration and fails on any drift); the panel checks them first only so the
   owner gets the message before a round trip. Bytes are typed in MB (decimal:
   1 MB = 1,000,000 bytes, the unit the server's messages use). */
export const MB = 1_000_000;

export const CAPS = [
  {
    key: "ai_daily_global_cap", boundsMsg: "זיהויי AI ביום: בין 1 ל־5000", label: "זיהויי AI ביום, לכל המערכת", unit: "count", min: 1, max: 5000,
    help: "כמה זיהויי AI כל הלקוחות יחד יכולים לעשות ב־24 שעות. שומר על החשבון אצל ספק ה־AI מהפתעות.",
    usageKey: "ai_today", usageLabel: "ב־24 השעות האחרונות", impactNoun: null,
  },
  {
    key: "ai_per_event_cap", boundsMsg: "זיהויי AI לאירוע: בין 1 ל־1000", label: "זיהויי AI לאירוע (מכל סוג)", unit: "count", min: 1, max: 1000,
    help: "כמה פעמים אירוע אחד יכול להשתמש בכל סוג זיהוי. לאירוע מסוים נותנים תוספת במסך האירוע.",
    usageKey: "max_event_ai", usageLabel: "האירוע שהשתמש הכי הרבה", impactNoun: { one: "אירוע אחד", many: "אירועים" },
  },
  {
    key: "max_events_per_user", boundsMsg: "אירועים לחשבון: בין 1 ל־10000", label: "אירועים לחשבון", unit: "count", min: 1, max: 10000,
    help: "כמה אירועים חשבון אחד יכול לשמור בענן.",
    usageKey: "max_events_one_user", usageLabel: "הכי הרבה בחשבון אחד", impactNoun: { one: "חשבון אחד", many: "חשבונות" },
  },
  {
    key: "max_event_payload_bytes", boundsMsg: "גודל אירוע: בין 1 ל־32 MB", label: "גודל אירוע", unit: "mb", min: 1, max: 32,
    help: "הגודל המרבי של אירוע אחד בענן — רשימת האורחים, השולחנות וכל השאר.",
    usageKey: "largest_event_bytes", usageLabel: "האירוע הגדול ביותר", impactNoun: { one: "אירוע אחד", many: "אירועים" },
  },
  {
    key: "max_user_payload_bytes", boundsMsg: "נפח לחשבון: בין 10 ל־2000 MB", label: "נפח לחשבון", unit: "mb", min: 10, max: 2000,
    help: "כל האירועים של חשבון אחד יחד.",
    usageKey: "largest_user_bytes", usageLabel: "החשבון הגדול ביותר", impactNoun: { one: "חשבון אחד", many: "חשבונות" },
  },
];

/** The number the owner sees and types: MB for the byte caps. */
export function toShown(cap, raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return cap.unit === "mb" ? Math.round((n / MB) * 10) / 10 : n;
}

/** The number the server stores, from what was typed. */
export function toStored(cap, typed) {
  const n = Number(typed);
  if (String(typed).trim() === "" || !Number.isFinite(n)) return null;
  return cap.unit === "mb" ? Math.round(n * MB) : n;
}

/** null when `typed` is acceptable, else the server's own sentence for this cap. */
export function boundsError(cap, typed) {
  const n = Number(typed);
  if (String(typed).trim() === "" || !Number.isFinite(n) || !Number.isInteger(n) || n < cap.min || n > cap.max) return cap.boundsMsg;
  return null;
}
