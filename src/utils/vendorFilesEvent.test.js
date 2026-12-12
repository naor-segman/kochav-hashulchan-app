import { describe, it, expect } from "vitest";
import { normalizeEvent, duplicateEvent } from "./eventHelpers.js";
import { syncBaseOf } from "./syncBase.js";
import { mergeCloudWithLocal } from "../hooks/useEvents.js";
import { isCloudBacked } from "./storage.js";

/* 169 — a vendor's file references inside the event: what normalizeEvent keeps,
 * what a duplicate carries, and that two devices editing the same vendor do not
 * lose an attached file (bug class 3, and the per-field vendor merge G1-03). */

const REF = (n) => ({ id: "f" + n, path: `c1/v1/${n}.pdf`, name: `הצעה ${n}.pdf`, size: 1000 * n,
  type: "application/pdf", addedAt: "2026-12-12T10:00:00.000Z" });

describe("normalizeEvent — vendor files", () => {
  it("keeps the references whole", () => {
    const ev = normalizeEvent({ vendors: [{ id: "v1", name: "צלם", files: [REF(1), REF(2)] }] });
    expect(ev.vendors[0].files).toEqual([REF(1), REF(2)]);
  });

  it("drops a malformed entry, and a files value that is not a list", () => {
    const ev = normalizeEvent({ vendors: [
      { id: "v1", name: "צלם", files: [REF(1), null, { name: "בלי נתיב" }, "x"] },
      { id: "v2", name: "די-ג׳יי", files: "garbage" },
    ] });
    expect(ev.vendors[0].files).toEqual([REF(1)]);
    expect(ev.vendors[1].files).toEqual([]);
  });

  it("a row with nothing to fix is the same object — the merge's fingerprint still matches", () => {
    const v = { id: "v1", name: "צלם", files: [REF(1)] };
    expect(normalizeEvent({ vendors: [v] }).vendors[0]).toBe(v);
    const plain = { id: "v2", name: "אולם" };
    expect(normalizeEvent({ vendors: [plain] }).vendors[0]).toBe(plain);
  });
});

describe("duplicateEvent — vendor files", () => {
  it("the copy's vendors carry no files: those are the original event's, in its own folder", () => {
    const copy = duplicateEvent(normalizeEvent({ vendors: [{ id: "v1", name: "צלם", files: [REF(1)] }] }));
    expect(copy.vendors[0].name).toBe("צלם");
    expect(copy.vendors[0].files).toEqual([]);
  });
});

describe("two devices, one vendor (the per-field vendor merge)", () => {
  const base = normalizeEvent({
    id: "E1", cloudId: "c1", name: "החתונה", version: 5, syncedVersion: 5, updatedAt: 1000,
    guests: [], tables: [], seating: {}, lockedGuests: [], lockedTables: [], dismissedDuplicates: [],
    vendors: [{ id: "v1", name: "צלם", category: "photographer", status: "quoted", note: "", files: [REF(1)] }],
  });
  const synced = { ...base, syncBase: syncBaseOf(base) };
  const vend = (o) => ({ vendors: [{ ...base.vendors[0], ...o }] });
  const both = (a, b) => {
    const A = { ...synced, ...a, version: 6 };
    const B = { ...synced, ...b, version: 6, syncedVersion: 6 };
    return {
      aNewer: mergeCloudWithLocal([{ ...A, updatedAt: 3000 }], [{ ...B, updatedAt: 2000 }])[0],
      cNewer: mergeCloudWithLocal([{ ...A, updatedAt: 2000 }], [{ ...B, updatedAt: 3000 }])[0],
    };
  };

  it("a file attached on the phone survives a note typed on the computer, whichever saved last", () => {
    const { aNewer, cNewer } = both(vend({ note: "כולל אלבום" }), vend({ files: [REF(1), REF(2)] }));
    for (const m of [aNewer, cNewer]) {
      expect(m.vendors[0].files.map(f => f.id)).toEqual(["f1", "f2"]);
      expect(m.vendors[0].note).toBe("כולל אלבום");
    }
  });

  it("…and the other way round, still owed to the cloud", () => {
    const { aNewer, cNewer } = both(vend({ files: [REF(1), REF(2)] }), vend({ note: "כולל אלבום" }));
    for (const m of [aNewer, cNewer]) {
      expect(m.vendors[0].files.map(f => f.id)).toEqual(["f1", "f2"]);
      expect(m.vendors[0].note).toBe("כולל אלבום");
    }
    expect(isCloudBacked(cNewer)).toBe(false);
  });

  it("a file deleted on one device does not come back from the other", () => {
    const { aNewer, cNewer } = both(vend({ files: [] }), vend({ note: "כולל אלבום" }));
    for (const m of [aNewer, cNewer]) expect(m.vendors[0].files).toEqual([]);
  });
});
