// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen, fireEvent, waitFor } from "../../test/dom.js";

vi.mock("../../utils/packageAdvisorClient.js", async (importOriginal) => ({
  ...(await importOriginal()),
  askAdvisor: vi.fn(),
}));
import { askAdvisor, BOT_NAME, MAX_TURNS, MAX_INPUT } from "../../utils/packageAdvisorClient.js";
vi.mock("../../utils/leadClient.js", () => ({ submitLead: vi.fn(async () => ({ ok: true })) }));
import { submitLead } from "../../utils/leadClient.js";
import HelpChoose from "./HelpChoose.jsx";
import { COMPANY } from "../../data/company.js";

const personLink = () => decodeURIComponent([...document.querySelectorAll("dialog a")].find(a => /להמשיך איתנו בוואטסאפ/.test(a.textContent)).getAttribute("href"));
const input = () => screen.queryByRole("textbox", { name: "ההודעה שלכם", hidden: true });
const typeAndSend = (text) => {
  fireEvent.change(input(), { target: { value: text } });
  fireEvent.submit(input().closest("form"));
};
const bubbles = () => [...document.querySelectorAll('[role="log"] li')].map(li => li.textContent);

beforeEach(() => { askAdvisor.mockReset(); submitLead.mockClear(); });

/* Owner, 31.12: "להציף גם שם" — the character floats on the home and pricing
 * pages too, and opens the band's window: one conversation, two ways in. */
describe("the character floats over the page (196)", () => {
  const face = () => screen.getByRole("button", { name: `דברו איתי — שיחה עם ${BOT_NAME}` });
  it("is drawn, and its visible word is in its name", () => {
    render(<HelpChoose />);
    expect(face().querySelector("img[data-bot-face]")).not.toBeNull();
    expect(face().getAttribute("aria-label")).toContain(face().textContent);
  });
  it("opens the same window as the band, with what was already said", async () => {
    askAdvisor.mockResolvedValue({ ok: true, answer: "שלוש חבילות.", package: "none", handoff: false });
    render(<HelpChoose />);
    const dialog = document.querySelector("dialog");
    expect(document.querySelectorAll("dialog").length).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: `לשיחה עם ${BOT_NAME} ←` }));
    typeAndSend("חתונה, 300");
    await waitFor(() => expect(bubbles().some(t => t.includes("שלוש חבילות"))).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "סגירה" }));
    expect(dialog.hasAttribute("open")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /דברו איתי/, hidden: true }));
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(bubbles().some(t => t.includes("שלוש חבילות"))).toBe(true);
  });
});

/* Owner, 31.12, as a first-time visitor: "זה נראה כרגע כאילו צריך למלא טופס" —
 * so the window is a chat with a bot that says its name, and nothing to fill in. */
describe("the window is a chat with a bot, not a form (181, 31.12)", () => {
  it("opens with the bot's name, that it is a bot, and a request to hear about the event", () => {
    render(<HelpChoose />);
    const [hi, ask] = bubbles();
    expect(hi).toContain(`היי, כאן ${BOT_NAME}`);
    expect(ask).toMatch(/ספרו לי קצת על האירוע/);
    expect(document.querySelector("dialog h2").textContent).toBe(BOT_NAME);
    expect(document.querySelector("dialog h2 + p").textContent).toBe(`העוזרת האישית של ${COMPANY.name}`);
    expect(document.querySelector("dialog").textContent).toContain(`${BOT_NAME} היא עוזרת דיגיטלית`);
  });
  it("one line to write in: no other field, and no second send button", () => {
    render(<HelpChoose />);
    expect(document.querySelectorAll("dialog input, dialog select, dialog textarea").length).toBe(1);
    expect(document.querySelectorAll('dialog button[type="submit"]').length).toBe(1);
  });
  it("a person is one link away, before anything is asked", () => {
    render(<HelpChoose />);
    expect(personLink()).toMatch(/^https:\/\/wa\.me\/\d+\?text=היי, אשמח לעזרה בבחירת חבילה\.$/);
  });
  it("a ready question goes out as the visitor's message, and the ready ones leave", async () => {
    askAdvisor.mockResolvedValue({ ok: true, answer: "שלוש חבילות.", package: "none", handoff: false });
    render(<HelpChoose />);
    fireEvent.click(screen.getByRole("button", { name: "מה ההבדל בין החבילות?", hidden: true }));
    await waitFor(() => expect(bubbles().some(t => t.includes("שלוש חבילות"))).toBe(true));
    expect(askAdvisor.mock.calls[0][1].messages).toEqual([{ role: "user", text: "מה ההבדל בין החבילות?" }]);
    expect(screen.queryByRole("button", { name: "כמה זה עולה?", hidden: true })).toBeNull();
  });
  it("the greeting never goes to the server — it is the page's, not a turn", async () => {
    askAdvisor.mockResolvedValue({ ok: true, answer: "כן", package: "none", handoff: false });
    render(<HelpChoose />);
    typeAndSend("חתונה, 300");
    await waitFor(() => expect(askAdvisor).toHaveBeenCalled());
    expect(JSON.stringify(askAdvisor.mock.calls[0][1])).not.toContain(BOT_NAME);
  });
});

