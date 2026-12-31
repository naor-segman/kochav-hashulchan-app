// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useState } from "react";
import { writeAssistantHistory } from "../../utils/assistantHistory.js";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, waitFor, act } from "../../test/dom.js";

/* The conversation with the bot in the app (195, 16c/16d): asks the support-bot function with the whole
 * conversation and the screen; an answer that cannot help offers "להעביר
 * לצוות", which sends the conversation as a problem report with the event. */
const invoke = vi.fn();
const rpc = vi.fn();
vi.mock("../../lib/supabase.js", () => ({ supabase: { functions: { invoke: (...a) => invoke(...a) }, rpc: (...a) => rpc(...a) }, isSupabaseConfigured: true }));
const SupportBotPanel = (await import("./SupportBotPanel.jsx")).default;

const SUPPORT = { eventId: "11111111-1111-4111-8111-111111111111", eventName: "החתונה של דנה", from: "/events/e1/seating" };
const show = (onClose = vi.fn()) => render(<MemoryRouter><SupportBotPanel userId="u1" screen="הושבה" support={SUPPORT} onClose={onClose} /></MemoryRouter>);
const ask = async (text) => {
  fireEvent.change(screen.getByRole("textbox", { name: "ההודעה שלכם" }), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "שליחה" }));
};

beforeEach(() => { invoke.mockReset(); rpc.mockReset(); localStorage.clear(); });

describe("the support assistant's panel (195, 16c)", () => {
  it("sends the conversation and the screen; shows the answer; no hand-off offer when it answered", async () => {
    invoke.mockResolvedValueOnce({ data: { answer: "במסך \"הושבה\" לוחצים \"לחצו להושבה אוטומטית\".", handoff: false }, error: null });
    show();
    await ask("איך מושיבים?");
    await screen.findByText(/לחצו להושבה אוטומטית/);
    expect(invoke).toHaveBeenCalledWith("support-bot", { body: { messages: [{ role: "user", text: "איך מושיבים?" }], screen: "הושבה" } });
    expect(screen.queryByRole("button", { name: "להעביר לצוות" })).toBeNull();
  });
  it("an answer with handoff → להעביר לצוות → the conversation goes to report-problem with the event and the screen", async () => {
    invoke
      .mockResolvedValueOnce({ data: { answer: "את זה אנחנו לא יודעים לענות כאן. רוצים שנעביר לצוות?", handoff: true }, error: null })
      .mockResolvedValueOnce({ data: { ok: true, id: "f1", mail: { support: "skipped", customer: "skipped" } }, error: null });
    show();
    await ask("למה השולחנות נעלמו?");
    fireEvent.click(await screen.findByRole("button", { name: "להעביר לצוות" }));
    expect(screen.getByTestId("handoff-confirm").textContent).toContain("החתונה של דנה");
    fireEvent.change(screen.getByLabelText(/רוצים להוסיף משהו/), { target: { value: "לפני האירוע" } });
    fireEvent.click(screen.getByRole("button", { name: "שליחה לצוות" }));
    await screen.findByText(/שלחנו לצוות/);
    const [fn, { body }] = invoke.mock.calls[1];
    expect(fn).toBe("report-problem");
    expect(body.event_id).toBe(SUPPORT.eventId);
    expect(body.route).toBe("/events/e1/seating");
    expect(body.kind).toBe("other");
    expect(body.message.startsWith("לפני האירוע")).toBe(true);
    expect(body.message).toContain("הלקוח: למה השולחנות נעלמו?");
    expect(body.message).toContain("העוזר: את זה אנחנו לא יודעים לענות כאן.");
  });
  it("the function fails → our own words and the hand-off offer; the unanswered turn is not sent again", async () => {
    invoke.mockResolvedValueOnce({ data: null, error: { message: "x", context: { status: 404, json: async () => ({}) } } })
      .mockResolvedValueOnce({ data: { answer: "תשובה", handoff: false }, error: null });
    show();
    await ask("שאלה ראשונה");
    await screen.findByText(/כרגע לא נוכל לענות כאן/);
    expect(screen.getByRole("button", { name: "להעביר לצוות" })).toBeTruthy();
    await ask("שאלה שנייה");
    await screen.findByText("תשובה");
    expect(invoke.mock.calls[1][1].body.messages).toEqual([{ role: "user", text: "שאלה שנייה" }]);
  });
  it("round 3: no access (403 no_access — neither paid nor opened by the admin) → the contact form, no hand-off, no more questions", async () => {
    invoke.mockResolvedValueOnce({ data: null, error: { message: "x", context: { status: 403, json: async () => ({ error: "no_access", handoff: false }) } } });
    show();
    await ask("שאלה");
    await screen.findByText(/העוזר פתוח לחשבונות עם חבילה בתשלום/);
    expect(screen.getByTestId("support-bot-no-access").querySelector("a").getAttribute("href")).toBe("/feedback");
    expect(screen.queryByRole("button", { name: "להעביר לצוות" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "ההודעה שלכם" })).toBeNull();
    expect(screen.queryByRole("button", { name: "להעביר את השיחה לצוות" })).toBeNull();
  });
  it("the day's ceiling (429 limit) → no more questions here, the hand-off stays", async () => {
    invoke.mockResolvedValueOnce({ data: null, error: { message: "x", context: { status: 429, json: async () => ({ error: "limit", handoff: true }) } } });
    show();
    await ask("שאלה");
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "ההודעה שלכם" })).toBeNull());
    expect(screen.getAllByText(/הגעתם למספר השאלות להיום/).length).toBeGreaterThan(0);
  });
  it("closed and opened again: the conversation is there, and a new question carries it", async () => {
    invoke.mockResolvedValueOnce({ data: { answer: "תשובה ראשונה", handoff: false }, error: null })
      .mockResolvedValueOnce({ data: { answer: "תשובה שנייה", handoff: false }, error: null });
    const first = show();
    await ask("שאלה ראשונה");
    await screen.findByText("תשובה ראשונה");
    first.unmount();
    show();
    expect(screen.getByText("תשובה ראשונה")).toBeTruthy();
    await ask("שאלה שנייה");
    await screen.findByText("תשובה שנייה");
    expect(invoke.mock.calls[1][1].body.messages.map(m => m.text)).toEqual(["שאלה ראשונה", "תשובה ראשונה", "שאלה שנייה"]);
  });
  it("שיחה חדשה empties it — here and on the device", async () => {
    invoke.mockResolvedValueOnce({ data: { answer: "תשובה", handoff: false }, error: null });
    show();
    await ask("שאלה");
    await screen.findByText("תשובה");
    expect(localStorage.getItem("kh_assistant:u1")).toContain("שאלה");
    fireEvent.click(screen.getByRole("button", { name: "שיחה חדשה" }));
    expect(screen.queryByText("תשובה")).toBeNull();
    expect(localStorage.getItem("kh_assistant:u1")).toBeNull();
  });
  it("says who it is: the bot's name, and that it is a bot", () => {
    show();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("מיקה");
    expect(screen.getByTestId("support-bot").textContent).toMatch(/היי, כאן מיקה[\s\S]*מיקה היא עוזרת דיגיטלית\./);
  });
});

