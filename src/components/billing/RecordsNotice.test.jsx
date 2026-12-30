// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act } from "../../test/dom.js";

/* The 90% / 95% records notice (WORKPLAN 195.8) on the rendered DOM: when it
 * shows, what it says, that ✕ is remembered across a remount (a reload), and
 * that the upgrade button leads to the honest "soon" — no checkout. */

let pkg;
vi.mock("../../hooks/usePackageRecords.js", () => ({ usePackageRecords: () => pkg }));
vi.mock("../../hooks/useAuth.js", () => ({ useAuth: () => ({ user: { id: "u1" }, loading: false }) }));

const RecordsNotice = (await import("./RecordsNotice.jsx")).default;
const { priceFor } = await import("../../data/pricingCurve.js");

const rows = (n, extra = []) => [...Array.from({ length: n }, (_, i) => ({ id: `g${i}`, name: `א${i}`, count: 3 })), ...extra];
const ev = (n, extra) => ({ id: "ev-local-1", cloudId: "c1", name: "החתונה", guests: rows(n, extra) });
const notice = () => document.querySelector("[data-records-notice]");

beforeEach(() => {
  localStorage.clear();
  pkg = { ready: true, plan: "pro", purchased: 300, override: null };
});

describe("RecordsNotice", () => {
  it("nothing at 269 of 300 (89.7%)", () => {
    render(<RecordsNotice ev={ev(269)} />);
    expect(notice()).toBeNull();
  });
  it("at 270 of 300: the 90% notice, calm, with the numbers and the difference's price", () => {
    render(<RecordsNotice ev={ev(270)} />);
    expect(notice().getAttribute("data-records-notice")).toBe("90");
    expect(screen.getByRole("heading").textContent).toBe("השתמשתם ב-90% מהרשומות בחבילה");
    expect(notice().textContent).toContain("ברשימה 270 רשומות, והחבילה של האירוע כוללת 300.");
    expect(screen.getByRole("button", { name: /שדרגו — משלמים רק את ההפרש/ }).textContent).toMatch(/₪\d+/);
    expect(notice().textContent).toContain("כל רשומה ברשימה נספרת, גם מי שלא מגיע");
  });
  it("the declined count (27b): 265 rows and 5 declined is 270 — the 90% notice", () => {
    render(<RecordsNotice ev={ev(265, Array.from({ length: 5 }, (_, i) => ({ id: `d${i}`, rsvp: "declined" })))} />);
    expect(notice().getAttribute("data-records-notice")).toBe("90");
  });
  it("a row sent a message and then deleted still counts (27b)", () => {
    pkg = { ...pkg, usedIds: Array.from({ length: 5 }, (_, i) => `gone${i}`) };
    render(<RecordsNotice ev={ev(265)} />);
    expect(notice().getAttribute("data-records-notice")).toBe("90");
    expect(notice().textContent).toContain("ברשימה 270 רשומות");
  });
  it("at 285: the 95% notice", () => {
    render(<RecordsNotice ev={ev(285)} />);
    expect(notice().getAttribute("data-records-notice")).toBe("95");
    expect(screen.getByRole("heading").textContent).toBe("השתמשתם ב-95% מהרשומות בחבילה");
  });
  it("✕ at 90 is remembered after a remount; at 95 the next notice shows", () => {
    const { unmount } = render(<RecordsNotice ev={ev(270)} />);
    act(() => screen.getByRole("button", { name: "סגירת ההתראה" }).click());
    expect(notice()).toBeNull();
    unmount();
    const again = render(<RecordsNotice ev={ev(270)} />);
    expect(notice()).toBeNull();
    again.unmount();
    render(<RecordsNotice ev={ev(285)} />);
    expect(notice().getAttribute("data-records-notice")).toBe("95");
  });
  it("the free package, no purchase row: 90 records of 100", () => {
    pkg = { ready: true, plan: "free", purchased: null, override: null };
    render(<RecordsNotice ev={ev(90)} />);
    expect(notice().getAttribute("data-records-notice")).toBe("90");
    expect(notice().textContent).toContain("כוללת 100");
  });
  it("the admin's number is the one measured (400): 300 rows is quiet", () => {
    pkg = { ready: true, plan: "pro", purchased: 300, override: 400 };
    render(<RecordsNotice ev={ev(300)} />);
    expect(notice()).toBeNull();
  });
  it("numbers not known (loading, error, not in the cloud yet) → nothing, never measured as free", () => {
    pkg = { ready: false, plan: null, purchased: null, override: null };
    render(<RecordsNotice ev={ev(99)} />);
    expect(notice()).toBeNull();
  });
  it("a paid package with no number → nothing", () => {
    pkg = { ready: true, plan: "pro", purchased: null, override: null };
    render(<RecordsNotice ev={ev(999)} />);
    expect(notice()).toBeNull();
  });
  it("the button opens the chooser; a step leads to the honest 'soon' and a WhatsApp line with that step — no checkout", () => {
    render(<RecordsNotice ev={ev(270)} />);
    const btn = screen.getByRole("button", { name: /שדרגו/ });
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    act(() => btn.click());
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    const steps = [...document.querySelectorAll("[data-step]")].map((b) => b.getAttribute("data-step"));
    expect(steps).toEqual(["350", "400", "500", "600"]);
    expect(screen.queryByRole("status")).toBeNull();
    act(() => document.querySelector('[data-step="400"]').click());
    expect(document.querySelector('[data-step="400"]').getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("status").textContent).toContain("ההגדלה באתר תיפתח כאן בקרוב");
    const wa = screen.getByRole("link", { name: "כתבו לנו בוואטסאפ" });
    expect(wa.getAttribute("href")).toMatch(/^https:\/\/wa\.me\/972\d+\?text=/);
    const text = decodeURIComponent(wa.getAttribute("href"));
    expect(text).toContain("ל-400 רשומות");
    expect(text).toContain("270 רשומות");
  });
  it("above the stepper's top the button asks for a quote", () => {
    pkg = { ready: true, plan: "pro", purchased: 1000, override: null };
    render(<RecordsNotice ev={ev(950)} />);
    expect(screen.getByRole("button", { name: "שדרגו — הצעת מחיר" })).toBeTruthy();
  });

  // ── 100% (30.12, decision 27) ─────────────────────────────────────────────
  it("at 100 of 100 (free): 'הגעתם…' with the way forward, and the chooser open — 150 / 200 / 300 / 400", () => {
    pkg = { ready: true, plan: "free", purchased: null, override: null };
    render(<RecordsNotice ev={ev(100)} />);
    expect(notice().getAttribute("data-records-notice")).toBe("100");
    expect(screen.getByRole("heading").textContent).toBe("הגעתם למספר הרשומות בחבילה");
    expect(notice().textContent).toContain("כדי להוסיף עוד — מגדילים את החבילה");
    expect([...document.querySelectorAll("[data-step]")].map((b) => b.getAttribute("data-step"))).toEqual(["150", "200", "300", "400"]);
  });
  it("from free the price is the full price — never 'הפרש' (round 3, owner 30.12)", () => {
    pkg = { ready: true, plan: "free", purchased: null, override: null };
    render(<RecordsNotice ev={ev(90)} />);
    const btn = screen.getByRole("button", { name: /שדרגו/ });
    const p150 = `₪${priceFor("auto", 150).toLocaleString("en-US")}`;
    expect(btn.textContent).toBe(`שדרגו את החבילה — מ-${p150}`);
    act(() => btn.click());
    expect(document.querySelector('[data-step="150"]').textContent).toBe(`עד 150 רשומות${p150}`);
    expect(notice().textContent).not.toContain("הפרש");
    act(() => document.querySelector('[data-step="150"]').click());
    const text = decodeURIComponent(screen.getByRole("link", { name: "כתבו לנו בוואטסאפ" }).getAttribute("href"));
    expect(text).toContain(`(במחיר ${p150})`);
    expect(text).not.toContain("הפרש");
  });
  it("past 100% (after a change): 'עברתם…'", () => {
    pkg = { ready: true, plan: "pro", purchased: 300, override: 250 };
    render(<RecordsNotice ev={ev(270)} />);
    expect(notice().getAttribute("data-records-notice")).toBe("over");
    expect(screen.getByRole("heading").textContent).toBe("עברתם את מספר הרשומות בחבילה");
  });
  it("on the hub the 100% notice closes, on this device; where adding is blocked it stays, without ✕", () => {
    pkg = { ready: true, plan: "free", purchased: null, override: null };
    const hub = render(<RecordsNotice ev={ev(100)} />);
    act(() => screen.getByRole("button", { name: "סגירת ההתראה" }).click());
    expect(notice()).toBeNull();
    hub.unmount();
    render(<RecordsNotice ev={ev(100)} blocking />);
    expect(notice().getAttribute("data-records-notice")).toBe("100");
    expect(screen.queryByRole("button", { name: "סגירת ההתראה" })).toBeNull();
  });
  it("the difference is against what was paid when the purchase recorded it (28)", () => {
    pkg = { ready: true, plan: "pro", purchased: 300, override: null, paid: 25000 };
    render(<RecordsNotice ev={ev(300)} />);
    act(() => document.querySelector('[data-step="350"]').click());
    expect(document.querySelector('[data-step="350"]').textContent).toContain(`₪${(priceFor("auto", 350) - 250).toLocaleString("en-US")}`);
    expect(notice().textContent).toContain("ההפרש ממה ששילמתם");
  });
});
