// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "../test/dom.js";

/* 195 follow-up (owner's decision 20, 30.12) — live sync of the events with
 * two managers. The read says which events are shared; useEvents listens to
 * those only, and a ping from the other manager re-reads that one row,
 * merges it, and says "X עדכנ/ה את האירוע". Its own save echoed back reads
 * nothing; a ping while this device has a save pending reads nothing (the
 * save's version check takes over). An invitation claimed on the read is said. */
vi.mock("../lib/supabase.js", () => ({ isSupabaseConfigured: true, supabase: {} }));
let server = [];
let sharedIds = [];
let claimed = [];
let rowRead = null;
const reads = [];
vi.mock("../utils/cloudSync.js", async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    fetchCloudEvents: async () => {
      const out = server.map(r => actual.mapCloudEventToLocalEvent(r));
      out.sharedIds = sharedIds;
      out.claimed = claimed;
      return out;
    },
    fetchCloudEvent: async (id) => { reads.push(id); return rowRead ? actual.mapCloudEventToLocalEvent(rowRead) : null; },
    createCloudEvent: async () => ({ cloudId: "never", version: 1 }),
    updateCloudEvent: async (ev) => (ev.syncedVersion ?? 0) + 1,
    deleteCloudEvent: async () => {},
  };
});
const subs = [];
vi.mock("../utils/sharedLive.js", async (orig) => ({
  ...(await orig()),
  subscribeSharedPings: (ids, onPing) => { const s = { ids, onPing, off: false }; subs.push(s); return () => { s.off = true; }; },
}));
vi.mock("../utils/eventManagers.js", async (orig) => ({
  ...(await orig()),
  listManagers: async () => ({ managers: [{ role: "owner", email: "me@x.test", is_me: true }, { role: "manager", email: "dana@gmail.com", is_me: false }] }),
}));
const { useEvents } = await import("./useEvents.js");

const ME = "me-uuid", OWNER = "owner-uuid";
const row = (id, user_id, localId, name, version = 3, updatedAt = 1) => ({ id, user_id, name, type: "חתונה", version,
  created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z",
  payload: { localId, guests: [], tables: [], updatedAt, version } });

beforeEach(() => {
  server = [row("c-own", ME, "own", "שלי"), row("c-shared", OWNER, "shared", "החתונה")];
  sharedIds = ["c-shared"];
  claimed = [];
  rowRead = null;
  reads.length = 0;
  subs.length = 0;
  localStorage.clear();
});

async function mount() {
  vi.useFakeTimers();
  const h = renderHook(() => useEvents({ id: ME }));
  await act(async () => { await vi.advanceTimersByTimeAsync(50); });
  return h;
}
const live = () => subs.filter(s => !s.off);
const ping = async (p) => { await act(async () => { live()[0].onPing(p); await vi.advanceTimersByTimeAsync(20); }); };

describe("useEvents — live sync of shared events", () => {
  it("listens to the shared events only", async () => {
    await mount();
    expect(live()).toHaveLength(1);
    expect(live()[0].ids).toEqual(["c-shared"]);
    vi.useRealTimers();
  });

  it("no shared event: no channel", async () => {
    sharedIds = [];
    await mount();
    expect(subs).toHaveLength(0);
    vi.useRealTimers();
  });

  it("the other manager saved: the row is read, merged, and it is said who", async () => {
    const h = await mount();
    rowRead = row("c-shared", OWNER, "shared", "החתונה של דנה ויואב", 4, 2);
    await ping({ event_id: "c-shared", version: 4, updated_by: OWNER });
    expect(reads).toEqual(["c-shared"]);
    const ev = h.result.current.events.find(e => e.id === "shared");
    expect(ev.name).toBe("החתונה של דנה ויואב");
    expect(ev.syncedVersion).toBe(4);
    expect(h.result.current.syncNotice).toMatchObject({ text: "dana@gmail.com עדכנ/ה את האירוע", variant: "ok" });
    vi.useRealTimers();
  });

  it("its own save echoed back reads nothing", async () => {
    await mount();
    await ping({ event_id: "c-shared", version: 3, updated_by: ME });
    expect(reads).toEqual([]);
    vi.useRealTimers();
  });

  it("this account on another device: merged, nothing said", async () => {
    const h = await mount();
    rowRead = row("c-shared", OWNER, "shared", "מהטלפון שלי", 4, 2);
    await ping({ event_id: "c-shared", version: 4, updated_by: ME });
    expect(h.result.current.events.find(e => e.id === "shared").name).toBe("מהטלפון שלי");
    expect(h.result.current.syncNotice).toBeNull();
    vi.useRealTimers();
  });

  it("a save of the same event pending here: no read — the save's version check takes over", async () => {
    const h = await mount();
    act(() => { h.result.current.patchEventById("shared", { venue: "אולם" }); });
    await ping({ event_id: "c-shared", version: 4, updated_by: OWNER });
    expect(reads).toEqual([]);
    vi.useRealTimers();
  });

  it("an event added by its owner arrives by itself, and is said", async () => {
    claimed = [{ event_id: "c-shared", name: "החתונה" }];
    const h = await mount();
    expect(h.result.current.syncNotice).toMatchObject({ text: 'נוסף לכם אירוע לניהול משותף: "החתונה"', variant: "ok" });
    vi.useRealTimers();
  });
});