/* Owner, 31.12: "כשמיקה פתוחה אני רוצה שתהיה להם האפשרות לעבוד על הדברים
 * במקביל… לעשות משימה, לצאת ממיקה, להכנס שוב ואז לצאת שוב זה מתיש". */
describe("beside the work, not over it (31.12)", () => {
  const answer = (text) => invoke.mockResolvedValueOnce({ data: { answer: text, handoff: false }, error: null });
  function Work() {
    const [mode, setMode] = useState("open");
    return <MemoryRouter><input aria-label="שם ראשון" />
      {mode && <SupportBotPanel mode={mode} onMode={setMode} userId="u1" support={SUPPORT} onClose={() => setMode(null)} />}</MemoryRouter>;
  }
  const field = () => screen.getByRole("textbox", { name: "שם ראשון" });
  const phone = (on) => { window.matchMedia = (q) => ({ matches: on && /max-width|coarse/.test(q), addEventListener() {}, removeEventListener() {} }); };
  beforeEach(() => phone(false));

  it("is never a modal: the page behind stays live", () => {
    const modal = vi.fn();
    const was = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = modal;
    try { render(<Work />); } finally { HTMLDialogElement.prototype.showModal = was; }
    expect(modal).not.toHaveBeenCalled();
    expect(screen.getByTestId("support-bot").hasAttribute("open")).toBe(true);
    expect(field()).toBeTruthy();   // reachable by role: nothing hides the page
  });
  it("an answer that arrives while the host types in the page does not take the focus", async () => {
    let done; invoke.mockReturnValueOnce(new Promise(r => { done = r; }));
    render(<Work />);
    await ask("איך מושיבים?");
    act(() => field().focus());
    await act(async () => done({ data: { answer: "במסך הושבה.", handoff: false }, error: null }));
    await screen.findByText("במסך הושבה.");
    expect(document.activeElement).toBe(field());
  });
  it("made small: the last answer stays in sight, and a half-written question is kept", async () => {
    answer("לחצו \"אירוע חדש\".");
    render(<Work />);
    await ask("איך מתחילים?");
    await screen.findByText(/אירוע חדש/);
    fireEvent.change(screen.getByRole("textbox", { name: "ההודעה שלכם" }), { target: { value: "ואיך מוסיפים" } });
    fireEvent.click(screen.getByRole("button", { name: /^מזעור/ }));
    const strip = screen.getByRole("region", { name: /התשובה האחרונה/ });
    expect(strip.textContent).toContain('לחצו "אירוע חדש".');
    expect(screen.getByTestId("support-bot").hasAttribute("open")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "להמשיך בשיחה" }));
    expect(screen.getByRole("textbox", { name: "ההודעה שלכם" }).value).toBe("ואיך מוסיפים");
    expect(screen.queryByRole("region", { name: /התשובה האחרונה/ })).toBeNull();
  });
  it("on a phone or a tablet, touching a field of the page makes it small by itself; on a computer it stays", () => {
    render(<Work />);
    act(() => field().focus());
    expect(screen.getByTestId("support-bot").hasAttribute("open")).toBe(true);
    act(() => field().blur());
    phone(true);
    act(() => field().focus());
    expect(screen.getByTestId("support-bot").hasAttribute("open")).toBe(false);
    expect(document.activeElement).toBe(field());
  });
  it("an answer written by the window before it (the frame was built anew) appears", () => {
    render(<Work />);
    act(() => writeAssistantHistory("u1", [{ role: "user", text: "ש", at: Date.now() }, { role: "assistant", text: "הגיעה באיחור", at: Date.now() }]));
    expect(screen.getByText("הגיעה באיחור")).toBeTruthy();
  });
});
