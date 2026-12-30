// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "../test/dom.js";

/* Review of 30.12 #5 — two managers near 100%. This device's merged list is
 * over the package; the server refuses every save of it (event_quota:records),
 * and this device's other edits are stranded. Now the device lets go of ITS
 * OWN newest rows the cloud never had — as many as are over — keeps them
 * (named) on the device, and saves the rest. The server here is a stand-in
 * that counts rows the way the trigger does and refuses past ALLOW. */
vi.mock("../lib/supabase.js", () => ({ isSupabaseConfigured: true, supabase: {} }));
const ALLOW = 3;
let sent = [];
let serverCount = (ev) => (ev.guests || []).length;
// The other manager's save, landed first: the next update meets a conflict,
// and the row read back holds their row too.
let otherSaved = null;
vi.mock("../utils/cloudSync.js", async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    fetchCloudEvents: async () => [],
    createCloudEvent: async () => ({ cloudId: "cloud-1", version: 1 }),
    fetchCloudEvent: async () => (otherSaved ? actual.mapCloudEventToLocalEvent(otherSaved) : null),
    updateCloudEvent: async (ev) => {
      if (otherSaved && (ev.syncedVersion ?? 0) < otherSaved.version) throw new actual.CloudConflictError("conflict");
      sent.push(ev);
      const n = serverCount(ev);
      if (n > ALLOW) {
        throw Object.assign(new Error(`event_quota:records — the list holds ${n} records, the package ${ALLOW}`), { code: "P0001" });
      }
      return (ev.syncedVersion ?? 0) + 1;
    },
  };
});
const { useEvents } = await import("./useEvents.js");
const { readUnsavedRows } = await import("../utils/unsavedRows.js");

const g = (id, name) => ({ id, name, count: 1 });

/* The patch renders first (its own act), then the debounce and the pushes
   run, one act per step so each state lands before the next timer reads it. */
async function settle() {
  for (let i = 0; i < 6; i++) await act(async () => { await vi.advanceTimersByTimeAsync(600); });
}

async function mount() {
  vi.useFakeTimers();
  const h = renderHook(() => useEvents({ id: "u1" }));
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  await act(async () => {
    h.result.current.addEvent({ id: "E", name: "החתונה", guests: [g("a", "דנה"), g("b", "יוסי")] });
    await vi.advanceTimersByTimeAsync(10);
  });
  return h;
}

beforeEach(() => { sent = []; otherSaved = null; serverCount = (ev) => (ev.guests || []).length; localStorage.clear(); });

describe("useEvents: a save refused for records lets go of this device's newest additions", () => {
  it("one over: the newest row is let go, kept by name, and the rest is saved", async () => {
    const h = await mount();
    await act(async () => {
      h.result.current.patchEventById("E", (e) => ({ ...e, guests: [...e.guests, g("c", "רונית"), g("d", "משה")],
        seating: { c: "t1", d: "t1" }, constraints: [{ id: "k", type: "together", guestA: "c", guestB: "d" }] }));
    });
    await settle();
    const ev = h.result.current.events.find((e) => e.id === "E");
    expect(ev.guests.map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(ev.seating).toEqual({ c: "t1" });
    expect(ev.constraints).toEqual([]);
    expect(sent.at(-1).guests.map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(h.result.current.syncStatus).toBe("synced");
    expect(readUnsavedRows("E").map((x) => x.name)).toEqual(["משה"]);
    expect(h.result.current.syncNotice?.text).toContain("לא נשמרו — אין מקום בחבילה: משה");
    vi.useRealTimers();
  });

  it("…and a later edit of the event saves", async () => {
    const h = await mount();
    await act(async () => {
      h.result.current.patchEventById("E", (e) => ({ ...e, guests: [...e.guests, g("c", "רונית"), g("d", "משה")] }));
    });
    await settle();
    const before = sent.length;
    await act(async () => {
      h.result.current.patchEventById("E", { venue: "אולם הגן" });
    });
    await settle();
    expect(sent.length).toBe(before + 1);
    expect(sent.at(-1).venue).toBe("אולם הגן");
    expect(h.result.current.syncStatus).toBe("synced");
    vi.useRealTimers();
  });

  it("two managers: the other's row lands first, the merge is one over — this device's own row is let go", async () => {
    const h = await mount();
    const now = Date.now();
    otherSaved = { id: "cloud-1", user_id: "u1", name: "החתונה", version: 2, created_at: new Date(now).toISOString(), updated_at: new Date(now + 1).toISOString(),
      payload: { localId: "E", guests: [g("a", "דנה"), g("b", "יוסי"), g("x", "אורחת של בן הזוג")], updatedAt: now + 1, version: 2 } };
    await act(async () => {
      h.result.current.patchEventById("E", (e) => ({ ...e, guests: [...e.guests, g("c", "רונית")] }));
    });
    await settle();
    const ev = h.result.current.events.find((e) => e.id === "E");
    expect(ev.guests.map((x) => x.id).sort()).toEqual(["a", "b", "x"]);
    expect(sent.at(-1).guests.map((x) => x.id).sort()).toEqual(["a", "b", "x"]);
    expect(readUnsavedRows("E").map((x) => x.name)).toEqual(["רונית"]);
    expect(h.result.current.syncStatus).toBe("synced");
    vi.useRealTimers();
  });

  it("rows the cloud already holds are never let go: over with nothing new → the refusal is said", async () => {
    const h = await mount();
    // The server counts two rows sent a message and since deleted elsewhere.
    serverCount = (ev) => (ev.guests || []).length + 2;
    await act(async () => {
      h.result.current.patchEventById("E", { venue: "אולם" });
    });
    await settle();
    const ev = h.result.current.events.find((e) => e.id === "E");
    expect(ev.guests.map((x) => x.id)).toEqual(["a", "b"]);
    expect(readUnsavedRows("E")).toEqual([]);
    expect(h.result.current.syncStatus).toBe("error");
    expect(h.result.current.syncNote).toMatch(/מספר הרשומות בחבילה/);
    vi.useRealTimers();
  });
});
