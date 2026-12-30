import { describe, it, expect } from "vitest";
import { normalizeTaskTopics, eventTopics, topicOf, validateTopicName, addTopic, renameTopic, deleteTopic, GENERAL_TOPIC } from "./taskTopics.js";
import { categoryGroups } from "./taskGroups.js";
import { normalizeEvent, duplicateEvent } from "./eventHelpers.js";
import { mapLocalEventToCloudPayload, mapCloudEventToLocalEvent } from "./cloudSync.js";
import { syncBaseOf } from "./syncBase.js";
import { mergeCloudWithLocal } from "../hooks/useEvents.js";

/* 195.6 (owner, 22.12) — the host adds topics of their own, renames or
   deletes any topic, the seven built-ins included; a deleted topic's tasks
   move to "כללי", which is locked — never renamed, never deleted (owner,
   29.12, 195 q12; it could be renamed until then). */

const T = (id, o = {}) => ({ id, title: id, status: "todo", priority: "normal", due: "", ...o });
const labels = ev => eventTopics(ev).map(t => t.label);

describe("the topics an event shows", () => {
  it("an event nobody touched has the seven built-ins, כללי last", () => {
    expect(labels({})).toEqual(["אולם ומקום", "ספקים", "אורחים ואישורים", "הזמנות", "אישי וטקס", "יום האירוע", "כללי"]);
  });

  it("renamed and deleted built-ins, the host's own before כללי", () => {
    const ev = { taskTopics: { labels: { venue: "האולם" }, hidden: ["invites", "day"],
                               custom: [{ id: "t-1", label: "ירח דבש" }] } };
    expect(labels(ev)).toEqual(["האולם", "ספקים", "אורחים ואישורים", "אישי וטקס", "ירח דבש", "כללי"]);
    expect(eventTopics(ev).find(t => t.value === "t-1").builtin).toBe(false);
  });

  it("normalize drops what is not a topic, and never hides כללי", () => {
    expect(normalizeTaskTopics(null)).toEqual({ labels: {}, hidden: [], custom: [] });
    expect(normalizeTaskTopics({
      labels: { venue: "  האולם   שלנו ", nope: "x", vendors: "   " },
      hidden: ["general", "day", "day", "zzz"],
      custom: [{ id: "a", label: " ירח דבש " }, { id: "a", label: "שוב" }, { id: "venue", label: "x" }, { id: "", label: "x" }, { id: "b", label: "" }, null],
    })).toEqual({ labels: { venue: "האולם שלנו" }, hidden: ["day"], custom: [{ id: "a", label: "ירח דבש" }] });
  });
});

describe("כללי is locked (195 q12)", () => {
  it("an event whose כללי was renamed before the lock shows כללי again", () => {
    const tt = { labels: { venue: "האולם", general: "שונות" }, hidden: [], custom: [] };
    expect(normalizeTaskTopics(tt).labels).toEqual({ venue: "האולם" });
    expect(labels({ taskTopics: tt }).at(-1)).toBe("כללי");
    expect(labels({ taskTopics: tt })).not.toContain("שונות");
  });

  it("rename refuses it", () => {
    expect(renameTopic(undefined, GENERAL_TOPIC, "שונות").labels).toEqual({});
    expect(renameTopic({ labels: { venue: "האולם" } }, GENERAL_TOPIC, "שונות").labels).toEqual({ venue: "האולם" });
  });

  it("a topic of the host's own called כללי (possible before the lock) gets a name of its own, keeping its id", () => {
    const tt = normalizeTaskTopics({ labels: { general: "שונות" }, custom: [{ id: "t-1", label: "כללי" }, { id: "t-2", label: "ירח דבש" }] });
    expect(tt.custom).toEqual([{ id: "t-1", label: "כללי 2" }, { id: "t-2", label: "ירח דבש" }]);
    expect(labels({ taskTopics: tt })).toEqual(["אולם ומקום", "ספקים", "אורחים ואישורים", "הזמנות", "אישי וטקס", "יום האירוע", "כללי 2", "ירח דבש", "כללי"]);
    // …and the name settles: normalizing again changes nothing.
    expect(normalizeTaskTopics(tt)).toEqual(tt);
  });
});

