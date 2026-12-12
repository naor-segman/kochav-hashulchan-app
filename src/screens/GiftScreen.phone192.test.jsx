// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent, waitFor } from "../test/dom.js";

/* 192 audit, the gift page on a phone:
 *  G-17 the custom amount was type=number with no inputmode (iOS showed the
 *       symbols keyboard), and 150.75 went out as ₪150 with nothing said;
 *  G-18 the thank-you screen's only link was the logo, to the home page. */
const submitGift = vi.fn(async () => {});
vi.mock("../utils/publicTokens.js", async (orig) => ({
  ...(await orig()),
  submitGift: (...a) => submitGift(...a),
  fetchEventByToken: async () => ({ cloudId: "c1", name: "החתונה", brideName: "דנה", groomName: "יוסי", type: "חתונה" }),
}));
const { default: GiftScreen } = await import("./GiftScreen.jsx");
const open = async () => {
  render(<MemoryRouter initialEntries={["/gift/tok12345"]}><Routes>
    <Route path="/gift/:token" element={<GiftScreen />} />
  </Routes></MemoryRouter>);
  await screen.findByLabelText(/שמכם המלא/);
};

describe("the gift page on a phone (192)", () => {
  it("G-17: the amount asks for the digit keypad", async () => {
    await open();
    const amt = screen.getByLabelText(/סכום המתנה/);
    expect(amt.getAttribute("inputmode")).toBe("numeric");
    expect(amt.getAttribute("type")).toBe("text");
  });

  it("G-17: what the field shows is what is sent — no agorot dropped behind the guest's back", async () => {
    await open();
    const amt = screen.getByLabelText(/סכום המתנה/);
    fireEvent.change(amt, { target: { value: "150.75" } });
    expect(amt.value).toBe("150");
    fireEvent.change(amt, { target: { value: "₪ 1,200" } });
    expect(amt.value).toBe("1200");                    // the Israeli thousands comma
    expect(screen.getByRole("button", { name: /שלחו מתנה ← ₪1,200/ })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/שמכם המלא/), { target: { value: "רון" } });
    fireEvent.click(screen.getByRole("button", { name: /שלחו מתנה/ }));
    await waitFor(() => expect(submitGift).toHaveBeenCalledTimes(1));
    expect(submitGift.mock.calls[0][1].amountILS).toBe(1200);
  });

  it("G-18: the thank-you screen leads on to the blessings wall", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "₪300" }));
    fireEvent.change(screen.getByLabelText(/שמכם המלא/), { target: { value: "רון" } });
    fireEvent.click(screen.getByRole("button", { name: /שלחו מתנה/ }));
    const wall = await screen.findByRole("link", { name: /לקיר הברכות/ });
    expect(wall).toHaveAttribute("href", "/gift/tok12345/wall");
  });
});
