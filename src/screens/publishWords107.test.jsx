// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render } from "../test/dom.js";
import { eventSaveState, publishState } from "../utils/saveState.js";
import { syncBaseOf, cloudPublished } from "../utils/syncBase.js";
import { normalizeEvent } from "../utils/eventHelpers.js";
import { SYNC_STATUS } from "../utils/cloudSync.js";

/* WORKPLAN 107 (31.12): "האתר מפורסם ✓" was said at the tap, before the cloud —
 * where guests read the page from — had the publish, and stayed when the write
 * failed. The editors now say what the LINK gives. */
vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1", email: "host@example.com" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const SiteEditor = (await import("./EventSiteEditorScreen.jsx")).default;
const AnnEditor = (await import("./AnnouncementsEditorScreen.jsx")).default;

const make = (site, std) => {
  const e = normalizeEvent({ id: "e1", name: "נוי ועידו", type: "חתונה", guests: [], tables: [], seating: {} });
  return { ...e, eventSite: { ...e.eventSite, enabled: site },
    announcements: { ...e.announcements, saveTheDate: { ...e.announcements.saveTheDate, enabled: std } } };
};
/** `now` on this device, `cloud` what the cloud last held. */
const ev = (now, cloud) => ({ ...make(now, now), cloudId: "c1", version: 6, syncedVersion: 5, syncBase: syncBaseOf(make(cloud, cloud)) });
const save = (event, syncStatus) => eventSaveState({ signedIn: true, syncStatus, event });
const { SYNCED, SYNCING, ERROR } = SYNC_STATUS;

describe("what the cloud has published", () => {
  it("is read per page from the sync base", () => {
    const b = syncBaseOf({ ...make(true, false) });
    expect([cloudPublished(b, "site"), cloudPublished(b, "saveTheDate")]).toEqual([true, false]);
  });
  it("is unknown without it, and then nothing new is claimed", () => {
    const b = syncBaseOf(make(true, true)); delete b.pub;
    expect(cloudPublished(b, "site")).toBeNull();
    const e = { ...ev(true, false), syncBase: b };
    expect(publishState({ event: e, page: "site", on: true, save: save(e, SYNCING) })).toBe("live");
  });
  it("an older base is filled on load — only while nothing waits to be sent", () => {
    const old = syncBaseOf(make(false, true)); delete old.pub;
    const load = (version) => normalizeEvent({ ...make(false, true), cloudId: "c1", version, syncedVersion: 5, syncBase: old }).syncBase;
    expect([cloudPublished(load(5), "site"), cloudPublished(load(5), "saveTheDate")]).toEqual([false, true]);
    expect(cloudPublished(load(6), "site")).toBeNull();
    // What the base already says is never overwritten by the copy on this device.
    const e = { ...make(true, true), cloudId: "c1", version: 5, syncedVersion: 5, syncBase: { ...old, pub: "site:0" } };
    expect(cloudPublished(normalizeEvent(e).syncBase, "site")).toBe(false);
  });
  it("an event never in the cloud has nothing open", () => {
    const e = { ...make(true, true), cloudId: null };
    expect(publishState({ event: e, page: "site", on: true, save: save(e, SYNCED) })).toBe("openFailed");
  });
});

const CASES = [
  // [switch now, cloud has, account status, site title, announcement words]
  [true,  false, SYNCING, "מפרסמים את האתר…",       "מפרסמים את הדף"],
  [true,  false, ERROR,   "האתר עוד לא עלה",         "הדף עוד לא עלה"],
  [false, true,  SYNCING, "סוגרים את האתר…",         "סוגרים את הדף"],
  [false, true,  ERROR,   "האתר עדיין פתוח לאורחים", "הדף עדיין פתוח לאורחים"],
  // Published long ago, and only the text is being edited: still published.
  [true,  true,  SYNCING, "האתר מפורסם ✓",           "הדף מפורסם —"],
  [true,  true,  ERROR,   "האתר מפורסם ✓",           "הדף מפורסם —"],
  [false, false, SYNCING, "האתר עדיין לא מפורסם",     "הדף עדיין לא מפורסם"],
];
describe("the editors say what the link gives", () => {
  for (const [now, cloud, st, site, ann] of CASES) {
    it(`${now ? "on" : "off"}, the cloud has ${cloud ? "on" : "off"}, ${st}: ${site}`, () => {
      const e = ev(now, cloud), p = { activeEvent: e, patchEvent: () => {}, showToast: () => {}, saveState: save(e, st) };
      const a = render(<MemoryRouter><SiteEditor {...p} /></MemoryRouter>).container.querySelector('[data-tour="site.publish"]').textContent;
      const b = render(<MemoryRouter><AnnEditor {...p} /></MemoryRouter>).container.querySelector('[data-tour="announce.publish"]').textContent;
      expect(a).toContain(site); expect(b).toContain(ann);
      if (site !== "האתר מפורסם ✓") { expect(a).not.toContain("האתר מפורסם"); expect(b).not.toContain("הדף מפורסם —"); }
    });
  }
});