describe("a task whose topic is gone lands in כללי", () => {
  const ev = { taskTopics: { hidden: ["venue"], custom: [{ id: "t-1", label: "ירח דבש" }] } };
  const topics = eventTopics(ev);

  it("by its category, or by a starter title whose topic was deleted", () => {
    expect(topicOf(T("a", { category: "t-1" }), topics)).toBe("t-1");
    expect(topicOf(T("b", { category: "t-gone" }), topics)).toBe(GENERAL_TOPIC);
    expect(topicOf(T("c", { category: "venue" }), topics)).toBe(GENERAL_TOPIC);
    expect(topicOf(T("לסגור אולם ותאריך"), topics)).toBe(GENERAL_TOPIC);
    expect(topicOf(T("לחתום עם צלם"), topics)).toBe("vendors");
  });

  it("the board groups by the event's topics", () => {
    const gs = categoryGroups([T("a", { category: "t-1" }), T("b", { category: "t-gone" }), T("לחתום עם צלם")], topics);
    expect(gs.map(g => [g.label, g.list.map(t => t.id)])).toEqual([
      ["ספקים", ["לחתום עם צלם"]], ["ירח דבש", ["a"]], ["כללי", ["b"]]]);
  });
});

describe("names the host types", () => {
  const topics = eventTopics({ taskTopics: { custom: [{ id: "t-1", label: "ירח דבש" }] } });
  it("trimmed, 1 to 30 characters, no two topics with one name", () => {
    expect(validateTopicName("  צילום   וידאו ", topics)).toEqual({ name: "צילום וידאו" });
    expect(validateTopicName("   ", topics)).toEqual({ error: "שם הנושא לא יכול להיות ריק" });
    expect(validateTopicName("א".repeat(31), topics).error).toBe("עד 30 תווים");
    expect(validateTopicName("א".repeat(30), topics).name).toHaveLength(30);
    expect(validateTopicName("ספקים", topics).error).toBe("כבר יש נושא בשם הזה");
    expect(validateTopicName(" ירח  דבש", topics).error).toBe("כבר יש נושא בשם הזה");
    // Its own name is not a clash when it is the one being renamed.
    expect(validateTopicName("ירח דבש", topics, "t-1")).toEqual({ name: "ירח דבש" });
  });
});

describe("add, rename, delete", () => {
  it("add makes a topic with a stable id", () => {
    const r = addTopic(undefined, "ירח דבש", "t-9");
    expect(r).toEqual({ value: "t-9", taskTopics: { labels: {}, hidden: [], custom: [{ id: "t-9", label: "ירח דבש" }] } });
    expect(addTopic(undefined, "x").value).toMatch(/^t-/);
  });

  it("adding a deleted built-in's name brings the built-in back", () => {
    const r = addTopic({ hidden: ["vendors", "day"] }, "ספקים");
    expect(r.value).toBe("vendors");
    expect(r.taskTopics.hidden).toEqual(["day"]);
    expect(r.taskTopics.custom).toEqual([]);
  });

  it("rename a built-in, a custom one, and a built-in back to its own name", () => {
    let tt = renameTopic(undefined, "venue", "האולם");
    expect(tt.labels).toEqual({ venue: "האולם" });
    tt = renameTopic(tt, "venue", "אולם ומקום");
    expect(tt.labels).toEqual({});
    tt = renameTopic({ custom: [{ id: "t-1", label: "a" }] }, "t-1", "ירח דבש");
    expect(tt.custom).toEqual([{ id: "t-1", label: "ירח דבש" }]);
  });

  it("delete moves every task of the topic — open and done — to כללי", () => {
    const ev = { taskTopics: { custom: [{ id: "t-1", label: "ירח דבש" }], labels: { venue: "האולם" } },
      tasks: [T("a", { category: "t-1" }), T("b", { category: "t-1", status: "done" }), T("c", { category: "vendors" }),
              T("לסגור אולם ותאריך")] };
    const r1 = deleteTopic(ev, "t-1");
    expect(r1.taskTopics.custom).toEqual([]);
    expect(r1.tasks.map(t => t.category)).toEqual(["general", "general", "vendors", undefined]);
    const r2 = deleteTopic({ ...ev, ...r1 }, "venue");
    expect(r2.taskTopics.hidden).toEqual(["venue"]);
    expect(r2.taskTopics.labels).toEqual({});
    // The starter task found by its title moves too.
    expect(r2.tasks[3].category).toBe("general");
    expect(labels({ taskTopics: r2.taskTopics })).not.toContain("אולם ומקום");
  });

  it("כללי cannot be deleted", () => {
    const ev = { tasks: [T("a")] };
    const r = deleteTopic(ev, GENERAL_TOPIC);
    expect(r.tasks).toBe(ev.tasks);
    expect(labels({ taskTopics: r.taskTopics })).toContain("כללי");
  });
});

