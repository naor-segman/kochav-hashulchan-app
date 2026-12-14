// @vitest-environment jsdom
// 166 — the day's summary sits on the event's front page, above "המשיכו מכאן",
// and its buttons go through the same gate as every tile on the page.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent } from "../test/dom.js";
import { AuthProvider } from "../hooks/useAuth.js";
import EventHubScreen from "./EventHubScreen.jsx";
import { jerusalemDay } from "../../supabase/functions/_shared/dailySummary.js";

const today = jerusalemDay(new Date());
const EV = {
  id: "e1", name: "החתונה של דנה ויוסי", type: "חתונה", date: "", venue: "",
  guests: [{ id: "g1", name: "א", count: 2 }], tables: [], seating: {}, constraints: [], vendors: [],
  tasks: [{ id: "t1", title: "להתקשר לאולם", due: today, status: "todo" }],
};
const renderHub = (ev, go = vi.fn()) => render(
  <AuthProvider><MemoryRouter><EventHubScreen activeEvent={ev} go={go} showToast={vi.fn()} /></MemoryRouter></AuthProvider>,
);

beforeEach(() => localStorage.clear());

describe("EventHubScreen — the daily summary", () => {
  it("shows today's task, before the next step", () => {
    renderHub(EV);
    const card = screen.getByTestId("daily-summary");
    expect(card).toHaveTextContent("היום: להתקשר לאולם");
    const resume = screen.getByText("המשיכו מכאן").closest("button");
    expect(card.compareDocumentPosition(resume) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("'למשימות' opens the tasks screen through the hub's gate", () => {
    const go = vi.fn();
    renderHub(EV, go);
    fireEvent.click(screen.getByRole("button", { name: /למשימות/ }));
    expect(go).toHaveBeenCalledWith("tasks");
  });

  it("an event with nothing new and nothing due has no card", () => {
    renderHub({ ...EV, tasks: [] });
    expect(screen.queryByTestId("daily-summary")).toBeNull();
  });
});
