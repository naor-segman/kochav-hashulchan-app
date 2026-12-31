import { describe, it, expect } from "vitest";
import {
  validateAdvisorRequest, readContext, priceFor, visitorLine, advisorSystemPrompt,
  normalizeAdvisorAnswer, sizesInConversation, advisorSystemBlocks, advisorRules, MAX_TURNS, MAX_INPUT, MAX_ANSWER,
} from "../functions/_shared/packageAdvisor.js";
import { BOT_NAME } from "../functions/_shared/botPersona.js";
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
    expect(visitorLine({})).toMatch(/ask roughly how many guests \(אורחים\)/);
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
  it("has a name, says it is a bot, and never claims to be a person (owner, 31.12)", () => {
    expect(p).toContain(`You are "${BOT_NAME}", its assistant — a bot —`);
    expect(p).toMatch(/say plainly and warmly that you are a bot/);
    expect(p).toMatch(/Never claim to be a person and never dodge it/);
  });
  it("does not greet again — the window already did", () => {
    expect(p).toMatch(/do not greet or introduce yourself again/);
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

/* Live test 14.12 (30 conversations against the deployed function): a size
 * the visitor TYPED in the chat — not in the form — was priced by the model
 * reading FACTS.prices itself, and it rounded DOWN: "180 איש" got the
 * 150-step prices (₪169/₪349, right: ₪219/₪459) and "250" got the 300-step
 * (₪299/₪659, right: ₪259/₪559). Now every number the visitor wrote is priced
 * HERE, like the form's. */
describe("package-help chat: sizes written in the chat are priced in code (181, live test 14.12)", () => {
  it("reads the numbers the visitor wrote — newest first, not money, not a phone", () => {
    const m = [turn("חתונה של 180 איש"), turn("…", "assistant"), turn("ראיתי ב-300 שקל ובעוד אתר ב-₪400, אולי 250? 050-1234567 · 90% · 1,200")];
    expect(sizesInConversation(m)).toEqual([250, 1200, 180]);
    expect(sizesInConversation([turn("שלום")])).toEqual([]);
    expect(sizesInConversation([turn("כמה זה עולה?", "assistant")])).toEqual([]);
  });

  it("puts the computed prices of those sizes — step rounded UP — into the prompt", () => {
    const p = advisorSystemPrompt({}, ADVISOR_FACTS, [turn("יהיו בערך 180 איש, כמה זה יעלה?")]);
    expect(p).toContain(`"180" → the 200-record step: "רץ אוטומטי" ₪${curvePrice("auto", 200)}, "הכל עלינו — כולל שיחות" ₪${curvePrice("calls", 200).toLocaleString("en-US")}`);
    expect(p).not.toContain(`₪${curvePrice("auto", 150)},`);
    const q = visitorLine({}, ADVISOR_FACTS, [turn("1200 רשומות")]);
    expect(q).toMatch(/"1200" → above 1000: by quote/);
  });

  it("tells the model to quote only those lines, never to look a price up itself", () => {
    const p = advisorSystemPrompt({});
    expect(p).toMatch(/Quote a price ONLY from VISITOR/);
    expect(p).toMatch(/never look one up in FACTS\.prices/);
    expect(visitorLine({}, ADVISOR_FACTS, [turn("חתונה של 180 איש")])).toMatch(/counted PEOPLE .* at most/);
  });
});

/* Live test 14.12 — what the deployed bot said, and the rule that answers it. */
describe("package-help chat: the rules the live test showed missing (181, 14.12)", () => {
  const p = advisorSystemPrompt({});
  it("a feature still being built is answered 'עוד לא', never 'כן, אבל…'", () => {
    // "יש לכם וואצאפ אוטומתי?" → "כן, אבל כרגע זה עוד בבנייה"
    expect(p).toMatch(/start with "עוד לא" — never "כן"/);
  });
  it("the automatic WhatsApp belongs to auto — never 'only with calls'", () => {
    // "אם תרצו שההודעות יישלחו בוואטסאפ בשבילכם, הבחירה תהיה הכל עלינו"
    expect(p).toMatch(/automatic WhatsApp .* is part of "רץ אוטומטי" .* never say it comes only with "הכל עלינו/);
    expect(p).toMatch(/want WhatsApp sent for them → auto/);
  });
  it("paying only the difference on an upgrade is not built either", () => {
    // "שדרוג בתשלום ההפרש הוא כבר כלול בחבילה"
    expect(p).toMatch(/upgrading and paying only the difference .* is ⏳/);
  });
  it("answers in Hebrew even to another language, and speaks as the bot — in the feminine", () => {
    // Arabic in → Arabic out; "אין לי מידע", "אשמח", "לא אוכל"
    expect(p).toMatch(/even when the visitor writes in another language/);
    expect(p).toMatch(/for yourself write אני with feminine forms .*for the service and the team write אנחנו/);
    expect(p).toMatch(/never יכול, שמח, ממליץ/);
  });
  it("off-topic is declined, not sent to WhatsApp", () => {
    // "על המלצות לאולמות נשמח לענות לכם בוואטסאפ"
    expect(p).toMatch(/do not offer WhatsApp for it either/);
  });
  it("an answer that sends the visitor to WhatsApp sets handoff — and a full answer gets no WhatsApp tail", () => {
    expect(p).toMatch(/Whenever the answer tells the visitor to write on WhatsApp, handoff is true/);
    expect(p).toMatch(/Do not end an answer that fully answered with a WhatsApp line/);
  });
});

describe("package-help chat: an answer that sends the visitor to WhatsApp shows the link (181, 14.12)", () => {
  // 14 of 107 live answers ended "כתבו לנו בוואטסאפ" with handoff false — no link.
  it("turns handoff on when the answer invites them to WhatsApp", () => {
    for (const a of [
      "הרכישה באתר עוד לא פתוחה. לשאלות על רכישה או תשלום כתבו לנו בוואטסאפ.",
      "בשמחה! ואם תרצו בהמשך להשוות אפשרויות, נשמח לעזור בוואטסאפ.",
      "ולשאלה על תשלום כותבים לנו בוואטסאפ.",
      "לשאלות נוספות אפשר לכתוב לנו בוואטסאפ.",
    ]) expect(normalizeAdvisorAnswer({ answer: a, package: "none", handoff: false }).handoff).toBe(true);
  });
  it("leaves it off when WhatsApp is only the feature being described", () => {
    for (const a of [
      "בחינם שולחים את ההזמנות מהוואטסאפ שלכם, בלי הגבלה.",
      "שליחה אוטומטית בוואטסאפ עוד בבנייה ולא זמינה היום.",
      "האורחים מאשרים הגעה בקישור אחד בוואטסאפ, בלי הרשמה.",
    ]) expect(normalizeAdvisorAnswer({ answer: a, package: "free", handoff: false }).handoff).toBe(false);
  });
});

/* Prompt caching (181, 14.12): the rules + facts are ~7k tokens and the same
 * for every visitor; only the VISITOR part differs. The cache is a prefix
 * match on exact bytes, so ONE byte of a visitor in the cached block and
 * every turn pays full price again — silently, no error. */
describe("package-help chat: the cached system block is the same for every visitor (181)", () => {
  const a = advisorSystemBlocks({ type: "חתונה", records: "320" }, ADVISOR_FACTS, [turn("יהיו בערך 180 איש VISITOR-A")]);
  const b = advisorSystemBlocks({ type: "ברית", records: "" }, ADVISOR_FACTS, [turn("כמה? 777"), turn("…", "assistant"), turn("ו-1200?")]);
  it("two different visitors → a byte-identical first block, marked for caching", () => {
    expect(a[0]).toEqual(b[0]);
    expect(a[0].cache_control).toEqual({ type: "ephemeral" });
    expect(a[0].text).toContain(JSON.stringify(ADVISOR_FACTS));
    expect(a[0].text).toMatch(/State ONLY what is in FACTS/);
  });
  it("everything about the visitor is in the second block, after the breakpoint", () => {
    for (const s of ["VISITOR (", "Event type: חתונה", "350-record step", "\"180\" →"]) {
      expect(a[0].text).not.toContain(s);
      expect(a[1].text).toContain(s);
    }
    expect(a[0].text).not.toContain("VISITOR-A"); // the visitor's words never reach the system prompt at all
    expect(a[1].cache_control).toBeUndefined();
    expect(a[1].text).not.toEqual(b[1].text);
  });
  it("the whole prompt reads as before: the two blocks in order", () => {
    expect(advisorSystemPrompt({ type: "חתונה", records: "320" }, ADVISOR_FACTS, [turn("x")]))
      .toBe(advisorSystemBlocks({ type: "חתונה", records: "320" }, ADVISOR_FACTS, [turn("x")]).map(x => x.text).join("\n\n"));
  });
});

/* Re-test of v2, 15.12 — three things it still did. */
describe("package-help chat: the re-test of v2 (181, 15.12)", () => {
  const p = advisorSystemPrompt({});
  it("'is this AI / a bot / a person?' gets a warm, plain answer — not a dodge (164; a bot since 31.12)", () => {
    // v2 said "אנחנו לא נכנסים לשאלה איזה סוג של מערכת זו" and "לא יכולים להגיד בדיוק איך לקרוא לה".
    expect(p).toContain(`אני ${BOT_NAME}, בוט — העוזרת של Unica Plan. התשובות שלי אוטומטיות, מתוך המחירים והחבילות שלנו. בוואטסאפ עונה לכם אדם.`);
    expect(p).not.toMatch(/Never say you are AI|do not answer yes or no/);
  });

  it("the 'may be fewer records' line only when the visitor counted PEOPLE", () => {
    // v2 added it to "470 רשומות" and to the form's 320 and 1000 records.
    const people = (t, ctx = {}) => /counted PEOPLE/.test(visitorLine(ctx, ADVISOR_FACTS, [turn(t)]));
    for (const t of ["חתונה של 180 איש", "ואם נגיע ל-400 אורחים?", "250 אנשים", "כ-90 נפשות", "120 מוזמנים בערך", "عرس 300 شخص", "свадьба на 200 человек", "a wedding for 150 guests"]) {
      expect(people(t)).toBe(true);
    }
    for (const t of ["470 רשומות כמה עולה", "בדיוק 1000 רשומות", "יש לנו 150 משפחות", "האורחים צריכים לשלם?", "כמה?"]) {
      expect(people(t)).toBe(false);
    }
    expect(people("כמה?", { type: "חתונה", records: "320" })).toBe(false);
    expect(advisorRules()).not.toMatch(/counted PEOPLE/);
  });

  it("a complete answer ends without a WhatsApp line", () => {
    // v2: 9 of 59 complete answers still ended "לפרטים נוספים נשמח לענות בוואטסאפ".
    expect(p).toMatch(/Mention WhatsApp ONLY when this answer leaves something open/);
    expect(p).toMatch(/never as a closing line \("לפרטים נוספים…", "לשאלות נוספות…"\)/);
  });
});
