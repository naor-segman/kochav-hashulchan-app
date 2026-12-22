import { describe, it, expect } from "vitest";
import { mergeCloudWithLocal, mergeOtherTab, restoredSince, restoredNotice } from "./useEvents.js";
import { normalizeEvent } from "../utils/eventHelpers.js";

/* 195.7a — the pure half of "a restore wins": the merge rules, without the
 * hook (useEvents.restore.test.jsx drives the hook). */
const g = (id) => ({ id, name: "אורח " + id, count: 1 });
const ev = (over) => normalizeEvent({ id: "E", name: "החתונה", type: "חתונה", guests: [], tables: [], seating: {},
  constraints: [], updatedAt: 1000, version: 5, syncedVersion: 5, cloudId: "c-E", ...over });

describe("restoredSince", () => {
  it("is true only for a newer server stamp", () => {
    expect(restoredSince({ restoredAt: null }, { restoredAt: 5 })).toBe(true);
    expect(restoredSince({ restoredAt: 5 }, { restoredAt: 5 })).toBe(false);
    expect(restoredSince({ restoredAt: 6 }, { restoredAt: 5 })).toBe(false);
    expect(restoredSince({ restoredAt: 5 }, { restoredAt: null })).toBe(false);
    expect(restoredSince({}, {})).toBe(false);
  });
});

describe("mergeCloudWithLocal with a restored row", () => {
  it("takes the restored copy whole — guests the local tombstones would drop, and none of the local edits", () => {
    const local = ev({ guests: [g("2"), g("3")], deletedRows: { guests: { 1: 900, 4: 900 } }, updatedAt: 9000, version: 6 });
    const cloud = ev({ guests: [g("1"), g("2"), g("3"), g("4")], updatedAt: 2000, version: 7, syncedVersion: 7, restoredAt: 2000, deletedRows: {} });
    const [m] = mergeCloudWithLocal([local], [cloud], { unpushedIds: new Set(["E"]) });
    expect(m.guests.map(x => x.id)).toEqual(["1", "2", "3", "4"]);
    expect(m.version).toBe(7);
    expect(m.syncedVersion).toBe(7);
    expect(m.restoredAt).toBe(2000);
    expect(m.deletedRows).toEqual({});
  });

  it("keeps this device's floor-plan image (it never reaches the cloud)", () => {
    const local = ev({ floorPlan: { image: "data:image/png;base64,AAA", tablePositions: { t1: { x: 1, y: 1 } }, elements: [] } });
    const cloud = ev({ version: 7, syncedVersion: 7, restoredAt: 2000,
      floorPlan: { image: null, tablePositions: { t2: { x: 2, y: 2 } }, elements: [], aspect: null } });
    const [m] = mergeCloudWithLocal([local], [cloud]);
    expect(m.floorPlan.image).toBe("data:image/png;base64,AAA");
    expect(m.floorPlan.tablePositions).toEqual({ t2: { x: 2, y: 2 } });
  });

  it("with the same stamp on both sides it is an ordinary merge again", () => {
    const local = ev({ guests: [g("1"), g("2")], updatedAt: 9000, version: 8, syncedVersion: 7, restoredAt: 2000 });
    const cloud = ev({ guests: [g("1")], updatedAt: 3000, version: 7, syncedVersion: 7, restoredAt: 2000 });
    const [m] = mergeCloudWithLocal([local], [cloud]);
    expect(m.guests.map(x => x.id)).toEqual(["1", "2"]);
  });

  it("an older row read late is still ignored, restore or not", () => {
    const local = ev({ guests: [g("1")], version: 9, syncedVersion: 9, restoredAt: 3000 });
    const cloud = ev({ guests: [], version: 7, syncedVersion: 7, restoredAt: 2000 });
    const [m] = mergeCloudWithLocal([local], [cloud]);
    expect(m.guests.map(x => x.id)).toEqual(["1"]);
  });
});

describe("mergeOtherTab and a restore", () => {
  it("the tab holding the restored copy keeps it against an older copy edited later in the other tab", () => {
    const mine = [ev({ guests: [g("1"), g("2")], updatedAt: 2000, restoredAt: 2000 })];
    const theirs = [ev({ guests: [g("2")], updatedAt: 5000, restoredAt: null })];
    expect(mergeOtherTab(mine, theirs)).toBe(mine);
  });
  it("…and takes the restored copy from the other tab although its own is newer", () => {
    const mine = [ev({ guests: [g("2")], updatedAt: 5000, restoredAt: null })];
    const theirs = [ev({ guests: [g("1"), g("2")], updatedAt: 2000, restoredAt: 2000 })];
    expect(mergeOtherTab(mine, theirs)[0].guests.map(x => x.id)).toEqual(["1", "2"]);
  });
});

describe("restoredNotice", () => {
  it("names the event whose copy was replaced, and says nothing otherwise", () => {
    const local = [ev({ restoredAt: null })];
    expect(restoredNotice(local, [ev({ restoredAt: 2000 })])).toBe('האירוע "החתונה" שוחזר לגרסה קודמת, וזה מה שמוצג עכשיו.');
    expect(restoredNotice(local, [ev({ restoredAt: null })])).toBeNull();
    expect(restoredNotice([], [ev({ restoredAt: 2000 })])).toBeNull();
  });
});
