// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, cleanup } from "../test/dom.js";
import { normalizeEvent } from "../utils/eventHelpers.js";
import AnnouncementScreen from "./AnnouncementScreen.jsx";
import { COMPANY } from "../data/company.js";

/* 151 — the guest side of a ready-made invitation. Owner 12.12: when one is
 * uploaded, "לא מופיע כלום רק זה" — no names, date, RSVP, calendar or other
 * sections under it; asked the same day whether the small "נבנה עם Unica
 * Plan" line should come back, he answered "כן" — so it is the one thing
 * under a save-the-date. Under an INVITATION there is also the way to answer
 * (31.12, "כן"): the WhatsApp message with this link says "נשמח שתאשרו הגעה
 * כאן", and the page had nowhere to. Rendered through the host-preview path (localEvent),
 * which is the same component and the same branch the public link takes. */

const IMG = "https://x.supabase.co/storage/v1/object/public/event-site/c1/inv.webp";
const PDF = "https://x.supabase.co/storage/v1/object/public/event-site/c1/inv.pdf";

const realPdf = Object.getOwnPropertyDescriptor(Navigator.prototype, "pdfViewerEnabled");
const realMM = window.matchMedia;
afterEach(() => {
  if (realPdf) Object.defineProperty(Navigator.prototype, "pdfViewerEnabled", realPdf);
  else delete Navigator.prototype.pdfViewerEnabled;
  window.matchMedia = realMM;
});
function browser({ pdfViewer, fine }) {
  Object.defineProperty(Navigator.prototype, "pdfViewerEnabled", { configurable: true, get: () => pdfViewer });
  window.matchMedia = (q) => ({ matches: q === "(pointer: fine) and (min-width: 700px)" ? fine : false, media: q, addEventListener() {}, removeEventListener() {} });
}

function page(kind, ann, patch = {}) {
  const ev = normalizeEvent({
    id: "e1", name: "החתונה של דנה ויוסי", type: "חתונה", date: "2027-06-10", venue: "אולם הגן",
    brideName: "דנה", groomName: "יוסי",
    tokens: { invite: "tok-invite-1234", rsvp: "tok-rsvp-1234" },
    eventSite: { enabled: true },
    announcements: { [kind]: { enabled: true, showRsvp: true, showSite: true, showLocation: true, showCountdown: true, message: "נשמח לראותכם", ...ann } },
    ...patch,
  });
  return render(<MemoryRouter><AnnouncementScreen kind={kind} localEvent={ev} /></MemoryRouter>);
}

const rsvpLink = () => [...document.querySelectorAll("a")].find(a => a.textContent.includes("אישור הגעה")) ?? null;
const NOTHING_ELSE = ["אולם הגן", "נשמח לראותכם", "אישור הגעה", "הוסיפו ליומן", "לאתר האירוע", "ימים לאירוע"];

/* The credit: the same footer, link and class as under the designed page,
   AFTER the file (and outside <main>, as there). */
