// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "../../test/dom.js";
import { normalizeEvent } from "../../utils/eventHelpers.js";
import { COMPANY } from "../../data/company.js";
import { NOT_FOUND_TITLE } from "../../data/seo.js";
import NotFoundScreen from "../../screens/NotFoundScreen.jsx";

/* Audit 192 AV-09 / AV-10: the current rail item carried only a class, its
 * name read "2אורחים220", every host screen had the site's one <title>, and
 * moving between screens announced nothing. */
vi.mock("../../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: null, loading: false, sessionLost: false, cloudPaused: false }),
  AuthProvider: ({ children }) => children,
}));
Element.prototype.scrollBy ??= () => {};
const Shell = (await import("./Shell.jsx")).default;

const ev = normalizeEvent({
  id: "e1", name: "החתונה של דנה ויוסי", type: "חתונה",
  guests: [{ id: "g1", name: "א" }, { id: "g2", name: "ב" }],
  tables: [{ id: "t1", name: "1", capacity: 10 }],
});
const ui = (screenId) => (
  <MemoryRouter initialEntries={[`/events/e1/${screenId}`]}>
    <Shell screen={screenId} activeEvent={ev} go={vi.fn()} showToast={vi.fn()}><p /></Shell>
  </MemoryRouter>
);

describe("Shell — where you are", () => {
  it("the current rail item is aria-current, and its name is words", () => {
    render(ui("guests"));
    const nav = screen.getByRole("navigation", { name: "הרשימה וההושבה" });
    // "step": the area tab is the page. Two aria-current="page" marks on one
    // screen gave a screen reader two "current page" items (192 AV-09 follow-up).
    const current = nav.querySelector('[aria-current="step"]');
    expect(current.getAttribute("data-nav")).toBe("guests");
    expect(current.getAttribute("aria-label")).toBe("אורחים — שלב 2, בוצע — 2 רשומות");
    expect(nav.querySelectorAll('[aria-current]')).toHaveLength(1);
    expect(document.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    // A finished step says so.
    expect(nav.querySelector('[data-nav="tables"]').getAttribute("aria-label")).toBe("שולחנות — שלב 3, בוצע — שולחן אחד");
    expect(nav.querySelector('[data-nav="seating"]').getAttribute("aria-label")).toBe("הושבה — שלב 5");
  });

  it("the tab names the screen and the event", () => {
    render(ui("tables"));
    expect(document.title).toBe(`שולחנות · החתונה של דנה ויוסי · ${COMPANY.name}`);
  });

  it("an event address that is no screen keeps the 404's tab, not the event's (192 AV-10 follow-up)", () => {
    render(<MemoryRouter initialEntries={["/events/e1/floorplan"]}><Shell screen="floorplan" activeEvent={ev} go={vi.fn()} showToast={vi.fn()}><NotFoundScreen landmark={false} /></Shell></MemoryRouter>);
    expect(document.title).toBe(NOT_FOUND_TITLE);
  });

  it("the event map's tab is the event", () => {
    render(<MemoryRouter initialEntries={["/events/e1"]}><Shell screen="hub" activeEvent={ev} go={vi.fn()} showToast={vi.fn()}><p /></Shell></MemoryRouter>);
    expect(document.title).toBe(`החתונה של דנה ויוסי · ${COMPANY.name}`);
  });

  it("moving to another screen is announced; the first load is not", () => {
    const { rerender, container } = render(ui("guests"));
    const live = container.querySelector('[aria-live="polite"]');
    expect(live.textContent).toBe("");
    rerender(ui("tables"));
    expect(live.textContent).toBe("שולחנות");
  });
});
