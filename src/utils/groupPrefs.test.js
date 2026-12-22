import { describe, it, expect } from "vitest";
import { normalizeGroupPrefs, toggleFill, setPlace, canFill, hasGroupPrefs, seatingPrefsOf, placeOptions, wishOf } from "./groupPrefs.js";
import { normalizeEvent, duplicateEvent } from "./eventHelpers.js";
import { mapLocalEventToCloudPayload, mapCloudEventToLocalEvent } from "./cloudSync.js";
import { syncBaseOf } from "./syncBase.js";
import { mergeCloudWithLocal } from "../hooks/useEvents.js";

/* 160 — the host's group pairs and near/far wishes: one normaliser, and the
 * field survives every way an event travels (bug class 3). */

describe("normalizeGroupPrefs", () => {
  it("keeps a pair once, in one order, and drops what cannot be a pair", () => {
    expect(normalizeGroupPrefs({ fill: [["צבא", "לימודים"], ["לימודים", "צבא"], [" צבא ", "לימודים"], ["x", "x"], ["", "y"], "junk", ["a"]] }).fill)
      .toEqual([["לימודים", "צבא"]]);
  });
  it("keeps only a near/far wish about a fixture the hall can have", () => {
    const p = normalizeGroupPrefs({ place: {
      "משפחה": { want: "near", kind: "dancefloor" }, "צבא": { want: "close", kind: "stage" },
      "עבודה": { want: "far", kind: "pool" }, " חברים ": { want: "far", kind: "bar" }, "": { want: "far", kind: "bar" } } });
    expect(p.place).toEqual({ "משפחה": { want: "near", kind: "dancefloor" }, "חברים": { want: "far", kind: "bar" } });
  });
  it("a group called '__proto__' is not a way to replace the object's prototype", () => {
    const p = normalizeGroupPrefs(JSON.parse('{"place":{"__proto__":{"want":"near","kind":"stage"},"צבא":{"want":"far","kind":"bar"}}}'));
    expect(Object.getPrototypeOf(p.place)).toBe(Object.prototype);
    expect(p.place).toEqual({ "צבא": { want: "far", kind: "bar" } });
    expect(wishOf(p, "constructor")).toBeNull();
    expect(wishOf(p, "צבא")).toEqual({ want: "far", kind: "bar" });
  });

  it("anything else is no preference", () => {
    for (const bad of [null, undefined, "x", 3, [], { fill: "x", place: [] }]) {
      expect(normalizeGroupPrefs(bad)).toEqual({ fill: [], place: {} });
    }
  });
  it("toggles a pair in either order, and sets or clears a wish", () => {
    const a = toggleFill(null, "צבא", "לימודים");
    expect(canFill(a, "לימודים", "צבא")).toBe(true);
    expect(canFill(toggleFill(a, "לימודים", "צבא"), "צבא", "לימודים")).toBe(false);
    const b = setPlace(a, "משפחה", { want: "near", kind: "stage" });
    expect(b.place["משפחה"]).toEqual({ want: "near", kind: "stage" });
    expect(setPlace(b, "משפחה", null).place).toEqual({});
    expect(hasGroupPrefs(b)).toBe(true);
    expect(hasGroupPrefs(null)).toBe(false);
  });
});

describe("what the engine and the screen read from the event", () => {
  const ev = normalizeEvent({
    id: "e1", tables: [{ id: "t1", name: "1", capacity: 10 }, { id: "t2", name: "2", capacity: 10 }],
    floorPlan: { tablePositions: { t1: { x: 0.2, y: 0.5 }, t2: { x: 0.8, y: 0.5 } }, aspect: 2,
      elements: [{ id: "f", kind: "dancefloor", x: 0.5, y: 0.1 }, { id: "g", kind: "giftbox", x: 0.9, y: 0.9 }] },
    groupPrefs: { place: { "משפחה": { want: "near", kind: "dancefloor" } } },
  });
  it("seatingPrefsOf hands over the wishes, the fixtures and the hall's proportions", () => {
    const p = seatingPrefsOf(ev);
    expect(p.place).toEqual({ "משפחה": { want: "near", kind: "dancefloor" } });
    expect(p.fixtures.map(f => f.kind)).toEqual(["dancefloor", "giftbox"]);
    expect(p.aspect).toBe(2);
  });
  it("placeOptions: the fixtures a group can be near — not the gift box — and why there are none", () => {
    expect(placeOptions(ev)).toEqual({ kinds: [{ kind: "dancefloor", label: "רחבת ריקודים" }], reason: null });
    expect(placeOptions({ ...ev, floorPlan: { ...ev.floorPlan, elements: [] } }).reason).toBe("noFixtures");
    expect(placeOptions({ ...ev, floorPlan: { ...ev.floorPlan, tablePositions: { t1: { x: 0.2, y: 0.5 } } } }).reason).toBe("noPositions");
    expect(placeOptions({ ...ev, floorPlan: null }).reason).toBe("noPositions");
  });
});

