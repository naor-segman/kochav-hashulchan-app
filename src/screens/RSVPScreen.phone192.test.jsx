// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent, waitFor } from "../test/dom.js";

/* 192 audit, the RSVP page on a phone:
 *  G-11 on the "לא אוכל להגיע" step, Go/Enter on the keyboard sent nothing;
 *  G-13 the thank-you screen opened where the form had been scrolled to —
 *       its photo above the screen, the check cut off;
 *  G-16 25 in "כמה מגיעים?" was sent as 20 and nothing said so.
 * (G-10, the 27px back button, is measured in qa/guestPhone192.mjs rsvp.) */
const submitRSVP = vi.fn(async () => {});
vi.mock("../utils/publicTokens.js", async (orig) => ({
  ...(await orig()),
  submitRSVP: (...a) => submitRSVP(...a),
  fetchEventByToken: async () => ({ cloudId: "c1", name: "החתונה של דנה ויוסי", type: "חתונה",
    brideName: "דנה", groomName: "יוסי", date: "2027-06-01", venue: "אולם הגן" }),
}));
const { default: RSVPScreen } = await import("./RSVPScreen.jsx");
const open = () => render(<MemoryRouter initialEntries={["/rsvp/tok12345"]}><Routes>
  <Route path="/rsvp/:token" element={<RSVPScreen />} />
</Routes></MemoryRouter>);

const scrolls = [];
beforeEach(() => {
  submitRSVP.mockClear();
  scrolls.length = 0;
  window.scrollTo = (o) => { scrolls.push(o); };
});

describe("RSVP on a phone (192)", () => {
  it("G-11: Enter in the name field of the 'no' step sends it", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: /לא אוכל להגיע/ }));
    const name = screen.getByLabelText("שם מלא *");
    fireEvent.change(name, { target: { value: "רון לוי" } });
    fireEvent.submit(name.closest("form"));
    await waitFor(() => expect(submitRSVP).toHaveBeenCalledTimes(1));
    expect(submitRSVP.mock.calls[0][1]).toMatchObject({ name: "רון לוי", status: "no" });
    expect(name.closest("form").querySelector('button[type="submit"]').textContent).toMatch(/שלחו|שולח/);
  });

  it("G-11: an empty name is not sent by Enter either", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: /לא אוכל להגיע/ }));
    fireEvent.submit(screen.getByLabelText("שם מלא *").closest("form"));
    await new Promise(r => setTimeout(r, 0));
    expect(submitRSVP).not.toHaveBeenCalled();
  });

  it("G-13: every new step, the thank-you screen included, starts at the top", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: /כן, אגיע בשמחה/ }));
    await waitFor(() => expect(scrolls.at(-1)).toMatchObject({ top: 0 }));
    fireEvent.change(screen.getByLabelText("שם מלא *"), { target: { value: "רון לוי" } });
    scrolls.length = 0;
    fireEvent.submit(screen.getByLabelText("שם מלא *").closest("form"));
    await screen.findByText(/תודה! אישור ההגעה נשלח/);
    // The scroll is in an effect after the step's render; under a loaded CI
    // run the text was found before the effect had run (failed on #139).
    await waitFor(() => expect(scrolls.at(-1)).toMatchObject({ top: 0 }));
  });

  it("G-16: more than 20 says the limit, under the field, and goes when the number does", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: /כן, אגיע בשמחה/ }));
    const count = screen.getByLabelText("כמה מגיעים?");
    fireEvent.change(count, { target: { value: "25" } });
    expect(screen.getByText(/אפשר לאשר כאן עד 20 — לקבוצה גדולה יותר פנו לבעלי האירוע/)).toBeTruthy();
    expect(count.getAttribute("aria-describedby")).toBe("rsvp-count-max");
    fireEvent.change(count, { target: { value: "12" } });
    expect(screen.queryByText(/אפשר לאשר כאן עד 20/)).toBeNull();
  });
});
