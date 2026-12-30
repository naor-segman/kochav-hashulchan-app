// 195.6 — the tasks board's topics, per event (owner, 22.12: "שהם יוכלו
// להוסיף נושא משלהם… לשנות את השם… או למחוק אותו… שלא סתם תהיה להם רשימה
// ארוכה שהם לא צריכים").
//
// The seven built-ins stay in code (TASK_CATEGORIES) and the event keeps only
// what the host changed, in `ev.taskTopics`:
//   labels  { [builtinValue]: name }  — a built-in the host renamed
//   hidden  [builtinValue]            — a built-in the host deleted
//   custom  [{ id, label }]           — topics the host added; ids are stable,
//                                       so renaming one never moves a task
// Storing the changes rather than the whole list means a built-in the host
// never touched keeps following the app's wording.
//
// "כללי" is locked — never renamed, never deleted (owner, 29.12, 195 q12): a
// deleted topic's tasks move there, and a task whose topic is gone (deleted on
// another device, say) falls back to it in taskCategory(). It is always listed
// last. An event saved while it could still be renamed (labels.general) is
// brought back to "כללי" by normalizeTaskTopics, i.e. by normalizeEvent.

import { TASK_CATEGORIES, taskCategory } from "../data/taskTemplates.js";
import { uid } from "./uid.js";

export const GENERAL_TOPIC = "general";
export const TOPIC_NAME_MAX = 30;

const BUILTIN = new Map(TASK_CATEGORIES.map(c => [c.value, c.label]));
const plain = v => v !== null && typeof v === "object" && !Array.isArray(v);
const cleanName = s => (typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "");
const sameName = (a, b) => cleanName(a).toLocaleLowerCase("he") === cleanName(b).toLocaleLowerCase("he");

/** The stored shape, every part checked — the single gateway for normalizeEvent. */
export function normalizeTaskTopics(raw) {
  const r = plain(raw) ? raw : {};
  const labels = {};
  if (plain(r.labels)) {
    for (const [k, v] of Object.entries(r.labels)) {
      const name = cleanName(v).slice(0, TOPIC_NAME_MAX);
      if (BUILTIN.has(k) && k !== GENERAL_TOPIC && name) labels[k] = name;
    }
  }
  const hidden = [];
  for (const k of Array.isArray(r.hidden) ? r.hidden : []) {
    if (BUILTIN.has(k) && k !== GENERAL_TOPIC && !hidden.includes(k)) hidden.push(k);
  }
  const custom = [];
  for (const c of Array.isArray(r.custom) ? r.custom : []) {
    if (!plain(c) || typeof c.id !== "string" || !c.id || BUILTIN.has(c.id)) continue;
    const label = cleanName(c.label).slice(0, TOPIC_NAME_MAX);
    if (!label || custom.some(x => x.id === c.id)) continue;
    // A topic of the host's own named "כללי" — possible only while "כללי"
    // could be renamed — would now sit beside the real one under the same
    // name. It keeps its tasks and gets a name of its own.
    custom.push({ id: c.id, label: sameName(label, BUILTIN.get(GENERAL_TOPIC)) ? `${label} 2` : label });
  }
  return { labels, hidden, custom };
}

/**
 * The event's topics in board order: the built-ins it kept (with the host's
 * names), then the host's own, then "כללי".
 * @returns {{ value: string, label: string, builtin: boolean }[]}
 */
export function eventTopics(ev) {
  const tt = normalizeTaskTopics(ev?.taskTopics);
  const builtin = TASK_CATEGORIES
    .filter(c => c.value !== GENERAL_TOPIC && !tt.hidden.includes(c.value))
    .map(c => ({ value: c.value, label: tt.labels[c.value] || c.label, builtin: true }));
  const custom = tt.custom.map(c => ({ value: c.id, label: c.label, builtin: false }));
  const general = { value: GENERAL_TOPIC, label: BUILTIN.get(GENERAL_TOPIC), builtin: true };
  return [...builtin, ...custom, general];
}

/** The topic a task is shown under, among this event's topics. */
export function topicOf(task, topics) {
  return taskCategory(task, topics.map(t => t.value));
}

/**
 * A name the host typed, checked against the event's other topics.
 * @returns {{ name: string } | { error: string }}
 */
export function validateTopicName(raw, topics, exceptValue = null) {
  const name = cleanName(raw);
  if (!name) return { error: "שם הנושא לא יכול להיות ריק" };
  if (name.length > TOPIC_NAME_MAX) return { error: `עד ${TOPIC_NAME_MAX} תווים` };
  if (topics.some(t => t.value !== exceptValue && sameName(t.label, name))) return { error: "כבר יש נושא בשם הזה" };
  return { name };
}

/**
 * A new topic. A name that is a deleted built-in's own name brings that
 * built-in back instead of making a look-alike: starter tasks carry the
 * built-in's value, and a twin would leave them under "כללי".
 * @returns {{ taskTopics: object, value: string }}
 */
export function addTopic(taskTopics, name, id = "t-" + uid()) {
  const tt = normalizeTaskTopics(taskTopics);
  const back = tt.hidden.find(k => sameName(BUILTIN.get(k), name));
  if (back) {
    return { value: back, taskTopics: { ...tt, hidden: tt.hidden.filter(k => k !== back) } };
  }
  return { value: id, taskTopics: { ...tt, custom: [...tt.custom, { id, label: cleanName(name) }] } };
}

/**
 * Rename a topic — any but "כללי", which is locked. A built-in renamed back
 * to its own name drops the override.
 */
export function renameTopic(taskTopics, value, name) {
  const tt = normalizeTaskTopics(taskTopics);
  if (value === GENERAL_TOPIC) return tt;
  const label = cleanName(name);
  if (BUILTIN.has(value)) {
    const labels = { ...tt.labels };
    if (label === BUILTIN.get(value)) delete labels[value];
    else labels[value] = label;
    return { ...tt, labels };
  }
  return { ...tt, custom: tt.custom.map(c => (c.id === value ? { ...c, label } : c)) };
}

/**
 * Delete a topic: its tasks — open and done — move to "כללי", written onto
 * the tasks so it holds on every device. "כללי" itself is never deleted.
 * @returns {{ taskTopics: object, tasks: object[] }}
 */
export function deleteTopic(ev, value) {
  const tt = normalizeTaskTopics(ev?.taskTopics);
  const tasks = Array.isArray(ev?.tasks) ? ev.tasks : [];
  if (value === GENERAL_TOPIC) return { taskTopics: tt, tasks };
  const topics = eventTopics(ev);
  const moved = tasks.map(t => (t && topicOf(t, topics) === value ? { ...t, category: GENERAL_TOPIC } : t));
  const next = BUILTIN.has(value)
    ? { ...tt, hidden: tt.hidden.includes(value) ? tt.hidden : [...tt.hidden, value],
        labels: Object.fromEntries(Object.entries(tt.labels).filter(([k]) => k !== value)) }
    : { ...tt, custom: tt.custom.filter(c => c.id !== value) };
  return { taskTopics: next, tasks: moved };
}
