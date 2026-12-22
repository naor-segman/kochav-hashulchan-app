// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import {
  addPendingDelete, markDeleteLanded, readPendingDeletes, withoutPendingDeletes,
} from "./pendingEventDeletes.js";

/* 195 review #1 — the real module, the real localStorage. A delete that landed
 * keeps a "landed" mark for a day so a late answer cannot bring the row back.
 * When the event is taken out of the bin ELSEWHERE (the admin, or the host on
 * another device), the row is back in every read — and the mark kept hiding
 * it here, while it was no longer in "אירועים שנמחקו" either. */

const U = "u1";
const KEY = `kh_pending_event_deletes:${U}`;
// Times near now: a mark older than a day is dropped on read (LANDED_TTL_MS).
const T = Date.now() - 60_000;
const row = (cloudId) => ({ id: `local-${cloudId}`, cloudId, name: "החתונה" });

beforeEach(() => { localStorage.clear(); });

describe("withoutPendingDeletes — a landed delete and a restore elsewhere", () => {
  it("a read SENT after the delete landed that still holds the row: the row is back, the mark goes", () => {
    addPendingDelete(U, "c1");
    markDeleteLanded(U, "c1", T + 1_000);
    const out = withoutPendingDeletes(U, [row("c1"), row("c2")], { authoritative: false, fetchedAt: T + 2_000, retry: () => {} });
    expect(out.map(e => e.cloudId)).toEqual(["c1", "c2"]);
    expect(localStorage.getItem(KEY)).toBeNull();
    // And the next read, of any kind, keeps it too.
    const again = withoutPendingDeletes(U, [row("c1")], { authoritative: false, fetchedAt: T, retry: () => {} });
    expect(again.map(e => e.cloudId)).toEqual(["c1"]);
  });

  it("a read sent BEFORE the delete landed still hides the row (the late answer of 30.9)", () => {
    addPendingDelete(U, "c1");
    markDeleteLanded(U, "c1", T + 2_000);
    const out = withoutPendingDeletes(U, [row("c1")], { authoritative: true, fetchedAt: T + 1_000, retry: () => {} });
    expect(out).toEqual([]);
    expect(JSON.parse(localStorage.getItem(KEY))).toEqual({ c1: T + 2_000 });
  });

  it("an owed delete is never read as a restore: hidden and sent again", () => {
    addPendingDelete(U, "c1");
    const sent = [];
    const out = withoutPendingDeletes(U, [row("c1")], { authoritative: true, fetchedAt: Date.now(), retry: (id) => sent.push(id) });
    expect(out).toEqual([]);
    expect(sent).toEqual(["c1"]);
    expect([...readPendingDeletes(U)]).toEqual(["c1"]);
  });

  it("without fetchedAt (an older caller) nothing changes: the row stays hidden", () => {
    addPendingDelete(U, "c1");
    markDeleteLanded(U, "c1", T + 1_000);
    expect(withoutPendingDeletes(U, [row("c1")], { authoritative: false, retry: () => {} })).toEqual([]);
  });

  it("an authoritative read without the row still forgets the mark", () => {
    addPendingDelete(U, "c1");
    markDeleteLanded(U, "c1", T + 1_000);
    expect(withoutPendingDeletes(U, [row("c2")], { authoritative: true, fetchedAt: T + 2_000, retry: () => {} }).map(e => e.cloudId)).toEqual(["c2"]);
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});
