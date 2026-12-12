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
  const types = [...block.matchAll(/type:\s*"([^"]+)"/g)].map(m => m[1]);
  it("five cards, five EVENT_TYPES values", () => {
    expect(types).toHaveLength(5);
    for (const t of types) expect(EVENT_TYPES).toContain(t);
  });
  it("and the card links to /start with it", () => {
    expect(src).toMatch(/to=\{`\/start\?type=\$\{encodeURIComponent\(c\.type\)\}`\}/);
  });
});
