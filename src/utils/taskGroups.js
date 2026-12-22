// 170 — the tasks screen's two working views, as plain functions.
//
// "ציר זמן" groups the open tasks by how long before the EVENT they are due —
// "3 עד 6 חודשים לפני", "השבוע האחרון" — which is how a host thinks about
// the run-up. Overdue tasks come first in a group of their own. With no event
// date there is nothing to count back from, so the groups are calendar months.
//
// Ranges are written with a Hebrew word between the numbers ("3 עד 6"), never
// "3–6": two numbers joined by a dash or slash with no strong Hebrew character
// between them paint reversed in an RTL line (CLAUDE.md, bug class 7).

import { TASK_CATEGORIES, taskCategory } from "../data/taskTemplates.js";

const DAY = 86400000;

/** Days from `a` to `b` (YYYY-MM-DD), by calendar — DST cannot shift it. */
export function daysBetween(a, b) {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / DAY);
}

const isISO = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

// Longest lead first — the order the host works through them.
export const TIMELINE_BUCKETS = [
  { key: "year",  label: "יותר משנה לפני",         min: 366 },
  { key: "half",  label: "חצי שנה עד שנה לפני",    min: 183 },
  { key: "q",     label: "3 עד 6 חודשים לפני",     min: 92 },
  { key: "m",     label: "חודש עד 3 חודשים לפני",  min: 31 },
  { key: "month", label: "החודש האחרון",           min: 8 },
  { key: "week",  label: "השבוע האחרון",           min: 1 },
  { key: "day",   label: "יום האירוע",             min: 0 },
  { key: "after", label: "אחרי האירוע",            min: -Infinity },
];

const PRIO = { high: 0, normal: 1, low: 2 };
const byDue = (a, b) =>
  (isISO(a.due) ? a.due : "9999-12-31").localeCompare(isISO(b.due) ? b.due : "9999-12-31")
  || (PRIO[a.priority] ?? 1) - (PRIO[b.priority] ?? 1);

export const isLate = (t, today) => t.status !== "done" && isISO(t.due) && t.due < today;

const monthLabel = iso => {
  const [y, m] = iso.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("he-IL", { month: "long", year: "numeric" });
};

/**
 * Open tasks in timeline groups: [{ key, label, list }], empty groups left out.
 * Done tasks are not in any group — the screen folds them separately.
 */
export function timelineGroups(tasks, eventDate, today) {
  const open = tasks.filter(t => t.status !== "done");
  const late = open.filter(t => isLate(t, today)).sort(byDue);
  const rest = open.filter(t => !isLate(t, today));
  const groups = [];
  if (late.length) groups.push({ key: "late", label: "באיחור", list: late });

  const dated = rest.filter(t => isISO(t.due));
  if (isISO(eventDate)) {
    for (const b of TIMELINE_BUCKETS) {
      const next = TIMELINE_BUCKETS[TIMELINE_BUCKETS.indexOf(b) - 1];
      const list = dated.filter(t => {
        const before = daysBetween(t.due, eventDate);
        return before >= b.min && (!next || before < next.min);
      }).sort(byDue);
      if (list.length) groups.push({ key: b.key, label: b.label, list });
    }
  } else {
    const by = new Map();
    for (const t of dated.sort(byDue)) {
      const k = t.due.slice(0, 7);
      if (!by.has(k)) by.set(k, []);
      by.get(k).push(t);
    }
    for (const [k, list] of by) groups.push({ key: k, label: monthLabel(k + "-01"), list });
  }

  const undated = rest.filter(t => !isISO(t.due)).sort(byDue);
  if (undated.length) groups.push({ key: "none", label: "בלי תאריך", list: undated });
  return groups;
}

/**
 * Open tasks by topic, in the event's topic order, empty ones left out.
 * `topics` is eventTopics(ev) (195.6); without it, the seven built-ins.
 */
export function categoryGroups(tasks, topics = TASK_CATEGORIES) {
  const open = tasks.filter(t => t.status !== "done");
  const valid = topics.map(c => c.value);
  return topics
    .map(c => ({ key: c.value, label: c.label, list: open.filter(t => taskCategory(t, valid) === c.value).sort(byDue) }))
    .filter(g => g.list.length);
}

/**
 * The names offered under "באחריות": "אני", then every name already used in
 * this event, in the order they first appear. They live on the tasks
 * themselves, so they sync with the event and need no list of their own.
 */
export function ownerNames(tasks) {
  const names = ["אני"];
  for (const t of tasks) {
    const n = (t.owner || "").trim();
    if (n && !names.includes(n)) names.push(n);
  }
  return names;
}
