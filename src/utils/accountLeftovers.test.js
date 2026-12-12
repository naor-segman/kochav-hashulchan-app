// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { pruneAccountFromDevice, clearAllEventSideKeys } from "./accountLeftovers.js";

/* Audit G1-07 (11.12): the shared family table's rows — names, phones, notes —
 * stayed in localStorage after sign-out and after the local wipe, because they
 * are keyed by the event's cloud id outside the account's bucket. */
const KEY = "kochav_hashulchan_v1::u_u1";
beforeEach(() => localStorage.clear());

describe("accountLeftovers", () => {
  it("the sign-out prune takes the side keys of exactly the events it removed", () => {
    localStorage.setItem(KEY, JSON.stringify({ events: [
      { id: "a", cloudId: "c-a", version: 3, syncedVersion: 3 },     // in the cloud → removed
      { id: "b", cloudId: "c-b", version: 4, syncedVersion: 3 },     // unpushed edit → stays
    ] }));
    for (const id of ["c-a", "c-b"]) {
      localStorage.setItem(`kh_collab_synced:${id}`, '{"g1":{"name":"דנה","phone":"0501"}}');
      localStorage.setItem(`kh_collab_unsent:${id}`, "{}");
      localStorage.setItem(`rsvp_applied_${id}`, "[]");
    }
    pruneAccountFromDevice(KEY);
    expect(localStorage.getItem("kh_collab_synced:c-a")).toBeNull();
    expect(localStorage.getItem("kh_collab_unsent:c-a")).toBeNull();
    expect(localStorage.getItem("rsvp_applied_c-a")).toBeNull();
    expect(localStorage.getItem("kh_collab_synced:c-b")).not.toBeNull();
    expect(JSON.parse(localStorage.getItem(KEY)).events.map(e => e.id)).toEqual(["b"]);
  });

  it("the deliberate wipe takes every event's side keys and nothing else", () => {
    localStorage.setItem("kh_collab_synced:c-a", "{}");
    localStorage.setItem("rsvp_applied_c-z", "[]");
    localStorage.setItem("unica_consent", "1");
    clearAllEventSideKeys();
    expect(localStorage.length).toBe(1);
    expect(localStorage.getItem("unica_consent")).toBe("1");
  });
});
