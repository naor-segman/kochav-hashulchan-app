// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { render, screen, fireEvent, act } from "../test/dom.js";

/* The host's own door, from the 192 phone audit (dayof group). Each block
 * names the finding it guards. */

vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
vi.mock("../utils/scanPayload.js", async (orig) => ({ ...(await orig()), isScanSupported: () => true }));
const { default: EntranceScreen } = await import("./EntranceScreen.jsx");
// jsdom has no layout; the tour scrolls its target into view.
Element.prototype.scrollIntoView ??= function scrollIntoView() {};

const EV = {
  id: "e1", name: "החתונה", cloudId: null, tokens: { hostess: "h1234567" },
  tables: [{ id: "t1", name: "שולחן 1", capacity: 10, shape: "round" }],
  guests: [
    { id: "g1", name: "יעל", count: 1, rsvp: "confirmed" },
    { id: "g2", name: "דן", count: 2, rsvp: "confirmed", arrivedSeats: [0, 1] },
  ],
  seating: { g1: "t1", g2: "t1" },
};

function Where() { return <span data-testid="where">{useLocation().pathname}</span>; }

function open({ ev = EV, seenTour = true } = {}) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-06-01T19:00:00"));
  if (seenTour) localStorage.setItem("kochav_tour_v1", JSON.stringify({ entrance: 1 }));
  else localStorage.removeItem("kochav_tour_v1");
  const patch = vi.fn();
  render(<MemoryRouter initialEntries={["/events/e1/entrance"]}><Routes>
    <Route path="/events/:eventId/entrance" element={
      <EntranceScreen mode="owner" events={[ev]} loading={false} patchEventById={patch} />} />
    <Route path="*" element={<Where />} />
  </Routes></MemoryRouter>);
  return patch;
}
const later = async (ms) => { await act(async () => { vi.advanceTimersByTime(ms); }); };

afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

describe("192 DP-02 — the door's tour never opens by itself", () => {
  it("unseen tour: nothing opens over the search box, and '?' still opens it", async () => {
    open({ seenTour: false });
    await later(5000);
    expect(screen.queryByText("מחפשים אורח")).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText("חיפוש אורח"));
    fireEvent.click(screen.getByRole("button", { name: "סיור במסך הזה" }));
    expect(screen.getByText("מחפשים אורח")).toBeInTheDocument();
  });
});

describe("192 M-07 / DP-03 — while a name is typed, results start under the search box", () => {
  it("the counter, the view tabs and the scan button step aside, and come back when cleared", () => {
    open();
    expect(screen.getByRole("tablist")).toBeInTheDocument();
    expect(screen.getByText(/סרקו קוד/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("חיפוש אורח"), { target: { value: "יעל" } });
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByText(/סרקו קוד/)).toBeNull();
    expect(document.querySelector('[data-tour="entrance.counter"]')).toBeNull();
    expect(screen.getByRole("button", { name: "הגיע/ה — יעל" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "נקו חיפוש" }));
    expect(screen.getByRole("tablist")).toBeInTheDocument();
    expect(document.querySelector('[data-tour="entrance.counter"]')).not.toBeNull();
  });
});

describe("192 DP-13 — un-marking a family offers to put them back", () => {
  it("a tap on a checked-in row shows 'החזירו', which restores the seats", async () => {
    const patch = open();
    fireEvent.change(screen.getByLabelText("חיפוש אורח"), { target: { value: "דן" } });
    fireEvent.click(screen.getByRole("button", { name: "כל 2 הגיעו — דן" }));
    const unmarked = patch.mock.calls[0][1](EV);
    expect(unmarked.guests[1].arrivedSeats).toEqual([]);
    expect(screen.getByText(/בוטלה ההגעה של דן/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "החזירו" }));
    const restored = patch.mock.calls[1][1](unmarked);
    expect(restored.guests[1].arrivedSeats).toEqual([0, 1]);
    expect(screen.queryByText(/בוטלה ההגעה של דן/)).toBeNull();
  });

  it("the offer goes away by itself after a few seconds", async () => {
    open();
    fireEvent.change(screen.getByLabelText("חיפוש אורח"), { target: { value: "דן" } });
    fireEvent.click(screen.getByRole("button", { name: "כל 2 הגיעו — דן" }));
    expect(screen.getByText(/בוטלה ההגעה של דן/)).toBeInTheDocument();
    await later(9000);
    expect(screen.queryByText(/בוטלה ההגעה של דן/)).toBeNull();
  });
});

describe("192 DP-14 — 'חזרו' goes back, not always to seating", () => {
  it("opened cold (no history), it goes to the event's hub", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: /חזרו/ }));
    expect(screen.getByTestId("where").textContent).toBe("/events/e1");
  });
});

describe("192 AV-16 — the view switch is a real tablist", () => {
  it("named, each tab controls a panel, one tab in the tab order, arrows move", () => {
    open();
    const list = screen.getByRole("tablist");
    expect(list).toHaveAttribute("aria-label", "תצוגה");
    const [byName, byTable] = screen.getAllByRole("tab");
    expect(byName).toHaveAttribute("tabindex", "0");
    expect(byTable).toHaveAttribute("tabindex", "-1");
    expect(document.getElementById(byName.getAttribute("aria-controls"))).toHaveAttribute("role", "tabpanel");
    byName.focus();
    fireEvent.keyDown(byName, { key: "ArrowLeft" });
    const tableTab = screen.getByRole("tab", { name: /לפי שולחן/ });
    expect(tableTab).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(tableTab);
    expect(screen.getByRole("tabpanel")).toHaveAttribute("id", "door-panel-table");
  });

  // The verifier: the tab not selected pointed at a panel that is not in the
  // page, and while a name was typed a tabpanel stayed with no tablist.
  it("every aria-controls resolves; no tabpanel without its tabs", () => {
    open();
    for (const t of screen.getAllByRole("tab")) {
      const id = t.getAttribute("aria-controls");
      if (id) expect(document.getElementById(id)).not.toBeNull();
    }
    fireEvent.change(screen.getByLabelText("חיפוש אורח"), { target: { value: "יעל" } });
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("tabpanel")).toBeNull();
  });
});

describe("192 PWA-08 — the host's door says when it has no connection", () => {
  it("offline: a strip says the marks are kept on this device", () => {
    const on = Object.getOwnPropertyDescriptor(Navigator.prototype, "onLine");
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    try {
      open({ ev: { ...EV, cloudId: "c-1" } });
      expect(screen.getByText(/אין חיבור — הסימונים נשמרים במכשיר הזה ויישלחו כשהחיבור יחזור/)).toBeInTheDocument();
    } finally {
      delete navigator.onLine;
      if (on) Object.defineProperty(Navigator.prototype, "onLine", on);
    }
  });

  it("losing the connection while open shows it; getting it back removes it", async () => {
    open({ ev: { ...EV, cloudId: "c-1" } });
    expect(screen.queryByText(/אין חיבור/)).toBeNull();
    await act(async () => { window.dispatchEvent(new Event("offline")); });
    expect(screen.getByText(/אין חיבור/)).toBeInTheDocument();
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(screen.queryByText(/אין חיבור/)).toBeNull();
  });
});
