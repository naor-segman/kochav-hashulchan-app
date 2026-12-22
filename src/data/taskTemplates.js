// Starter checklists per event type.
//
// `offset` is days BEFORE the event, used to seed a due date from the event
// date — the host gets a schedule, not just a list. Nothing here is mandatory:
// the list is offered once, on an empty board, and every row is editable.
//
// Kept deliberately short. A 60-item checklist is a wall, not a plan; these are
// the items an Israeli host actually forgets.

export const TASK_PRIORITIES = [
  { value: "high",   label: "גבוהה" },
  { value: "normal", label: "רגילה" },
  { value: "low",    label: "נמוכה" },
];

// 170 — what a task is about, for the "by category" view. A task the host
// typed has the category they picked; one loaded from a starter list carries
// it from the row below (and an older one is matched by its title).
export const TASK_CATEGORIES = [
  { value: "venue",    label: "אולם ומקום" },
  { value: "vendors",  label: "ספקים" },
  { value: "guests",   label: "אורחים ואישורים" },
  { value: "invites",  label: "הזמנות" },
  { value: "personal", label: "אישי וטקס" },
  { value: "day",      label: "יום האירוע" },
  { value: "general",  label: "כללי" },
];

export const TASK_STATUSES = [
  { value: "todo",  label: "לביצוע" },
  { value: "doing", label: "בתהליך" },
  { value: "done",  label: "הושלם" },
];

const WEDDING = [
  { title: "לסגור אולם ותאריך",             offset: 180, priority: "high"  , category: "venue" },
  { title: "לחתום עם צלם",                  offset: 150, priority: "high"  , category: "vendors" },
  { title: "לסגור DJ / להקה",               offset: 150, priority: "high"  , category: "vendors" },
  { title: "לבחור שמלה וחליפה",             offset: 120, priority: "normal", category: "personal" },
  { title: "לסגור רב / עורך טקס",           offset: 120, priority: "high"  , category: "vendors" },
  { title: "לבנות את רשימת המוזמנים",       offset:  90, priority: "high"  , category: "guests" },
  { title: "לעצב ולשלוח הזמנה דיגיטלית",    offset:  60, priority: "high"  , category: "invites" },
  { title: "לסגור עיצוב ופרחים",            offset:  60, priority: "normal", category: "vendors" },
  { title: "לפתוח אישורי הגעה",             offset:  45, priority: "high"  , category: "guests" },
  { title: "לסגור הסעות",                   offset:  30, priority: "normal", category: "vendors" },
  { title: "טעימות באולם",                  offset:  30, priority: "normal", category: "venue" },
  { title: "לסגור מספר מנות מול האולם",     offset:  10, priority: "high"  , category: "venue" },
  { title: "לסיים סידורי הושבה",            offset:   7, priority: "high"  , category: "guests" },
  { title: "להדפיס שילוט ורשימת כניסה",     offset:   3, priority: "normal", category: "day" },
  { title: "לתדרך את הדיילת/צוות הכניסה",   offset:   2, priority: "normal", category: "day" },
];

const MITZVAH = [
  { title: "לסגור אולם ותאריך",           offset: 150, priority: "high"  , category: "venue" },
  { title: "לתאם עם בית הכנסת",           offset: 120, priority: "high"  , category: "venue" },
  { title: "לסגור צלם",                   offset:  90, priority: "high"  , category: "vendors" },
  { title: "לסגור DJ / הגברה",            offset:  90, priority: "normal", category: "vendors" },
  { title: "לבנות את רשימת המוזמנים",     offset:  75, priority: "high"  , category: "guests" },
  { title: "לשלוח הזמנות",                offset:  45, priority: "high"  , category: "invites" },
  { title: "לפתוח אישורי הגעה",           offset:  35, priority: "high"  , category: "guests" },
  { title: "לסגור מספר מנות",             offset:  10, priority: "high"  , category: "venue" },
  { title: "לסיים סידורי הושבה",          offset:   7, priority: "high"  , category: "guests" },
];

const BUSINESS = [
  { title: "לאשר תקציב",                  offset:  90, priority: "high"  , category: "general" },
  { title: "לסגור מקום ותאריך",           offset:  75, priority: "high"  , category: "venue" },
  { title: "לבנות רשימת מוזמנים",         offset:  45, priority: "high"  , category: "guests" },
  { title: "לשלוח הזמנות",                offset:  30, priority: "high"  , category: "invites" },
  { title: "לתאם ספקים (הגברה/קייטרינג)", offset:  30, priority: "normal", category: "vendors" },
  { title: "לאסוף אישורי הגעה",           offset:  14, priority: "high"  , category: "guests" },
  { title: "לסגור סידורי הושבה",          offset:   7, priority: "normal", category: "guests" },
];

// Keyed by the Hebrew strings normalizeEvent actually stores (constants.js
// EVENT_TYPES). English keys silently fell through to WEDDING, so a bar
// mitzvah board opened with "לבחור שמלה וחליפה".
// Birthday / family / "other" had no list at all and silently got the wedding
// one. These are the items those events genuinely share.
const SOCIAL = [
  { title: "לסגור מקום ותאריך",        offset: 90, priority: "high"  , category: "venue" },
  { title: "לבנות את רשימת המוזמנים",  offset: 60, priority: "high"  , category: "guests" },
  { title: "לסגור קייטרינג / אוכל",    offset: 45, priority: "normal", category: "vendors" },
  { title: "לשלוח הזמנות",             offset: 30, priority: "high"  , category: "invites" },
  { title: "לפתוח אישורי הגעה",        offset: 21, priority: "high"  , category: "guests" },
  { title: "לסגור מוזיקה / הגברה",     offset: 21, priority: "normal", category: "vendors" },
  { title: "לסגור מספר מנות",          offset: 10, priority: "high"  , category: "venue" },
  { title: "לסיים סידורי הושבה",       offset:  5, priority: "normal", category: "guests" },
];