/* 181 part 2 (owner 13.12: "181 - תבנה") — the chat. */
describe("help choosing a package: the chat (181 part 2)", () => {
  it("sends the question, and shows the answer", async () => {
    askAdvisor.mockResolvedValue({ ok: true, answer: "לחתונה של 300 רשומות — רץ אוטומטי.", package: "auto", handoff: false });
    render(<HelpChoose />);
    typeAndSend("  כמה זה עולה?  ");
    await waitFor(() => expect(bubbles().some(t => t.includes("רץ אוטומטי"))).toBe(true));
    const req = askAdvisor.mock.calls[0][1];
    expect(req.messages).toEqual([{ role: "user", text: "כמה זה עולה?" }]);
    expect(req.context).toEqual({});
    expect(req.session).toMatch(/^[A-Za-z0-9-]{8,64}$/);
  });

  it("when it cannot answer, says so and hands the question to WhatsApp — in the bubble and in the link below", async () => {
    askAdvisor.mockResolvedValue({ ok: false, capped: false });
    render(<HelpChoose />);
    typeAndSend("יש הנחה לזוגות צעירים?");
    await waitFor(() => expect(bubbles().some(t => t.includes("כרגע אין לי אפשרות לענות כאן"))).toBe(true));
    const link = document.querySelector('[role="log"] a[href^="https://wa.me/"]');
    expect(decodeURIComponent(link.getAttribute("href"))).toContain("השאלה שלי: יש הנחה לזוגות צעירים?");
    expect(personLink()).toContain("השאלה שלי: יש הנחה לזוגות צעירים?");
    expect(input()).not.toBeNull();   // a failure is not the end of the chat
  });

  it("a question that got no answer is not sent again as history — the server sees turns that alternate", async () => {
    askAdvisor.mockResolvedValueOnce({ ok: false, capped: false })
      .mockResolvedValueOnce({ ok: true, answer: "תשובה", package: "none", handoff: false });
    render(<HelpChoose />);
    typeAndSend("שאלה ראשונה");
    await waitFor(() => expect(askAdvisor).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(input().disabled).toBe(false));
    typeAndSend("שאלה שנייה");
    await waitFor(() => expect(askAdvisor).toHaveBeenCalledTimes(2));
    expect(askAdvisor.mock.calls[1][1].messages).toEqual([{ role: "user", text: "שאלה שנייה" }]);
  });

  it(`stops after ${MAX_TURNS} questions, and when the server says the ceiling is reached`, async () => {
    askAdvisor.mockResolvedValue({ ok: true, answer: "כן", package: "none", handoff: false });
    render(<HelpChoose />);
    for (let i = 0; i < MAX_TURNS; i++) {
      await waitFor(() => expect(input()).not.toBeNull());
      typeAndSend(`שאלה ${i + 1}`);
      await waitFor(() => expect(askAdvisor).toHaveBeenCalledTimes(i + 1));
    }
    await waitFor(() => expect(input()).toBeNull());
    expect(askAdvisor.mock.calls[MAX_TURNS - 1][1].messages.length).toBe(MAX_TURNS * 2 - 1);
  });

  it("past the server's ceiling the input goes, and WhatsApp stays", async () => {
    askAdvisor.mockResolvedValue({ ok: false, capped: true });
    render(<HelpChoose />);
    typeAndSend("עוד שאלה");
    await waitFor(() => expect(input()).toBeNull());
    expect(document.body.textContent).toMatch(/לשאלות נוספות כתבו לנו בוואטסאפ/);
  });

  it("an answer that asks for a person carries the WhatsApp link", async () => {
    askAdvisor.mockResolvedValue({ ok: true, answer: "את זה נשמח לענות בוואטסאפ.", package: "none", handoff: true });
    render(<HelpChoose />);
    typeAndSend("מתי זה מוכן?");
    await waitFor(() => expect(document.querySelector('[role="log"] a[href^="https://wa.me/"]')).not.toBeNull());
  });

  it("says bot, and the word AI is not written (164; 'bot' — owner, 31.12)", () => {
    render(<HelpChoose />);
    expect(document.querySelector("dialog").textContent).not.toMatch(/\bAI\b|בינה מלאכותית/);
    expect(document.querySelector("dialog").textContent).toMatch(/היא עוזרת דיגיטלית/);
  });
});