function expectCredit() {
  const footer = document.querySelector("footer");
  expect(footer, "the credit footer").not.toBeNull();
  const a = footer.querySelector("a");
  expect(a.textContent).toBe(`✦ נבנה עם ${COMPANY.name}`);
  expect(a.getAttribute("href")).toBe("/");
  expect(a.getAttribute("class")).toBe("brand");
  expect(footer.closest("main")).toBeNull();
  const main = document.querySelector("[data-ready-kind]");
  expect(main.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  return a;
}

describe("151 — a ready image: the image and nothing else", () => {
  it("shows the image, at its own proportions, with an accessible name", () => {
    page("invitation", { mode: "ready", ready: { kind: "image", src: IMG, width: 1080, height: 1920 } });
    const imgs = document.querySelectorAll("img");
    expect(imgs).toHaveLength(1);
    expect(imgs[0].getAttribute("src")).toBe(IMG);
    expect(imgs[0].getAttribute("width")).toBe("1080");
    expect(imgs[0].getAttribute("alt")).toBe("ההזמנה — דנה ויוסי");
    expect(document.querySelector("h1").textContent).toBe("ההזמנה — דנה ויוסי");
  });

  it("no name, date, venue, message, RSVP, calendar or site link — only the small credit under it", () => {
    page("saveTheDate", { mode: "ready", ready: { kind: "image", src: IMG } });
    const text = document.body.textContent;
    for (const t of NOTHING_ELSE) expect(text, t).not.toContain(t);
    const credit = expectCredit();
    expect([...document.querySelectorAll("a, button")]).toEqual([credit]);
    expect(text.trim()).toBe(`שמרו את התאריך — דנה ויוסי✦ נבנה עם ${COMPANY.name}`);
  });

  it("the designed page while the host has 'design here' chosen, even with a file kept", () => {
    page("invitation", { mode: "design", ready: { kind: "image", src: IMG } });
    expect(document.querySelector('[data-ready-kind]')).toBeNull();
    expect(document.body.textContent).toContain("אישור הגעה");
  });

  it("a `javascript:` address is never rendered — the designed page instead", () => {
    page("invitation", { mode: "ready", ready: { kind: "pdf", src: "javascript:alert(1)" } });
    expect(document.querySelector('[data-ready-kind]')).toBeNull();
    expect([...document.querySelectorAll("a")].some(a => /^javascript:/i.test(a.getAttribute("href")))).toBe(false);
  });
});

describe("31.12 — a ready invitation can be answered", () => {
  const image = { mode: "ready", ready: { kind: "image", src: IMG } };
  it("the button is under the file, leads to this event's RSVP form, and nothing else came with it", () => {
    page("invitation", image);
    const a = rsvpLink();
    expect(a.getAttribute("href")).toBe("/rsvp/tok-rsvp-1234");
    expect(document.querySelector("img").compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect([...document.querySelectorAll("a, button")]).toEqual([a, expectCredit()]);
    for (const t of NOTHING_ELSE.filter(t => t !== "אישור הגעה")) expect(document.body.textContent, t).not.toContain(t);
  });
  it("under a PDF too, after its own 'open' button", () => {
    browser({ pdfViewer: false, fine: false });
    page("invitation", { mode: "ready", ready: { kind: "pdf", src: PDF } });
    expect([...document.querySelectorAll("main a")].map(a => a.textContent.trim())).toEqual(["פתחו את ההזמנה", "אישור הגעה ←"]);
  });
  it("not on a save-the-date, not when the host switched it off, not after the event", () => {
    page("saveTheDate", image);
    expect(rsvpLink()).toBeNull();
    cleanup();
    page("invitation", { ...image, showRsvp: false });
    expect(rsvpLink()).toBeNull();
    cleanup();
    page("invitation", image, { date: "2020-06-10" });
    expect(document.querySelector("[data-ready-kind]")).not.toBeNull();
    expect(rsvpLink()).toBeNull();
  });
});

describe("151 — a ready PDF", () => {
  it("on a phone: the 'open' button only, in a new tab — no frame a phone cannot scroll", () => {
    browser({ pdfViewer: true, fine: false }); // iPhone Safari reports a viewer
    page("invitation", { mode: "ready", ready: { kind: "pdf", src: PDF } });
    const credit = expectCredit();
    const a = [...document.querySelectorAll("a")].filter(x => x !== credit && x !== rsvpLink());
    expect(a).toHaveLength(1);
    expect(a[0].textContent).toContain("פתחו את ההזמנה");
    expect(a[0].getAttribute("href")).toBe(PDF);
    expect(a[0].getAttribute("target")).toBe("_blank");
    expect(a[0].getAttribute("rel")).toContain("noopener");
    expect(document.querySelector("iframe")).toBeNull();
    for (const t of NOTHING_ELSE.filter(t => t !== "אישור הגעה")) expect(document.body.textContent, t).not.toContain(t);
  });

  it("on a desktop with a PDF viewer: drawn inline, and the button is still there", () => {
    browser({ pdfViewer: true, fine: true });
    page("invitation", { mode: "ready", ready: { kind: "pdf", src: PDF } });
    expect(document.querySelector("iframe")?.getAttribute("src")).toBe(PDF);
    expect(document.body.textContent).toContain("פתחו את ההזמנה");
  });

  it("a desktop browser with no PDF viewer: the button only", () => {
    browser({ pdfViewer: false, fine: true });
    page("invitation", { mode: "ready", ready: { kind: "pdf", src: PDF } });
    expect(document.querySelector("iframe")).toBeNull();
    expect(document.body.textContent).toContain("פתחו את ההזמנה");
  });
});
