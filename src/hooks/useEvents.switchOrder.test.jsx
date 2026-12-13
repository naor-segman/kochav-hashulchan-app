// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createElement, useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { STORAGE_KEY } from "../data/constants.js";

/* The account switch of useEvents.accountSwitch.test.jsx, but with React
 * scheduling as in a browser — no act(). Under act() the render that swaps in
 * the new account's events is flushed before any promise callback, which hid
 * the ordering that matters: in a browser that render is a later TASK, so a
 * promise callback started by the commit's effects (the "signed back in" push
 * of a session that comes back) still reads the PREVIOUS account's events —
 * and sent them under the new account's session. */
vi.mock("../lib/supabase.js", () => ({ isSupabaseConfigured: true, supabase: {} }));
vi.mock("../utils/cloudSync.js", async (orig) => {
  const actual = await orig();
  return { ...actual,
    fetchCloudEvents: vi.fn(async (uid) => (cloudOf[uid] || []).map(e => ({ ...e }))),
    fetchCloudEvent: vi.fn(async () => null),
    createCloudEvent: vi.fn(async (ev) => ({ cloudId: "c-" + ev.id, version: 1 })),
    updateCloudEvent: vi.fn(async (ev) => ev.syncedVersion + 1),
    deleteCloudEvent: vi.fn(async () => {}),
  };
});
let cloudOf = {};
const cloud = await import("../utils/cloudSync.js");
const { useEvents } = await import("./useEvents.js");
const userKey = (id) => `${STORAGE_KEY}::u_${id}`;
const TOKENS = { rsvp: "t-r", invite: "t-i", gift: "t-g", album: "t-a", hostess: "t-h", collab: "t-c" };
const ev = (id, over = {}) => ({ id, name: "אירוע " + id, type: "חתונה", date: "2027-06-01", guests: [], tables: [], seating: {},
  constraints: [], tokens: { ...TOKENS }, createdAt: 1000, updatedAt: 1000, version: 1, cloudId: null, ...over });
const wait = (ms) => new Promise(r => setTimeout(r, ms));

let prevAct;
beforeEach(() => { localStorage.clear(); cloudOf = {}; vi.clearAllMocks(); prevAct = globalThis.IS_REACT_ACT_ENVIRONMENT; globalThis.IS_REACT_ACT_ENVIRONMENT = false; });
afterEach(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = prevAct; });

describe("another account over a lost session, in browser order", () => {
  it("none of the previous account's events is sent under the new one", async () => {
    localStorage.setItem(userKey("uA"), JSON.stringify({ events: [
      ev("a-draft"),
      ev("a-edited", { cloudId: "c-a-edited", version: 2, syncedVersion: 1 }),
    ] }));
    let api, setWho;
    function Probe() {
      const [who, set] = useState({ user: { id: "uA", email: "dana@example.com" }, paused: true });
      const r = useEvents(who.user, { paused: who.paused });
      useEffect(() => { api = r; setWho = set; }, [r, set]);
      return null;
    }
    const host = document.createElement("div");
    const root = createRoot(host);
    root.render(createElement(Probe));
    await wait(100);
    api.patchEventById("a-edited", { venue: "אולם" });     // the 1.5 s debounce is running
    await wait(50);
    setWho({ user: { id: "uB", email: "yossi@example.com" }, paused: false });
    await wait(2500);
    const toB = [...cloud.createCloudEvent.mock.calls, ...cloud.updateCloudEvent.mock.calls]
      .filter(c => c[1] === "uB").map(c => c[0].id);
    expect(toB, "the previous account's events went to the new one").toEqual([]);
    root.unmount();
  });

  /* The same switch with no debounce of A's to drop — the guard that does the
   * work is "pushNow sends nothing while the events in memory are another
   * account's" (eventsForRef). Here the "signed back in" read is skipped
   * (refreshFromCloud returns false: a create of A's is still out), so the
   * commit runs pushUnpushed() over A's events with B signed in. The test
   * above passes on the dropped timers alone; this one pins the guard itself
   * (the independent review: deleting it alone left every test green). */
  it("nor when the re-read is skipped and the commit pushes what is unsent", async () => {
    localStorage.setItem(userKey("uA"), JSON.stringify({ events: [
      ev("a-draft"),                                                        // its create will hang
      ev("a-edited", { cloudId: "c-a-edited", version: 1, syncedVersion: 1 }),
    ] }));
    cloudOf = { uA: [{ ...ev("a-edited"), cloudId: "c-a-edited", version: 1, syncedVersion: 1 }] };
    cloud.createCloudEvent.mockImplementationOnce(() => new Promise(() => {}));   // A's create never comes back
    let api, setWho;
    function Probe() {
      const [who, set] = useState({ user: { id: "uA", email: "dana@example.com" }, paused: false });
      const r = useEvents(who.user, { paused: who.paused });
      useEffect(() => { api = r; setWho = set; }, [r, set]);
      return null;
    }
    const host = document.createElement("div");
    const root = createRoot(host);
    root.render(createElement(Probe));
    await wait(150);
    expect(cloud.createCloudEvent.mock.calls.map(c => [c[0].id, c[1]])).toEqual([["a-draft", "uA"]]);
    setWho(w => ({ ...w, paused: true }));                // A's session is lost
    await wait(50);
    api.patchEventById("a-edited", { venue: "אולם" });   // made while paused
    await wait(1700);                                     // its debounce fired and sent nothing (paused)
    expect(cloud.updateCloudEvent).not.toHaveBeenCalled();
    setWho({ user: { id: "uB", email: "yossi@example.com" }, paused: false });
    await wait(500);
    const toB = [...cloud.createCloudEvent.mock.calls, ...cloud.updateCloudEvent.mock.calls]
      .filter(c => c[1] === "uB").map(c => c[0].id);
    expect(toB, "the previous account's events went to the new one").toEqual([]);
    root.unmount();
  });
});
