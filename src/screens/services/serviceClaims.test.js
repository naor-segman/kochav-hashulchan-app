import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";

/* The public service pages, checked against the product (audit 3.10).
 * Each assertion pins a sentence that was false, or internal, when found. */
const read = f => readFileSync(new URL(f, import.meta.url), "utf8");
// Copy only: the reasons for a fix are written in comments and quote the old text.
const copy = f => read(f)
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

describe("service pages say what the product does (audit 3.10)", () => {
  it("RSVP: no internal decision log on a public page (C5)", () => {
    // "ההחלטה על מודל הבוט נסגרה; זה מה שנבנה אחריה." was a note from the work
    // plan, printed on the marketing page under "coming soon".
    expect(read("./RsvpServiceScreen.jsx")).not.toMatch(/מודל הבוט|נבנה אחריה/);
  });

  it("seating: constraints are best effort and the misses are flagged (C6)", async () => {
    // The claim is measured, not argued: A must sit with four others at
    // tables of four — no arrangement can honour it, and the engine says so
    // by name. A page that promises "every constraint" is promising this away.
    const { autoAssign, computeViolations } = await import("../../logic/seating.js");
    const guests = [0, 1, 2, 3, 4, 5].map(i => ({ id: "g" + i, name: "אורח" + i, count: 1, side: "bride", group: "x", rsvp: "confirmed" }));
    const tables = [{ id: "t1", name: "שולחן 1", capacity: 4 }, { id: "t2", name: "שולחן 2", capacity: 4 }];
    const constraints = [1, 2, 3, 4].map(i => ({ id: "c" + i, type: "together", guestA: "g0", guestB: "g" + i }));
    const v = computeViolations(guests, tables, constraints, autoAssign(guests, tables, constraints));
    expect(v.some(x => x.type === "together" && /אורח0/.test(x.text))).toBe(true);

    const t = read("./SeatingServiceScreen.jsx");
    expect(t).not.toMatch(/כל האילוצים מכובדים|מכבדת כל/);
    expect(t).toMatch(/ככל שהאולם מאפשר — ומה שלא הסתדר מסומן לכם/);
    expect(t).toMatch(/ומסמנת לכם כל אילוץ שלא הסתדר/);
  });

  it("the same promise inside the app and in the help answers is best effort too (C6, 3.10)", () => {
    // "תוך כיבוד קבוצות, צדדים ואילוצים" sat on the seating screen itself and
    // in the help answer after the service page was fixed.
    for (const f of ["../SeatingScreen.jsx", "../HelpScreen.jsx"]) {
      const t = copy(f);
      expect(t, f).not.toMatch(/כיבוד קבוצות, צדדים ואילוצים/);
      expect(t, f).toMatch(/האילוצים[^"]{0,40}ככל שהאולם מאפשר/);
    }
  });

  it("gifts: pricing and the gifts page give one answer — card payment is in development (C10)", () => {
    // The pricing FAQ offered card clearing as "an arrangement we set up with
    // you" while /services/gifts said it is in development (WORKPLAN 90: no
    // clearing agreement, no provider). Both must say it is not available.
    const pricing = copy("../PricingScreen.jsx");
    const gifts = copy("./GiftsServiceScreen.jsx");
    expect(pricing).not.toMatch(/מסדרים איתכם|הסדר נפרד/);
    expect(pricing).toMatch(/בכרטיס אשראי מהטלפון נמצא בפיתוח ועוד לא זמין/);
    expect(gifts).toMatch(/תשלום בכרטיס אשראי בפיתוח/);
  });
});

describe("/services/rsvp says what /pricing says (owner, 5.10: ליישר לדף המחירים)", () => {
  it("no 'בפיתוח' on the features /pricing sells untagged, and the package names are pricing's", async () => {
    const { readFileSync } = await import("node:fs");
    const { PACKAGES } = await import("../../data/pricingCurve.js");
    const rsvp = readFileSync(new URL("./RsvpServiceScreen.jsx", import.meta.url), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    expect(rsvp).not.toMatch(/בפיתוח|לא זמינים היום/);
    expect(rsvp).toMatch(/PACKAGES\[0\]\.name/);
    expect(rsvp).toMatch(/PACKAGES\[1\]\.name/);
    expect(PACKAGES.map(p => p.key)).toEqual(["auto", "calls"]);
  });

  it("planning: the note matches whether the evening summary is offered (166 review)", async () => {
    // "אין התראות" stood on the page after 166 added a daily notification.
    const t = copy("./PlanningServiceScreen.jsx");
    expect(t).toMatch(/SUMMARY_OFFERED\s*\?\s*"[\s\S]*?סיכום אחד בערב[\s\S]*?רק כשיש משהו חדש/);
    expect(t).toMatch(/:\s*"אין התראות:/);
    expect(t).toMatch(/const SUMMARY_OFFERED = !!VAPID_PUBLIC_KEY;/);
  });
});

describe("what the public pages promise about answers and buying (104)", () => {
  it("answers 'arrive' — nothing says they all enter the guest list by themselves", async () => {
    // Only a personal link or a phone match updates the list, and only when
    // "אישורי הגעה" opens; an answer matched by name waits for a tap.
    const { SEO_PAGES } = await import("../../data/seo.js");
    const seo = SEO_PAGES.find(p => p.path === "/services/rsvp").description;
    for (const [name, t] of [["home", copy("../LandingScreen.jsx")], ["rsvp", copy("./RsvpServiceScreen.jsx")], ["seo", seo]]) {
      expect(t, name).not.toMatch(/(נכנסת|נכנסות) לרשימה (שלכם )?לבד|הרשימה מתעדכנת אצלכם/);
    }
    expect(copy("../LandingScreen.jsx").match(/(מגיעה|מגיעות) אליכם לבד/g)).toHaveLength(3);
    const rsvp = copy("./RsvpServiceScreen.jsx");
    expect(rsvp).toMatch(/מתעדכנת ברשימה כשנכנסים ל\\"אישורי הגעה\\"/);
    expect(rsvp).toMatch(/רק לפי שם, או שלא זוהתה, מחכה לכם שם ללחיצה/);
  });

  it("no package button says 'buy' while buying on the site is not open", async () => {
    const { PLANS } = await import("../../data/pricing.js");
    for (const p of PLANS) expect(p.cta, p.key).not.toMatch(/קונים|קנו|רכש|רוכש/);
    expect(copy("../SignupScreen.jsx")).toMatch(/רכישת החבילות עוד לא פתוחה/);
  });
});
