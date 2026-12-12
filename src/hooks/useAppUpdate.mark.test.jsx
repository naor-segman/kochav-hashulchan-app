// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { renderHook } from "../test/dom.js";

/* 192 PWA-07 regression — the site's own pages mark the worker they register,
 * so a guest page opened later on the same device (or inside /sample-invitation's
 * frame) does not unregister it. */
vi.mock("virtual:pwa-register/react", () => ({
  useRegisterSW: (opts) => {
    opts.onRegisteredSW("/sw.js", { update: async () => {} });
    return { needRefresh: [false, () => {}], updateServiceWorker: () => {} };
  },
}));
const { useAppUpdate, SITE_WORKER_MARK, mayRemoveGuestWorker } = await import("./useAppUpdate.js");

describe("the site's own worker is marked as the site's", () => {
  it("registering from a host or landing page writes the mark a guest page respects", () => {
    localStorage.clear();
    expect(mayRemoveGuestWorker(window, localStorage)).toBe(true);
    const { unmount } = renderHook(() => useAppUpdate());
    expect(localStorage.getItem(SITE_WORKER_MARK)).toBe("1");
    expect(mayRemoveGuestWorker(window, localStorage)).toBe(false);
    unmount();
  });
});
