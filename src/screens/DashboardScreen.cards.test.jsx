// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent } from "../test/dom.js";

vi.mock("../hooks/useAuth.js", () => ({ useAuth: () => ({ user: null, loading: false }) }));
const { default: DashboardScreen } = await import("./DashboardScreen.jsx");

const ev = (id, name) => ({ id, name, type: "חתונה", date: "", guests: [], tables: [], seating: {}, constraints: [] });
const EVENTS = [ev("e1", "החתונה של דנה ויוסי"), ev("e2", "החתונה של רוני ושירה"), ev("e3", "כנס החברה")];

const open = (props = {}) => {
  const handlers = { onOpenEvent: vi.fn(), onDeleteEvent: vi.fn(), onDuplicateEvent: vi.fn() };
  render(<MemoryRouter><DashboardScreen events={EVENTS} deleteLocked={() => false}
    onStartEvent={() => {}} onNewEvent={() => {}} {...handlers} {...props} /></MemoryRouter>);
  return handlers;
};

describe("dashboard — each card's buttons say which event (audit 192 G4-04)", () => {
  it("no two buttons share a name, and each names its event", () => {
    open();
    const names = screen.getAllByRole("button").map(b => b.getAttribute("aria-label") || b.textContent.trim());
    for (const verb of ["מחקו אירוע", "שכפלו אירוע", "פתחו לניהול"]) {
      const mine = names.filter(n => n.startsWith(verb));
      expect(mine).toHaveLength(3);
      expect(new Set(mine).size).toBe(3);
      for (const e of EVENTS) expect(mine).toContain(`${verb}: ${e.name}`);
    }
  });

  it("the named buttons still do their own thing", () => {
    const h = open();
    fireEvent.click(screen.getByRole("button", { name: "שכפלו אירוע: כנס החברה" }));
    expect(h.onDuplicateEvent).toHaveBeenCalledWith("e3");
    fireEvent.click(screen.getByRole("button", { name: "פתחו לניהול: החתונה של רוני ושירה" }));
    expect(h.onOpenEvent).toHaveBeenCalledWith("e2");
  });
});

describe("dashboard — the event's name opens it (audit 192 SS-04)", () => {
  it("is a heading with a button that opens that event", () => {
    const h = open();
    const heading = screen.getByRole("heading", { level: 3, name: "החתונה של רוני ושירה" });
    fireEvent.click(heading.querySelector("button"));
    expect(h.onOpenEvent).toHaveBeenCalledWith("e2");
  });
});

describe("dashboard — 'מקומות' is chairs, people are 'אורחים' (audit 192 SS-09)", () => {
  it("the card's capacity, the people it needs seats for and the account tile do not share a word", () => {
    const wedding = {
      id: "w", name: "החתונה", type: "חתונה", date: "", constraints: [],
      tables: [{ id: "t1", name: "1", capacity: 12, shape: "round" }],
      guests: [
        { id: "a", name: "א", count: 4, rsvp: "confirmed" },
        { id: "b", name: "ב", count: 3 },
        { id: "c", name: "ג", count: 2, rsvp: "declined" },
      ],
      seating: { a: "t1" },
    };
    const { container } = render(<MemoryRouter><DashboardScreen events={[wedding]} deleteLocked={() => false}
      onStartEvent={() => {}} onNewEvent={() => {}} onOpenEvent={() => {}} onDeleteEvent={() => {}} onDuplicateEvent={() => {}} /></MemoryRouter>);
    expect(screen.getByText("12 מקומות")).toBeInTheDocument();          // the chairs
    expect(screen.getByText("4 מתוך 7 אורחים שובצו")).toBeInTheDocument();
    const tile = [...container.querySelectorAll("[data-tour='dashboard.stats'] span")].find(s => s.textContent === "7");
    // The people who need a seat (7, not the 9 invited): the event map's
    // "אורחים הוזמנו" counts the declined too, so the tile says which it is.
    expect(tile.nextElementSibling.textContent).toBe("אורחים לשבץ");
    expect(screen.getByText("3 אורחים בלי מקום")).toBeInTheDocument();
  });

  it("one person is one, not '1 אורחים' (192 SS-09 follow-up)", () => {
    const solo = {
      id: "s", name: "ארוחה", type: "אירוע משפחתי", date: "", constraints: [],
      tables: [{ id: "t1", name: "1", capacity: 4, shape: "round" }],
      guests: [{ id: "a", name: "א", count: 1 }], seating: {},
    };
    const { container } = render(<MemoryRouter><DashboardScreen events={[solo]} deleteLocked={() => false}
      onStartEvent={() => {}} onNewEvent={() => {}} onOpenEvent={() => {}} onDeleteEvent={() => {}} onDuplicateEvent={() => {}} /></MemoryRouter>);
    const labels = [...container.querySelectorAll("[data-tour='dashboard.stats'] > div > span:last-child")].map(s => s.textContent);
    expect(labels).toContain("אורח לשבץ");
    expect(screen.getByText("האורח היחיד עוד לא שובץ")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/(^|\D)1 אורחים/);
  });
});
