// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen, fireEvent, waitFor } from "../../test/dom.js";

vi.mock("../../utils/packageAdvisorClient.js", async (importOriginal) => ({
  ...(await importOriginal()),
  askAdvisor: vi.fn(),
}));
import { askAdvisor, MAX_TURNS, MAX_INPUT } from "../../utils/packageAdvisorClient.js";
vi.mock("../../utils/leadClient.js", () => ({ submitLead: vi.fn(async () => ({ ok: true })) }));
import { submitLead } from "../../utils/leadClient.js";
import HelpChoose from "./HelpChoose.jsx";

const waForm = () => document.querySelector("dialog form");
const input = () => screen.queryByRole("textbox", { name: "השאלה שלכם", hidden: true });
const typeAndSend = (text) => {
  fireEvent.change(input(), { target: { value: text } });
  fireEvent.submit(input().closest("form"));
};
const bubbles = () => [...document.querySelectorAll('[role="log"] li')].map(li => li.textContent);

beforeEach(() => { askAdvisor.mockReset(); submitLead.mockClear(); });

/* 181 (owner, 8.12): WhatsApp already brings the name and the number — the
 * form asks only the kind of event and its size, neither required. */
describe("help choosing a package (181)", () => {
  it("the WhatsApp form asks two optional things, and sends even when nothing is filled in", () => {
    render(<HelpChoose />);
    const wa = waForm();
    expect(wa.querySelectorAll("input, select").length).toBe(2);
    expect(wa.querySelector("[aria-required], [required]")).toBeNull();
    // Its button sits at the bottom of the window, tied to it by `form`.
    expect(document.querySelector(`button[type="submit"][form="${wa.id}"]`).textContent).toMatch(/וואטסאפ/);
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    fireEvent.submit(wa);
    expect(open).toHaveBeenCalledTimes(1);
    expect(decodeURIComponent(open.mock.calls[0][0])).toMatch(/^https:\/\/wa\.me\/\d+\?text=היי, אשמח לעזרה בבחירת חבילה\.$/);
    open.mockRestore();
  });

  it("explains what a record is, on a tap", () => {
    render(<HelpChoose />);
    const btn = screen.getByRole("button", { name: "מה זה רשומה?", hidden: true });
    const note = document.getElementById(btn.getAttribute("aria-controls"));
    expect(note.hidden).toBe(true);
    fireEvent.click(btn);
    expect(note.hidden).toBe(false);
  });
});

/* 181 part 2 (owner 13.12: "181 - תבנה") — the chat. */
describe("help choosing a package: the chat (181 part 2)", () => {
  it("sends the question with the form's fields, and shows the answer", async () => {
    askAdvisor.mockResolvedValue({ ok: true, answer: "לחתונה של 300 רשומות — רץ אוטומטי.", package: "auto", handoff: false });
    render(<HelpChoose />);
    fireEvent.change(document.querySelector("dialog select"), { target: { value: "חתונה" } });
    fireEvent.change(document.querySelector("dialog input[inputmode=numeric]"), { target: { value: "300" } });
    typeAndSend("  כמה זה עולה?  ");
    await waitFor(() => expect(bubbles().some(t => t.includes("רץ אוטומטי"))).toBe(true));
    const req = askAdvisor.mock.calls[0][1];
    expect(req.messages).toEqual([{ role: "user", text: "כמה זה עולה?" }]);
    expect(req.context).toEqual({ type: "חתונה", records: "300" });
    expect(req.session).toMatch(/^[A-Za-z0-9-]{8,64}$/);
  });

  it("when it cannot answer, says so and hands the question to WhatsApp — in the bubble and in the main button", async () => {
    askAdvisor.mockResolvedValue({ ok: false, capped: false });
    render(<HelpChoose />);
    typeAndSend("יש הנחה לזוגות צעירים?");
    await waitFor(() => expect(bubbles().some(t => t.includes("כרגע לא נוכל לענות כאן"))).toBe(true));
    const link = document.querySelector('[role="log"] a[href^="https://wa.me/"]');
    expect(decodeURIComponent(link.getAttribute("href"))).toContain("השאלה שלי: יש הנחה לזוגות צעירים?");
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    fireEvent.submit(waForm());
    expect(decodeURIComponent(open.mock.calls[0][0])).toContain("השאלה שלי: יש הנחה לזוגות צעירים?");
    open.mockRestore();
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

  it("is never labelled AI (owner's rule, WORKPLAN 164)", () => {
    render(<HelpChoose />);
    expect(document.querySelector("dialog").textContent).not.toMatch(/\bAI\b|בינה מלאכותית|בוט/);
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
    expect(anthropic).toMatch(/סוג האירוע ומספר הרשומות/);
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
    fireEvent.change(document.querySelector("dialog select"), { target: { value: "חתונה" } });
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
    expect(lead.context.type).toBe("חתונה");
    expect(lead.context.transcript).toContain("אתם: יש הנחה?");
    expect(lead.context.transcript).toContain("אנחנו: על הנחה נשמח לענות בוואטסאפ.");
    expect(askAdvisor.mock.calls.flatMap(c => c[1].messages.map(m => m.text)).join(" ")).not.toContain("050-1234567");
  });
});
