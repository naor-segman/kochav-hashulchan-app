import { describe, it, expect } from "vitest";
import { mergeCloudWithLocal } from "./useEvents.js";
import { syncBaseOf } from "../utils/syncBase.js";
import { normalizeEvent } from "../utils/eventHelpers.js";
import { isCloudBacked } from "../utils/storage.js";

/* Audit 11.12, gap-1 (two devices editing the same event's CONTENT): what the
 * merge took whole from whichever copy was newer, and so lost an edit made on
 * the other device. Each case: a common base both devices synced, then one
 * edit per device, then the merge from BOTH sides. */
const base = normalizeEvent({
  id: "E1", cloudId: "c1", name: "החתונה", venue: "v0", version: 5, syncedVersion: 5, updatedAt: 1000,
  guests: [{ id: "g1", name: "דנה" }, { id: "g2", name: "יוסי" }, { id: "g3", name: "מאיה", count: 4, rsvp: "pending" }],
  tables: [{ id: "t1", name: "שולחן 1", capacity: 10 }, { id: "t2", name: "שולחן 2", capacity: 10 }],
  seating: { g3: "t2" },
  tasks: [{ id: "k1", text: "להזמין צלם", status: "todo" }, { id: "k2", text: "פרחים", status: "todo" }],
  lockedGuests: [], lockedTables: [], dismissedDuplicates: [],
});
const synced = { ...base, syncBase: syncBaseOf(base) };
// Device A's copy (the computer) and the cloud as device B (the phone) left it.
const both = (a, b) => {
  const A = { ...synced, ...a, version: 6 };          // local, unpushed
  const B = { ...synced, ...b, version: 6, syncedVersion: 6 };   // cloud
  return {
    aNewer: mergeCloudWithLocal([{ ...A, updatedAt: 3000 }], [{ ...B, updatedAt: 2000 }])[0],
    cNewer: mergeCloudWithLocal([{ ...A, updatedAt: 2000 }], [{ ...B, updatedAt: 3000 }])[0],
  };
};
const note = { guests: base.guests.map(g => g.id === "g1" ? { ...g, notes: "ליד הבמה" } : g) };

describe("locks (audit G1-01)", () => {
  it("a table locked on one device survives an unrelated edit on the other, whichever is newer", () => {
    const { aNewer, cNewer } = both({ lockedTables: ["t1"] }, note);
    for (const m of [aNewer, cNewer]) {
      expect(m.lockedTables).toEqual(["t1"]);
      expect(m.guests.find(g => g.id === "g1").notes).toBe("ליד הבמה");
    }
    expect(isCloudBacked(cNewer)).toBe(false);   // the lock is still owed to the cloud
  });

  it("a lock removed on one device does not come back from the other", () => {
    const lockedBase = { ...base, lockedTables: ["t1"] };
    const s = { ...lockedBase, syncBase: syncBaseOf(lockedBase) };
    const A = { ...s, lockedTables: [], version: 6 };
    const B = { ...s, ...note, version: 6, syncedVersion: 6 };
    expect(mergeCloudWithLocal([{ ...A, updatedAt: 2000 }], [{ ...B, updatedAt: 3000 }])[0].lockedTables).toEqual([]);
    expect(mergeCloudWithLocal([{ ...B, updatedAt: 2000, syncedVersion: 5 }], [{ ...A, syncedVersion: 6, updatedAt: 3000 }])[0].lockedTables).toEqual([]);
  });
});

describe("a locked guest keeps the seat they were locked in (resync check)", () => {
  it("the computer seats and locks; the phone's automatic seating moved her — the lock's seat stands", () => {
    // מאיה (g3) sits at t2 in the base. Computer: moves her to t1 and locks her.
    // Phone: its automatic seating moved her to a new table t3.
    const tables = [...base.tables, { id: "t3", name: "שולחן 3", capacity: 10 }];
    const { aNewer, cNewer } = both(
      { seating: { g3: "t1" }, lockedGuests: ["g3"], tables },
      { seating: { g3: "t3" }, tables });
    for (const m of [aNewer, cNewer]) {
      expect(m.lockedGuests).toEqual(["g3"]);
      expect(m.seating.g3).toBe("t1");
    }
  });
});

describe("'שני אנשים שונים' (audit G1-02)", () => {
  it("is kept when the other device saves anything later", () => {
    const { aNewer, cNewer } = both({ dismissedDuplicates: ["g1|g2"] }, note);
    expect(aNewer.dismissedDuplicates).toEqual(["g1|g2"]);
    expect(cNewer.dismissedDuplicates).toEqual(["g1|g2"]);
    expect(isCloudBacked(cNewer)).toBe(false);
  });
});

describe("tasks and vendors per field (audit G1-03)", () => {
  it("a task ticked done on one device is not reverted by an unrelated edit on the other", () => {
    const done = { tasks: base.tasks.map(t => t.id === "k1" ? { ...t, status: "done" } : t) };
    const { aNewer, cNewer } = both(done, note);
    expect(aNewer.tasks.find(t => t.id === "k1").status).toBe("done");
    expect(cNewer.tasks.find(t => t.id === "k1").status).toBe("done");
  });

  it("…and the other way round", () => {
    const done = { tasks: base.tasks.map(t => t.id === "k2" ? { ...t, status: "done" } : t) };
    const { aNewer, cNewer } = both(note, done);
    expect(aNewer.tasks.find(t => t.id === "k2").status).toBe("done");
    expect(cNewer.tasks.find(t => t.id === "k2").status).toBe("done");
  });
});

describe("a decline on one device, an RSVP change on the other (audit G1-04)", () => {
  it("the guest keeps their seat when the merged answer is not a decline", () => {
    // Computer: declines מאיה (which frees her seat). Phone: changes her answer to "maybe".
    const declined = { guests: base.guests.map(g => g.id === "g3" ? { ...g, rsvp: "declined" } : g), seating: {} };
    const maybe = { guests: base.guests.map(g => g.id === "g3" ? { ...g, rsvp: "maybe" } : g) };
    const { aNewer, cNewer } = both(declined, maybe);
    // Each device changed the RSVP since the base, so the newer copy's answer
    // stands; the seat follows the answer that stood.
    expect(aNewer.guests.find(g => g.id === "g3").rsvp).toBe("declined");
    expect(aNewer.seating.g3).toBeUndefined();
    expect(cNewer.guests.find(g => g.id === "g3").rsvp).toBe("maybe");
    expect(cNewer.seating.g3).toBe("t2");
  });
});

describe("tables added on both devices (audit G1-06)", () => {
  it("do not end up with the same name", () => {
    const { aNewer, cNewer } = both(
      { tables: [...base.tables, { id: "tA", name: "שולחן 3", capacity: 10 }] },
      { tables: [...base.tables, { id: "tB", name: "שולחן 3", capacity: 10 }] });
    for (const m of [aNewer, cNewer]) {
      const names = m.tables.map(t => t.name);
      expect(new Set(names).size).toBe(names.length);
      expect(m.tables.find(t => t.id === "tB").name).toBe("שולחן 3");   // the cloud's keeps its name
      expect(m.tables.find(t => t.id === "tA").name).toBe("שולחן 4");
    }
  });
});
