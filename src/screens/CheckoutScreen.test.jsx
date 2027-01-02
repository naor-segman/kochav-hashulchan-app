// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { render, screen, fireEvent } from "../test/dom.js";
import CheckoutScreen from "./CheckoutScreen.jsx";
import PackageCards from "../components/marketing/PackageCards.jsx";
import { readFileSync } from "node:fs";
import { priceFor, formatShekel, PACKAGES } from "../data/pricingCurve.js";

/* WORKPLAN 41 — the page Grow looks at: details before payment, the terms box
 * and its links beside the button, open without an account. And while no
 * provider is connected it must not pretend: it says so before anyone types,
 * and nothing typed leaves the page. */
window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const Where = () => <output data-where hidden>{JSON.stringify(useLocation())}</output>;
const where = () => JSON.parse(document.querySelector("[data-where]").textContent);
const open = (path = "/checkout?pkg=auto&count=300", user = null) => render(
  <MemoryRouter initialEntries={[path]}><Where /><Routes>
    <Route path="/checkout" element={<CheckoutScreen user={user} />} />
    <Route path="/pricing" element={<PackageCards count={450} />} />
  </Routes></MemoryRouter>);
const total = () => document.querySelector("dl").textContent;
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const fill = () => { type("שם מלא", "דנה לוי"); type("טלפון", "050-1234567"); type("אימייל", "dana@example.com"); };
const pay = () => fireEvent.click(screen.getByRole("button", { name: /המשך לתשלום/ }));

beforeEach(() => localStorage.clear());

describe("what is being bought", () => {
  it("a package card on /pricing opens this page with that package, count and price", () => {
    open("/pricing");
    fireEvent.click(screen.getAllByRole("link", { name: /בחירת חבילה/ })[1]);
    expect(where().pathname).toBe("/checkout");
    expect(screen.getByRole("radio", { name: new RegExp(PACKAGES[1].name) }).checked).toBe(true);
    expect(total()).toContain("עד 450 רשומות");
    expect(total()).toContain(formatShekel(priceFor("calls", 450)));
  });

  it("changing the package or the count changes the price, and the address keeps them", () => {
    open();
    fireEvent.click(screen.getByRole("radio", { name: new RegExp(PACKAGES[1].name) }));
    fireEvent.change(screen.getByLabelText("כמה רשומות יש ברשימה?"), { target: { value: "500" } });
    expect(total()).toContain(formatShekel(priceFor("calls", 500)));
    expect(screen.getByRole("button", { name: /המשך לתשלום/ }).textContent).toContain(formatShekel(priceFor("calls", 500)));
    expect(where().search).toBe("?pkg=calls&count=500");
  });

  it("a nonsense address falls back to a real package and count; 320 is the 350 step", () => {
    for (const q of ["", "?pkg=free&count=abc", "?pkg=constructor&count=-5", "?count=99999"]) {
      const { unmount } = open(`/checkout${q}`);
      expect(total()).toContain("עד 300 רשומות");
      expect(total()).toContain(formatShekel(priceFor("auto", 300)));
      unmount();
    }
    open("/checkout?pkg=auto&count=320");
    expect(total()).toContain("עד 350 רשומות");
  });
});

describe("the details and the terms come before payment", () => {
  it("an empty form names every missing thing and moves to the first", () => {
    open(); pay();
    expect(document.activeElement).toBe(screen.getByLabelText("שם מלא"));
    for (const t of ["כתבו שם מלא", "כתבו מספר טלפון", "כתבו כתובת מייל", /סמנו שקראתם/]) expect(screen.getByText(t)).toBeTruthy();
    expect(screen.queryByText(/הפרטים מלאים/)).toBeNull();
  });

  it("a bad phone and a bad address are refused, each at its own field", () => {
    open(); fill(); type("טלפון", "0501"); type("אימייל", "dana@"); pay();
    const phone = screen.getByLabelText("טלפון");
    expect(document.getElementById(phone.getAttribute("aria-describedby")).textContent).toMatch(/קצר מדי/);
    expect(screen.getByLabelText("אימייל").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByLabelText("שם מלא").getAttribute("aria-invalid")).toBeNull();
  });

  it("everything but the terms box: stopped at the box, whose links open the terms and the refund policy", () => {
    open(); fill(); pay();
    const box = screen.getByRole("checkbox");
    expect(document.activeElement).toBe(box);
    expect(screen.queryByText(/הפרטים מלאים/)).toBeNull();
    const links = [...box.closest("label").querySelectorAll("a")].map(a => a.getAttribute("href"));
    expect(links).toEqual(["/terms", "/refunds"]);
  });
});

/* What a clearing company's reviewer looks for (2.1) — by the words they look
 * for: "תקנון" on every page, and when the buyer gets what was paid for. */
describe("what the site has to show to be approved for clearing", () => {
  it("the footer links a תקנון, the business address and a phone; the details link the privacy policy", () => {
    open();
    const foot = document.querySelector("footer");
    expect([...foot.querySelectorAll("a")].find(a => a.getAttribute("href") === "/terms").textContent).toMatch(/תקנון/);
    expect(foot.textContent).toContain("רחובות");
    expect(foot.querySelector('a[href^="tel:"]')).not.toBeNull();
    expect(screen.getByLabelText("אימייל").closest("fieldset").querySelector('a[href="/privacy"]')).not.toBeNull();
  });

  it("the terms are titled תקנון and say when the package is delivered", () => {
    const terms = readFileSync("src/screens/TermsScreen.jsx", "utf8");
    expect(terms).toMatch(/<h1[^>]*>תקנון[^<]*<\/h1>/);
    expect(terms).toMatch(/אספקה:<\/strong>[^<]*אחרי אישור התשלום[^<]*יום עסקים אחד/);
  });
});

describe("no payment yet, said plainly", () => {
  it("says it before the form, without an account", () => {
    open();
    const note = screen.getByRole("note");
    expect(note.textContent).toMatch(/התשלום באתר ייפתח בקרוב/);
    expect(note.compareDocumentPosition(document.querySelector("form")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("a complete form: says nobody was charged, and nothing was stored, sent or put in the address", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.reject(new Error("no network")));
    open(); fill(); fireEvent.click(screen.getByRole("checkbox")); pay();
    expect(document.querySelector("form [role=status]").textContent).toMatch(/לא חויבתם, והפרטים לא נשמרו/);
    expect(fetchSpy).not.toHaveBeenCalled();
    const kept = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + where().search + JSON.stringify(where().state);
    for (const v of ["דנה", "1234567", "dana@"]) expect(kept).not.toContain(v);
    fetchSpy.mockRestore();
    // An edit afterwards takes the message back: it was about other details.
    type("שם מלא", ""); expect(document.querySelector("form [role=status]").textContent).toBe("");
  });

  it("signed in: the account's address is filled in, and the way on is the events", () => {
    open("/checkout", { email: "host@example.com" });
    expect(screen.getByLabelText("אימייל").value).toBe("host@example.com");
    expect(screen.getByRole("note").querySelector("a").getAttribute("href")).toBe("/app");
  });
});
