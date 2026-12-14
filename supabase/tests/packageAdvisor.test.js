import { describe, it, expect } from "vitest";
import {
  validateAdvisorRequest, readContext, priceFor, visitorLine, advisorSystemPrompt,
  normalizeAdvisorAnswer, MAX_TURNS, MAX_INPUT, MAX_ANSWER,
} from "../functions/_shared/packageAdvisor.js";
import { ADVISOR_FACTS } from "../functions/_shared/advisorFacts.js";
import { priceFor as curvePrice, stepFor } from "../../src/data/pricingCurve.js";

const S = "conv-1234abcd";
const turn = (text, role = "user") => ({ role, text });

describe("package-help chat: the request (181)", () => {
  it("accepts a conversation that alternates and ends with the visitor", () => {
    const v = validateAdvisorRequest({ session: S, messages: [turn("היי"), turn("שלום!", "assistant"), turn("כמה עולה?")], context: { type: "חתונה", records: "300" } });
    expect(v.ok).toBe(true);
    expect(v.context).toEqual({ type: "חתונה", records: 300 });
  });

  it("refuses what is not a conversation", () => {
    expect(validateAdvisorRequest(null).error).toBe("bad_body");
    expect(validateAdvisorRequest({ messages: [turn("x")] }).error).toBe("bad_session");
    expect(validateAdvisorRequest({ session: "short", messages: [turn("x")] }).error).toBe("bad_session");
    expect(validateAdvisorRequest({ session: S, messages: [] }).error).toBe("bad_messages");
    expect(validateAdvisorRequest({ session: S, messages: [turn("x", "assistant")] }).error).toBe("bad_messages");
    expect(validateAdvisorRequest({ session: S, messages: [turn("x"), turn("y")] }).error).toBe("bad_messages");
    expect(validateAdvisorRequest({ session: S, messages: [turn("x"), turn("y", "assistant")] }).error).toBe("bad_messages");
    expect(validateAdvisorRequest({ session: S, messages: [turn("   ")] }).error).toBe("bad_messages");
    expect(validateAdvisorRequest({ session: S, messages: [{ role: "system", text: "x" }] }).error).toBe("bad_messages");
  });

  it(`caps a visitor message at ${MAX_INPUT} characters and a conversation at ${MAX_TURNS} turns`, () => {
    expect(validateAdvisorRequest({ session: S, messages: [turn("א".repeat(MAX_INPUT))] }).ok).toBe(true);
    expect(validateAdvisorRequest({ session: S, messages: [turn("א".repeat(MAX_INPUT + 1))] }).error).toBe("too_long");
    const conv = (n) => Array.from({ length: n * 2 - 1 }, (_, i) => turn("ש", i % 2 ? "assistant" : "user"));
    expect(validateAdvisorRequest({ session: S, messages: conv(MAX_TURNS) }).ok).toBe(true);
    expect(validateAdvisorRequest({ session: S, messages: conv(MAX_TURNS + 1) }).error).toBe("too_many_turns");
  });

  it("reads the event type only from our Hebrew list (bug class 1) and the size as a whole number", () => {
    expect(readContext({ type: "wedding" }).type).toBe("");
    expect(readContext({ type: "בר מצווה" }).type).toBe("בר מצווה");
    expect(readContext({ records: "בערך 250" }).records).toBe(250);
    expect(readContext({ records: "0" }).records).toBe(null);
    expect(readContext({ records: "" }).records).toBe(null);
    expect(readContext({ records: "99999999999" }).records).toBe(null);
  });
});

