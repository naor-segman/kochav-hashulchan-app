// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent, waitFor, cleanup } from "../test/dom.js";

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

  // Typed the way a guest types it: one key at a time, each key appended to
  // what the field shows NOW. A single change event with the whole string
  // cannot see a field that drops the "." as it is typed and then glues the
  // agorot onto the shekels ("150.75" -> 15075, 192 round 2).
  const typeKeys = (el, text) => {
    for (const ch of text) fireEvent.change(el, { target: { value: el.value + ch } });
  };
  const sendAs = async (amountText) => {
    await open();
    const amt = screen.getByLabelText(/סכום המתנה/);
    typeKeys(amt, amountText);
    fireEvent.change(screen.getByLabelText(/שמכם המלא/), { target: { value: "רון" } });
    return amt;
  };

  it("G-17: agorot typed key by key are not glued onto the shekels, and the guest is told what is sent", async () => {
    submitGift.mockClear();
    const amt = await sendAs("150.75");
    expect(amt.value).toBe("150.75");
    expect(screen.getByRole("status")).toHaveTextContent("המתנה נשלחת בשקלים שלמים — יישלחו ₪150");
    expect(amt.getAttribute("aria-describedby")).toContain("gift-amount-whole");
    fireEvent.click(screen.getByRole("button", { name: /שלחו מתנה ← ₪150$/ }));
    await waitFor(() => expect(submitGift).toHaveBeenCalledTimes(1));
    expect(submitGift.mock.calls[0][1].amountILS).toBe(150);
  });

  it("G-17: a decimal comma is agorot, a thousands comma is not, leading zeros go", async () => {
    let amt = await sendAs("150,50");
    expect(screen.getByRole("button", { name: /שלחו מתנה ← ₪150$/ })).toBeTruthy();
    cleanup();
    amt = await sendAs("1,200");
    expect(screen.getByRole("button", { name: /שלחו מתנה ← ₪1,200/ })).toBeTruthy();
    expect(screen.queryByText(/בשקלים שלמים/)).toBeNull();
    cleanup();
    amt = await sendAs("0050");
    expect(amt.value).toBe("50");
    fireEvent.change(amt, { target: { value: "₪ 1,200" } });     // pasted
    expect(amt.value).toBe("1,200");
    submitGift.mockClear();
    fireEvent.click(screen.getByRole("button", { name: /שלחו מתנה ← ₪1,200/ }));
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
