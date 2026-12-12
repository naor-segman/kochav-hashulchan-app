// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent } from "../test/dom.js";
import { normalizeEvent } from "../utils/eventHelpers.js";

vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: null, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const TableBuilderScreen = (await import("./TableBuilderScreen.jsx")).default;

/* Owner 12.12: "שלא יהיה יותר ציור של שולחן עם כסאות צבעוניים בשום מקום —
 * בהכל יוניקה פלאן". The empty hall drew the old logo's table; it shows the
 * words now. */
describe("tables — the empty hall", () => {
  it("shows the Unica Plan words, and no table drawing", async () => {
    const ev = normalizeEvent({ id: "e1", name: "x", type: "חתונה", date: "2027-06-01", tables: [], guests: [] });
    const { container } = render(<MemoryRouter><TableBuilderScreen activeEvent={ev} patchEvent={vi.fn()} showToast={() => {}} /></MemoryRouter>);
    // The empty-hall card is on the list tab (the hall tab opens first).
    fireEvent.click((await screen.findAllByRole("button", { name: /רשימת שולחנות/ }))[0]);
    await screen.findAllByText("האולם עוד ריק");
    const empty = [...container.querySelectorAll("h2")].find(h => h.textContent === "האולם עוד ריק").parentElement;
    const svg = empty.querySelector("svg");
    expect(svg).toBeTruthy();
    // The words logo draws paths only; the table drawing had circles and the
    // three chair colours.
    expect(svg.querySelectorAll("circle").length).toBe(0);
    expect(svg.innerHTML).not.toMatch(/logo-teal|logo-yellow|logo-orange|_fa|_fb|_fc/);
  });
});
