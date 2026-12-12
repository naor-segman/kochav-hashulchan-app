// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { render, screen } from "../test/dom.js";
import StartScreen from "./StartScreen.jsx";
import { EVENT_TYPES, EVENT_TYPE_HEADINGS } from "../data/constants.js";

/* 192 MP-07 — the home page's "אז מה אתם חוגגים?" cards. Every card linked to
 * plain /app, so "אירוע עסקי — מתחילים" opened "מי הזוג המאושר?" with
 * חתונה selected. They link to /start?type=<the Hebrew type> now, and the
 * start form opens on it. */
afterEach(() => history.replaceState({}, "", "/"));

describe("the start form opens on the type a link asked for", () => {
  it("?type=אירוע עסקי: the business form, not the couple's", () => {
    history.replaceState({}, "", `/start?type=${encodeURIComponent("אירוע עסקי")}`);
    render(<StartScreen onStart={vi.fn()} />);
    expect(screen.getByLabelText("סוג האירוע")).toHaveValue("אירוע עסקי");
    expect(document.body.textContent).toContain(EVENT_TYPE_HEADINGS["אירוע עסקי"]);
    expect(document.body.textContent).not.toContain("מי הזוג המאושר?");
  });

  it("an English key or junk is not a type — the default stands (bug class 1)", () => {
    history.replaceState({}, "", "/start?type=business");
    render(<StartScreen onStart={vi.fn()} />);
    expect(screen.getByLabelText("סוג האירוע")).toHaveValue("חתונה");
  });
});

describe("the home page's cards carry a real stored type each", () => {
  const src = readFileSync("src/screens/LandingScreen.jsx", "utf8");
  const block = src.slice(src.indexOf("const CELEBRATIONS"), src.indexOf("];", src.indexOf("const CELEBRATIONS")));
  // Each card's `types` (192 r3: a card naming two celebrations carries both).
  const cards = [...block.matchAll(/types:\s*\[([^\]]+)\]/g)].map(m => [...m[1].matchAll(/"([^"]+)"/g)].map(x => x[1]));
  it("five cards, every type an EVENT_TYPES value", () => {
    expect(cards).toHaveLength(5);
    for (const t of cards.flat()) expect(EVENT_TYPES).toContain(t);
  });
  it("and the card links to /start with it", () => {
    expect(src).toMatch(/const startHref = \(type\) => `\/start\?type=\$\{encodeURIComponent\(type\)\}`/);
  });
});

/* 192 MP-07, the rest — the service pages' own buttons. "בנו אתר בחינם" and
 * "פתחו דף מתנה" opened the generic form and then the event's front page. */
describe("a service page's button goes on to what it promised", () => {
  it("the two buttons link to /start with where to go next", async () => {
    const { MemoryRouter } = await import("react-router-dom");
    for (const [file, label, href] of [
      ["./services/EventSiteServiceScreen.jsx", "בנו אתר בחינם ←", "/start?next=site"],
      ["./services/GiftsServiceScreen.jsx", "פתחו דף מתנה ←", "/start?next=gift"],
    ]) {
      const { default: Page } = await import(file);
      const { unmount } = render(<MemoryRouter><Page user={null} /></MemoryRouter>);
      expect(screen.getByRole("link", { name: label })).toHaveAttribute("href", href);
      unmount();
    }
  });

  it("the start form says what follows and hands it to the creation", async () => {
    const { fireEvent } = await import("../test/dom.js");
    history.replaceState({}, "", "/start?next=site");
    const onStart = vi.fn();
    render(<StartScreen onStart={onStart} />);
    expect(document.body.textContent).toContain("בונים את אתר האירוע");
    fireEvent.change(screen.getByLabelText("שם ראשון"), { target: { value: "נועה" } });
    fireEvent.click(screen.getByText(/בואו נתחיל/));
    expect(onStart.mock.calls[0][0].next).toBe("site");
  });

  it("junk in ?next is ignored", async () => {
    const { fireEvent } = await import("../test/dom.js");
    history.replaceState({}, "", "/start?next=../admin");
    const onStart = vi.fn();
    render(<StartScreen onStart={onStart} />);
    fireEvent.change(screen.getByLabelText("שם ראשון"), { target: { value: "נועה" } });
    fireEvent.click(screen.getByText(/בואו נתחיל/));
    expect(onStart.mock.calls[0][0].next).toBeUndefined();
  });

  it("the new event opens on that screen; App's creation uses the same map", async () => {
    const { startDestination } = await import("../utils/startNext.js");
    expect(startDestination("e1", "site")).toBe("/events/e1/site");
    expect(startDestination("e1", "gift")).toBe("/events/e1/share");
    expect(startDestination("e1", "")).toBe("/events/e1");
    expect(startDestination("e1", "__proto__")).toBe("/events/e1");
    const app = readFileSync("src/App.jsx", "utf8");
    expect(app).toMatch(/startDestination\(ev\.id, seed\.next\)/);
  });
});
