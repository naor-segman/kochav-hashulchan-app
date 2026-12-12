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
  render(<MemoryRouter><DashboardScreen events={EVENTS} isPaid={() => false}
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