describe("the field travels with the event (bug class 3)", () => {
  const tt = { labels: { venue: "האולם" }, hidden: ["invites"], custom: [{ id: "t-1", label: "ירח דבש" }] };

  it("an old event whose כללי was renamed comes back as כללי — through normalizeEvent and a cloud round-trip (195 q12)", () => {
    const old = { labels: { venue: "האולם", general: "שונות" }, hidden: ["invites"], custom: [{ id: "t-1", label: "ירח דבש" }] };
    expect(normalizeEvent({ id: "e", taskTopics: old }).taskTopics).toEqual(tt);
    // A copy still in the cloud from before the lock, read down.
    const down = normalizeEvent(mapCloudEventToLocalEvent({ id: "c", payload: { localId: "e", taskTopics: old } }));
    expect(down.taskTopics).toEqual(tt);
    const row = mapLocalEventToCloudPayload(down, "u");
    expect(row.payload.taskTopics.labels).toEqual({ venue: "האולם" });
    const back = normalizeEvent(mapCloudEventToLocalEvent({ id: "c", payload: JSON.parse(JSON.stringify(row.payload)) }));
    expect(eventTopics(back).at(-1).label).toBe("כללי");
  });

  it("normalizeEvent keeps it and fills it in on an old event", () => {
    expect(normalizeEvent({ id: "e", taskTopics: tt }).taskTopics).toEqual(tt);
    expect(normalizeEvent({ id: "e" }).taskTopics).toEqual({ labels: {}, hidden: [], custom: [] });
  });

  it("the UP mapper writes it into the payload", () => {
    const row = mapLocalEventToCloudPayload(normalizeEvent({ id: "e", taskTopics: tt }), "u");
    expect(row.payload.taskTopics).toEqual(tt);
  });

  it("the DOWN mapper reads it back out of the payload", () => {
    expect(mapCloudEventToLocalEvent({ id: "c", payload: { localId: "e", taskTopics: tt } }).taskTopics).toEqual(tt);
  });

  it("up to the cloud and back", () => {
    const row = mapLocalEventToCloudPayload(normalizeEvent({ id: "e", taskTopics: tt }), "u");
    const back = mapCloudEventToLocalEvent({ id: "c", payload: JSON.parse(JSON.stringify(row.payload)) });
    expect(normalizeEvent(back).taskTopics).toEqual(tt);
  });

  it("a duplicate gets its own copy", () => {
    const n = normalizeEvent({ id: "e", taskTopics: tt });
    const copy = duplicateEvent(n);
    expect(copy.taskTopics).toEqual(tt);
    copy.taskTopics.custom.push({ id: "t-2", label: "x" });
    expect(n.taskTopics.custom).toHaveLength(1);
  });

  // Three-way: a stale laptop's unrelated, later edit must not bring back the
  // topic the phone deleted.
  const T0 = 1_790_000_000_000;
  const synced = normalizeEvent({ id: "e1", cloudId: "c-1", name: "x", guests: [{ id: "g1", name: "רון", notes: "" }],
    taskTopics: tt, version: 5, syncedVersion: 5, updatedAt: T0, createdAt: T0 - 1000 });
  const base = syncBaseOf(synced);

  it("the other device's delete survives this device's later unrelated edit", () => {
    const cloud = { ...synced, taskTopics: { ...tt, custom: [] }, version: 6, syncedVersion: 6, updatedAt: T0 + 10 };
    const local = { ...synced, syncBase: base, version: 6, syncedVersion: 5, updatedAt: T0 + 20,
      guests: [{ ...synced.guests[0], notes: "צמחוני" }] };
    const [m] = mergeCloudWithLocal([local], [cloud]);
    expect(m.taskTopics.custom).toEqual([]);
    expect(m.guests[0].notes).toBe("צמחוני");
  });

  it("this device's new topic survives a newer cloud copy that changed something else", () => {
    const mine = { ...tt, custom: [...tt.custom, { id: "t-2", label: "מסיבת רווקות" }] };
    const local = { ...synced, syncBase: base, taskTopics: mine, version: 6, syncedVersion: 5, updatedAt: T0 + 10 };
    const cloud = { ...synced, name: "y", version: 6, syncedVersion: 6, updatedAt: T0 + 20 };
    const [m] = mergeCloudWithLocal([local], [cloud]);
    expect(m.taskTopics).toEqual(mine);
    expect(m.name).toBe("y");
  });
});
