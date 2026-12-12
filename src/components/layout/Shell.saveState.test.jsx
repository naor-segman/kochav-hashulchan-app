// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent } from "../../test/dom.js";
import { normalizeEvent } from "../../utils/eventHelpers.js";
import { SYNC_STATUS } from "../../utils/cloudSync.js";

/* Audit 192 SY-05 / M-01: the header said "נשמר בענן" for an event the cloud
 * never received (one account-wide status, set to SYNCED by the load), and it
 * was not drawn at all on the event map or the details form. The chip is now
 * this event's own state, on every event screen, and a tap says it in words
 * (a phone shows only the icon). */
let auth;
vi.mock("../../hooks/useAuth.js", () => ({ useAuth: () => auth, AuthProvider: ({ children }) => children }));
Element.prototype.scrollBy ??= () => {};
const Shell = (await import("./Shell.jsx")).default;

const signedIn = { user: { id: "u1", email: "dana@example.com" }, loading: false, sessionLost: false, cloudPaused: false };
const show = (screenId, ev, syncStatus = SYNC_STATUS.SYNCED, showToast = vi.fn()) => {
  render(<MemoryRouter><Shell screen={screenId} activeEvent={ev} go={vi.fn()} syncStatus={syncStatus} showToast={showToast}><p /></Shell></MemoryRouter>);
  return showToast;
};
const chip = () => document.querySelector("header [data-save]");

describe("Shell — the save state is this event's", () => {
  beforeEach(() => { auth = signedIn; });

  it("an event the cloud never got does not say 'נשמר בענן'", () => {
    show("guests", normalizeEvent({ id: "e1", name: "החתונה", type: "חתונה", cloudId: null }));
    expect(chip().dataset.save).toBe("error");
    expect(chip().textContent).toMatch(/עוד לא בענן/);
    expect(chip().textContent).not.toMatch(/נשמר בענן/);
  });

  it("an event the cloud holds does", () => {
    const ev = normalizeEvent({ id: "e1", name: "החתונה", type: "חתונה", cloudId: "c1" });
    show("guests", { ...ev, version: 3, syncedVersion: 3 });
    expect(chip().dataset.save).toBe("synced");
    expect(chip().textContent).toMatch(/נשמר בענן/);
  });

  it.each(["hub", "setup"])("is shown on '%s' too", (id) => {
    show(id, normalizeEvent({ id: "e1", name: "החתונה", type: "חתונה", cloudId: null }));
    expect(chip()).not.toBeNull();
  });

  it("a tap says the whole sentence", () => {
    const toast = show("guests", normalizeEvent({ id: "e1", name: "החתונה", type: "חתונה", cloudId: null }));
    fireEvent.click(chip());
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/רק במכשיר הזה/), "err");
    expect(chip().getAttribute("aria-label")).toMatch(/רק במכשיר הזה/);
  });

  it("signed out it says 'only in this browser', never a cloud", () => {
    auth = { user: null, loading: false, sessionLost: false, cloudPaused: false };
    show("guests", normalizeEvent({ id: "e1", name: "החתונה", type: "חתונה" }));
    expect(chip().dataset.save).toBe("device");
    expect(chip().textContent).toMatch(/רק בדפדפן הזה/);
  });
});
