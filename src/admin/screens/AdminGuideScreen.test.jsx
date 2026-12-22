// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { MemoryRouter } from "react-router-dom";
import { render, screen, within } from "../../test/dom.js";
import AdminGuideScreen from "./AdminGuideScreen.jsx";
import { GUIDE_SECTIONS } from "../lib/guideSections.js";
import { NAV_ITEMS } from "../lib/adminNav.js";
import { COMPANY } from "../../data/company.js";

/* מדריך (spec night2 §2.8, D19, 176) — static, so what is tested is that it
 * says the right things in the right order, links only to screens that exist,
 * keeps the technical steps folded away, and never shows SQL. */
const APP = readFileSync(`${process.cwd()}/src/admin/AdminApp.jsx`, "utf8");
const ROUTES = new Set([...APP.matchAll(/<Route path="([\w/:]+)" element=\{<Admin\w+Screen/g)].map((m) => m[1]));
const open = () => render(<MemoryRouter initialEntries={["/admin/guide"]}><AdminGuideScreen /></MemoryRouter>);

describe("מדריך", () => {
  it("one h1, then the nine sections in the owner's order", () => {
    open();
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["מדריך"]);
    const h2 = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(h2).toEqual(["בעמוד הזה", ...GUIDE_SECTIONS.map((x) => x.title)]);
    expect(GUIDE_SECTIONS.map((x) => x.title)).toEqual([
      "הכניסה הראשונה (5 צעדים)", "כל בוקר, דקה", "איך מטפלים בפנייה", "לקוח ביקש למחוק את החשבון", "לחסום לקוח",
      "להציג הודעה לכל הלקוחות / עבודות תחזוקה", "איבדתי את הטלפון עם הקוד", "מה בשליטתכם ומה לצפייה", "מה עוד לא בנוי",
    ]);
  });

  it("the table of contents points at sections that exist", () => {
    const { container } = open();
    const toc = screen.getByRole("navigation");
    const links = within(toc).getAllByRole("link");
    expect(links).toHaveLength(GUIDE_SECTIONS.length);
    for (const a of links) expect(container.querySelector(a.getAttribute("href"))?.tagName).toBe("SECTION");
  });

  it("the first login is five steps, starting with two-step sign-in on two devices", () => {
    const { container } = open();
    const steps = container.querySelectorAll("#first ol > li");
    expect(steps).toHaveLength(5);
    expect(steps[0].textContent).toMatch(/כניסה בשני שלבים.*בשני מכשירים/);
    expect(steps[4].textContent).toMatch(/מצב המערכת/);
  });

  it("the deletion section: 30 days, same day, the note first, what is kept", () => {
    const { container } = open();
    const t = container.querySelector("#delete").textContent;
    expect(t).toMatch(/בתוך 30 יום/);
    expect(t).toMatch(/באותו יום/);
    expect(t.indexOf("הערה פנימית")).toBeLessThan(t.indexOf("מקלידים את המייל"));
    expect(t).toMatch(/רכישות — בלי פרטים מזהים/);
  });

  it("blocking: up to an hour; guest pages keep working", () => {
    const { container } = open();
    const t = container.querySelector("#block").textContent;
    expect(t).toMatch(/תוך שעה לכל היותר/);
    expect(t).toMatch(/דפי האורחים .* ממשיכים לעבוד/);
  });

  it("every in-panel link goes to a screen the panel has; the nav lists the guide", () => {
    const { container } = open();
    const internal = [...container.querySelectorAll('a[href^="/admin/"]')].map((a) => a.getAttribute("href"));
    expect(internal.length).toBeGreaterThanOrEqual(12);
    for (const href of internal) expect(ROUTES.has(href.replace(/^\/admin\//, "").replace(/#.*/, "")), href).toBe(true);
    expect(NAV_ITEMS.find((i) => i.key === "guide")).toMatchObject({ path: "/admin/guide", mode: "view", live: true });
    expect(ROUTES.has("guide")).toBe(true);
  });

  it("lost phone: the second device first; the dashboard path only inside a closed פרטים טכניים; no SQL anywhere", () => {
    const { container } = open();
    const lost = container.querySelector("#lost");
    expect(lost.querySelector("ol > li").textContent).toMatch(/המכשיר השני/);
    const details = lost.querySelector("details");
    expect(details.hasAttribute("open")).toBe(false);
    expect(details.querySelector("summary").textContent).toBe("פרטים טכניים");
    // A service name appears only inside the folded technical details (spec §0.6).
    const outside = container.cloneNode(true);
    outside.querySelector("details").remove();
    expect(outside.textContent).not.toMatch(/Supabase|Netlify|Stripe|VITE_/);
    expect(details.textContent).toMatch(/Authentication → Users/);
    const ext = details.querySelector("a[target=_blank]");
    expect(ext.getAttribute("rel")).toBe("noopener noreferrer");
    expect(container.textContent).not.toMatch(/\b(select|delete\s+from|insert\s+into|update\s+\w+\s+set|auth\.mfa_factors)\b/i);
  });

  it("the three mode tags, and what is not built with a reason each", () => {
    const { container } = open();
    expect([...container.querySelectorAll("#modes [data-mode]")].map((t) => t.dataset.mode)).toEqual(["control", "view", "code"]);
    const missing = [...container.querySelectorAll("#missing li")].map((l) => l.textContent);
    expect(missing.some((m) => /תשלומים \(41\)/.test(m))).toBe(true);
    expect(missing.some((m) => /\(186\)/.test(m))).toBe(true);
    for (const m of missing) expect(m).toMatch(/ — /);
  });

  it("copy rules: the brand from COMPANY, no unspaced a/b numbers", () => {
    const src = readFileSync(`${process.cwd()}/src/admin/screens/AdminGuideScreen.jsx`, "utf8");
    expect(src).not.toContain(COMPANY.name);
    const { container } = open();
    expect(container.textContent).toContain(COMPANY.name);
    expect(container.textContent).not.toMatch(/\d\/\d/);
  });

  it("the support guide (195.7b): the four headings the owner asked for, the steps, the self-delete line", () => {
    const { container } = open();
    const sec = container.querySelector("#support");
    expect([...sec.querySelectorAll("h3")].map((h) => h.textContent)).toEqual([
      "מה רואים מהפאנל", "מה משנים מרחוק", "מה מסבירים בטלפון (הלקוח עושה לבד)", "מה לא אפשרי", "המייל לא הגיע אליכם?",
    ]);
    expect(sec.querySelectorAll("[data-testid=support-steps] > li")).toHaveLength(4);
    for (const tool of ["אישור המייל ידנית", "שינוי המייל של הלקוח", "החלפת קישור שדלף", "רשימת האורחים לקובץ", "העברת האירוע לחשבון אחר",
      "גרסאות קודמות", "אירועים שנמחקו"]) {
      expect(sec.textContent).toContain(tool);
    }
    expect(container.querySelector("#delete").textContent).toMatch(/הלקוח יכול גם למחוק לבד/);
  });
});
