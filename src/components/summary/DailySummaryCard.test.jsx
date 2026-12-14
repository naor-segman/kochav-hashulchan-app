// @vitest-environment jsdom
// 166 — "מה קרה מאז אתמול" on the event's front page.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "../../test/dom.js";

const fetchRSVPResponses = vi.fn();
const fetchGuestLinkViews = vi.fn();
vi.mock("../../utils/publicTokens.js", () => ({
  fetchRSVPResponses: (...a) => fetchRSVPResponses(...a),
  fetchGuestLinkViews: (...a) => fetchGuestLinkViews(...a),
}));
const { default: DailySummaryCard } = await import("./DailySummaryCard.jsx");

const NOW = new Date("2026-12-14T18:00:00Z");          // 20:00 in Israel, 14.12
const TOMORROW = new Date("2026-12-15T07:00:00Z");
const KEY = "unica_daily_summary_closed_v1";

const EV = {
  id: "e1", name: "החתונה", date: "2026-12-24",
  guests: [{ id: "g1", count: 2, rsvp: "pending" }, { id: "g2", count: 1, rsvp: "confirmed" }],
  seating: {},
  tasks: [
    { id: "t1", title: "לאשר תפריט", due: "2026-12-15", status: "todo" },
    { id: "t2", title: "בוצע", status: "done", doneAt: Date.parse("2026-12-14T09:00:00Z") },
  ],
  vendors: [],
};

beforeEach(() => {
  localStorage.clear();
  fetchRSVPResponses.mockReset();
  fetchGuestLinkViews.mockReset().mockResolvedValue(null);
});

