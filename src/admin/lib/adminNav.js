// The panel's navigation (WORKPLAN 176, spec §3): groups, order, labels.
//
// Lives here rather than in the layout because adminNav.test.js reads it, and
// a .jsx that exports a component and a constant breaks Fast Refresh.
//
//   live: true    a real link — the screen has data behind it
//   live: false   a static, unclickable row wearing `badge`: the screen is
//                 planned and its route lands somewhere honest, but there is
//                 nothing to do there yet
//   counter       a red badge from admin_overview's queue (errors / feedback)
//   mode          the screen's tag (spec §3 "Tag" column)
//
// adminNav.test.js holds the line that sank "יומן פעילות" for months: every
// LIVE item's screen may only read tables that a migration creates and call
// admin_* functions that a migration defines.
export const NAV_GROUPS = [
  { label: null, items: [
    { key: "dashboard", label: "סקירה",          path: "/admin/dashboard", icon: "home",      mode: "view",    live: true },
  ] },
  { label: "לקוחות", items: [
    { key: "customers", label: "לקוחות",         path: "/admin/customers", icon: "users",     mode: "view",    live: true },
    { key: "events",    label: "אירועים",        path: "/admin/events",    icon: "calendar",  mode: "view",    live: true },
    { key: "leads",     label: "לידים",          path: "/admin/leads",     icon: "phone",     mode: "view",    live: true },
  ] },
  { label: "כסף", items: [
    { key: "purchases", label: "רכישות",         path: "/admin/purchases", icon: "card",      mode: "view",    live: true },
    { key: "plans",     label: "חבילות ומחירים", path: "/admin/plans",     icon: "tag",       mode: "code",    live: true },
  ] },
  { label: "שליטה", items: [
    { key: "limits",    label: "מגבלות שימוש",   path: "/admin/limits",    icon: "scale",     mode: "control", live: true },
    { key: "overrides", label: "חריגות לאירועים", path: "/admin/overrides", icon: "bolt",      mode: "control", live: true },
    { key: "notice",    label: "הודעה ללקוחות",  path: "/admin/notice",    icon: "bell",      mode: "control", live: true },
  ] },
  { label: "מה קורה במערכת", items: [
    { key: "health",    label: "מצב המערכת",     path: "/admin/health",    icon: "cloudCheck", mode: "view",   live: true },
    { key: "errors",    label: "שגיאות",         path: "/admin/errors",    icon: "alert",     mode: "view",    live: true, counter: "errors" },
    { key: "feedback",  label: "תקלות ופניות",   path: "/admin/feedback",  icon: "chat",      mode: "view",    live: true, counter: "feedback" },
    { key: "ai",        label: "שימוש ב־AI",     path: "/admin/ai",        icon: "sparkle",   mode: "view",    live: true },
    { key: "audit",     label: "יומן פעולות",    path: "/admin/audit",     icon: "clipboard", mode: "view",    live: true },
  ] },
  { label: "עוד", items: [
    { key: "admins",    label: "מנהלים",         path: "/admin/admins",    icon: "key",       mode: "control", live: true },
    { key: "templates", label: "תבניות פתיחה",   path: "/admin/templates", icon: "cards",     mode: "control", live: true },
    { key: "settings",  label: "הגדרות",         path: "/admin/settings",  icon: "settings",  mode: "control", live: true },
    { key: "guide",     label: "מדריך",          path: "/admin/guide",     icon: "compass",   mode: "view",    live: true },
  ] },
];

export const NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

/** The counter a nav item shows, from admin_overview's queue; 0 / unknown → none. */
export function navCounter(item, overview) {
  const q = overview?.queue;
  if (!item.counter || !q) return 0;
  const v = item.counter === "errors" ? q.errors_unseen_groups : item.counter === "feedback" ? q.feedback_unseen : 0;
  return Number.isFinite(Number(v)) ? Number(v) : 0;
}
