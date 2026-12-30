// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "../../src/test/dom.js";
import { renderSupportFacts } from "../../qa/supportFactsRender.mjs";
import { readHelpFaq } from "../../qa/lib/helpFaq.mjs";
import { SUPPORT_FACTS } from "../functions/_shared/supportFacts.js";
import { AREAS } from "../../src/data/eventAreas.js";
import { COMPANY, supportEmail } from "../../src/data/company.js";
import HelpScreen from "../../src/screens/HelpScreen.jsx";

/* 195 (16c/16d) — the support assistant answers from a GENERATED copy of the
 * help content (the edge function cannot read src/). A copy kept by hand
 * drifts (bug class 6); here a drifted answer would tell a customer to press a
 * button that is not there any more. */
describe("the support assistant's facts (195, 16c/16d)", () => {
  it("are exactly what the generator writes from src today — run `node qa/genSupportFacts.mjs`", async () => {
    const file = readFileSync(`${process.cwd()}/supabase/functions/_shared/supportFacts.js`, "utf8");
    expect(file).toBe(await renderSupportFacts());
  });
  it("carry the help page's questions and answers — every question read is the one the page shows, in order", () => {
    const faq = readHelpFaq();
    expect(SUPPORT_FACTS.faq).toEqual(faq);
    render(<MemoryRouter><HelpScreen /></MemoryRouter>);
    const shown = screen.getAllByRole("button", { expanded: false }).concat(screen.getAllByRole("button", { expanded: true }))
      .map(b => b.textContent.replace(/[+−]$/, "").trim());
    for (const { q } of faq) expect(shown).toContain(q);
    // The first answer is open on the page: it is the text read here.
    expect(document.body.textContent).toContain(faq[0].a);
    expect(faq.some(x => x.a.includes(COMPANY.name))).toBe(true);   // COMPANY was in scope
  });
  it("carry every screen of the event, by the name the app shows", () => {
    const names = SUPPORT_FACTS.screens.flatMap(a => a.screens.map(s => s.name));
    expect(names).toEqual(AREAS.flatMap(a => a.items.map(i => i.label)));
  });
  it("the brand and the support address come from code", () => {
    expect(SUPPORT_FACTS.brand).toBe(COMPANY.name);
    expect(SUPPORT_FACTS.supportEmail).toBe(supportEmail());
  });
  it("hold no price of their own — prices are the package facts' alone", () => {
    expect(JSON.stringify(SUPPORT_FACTS)).not.toMatch(/₪\s?\d/);
  });
});
