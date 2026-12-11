import { describe, it, expect } from "vitest";
import { hostDraftKey, collabDraftKey, loadContactsDraft, saveContactsDraft, clearContactsDraft, clearHostContactsDrafts } from "./contactsDraft.js";

// 152 — picks kept on the device until added or started over (owner 11.12).
function memStorage() {
  const m = new Map();
  return {
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}
const contacts = [{ id: "c0", name: "אבי", phones: ["0501112222"] }, { id: "c1", name: "דנה", phones: [] }];

describe("contactsDraft", () => {
  it("saves and loads back the contacts, picks, position and mode", () => {
    const s = memStorage();
    expect(saveContactsDraft(hostDraftKey("e1"), { contacts, picks: { c1: { count: 3, text: "מיכל, אורי" } }, at: 1, mode: "swipe" }, s, 1000)).toBe(true);
    expect(loadContactsDraft(hostDraftKey("e1"), s, 2000)).toEqual({
      contacts, picks: { c1: { count: 3, text: "מיכל, אורי" } }, at: 1, mode: "swipe",
    });
  });

  it("one draft per event / per shared link", () => {
    const s = memStorage();
    saveContactsDraft(hostDraftKey("e1"), { contacts, picks: {}, at: 0, mode: "list" }, s);
    expect(loadContactsDraft(hostDraftKey("e2"), s)).toBeNull();
    expect(loadContactsDraft(collabDraftKey("tok"), s)).toBeNull();
  });

  it("drops picks for contacts that are not there, clamps counts and position", () => {
    const s = memStorage();
    s.setItem("k", JSON.stringify({ v: 1, savedAt: 0, contacts, picks: { c0: { count: 99 }, zz: { count: 2 } }, at: 50, mode: "weird" }));
    expect(loadContactsDraft("k", s, 10)).toEqual({ contacts, picks: { c0: { count: 30, text: "" } }, at: 2, mode: "list" });
  });

  it("gone after 30 days; garbage reads as nothing", () => {
    const s = memStorage();
    saveContactsDraft("k", { contacts, picks: {}, at: 0, mode: "list" }, s, 0);
    expect(loadContactsDraft("k", s, 31 * 86400000)).toBeNull();
    expect(s.getItem("k")).toBeNull();
    s.setItem("k", "{not json");
    expect(loadContactsDraft("k", s)).toBeNull();
    expect(loadContactsDraft(null, s)).toBeNull();
  });

  it("clear removes one; sign-out removes every host draft and keeps the shared-table ones", () => {
    const s = memStorage();
    for (const k of [hostDraftKey("e1"), hostDraftKey("e2"), collabDraftKey("t")]) saveContactsDraft(k, { contacts, picks: {}, at: 0, mode: "list" }, s);
    s.setItem("kochav_hashulchan_v1", "{}");
    clearContactsDraft(hostDraftKey("e1"), s);
    expect(s.getItem(hostDraftKey("e1"))).toBeNull();
    clearHostContactsDrafts(s);
    expect(s.getItem(hostDraftKey("e2"))).toBeNull();
    expect(s.getItem(collabDraftKey("t"))).not.toBeNull();
    expect(s.getItem("kochav_hashulchan_v1")).toBe("{}");
  });

  it("storage that throws never breaks the picker", () => {
    const bad = { getItem() { throw new Error("x"); }, setItem() { throw new Error("x"); }, removeItem() { throw new Error("x"); } };
    expect(loadContactsDraft("k", bad)).toBeNull();
    expect(saveContactsDraft("k", { contacts, picks: {}, at: 0, mode: "list" }, bad)).toBe(false);
    expect(() => clearContactsDraft("k", bad)).not.toThrow();
  });
});