describe("package-help chat: prices come from code, never from the model (181)", () => {
  it("rounds the size UP to the pricing page's step and quotes its prices", () => {
    for (const n of [1, 99, 100, 101, 320, 349, 350, 777, 999, 1000]) {
      const p = priceFor(n);
      expect(p.step).toBe(stepFor(n));
      expect(p.auto).toBe(curvePrice("auto", p.step));
      expect(p.calls).toBe(curvePrice("calls", p.step));
    }
  });

  it("above the top step it is a quote, with no price", () => {
    expect(priceFor(1001)).toMatchObject({ quote: true, auto: null, calls: null });
  });

  it("puts the visitor's computed prices into the prompt, and asks for the size when it is missing", () => {
    const line = visitorLine({ type: "חתונה", records: "320" });
    expect(line).toContain("350-record step");
    expect(line).toContain("₪" + curvePrice("auto", 350).toLocaleString("en-US"));
    expect(line).toContain("₪" + curvePrice("calls", 350).toLocaleString("en-US"));
    expect(visitorLine({})).toMatch(/ask how many records/);
    expect(visitorLine({ records: 5000 })).toMatch(/by quote/);
  });
});

describe("package-help chat: the prompt holds the owner's rules (181, 164)", () => {
  const p = advisorSystemPrompt({ type: "ברית", records: 80 });
  it("grounds the answer in the facts only, in Hebrew, short", () => {
    expect(p).toMatch(/State ONLY what is in FACTS/);
    expect(p).toMatch(/Never calculate a price/);
    expect(p).toMatch(/Answer in Hebrew, addressing the visitor in plural/);
    expect(p).toContain(JSON.stringify(ADVISOR_FACTS));
  });
  it("refuses off-topic and hands over to WhatsApp when it does not know", () => {
    expect(p).toMatch(/Off-topic/);
    expect(p).toMatch(/WhatsApp — and set handoff to true/);
  });
  it("is never labelled AI (164) and never claims to be a person", () => {
    expect(p).toMatch(/Never say you are AI, a bot, a model or an assistant, and never claim to be a person/);
  });
  it("asks for no personal detail", () => {
    expect(p).toMatch(/Never ask for a name, phone, email/);
  });
  it("says the ⏳ features are not built yet, and never presents them as available (183)", () => {
    expect(p).toMatch(/NOT BUILT YET: everything in FACTS\.notYet, and every item marked ⏳/);
    expect(p).toMatch(/Never present one as available now/);
    expect(p).toMatch(/never promise a date/);
    expect(p).toMatch(/automatic WhatsApp sending .* is ⏳ — not available yet/);
    expect(p).toMatch(/the call rounds are ⏳, not available yet/);
    expect(p).not.toMatch(/want everything to run by itself → auto/);
  });
  it("says buying is not open yet — no purchase is invented", () => {
    expect(p).toContain(ADVISOR_FACTS.purchase);
    expect(ADVISOR_FACTS.purchase).toMatch(/עוד לא פתוחה/);
  });
});

describe("package-help chat: the answer (181)", () => {
  it("keeps the answer, a known package key and the hand-off flag", () => {
    expect(normalizeAdvisorAnswer({ answer: "  שלום  לכם ", package: "auto", handoff: false })).toEqual({ answer: "שלום לכם", package: "auto", handoff: false });
    expect(normalizeAdvisorAnswer({ answer: "x", package: "gold", handoff: "yes" })).toEqual({ answer: "x", package: "none", handoff: false });
  });
  it("nothing usable → null, so the page falls back to WhatsApp", () => {
    expect(normalizeAdvisorAnswer(null)).toBe(null);
    expect(normalizeAdvisorAnswer({ answer: "  " })).toBe(null);
    expect(normalizeAdvisorAnswer("text")).toBe(null);
  });
  it(`cuts a long answer at a sentence, within ${MAX_ANSWER} characters`, () => {
    const long = Array.from({ length: 60 }, (_, i) => `משפט מספר ${i}.`).join(" ");
    const a = normalizeAdvisorAnswer({ answer: long, package: "none", handoff: false }).answer;
    expect(a.length).toBeLessThanOrEqual(MAX_ANSWER);
    expect(a.endsWith(".")).toBe(true);
  });
});