describe("DailySummaryCard", () => {
  it("a local event: what was done and what is due, without asking the server", () => {
    render(<DailySummaryCard ev={EV} signedIn={false} now={NOW} />);
    const card = screen.getByTestId("daily-summary");
    expect(card).toHaveTextContent("מה קרה מאז אתמול");
    expect(card.querySelector('[data-key="done"]')).toHaveTextContent("1משימות שסומנו כבוצעו");
    expect(card.querySelector('[data-key="due:0"]')).toHaveTextContent("מחר: לאשר תפריט");
    expect(card.querySelector('[data-key="pending"]')).toHaveTextContent("עוד לא ענו1");
    expect(fetchRSVPResponses).not.toHaveBeenCalled();
  });

  it("nothing new and nothing due: no card", () => {
    const { container } = render(<DailySummaryCard ev={{ ...EV, tasks: [] }} signedIn={false} now={NOW} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("a cloud event: today's answers and link views, and nothing shown until they arrive", async () => {
    let resolve;
    fetchRSVPResponses.mockReturnValue(new Promise((r) => { resolve = r; }));
    fetchGuestLinkViews.mockResolvedValue(new Map([["g1", { firstViewedAt: "2026-12-14T10:00:00Z" }]]));
    // It has a task due, so it WOULD show a card at once — it must wait.
    const ev = { ...EV, cloudId: "c1" };
    const { container } = render(<DailySummaryCard ev={ev} signedIn now={NOW} />);
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
    await act(async () => resolve([
      { guest_name: "דנה", phone: "0521234567", status: "yes", guests_count: 3, created_at: "2026-12-14T12:00:00Z" },
      { guest_name: "יוסי", phone: "0547654321", status: "no", created_at: "2026-12-14T13:00:00Z" },
      { guest_name: "ישן", phone: "0500000000", status: "yes", created_at: "2026-12-10T13:00:00Z" },
    ]));
    const card = await screen.findByTestId("daily-summary");
    expect(fetchRSVPResponses).toHaveBeenCalledWith("c1");
    expect(card.querySelector('[data-key="yes"]')).toHaveTextContent("1אישרו הגעה3 אורחים");
    expect(card.querySelector('[data-key="no"]')).toHaveTextContent("1לא מגיעים");
    await waitFor(() => expect(card.querySelector('[data-key="views"]')).toHaveTextContent("1פתחו את הקישור האישי"));
  });

  it("signed out, a cloud id is not used (no server call)", () => {
    render(<DailySummaryCard ev={{ ...EV, cloudId: "c1" }} signedIn={false} now={NOW} />);
    expect(fetchRSVPResponses).not.toHaveBeenCalled();
    expect(screen.getByTestId("daily-summary")).toBeInTheDocument();
  });

  it("a failed read is a card without answers, not a crash", async () => {
    fetchRSVPResponses.mockRejectedValue(new Error("offline"));
    render(<DailySummaryCard ev={{ ...EV, cloudId: "c1" }} signedIn now={NOW} />);
    const card = await screen.findByTestId("daily-summary");
    expect(card.querySelector('[data-key="yes"]')).toBeNull();
    expect(card.querySelector('[data-key="done"]')).not.toBeNull();
  });

  it("✕ closes it until tomorrow in Israel — and it comes back then", () => {
    const { unmount } = render(<DailySummaryCard ev={EV} signedIn={false} now={NOW} />);
    fireEvent.click(screen.getByRole("button", { name: "סגרו את הסיכום עד מחר" }));
    expect(screen.queryByTestId("daily-summary")).toBeNull();
    expect(JSON.parse(localStorage.getItem(KEY))).toEqual({ e1: "2026-12-14" });
    unmount();
    // Later the same evening: still closed.
    const again = render(<DailySummaryCard ev={EV} signedIn={false} now={new Date("2026-12-14T21:30:00Z")} />);
    expect(screen.queryByTestId("daily-summary")).toBeNull();
    again.unmount();
    // 00:30 in Israel is already the 15th.
    render(<DailySummaryCard ev={{ ...EV, tasks: [{ title: "x", due: "2026-12-15" }] }} signedIn={false} now={new Date("2026-12-14T22:30:00Z")} />);
    expect(screen.getByTestId("daily-summary")).toBeInTheDocument();
  });

  it("closing one event's card leaves another's open; old days are dropped from storage", () => {
    localStorage.setItem(KEY, JSON.stringify({ old: "2026-12-01" }));
    render(<DailySummaryCard ev={EV} signedIn={false} now={NOW} />);
    fireEvent.click(screen.getByRole("button", { name: "סגרו את הסיכום עד מחר" }));
    expect(JSON.parse(localStorage.getItem(KEY))).toEqual({ e1: "2026-12-14" });
    render(<DailySummaryCard ev={{ ...EV, id: "e2" }} signedIn={false} now={TOMORROW} />);
    expect(screen.getByTestId("daily-summary")).toBeInTheDocument();
  });

  it("storage that throws: still shown, and ✕ still closes it for this visit", () => {
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    try {
      render(<DailySummaryCard ev={EV} signedIn={false} now={NOW} />);
      fireEvent.click(screen.getByRole("button", { name: "סגרו את הסיכום עד מחר" }));
      expect(screen.queryByTestId("daily-summary")).toBeNull();
    } finally { get.mockRestore(); set.mockRestore(); }
  });

  it("its buttons open the right screens", () => {
    const onOpen = vi.fn();
    render(<DailySummaryCard ev={EV} signedIn={false} now={NOW} onOpen={onOpen} />);
    expect(screen.queryByRole("button", { name: /לאישורי ההגעה/ })).toBeNull();   // no answers today
    fireEvent.click(screen.getByRole("button", { name: /למשימות/ }));
    expect(onOpen).toHaveBeenCalledWith("tasks");
  });

  it("every class resolves (bug class 9)", () => {
    const { container } = render(<DailySummaryCard ev={EV} signedIn={false} now={NOW} />);
    expect(container.innerHTML).not.toMatch(/class="[^"]*undefined/);
    expect(container.innerHTML).not.toMatch(/class="false/);
  });
});
