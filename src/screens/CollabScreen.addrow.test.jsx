// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent } from "../test/dom.js";

/* 192 G-03 (audit, iPhone 13 at the top of the page): "+ הוסיפו שורה" put the
 * new row at 728px in a 664px viewport, scrollY stayed 0 and focus stayed on
 * the button. Nothing visible happened, so relatives tapped again and made
 * empty draft rows. The real scroll position is measured in
 * qa/collabPhone.mjs; this pins the wiring. */
vi.mock("../utils/publicTokens.js", async (orig) => ({
  ...(await orig()),
  fetchCollabEvent: async () => ({ cloudId: "c1", name: "החתונה", type: "חתונה" }),
  fetchCollabGuests: async () => [{ id: "r1", name: "משפחת כהן", phone: "", side: "bride", guest_group: "משפחה", guests_count: 1, companions: [] }],
  deleteCollabGuest: async () => {}, upsertCollabGuest: async () => {},
}));
const { default: CollabScreen } = await import("./CollabScreen.jsx");
const scrolled = [];
Element.prototype.scrollIntoView = function (opts) { scrolled.push([this, opts]); };
afterEach(() => { scrolled.length = 0; });

describe("adding a row (192 G-03)", () => {
  it("brings the new row into view and puts the cursor in its name", async () => {
    render(<MemoryRouter initialEntries={["/collab/tok12345"]}><Routes>
      <Route path="/collab/:token" element={<CollabScreen />} />
    </Routes></MemoryRouter>);
    await screen.findByDisplayValue("משפחת כהן");
    fireEvent.click(screen.getByRole("button", { name: "+ הוסיפו שורה" }));
    const names = screen.getAllByLabelText("שם מלא");
    expect(names).toHaveLength(2);
    const fresh = names.find(n => n.value === "");
    expect(document.activeElement).toBe(fresh);
    expect(scrolled).toHaveLength(1);
    expect(scrolled[0][0].contains(fresh)).toBe(true);
    expect(scrolled[0][1]).toMatchObject({ block: "center" });
  });
});