describe("the field travels with the event (bug class 3)", () => {
  const prefs = { fill: [["לימודים", "צבא"]], place: { "משפחה": { want: "far", kind: "stage" } } };

  it("normalizeEvent keeps it and fills it in on an old event", () => {
    expect(normalizeEvent({ id: "e", groupPrefs: prefs }).groupPrefs).toEqual(prefs);
    expect(normalizeEvent({ id: "e" }).groupPrefs).toEqual({ fill: [], place: {} });
  });

  it("up to the cloud and back", () => {
    const n = normalizeEvent({ id: "e", groupPrefs: prefs });
    const row = mapLocalEventToCloudPayload(n, "u");
    expect(row.payload.groupPrefs).toEqual(prefs);
    const back = mapCloudEventToLocalEvent({ id: "c", payload: JSON.parse(JSON.stringify(row.payload)) });
    expect(normalizeEvent(back).groupPrefs).toEqual(prefs);
  });

  it("a duplicate gets its own copy", () => {
    const n = normalizeEvent({ id: "e", groupPrefs: prefs });
    const copy = duplicateEvent(n);
    expect(copy.groupPrefs).toEqual(prefs);
    copy.groupPrefs.fill.push(["a", "b"]);
    expect(n.groupPrefs.fill).toHaveLength(1);
  });

  // Three-way (סב55): a stale laptop's unrelated, later edit must not put
  // back the pair the phone removed — nor may a newer cloud copy undo a
  // wish only this device set.
  const T = 1_790_000_000_000;
  const synced = normalizeEvent({ id: "e1", cloudId: "c-1", name: "x", guests: [{ id: "g1", name: "רון", notes: "" }],
    groupPrefs: prefs, version: 5, syncedVersion: 5, updatedAt: T, createdAt: T - 1000 });
  const base = syncBaseOf(synced);

  it("the other device's change survives this device's later unrelated edit", () => {
    const cloud = { ...synced, groupPrefs: { fill: [], place: prefs.place }, version: 6, syncedVersion: 6, updatedAt: T + 10 };
    const local = { ...synced, syncBase: base, version: 6, syncedVersion: 5, updatedAt: T + 20,
      guests: [{ ...synced.guests[0], notes: "צמחוני" }] };
    const [m] = mergeCloudWithLocal([local], [cloud]);
    expect(m.groupPrefs.fill).toEqual([]);
    expect(m.guests[0].notes).toBe("צמחוני");
  });

  it("this device's change survives a newer cloud copy that changed something else", () => {
    const mine = { fill: prefs.fill, place: { "משפחה": { want: "near", kind: "dancefloor" } } };
    const local = { ...synced, syncBase: base, groupPrefs: mine, version: 6, syncedVersion: 5, updatedAt: T + 10 };
    const cloud = { ...synced, name: "y", version: 6, syncedVersion: 6, updatedAt: T + 20 };
    const [m] = mergeCloudWithLocal([local], [cloud]);
    expect(m.groupPrefs).toEqual(mine);
    expect(m.name).toBe("y");
  });
});

describe("preferenceCount — the event map's count for 'אילוצים והעדפות' (195.4)", () => {
  it("counts a table's wish (a group or a side), a fill pair and a near/far wish", async () => {
    const { preferenceCount } = await import("./groupPrefs.js");
    expect(preferenceCount({})).toBe(0);
    expect(preferenceCount({
      tables: [{ id: "a", prefer: { group: "צבא", side: null } }, { id: "b", prefer: { group: null, side: "bride" } }, { id: "c" }, { id: "d", prefer: {} }],
      groupPrefs: { fill: [["צבא", "לימודים"], ["לימודים", "צבא"]], place: { "צבא": { want: "near", kind: "bar" } } },
    })).toBe(4);
  });
});
