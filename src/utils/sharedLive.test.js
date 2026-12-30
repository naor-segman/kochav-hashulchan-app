import { describe, it, expect, vi, beforeEach } from "vitest";

// 195 follow-up (decision 20) — the live channel of the shared events.
const made = [];
vi.mock("../lib/supabase.js", () => ({
  isSupabaseConfigured: true,
  supabase: {
    channel: (name) => {
      const ch = { name, ons: [], subscribed: false, removed: false,
        on(kind, filter, cb) { ch.ons.push({ kind, filter, cb }); return ch; },
        subscribe() { ch.subscribed = true; return ch; } };
      made.push(ch);
      return ch;
    },
    removeChannel: (ch) => { ch.removed = true; },
  },
}));
const { subscribeSharedPings, toPing, pingIsNews, sameIds, updatedByText, claimedText, PING_FILTER_MAX } = await import("./sharedLive.js");

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
beforeEach(() => { made.length = 0; });

describe("subscribeSharedPings", () => {
  it("no shared event: no channel at all", () => {
    const off = subscribeSharedPings([], () => {});
    expect(made).toHaveLength(0);
    off();
  });
  it("one channel, filtered to the shared ids, on the pings table — never the events table", () => {
    const off = subscribeSharedPings([id(2), id(1), id(1)], () => {});
    expect(made).toHaveLength(1);
    const ch = made[0];
    expect(ch.subscribed).toBe(true);
    expect(ch.ons.map(o => o.filter.event)).toEqual(["INSERT", "UPDATE"]);
    for (const o of ch.ons) {
      expect(o.kind).toBe("postgres_changes");
      expect(o.filter.table).toBe("event_sync_pings");
      expect(o.filter.filter).toBe(`event_id=in.(${id(1)},${id(2)})`);
    }
    off();
    expect(ch.removed).toBe(true);
  });
  it("more ids than one filter takes: split", () => {
    subscribeSharedPings(Array.from({ length: PING_FILTER_MAX + 1 }, (_, i) => id(i)), () => {});
    expect(made[0].ons).toHaveLength(4);
  });
  it("a change becomes a ping", () => {
    const got = [];
    subscribeSharedPings([id(1)], (p) => got.push(p));
    made[0].ons[1].cb({ new: { event_id: id(1), version: 9, updated_by: "u2" } });
    made[0].ons[1].cb({ new: { nope: 1 } });
    expect(got).toEqual([{ event_id: id(1), version: 9, updated_by: "u2" }]);
  });
  it("ids that are not uuids are not put into the filter", () => {
    subscribeSharedPings(["x),(y", id(3)], () => {});
    expect(made[0].ons[0].filter.filter).toBe(`event_id=in.(${id(3)})`);
  });
});

describe("helpers", () => {
  it("toPing", () => {
    expect(toPing({ event_id: "e", version: "4", updated_by: "" })).toEqual({ event_id: "e", version: 4, updated_by: null });
    expect(toPing(null)).toBeNull();
  });
  it("a ping is news only past what this device synced", () => {
    expect(pingIsNews({ version: 5 }, { syncedVersion: 4 })).toBe(true);
    expect(pingIsNews({ version: 5 }, { syncedVersion: 5 })).toBe(false);   // my own save, echoed
    expect(pingIsNews({ version: 3 }, { syncedVersion: 5 })).toBe(false);
    expect(pingIsNews({ version: 5 }, undefined)).toBe(true);               // not in my list yet
    expect(pingIsNews({ version: null }, { syncedVersion: 5 })).toBe(true);
    expect(pingIsNews(null, {})).toBe(false);
  });
  it("sameIds ignores order and repeats", () => {
    expect(sameIds(["a", "b"], ["b", "a", "a"])).toBe(true);
    expect(sameIds(["a"], ["a", "b"])).toBe(false);
  });
  it("the words", () => {
    expect(updatedByText("dana@gmail.com")).toBe("dana@gmail.com עדכנ/ה את האירוע");
    expect(updatedByText("")).toBe("המנהל/ת השני/ה עדכנ/ה את האירוע");
    expect(claimedText([])).toBeNull();
    expect(claimedText([{ event_id: "e", name: "החתונה" }])).toBe('נוסף לכם אירוע לניהול משותף: "החתונה"');
    expect(claimedText([{ event_id: "e" }, { event_id: "f" }])).toBe("נוספו לכם 2 אירועים לניהול משותף");
  });
});