/* Review of night2/bot, 14.12: the chat sends visitors' questions to Anthropic,
 * and the privacy policy's list of what Anthropic receives (section 6) named
 * only the sketch and the spreadsheet rows. */
describe("the privacy policy says what the chat sends, and what it keeps (181)", () => {
  const privacy = readFileSync(join(process.cwd(), "src/screens/PrivacyScreen.jsx"), "utf8");
  const anthropic = privacy.split("\n").find(l => l.includes("<strong>Anthropic</strong>")) ?? "";
  it("section 6: Anthropic receives the questions in this window, each up to the server's limit", () => {
    expect(anthropic).toContain("צריכים עזרה בבחירת החבילה?");
    expect(anthropic).toContain(`עד ${MAX_INPUT} תווים`);
    expect(anthropic).not.toMatch(/סוג האירוע ומספר הרשומות/);   // the window has no fields since 31.12
  });
  it("section 8: the text is not kept; only a hashed address and conversation id, for about a day", () => {
    expect(privacy).toMatch(/<strong>שאלות בחלון העזרה בבחירת חבילה<\/strong> — מה שנכתב בחלון לא נשמר אצלנו/);
    expect(privacy).toMatch(/ערך מגובב \(hash\) של כתובת הרשת ומזהה אקראי של השיחה/);
  });
});

/* 195 (owner's decision 17, 30.12) — once the chat hands over, it offers a
 * call back: a phone and a consent box, outside the chat. Only with the box
 * ticked; the phone never goes to the model. */
describe("help choosing a package: the call back (195, 17)", () => {
  const callbackButton = () => screen.queryByRole("button", { name: "רוצים שנחזור אליכם בטלפון?", hidden: true });
  it("not offered before a hand-off", async () => {
    askAdvisor.mockResolvedValue({ ok: true, answer: "רץ אוטומטי.", package: "auto", handoff: false });
    render(<HelpChoose />);
    typeAndSend("מה ההבדל?");
    await waitFor(() => expect(bubbles().some(t => t.includes("רץ אוטומטי"))).toBe(true));
    expect(callbackButton()).toBeNull();
  });
  it("after a hand-off: phone + consent → a bot lead with the chat; never without the box", async () => {
    askAdvisor.mockResolvedValue({ ok: true, answer: "על הנחה נשמח לענות בוואטסאפ.", package: "none", handoff: true });
    render(<HelpChoose />);
    typeAndSend("יש הנחה?");
    await waitFor(() => expect(callbackButton()).not.toBeNull());
    fireEvent.click(callbackButton());
    const form = screen.getByTestId("callback-form");
    const send = form.querySelector('button[type="submit"]');
    fireEvent.change(form.querySelector('input[type="tel"]'), { target: { value: "050-1234567" } });
    expect(send.disabled).toBe(true);
    fireEvent.submit(form);
    expect(submitLead).not.toHaveBeenCalled();
    fireEvent.click(form.querySelector('input[type="checkbox"]'));
    expect(send.disabled).toBe(false);
    fireEvent.submit(form);
    await waitFor(() => expect(screen.getByRole("status", { hidden: true }).textContent).toContain("נחזור אליכם"));
    const lead = submitLead.mock.calls[0][0];
    expect(lead).toMatchObject({ source: "bot", contact: "050-1234567", consent: true, message: "יש הנחה?" });
    expect(lead.context.transcript).toContain("אתם: יש הנחה?");
    expect(lead.context.transcript).toContain(`${BOT_NAME}: על הנחה נשמח לענות בוואטסאפ.`);
    expect(askAdvisor.mock.calls.flatMap(c => c[1].messages.map(m => m.text)).join(" ")).not.toContain("050-1234567");
  });
});
