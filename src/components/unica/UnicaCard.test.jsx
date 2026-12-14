// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, within } from "../../test/dom.js";

/* 175 — the Unica card on the host's screens. What it shows, that "לא עכשיו"
   sticks for that event, that the click and the dismissal reach analytics,
   that it is never on a guest page, and that no guest screen can carry it. */

const tracked = [];
vi.mock("../../lib/analytics.js", () => ({
  track: (e, p) => tracked.push([e, p]),
  EVENTS: { UNICA_CARD: "unica_card" },
}));
const { default: UnicaCard } = await import("./UnicaCard.jsx");
const { UNICA } = await import("../../data/unica.js");
const { COMPANY } = await import("../../data/company.js");

const iso = (n) => {
  const d = new Date(); d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const EV = { id: "e1", name: "החתונה", date: iso(60), vendors: [{ id: "v1", name: "אולמי הגן", status: "quoted" }] };
const seen = (...keys) => localStorage.setItem("kochav_tour_v1", JSON.stringify(Object.fromEntries(keys.map(k => [k, 1]))));
const at = (path, ui) => { window.history.pushState({}, "", path); return render(<MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>); };

beforeEach(() => { localStorage.clear(); tracked.length = 0; seen("hub", "quotes"); });

describe("UnicaCard (175)", () => {
  it("on the hub, once suppliers are started: one card, the site link, and who Unica is", () => {
    at("/events/e1", <UnicaCard screen="hub" ev={EV} />);
    const card = screen.getByRole("complementary");
    expect(card.getAttribute("data-unica-card")).toBe("planning");
    const site = within(card).getByRole("link", { name: /לאתר/ });
    expect(site.getAttribute("href")).toBe(UNICA.site);
    expect(site.getAttribute("target")).toBe("_blank");
    expect(site.getAttribute("rel")).toMatch(/noopener/);
    expect(card.textContent).toContain(`${UNICA.name} — החברה שמאחורי ${COMPANY.name}`);
    expect(card.querySelector("img").getAttribute("src")).toMatch(/^\/unica\/.+\.webp$/);
    expect(card.textContent).not.toMatch(/יוניקה/);   // the name is English, never transliterated
  });

  it("'לא עכשיו' hides it, remembers it for THIS event, and is counted", () => {
    const { unmount } = at("/events/e1", <UnicaCard screen="hub" ev={EV} />);
    fireEvent.click(screen.getByRole("button", { name: "לא עכשיו" }));
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(tracked).toEqual([["unica_card", { moment: "planning", action: "dismiss" }]]);
    unmount();
    at("/events/e1", <UnicaCard screen="hub" ev={EV} />);
    expect(screen.queryByRole("complementary")).toBeNull();          // still dismissed
    at("/events/e2", <UnicaCard screen="hub" ev={{ ...EV, id: "e2" }} />);
    expect(screen.getByRole("complementary").getAttribute("data-unica-card")).toBe("planning");   // another event
  });

  it("a link press is counted with its kind", () => {
    at("/events/e1/quotes", <UnicaCard screen="quotes" ev={EV} />);
    const card = screen.getByRole("complementary");
    expect(card.getAttribute("data-unica-card")).toBe("vendors");
    const ig = within(card).getByRole("link", { name: /לאינסטגרם/ });
    expect(ig.getAttribute("href")).toBe(UNICA.instagram);
    fireEvent.click(ig);
    expect(tracked).toEqual([["unica_card", { moment: "vendors", action: "instagram" }]]);
  });

  it("the last week: WhatsApp with the event's date already written", () => {
    const date = iso(3);
    at("/events/e1", <UnicaCard screen="hub" ev={{ ...EV, date }} />);
    const card = screen.getByRole("complementary");
    expect(card.getAttribute("data-unica-card")).toBe("weekBefore");
    const wa = within(card).getByRole("link", { name: /שאלו בוואטסאפ/ });
    const url = new URL(wa.getAttribute("href"));
    expect(url.origin + url.pathname).toBe(`https://wa.me/${UNICA.whatsapp}`);
    const [y, m, d] = date.split("-").map(Number);
    expect(url.searchParams.get("text")).toContain(`ב-${d} ב`);
    expect(url.searchParams.get("text")).toContain(String(y));
    expect(m).toBeGreaterThan(0);
  });

  it("never outside the host's /events/ screens — a guest page shows nothing", () => {
    for (const path of ["/rsvp/tok", "/invite/tok", "/site/abc", "/invitation/x", "/card/x", "/"]) {
      const { container, unmount } = at(path, <UnicaCard screen="hub" ev={EV} />);
      expect(container.querySelector("[data-unica-card]"), path).toBeNull();
      unmount();
    }
  });

  it("not on a first visit to the screen (its tour not yet seen), nor the visit the event was created", () => {
    localStorage.removeItem("kochav_tour_v1");
    const a = at("/events/e1", <UnicaCard screen="hub" ev={EV} />);
    expect(a.container.querySelector("[data-unica-card]")).toBeNull();
    a.unmount();
    seen("hub");
    const b = at("/events/e1", <UnicaCard screen="hub" ev={EV} justCreated />);
    expect(b.container.querySelector("[data-unica-card]")).toBeNull();
  });
});

describe("where the card may be imported (175)", () => {
  // Only these two host screens. A guest page (RSVP, invitation, event site,
  // gift, album, the shared table, the door) must never carry it.
  const ALLOWED = new Set(["src/screens/EventHubScreen.jsx", "src/screens/VendorsScreen.jsx"]);
  const ROOT = process.cwd();
  const walk = (dir) => readdirSync(join(ROOT, dir)).flatMap(n => {
    const rel = `${dir}/${n}`;
    if (statSync(join(ROOT, rel)).isDirectory()) return walk(rel);
    return /\.(jsx?|tsx?)$/.test(n) && !/\.test\./.test(n) ? [rel] : [];
  });

  it("is imported by the hub and the suppliers screen, and nothing else", () => {
    const importers = walk("src").filter(f => /unica\/UnicaCard(\.jsx)?["']/.test(readFileSync(join(ROOT, f), "utf8")));
    expect(new Set(importers)).toEqual(ALLOWED);
  });
});