// A brit is the one event here that is not planned for months. The date is set
// by the birth, it happens on the eighth day, and the parents are organising it
// on almost no sleep. Every other list would have opened with "לסגור מקום
// ותאריך, 90 יום לפני" for an event eight days away — which is exactly why
// "אחר" was not an acceptable answer for it.
const BRIT = [
  { title: "לתאם מוהל",                          offset: 6, priority: "high"  , category: "vendors" },
  { title: "לסגור מקום — בית / בית כנסת / אולם", offset: 5, priority: "high"  , category: "venue" },
  { title: "להודיע למשפחה ולחברים",              offset: 5, priority: "high"  , category: "invites" },
  { title: "להזמין כיבוד / קייטרינג",            offset: 3, priority: "high"  , category: "vendors" },
  { title: "לוודא סנדק וכיבודים",                offset: 3, priority: "normal", category: "personal" },
  { title: "לאסוף אישורי הגעה",                  offset: 2, priority: "normal", category: "guests" },
  { title: "לסדר ישיבה למבוגרים ולהורים",        offset: 1, priority: "normal", category: "guests" },
];

// A בריתה is not a brit: there is no mohel and no sandak, and no eighth-day
// clock — it is usually held a few weeks after the birth. It used to share
// BRIT and opened with "לתאם מוהל" (found 14.12, WORKPLAN 183). Still a small
// home-sized event planned in days, not months.
const BRITA = [
  { title: "לסגור מקום — בית / בית כנסת / אולם", offset: 14, priority: "high"  , category: "venue" },
  { title: "להודיע למשפחה ולחברים",              offset: 10, priority: "high"  , category: "invites" },
  { title: "להזמין כיבוד / קייטרינג",            offset:  7, priority: "high"  , category: "vendors" },
  { title: "לתכנן את הטקס — ברכות ומי מדבר",     offset:  5, priority: "normal", category: "personal" },
  { title: "לאסוף אישורי הגעה",                  offset:  4, priority: "normal", category: "guests" },
  { title: "לסדר ישיבה למבוגרים ולהורים",        offset:  2, priority: "normal", category: "guests" },
];

const BY_TYPE = {
  "חתונה":         WEDDING,
  "חינה":          WEDDING,
  "אירוס":         WEDDING,
  "בר מצווה":      MITZVAH,
  "בת מצווה":      MITZVAH,
  "ברית":          BRIT,
  "בריתה":         BRITA,
  "אירוע עסקי":    BUSINESS,
  "יום הולדת":     SOCIAL,
  "אירוע משפחתי":  SOCIAL,
  "אחר":           SOCIAL,
};

// Every starter title → its category, so tasks loaded before 170 (which have
// no category field) still land in the right group.
const CATEGORY_BY_TITLE = new Map(
  [WEDDING, MITZVAH, BUSINESS, SOCIAL, BRIT, BRITA].flat().map(r => [r.title, r.category]),
);

/**
 * The category a task is shown under: its own, else its starter row's, else
 * "general". `valid` is the event's topics (195.6, utils/taskTopics.js) — a
 * topic the host deleted, or one only another device knows, is no topic, and
 * the task lands in "כללי" rather than in a group nobody can see.
 */
export function taskCategory(t, valid = TASK_CATEGORIES.map(c => c.value)) {
  if (t?.category && valid.includes(t.category)) return t.category;
  const byTitle = CATEGORY_BY_TITLE.get((t?.title || "").trim());
  return byTitle && valid.includes(byTitle) ? byTitle : "general";
}

/** Seed rows for an event type — plain data, no ids or dates yet. */
export function starterTasks(type) {
  // Unknown types get the generic social list, same as "אחר". Falling back to
  // WEDDING meant any type we hadn't mapped opened with a dress fitting.
  return Object.hasOwn(BY_TYPE, type) ? BY_TYPE[type] : SOCIAL;
}

/**
 * Turn a starter row into a task, dating it from the event.
 * Events already in the past (or with no date) simply get no due date rather
 * than a pile of overdue rows on day one.
 */
export function seedTaskDue(eventDate, offsetDays) {
  if (!eventDate) return "";
  const ev = new Date(eventDate + "T00:00:00");
  if (Number.isNaN(ev.getTime())) return "";
  const days = Number(offsetDays);
  if (!Number.isFinite(days)) return "";
  // Calendar arithmetic, not fixed milliseconds. Subtracting days * 86400000
  // crosses an Israeli DST transition an hour short, so 6 of the 15 wedding
  // tasks were seeded a day early for a summer event.
  const due = new Date(ev.getFullYear(), ev.getMonth(), ev.getDate() - days);
  if (Number.isNaN(due.getTime())) return "";
  if (due.getTime() < Date.now() - 86400000) return "";
  // toISOString() re-reads a local-midnight Date in UTC, which lands on the
  // PREVIOUS day everywhere east of Greenwich — i.e. every date in Israel was
  // seeded one day early. Format from the local parts instead.
  return localISODate(due);
}

/** YYYY-MM-DD from a Date's LOCAL parts, never shifted through UTC. */
export function localISODate(d = new Date()) {
  const p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
