// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act, waitFor } from "../test/dom.js";
import * as XLSX from "xlsx";
import { makeAiSheet } from "../utils/guestSheetFixtures.js";
import { sheetSample, normalizeSheetMapping } from "../../supabase/functions/_shared/guestSheetMap.js";

/* 153, 14.12 — what the host sees for each way the AI step can end, with the
 * real reader, the real .xlsx and the real requestSheetMapping; only the
 * network answer is ours. Nothing is added to the list until the host
 * confirms, and a failure leaves the list as it was. */

const invoke = vi.fn();
vi.mock("../lib/supabase.js", () => ({
  isSupabaseConfigured: true,
  supabase: { functions: { invoke: (...a) => invoke(...a) }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }) },
}));
vi.mock("../hooks/useAuth.js", () => ({ useAuth: () => ({ user: null, loading: false }), AuthProvider: ({ children }) => children }));
window.scrollTo = () => {};
const GuestManagerScreen = (await import("./GuestManagerScreen.jsx")).default;
const { FunctionsHttpError } = await import("@supabase/supabase-js");

const CLOUD = "33333333-3333-4333-8333-333333333333";
const EV = { id: "e1", cloudId: CLOUD, name: "החתונה", type: "חתונה", brideName: "דנה", groomName: "יוסי", tokens: {}, constraints: [], tables: [], seating: {},
  guests: [{ id: "a", name: "רונית ותיקה", side: "bride", group: "חברים", count: 1 }] };

const xlsxFile = (aoa) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "גיליון1");
  const bytes = XLSX.write(wb, { type: "array", bookType: "xlsx" });
  return new File([bytes], "רשימה.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
};
const httpErr = (status, body, type = "application/json") =>
  new FunctionsHttpError(new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": type } }));

async function upload(file) {
  const showToast = vi.fn();
  const patchEvent = vi.fn();
  render(<GuestManagerScreen activeEvent={EV} patchEvent={patchEvent} go={vi.fn()} showToast={showToast} />);
  fireEvent.click(screen.getByText("להדביק רשימה שכבר יש לכם"));
  const input = screen.getByLabelText("קובץ אקסל של רשימת האורחים");
  await act(async () => { fireEvent.change(input, { target: { files: [file] } }); });
  // Done when the review is up, or the upload button is back (a failure).
  await waitFor(() => {
    const review = screen.queryByText(/הוסיפו (אורח אחד|\d+ אורחים)/);
    const button = screen.queryByRole("button", { name: /העלו קובץ אקסל/ });
    expect(review || (button && !button.disabled)).toBeTruthy();
  });
  return { showToast, patchEvent };
}

beforeEach(() => { invoke.mockReset(); });

describe("the AI step on the guest screen (153)", () => {
  it("AI reads the columns: the review shows every guest with the phone, the ✦ note, nothing added yet", async () => {
    const { aoa, truth, answer } = makeAiSheet(100, "contact", 5);
    invoke.mockImplementation(async (_n, { body }) => ({ data: { ...normalizeSheetMapping(answer, sheetSample(body.rows)), remaining: 29 }, error: null }));
    const { patchEvent, showToast } = await upload(xlsxFile(aoa));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls[0][1].body.eventId).toBe(CLOUD);
    expect(screen.getByText(/✦ AI זיהה את העמודות/)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`הוסיפו ${truth.length} אורחים`))).toBeInTheDocument();
    expect(patchEvent).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });

  it("AI fails (the event's cap) and the code has a guess: the guess, with 'בדקו כל עמודה' — no file lost", async () => {
    const { aoa, truth } = makeAiSheet(100, "letters", 6);
    invoke.mockResolvedValue({ data: null, error: httpErr(429, { error: "event_limit", note: "הגעתם למספר הקריאות" }) });
    const { patchEvent } = await upload(xlsxFile(aoa));
    expect(screen.getByText(/לא זיהינו את הכותרות בקובץ/)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`הוסיפו ${truth.length} אורחים`))).toBeInTheDocument();
    expect(patchEvent).not.toHaveBeenCalled();
  });

  for (const [what, result, level, text] of [
    ["the event's cap", { data: null, error: httpErr(429, { error: "event_limit", note: "הגעתם למספר הקריאות של קבצים לאירוע הזה." }) }, "warn", /הגעתם למספר/],
    ["the model took too long", { data: null, error: httpErr(504, { error: "model_timeout", note: "הקריאה האוטומטית לוקחת יותר מדי זמן." }) }, "warn", /יותר מדי זמן/],
    ["the platform cut the function", { data: null, error: httpErr(546, "<html>WORKER_LIMIT</html>", "text/html") }, "err", /נסו שוב בעוד רגע/],
    ["an answer with no name column", { data: { headerRow: 0, columns: { phone: 1 }, note: null, remaining: 3 }, error: null }, "warn", /עמודה של שמות/],
  ]) {
    it(`AI fails and the code has no guess (${what}): a Hebrew toast, the list untouched`, async () => {
      // No column of names the code can find: numbers only.
      const aoa = [["קוד", "מספר"], ["11", "050-1234567"], ["12", "052-7654321"], ["13", "054-1112223"]];
      invoke.mockResolvedValue(result);
      const { showToast, patchEvent } = await upload(xlsxFile(aoa));
      expect(invoke).toHaveBeenCalledTimes(1);
      expect(showToast).toHaveBeenCalledTimes(1);
      const [msg, lvl] = showToast.mock.calls[0];
      expect(msg).toMatch(text);
      expect(msg).not.toMatch(/Edge Function|non-2xx|[A-Za-z]{4,}/);
      expect(lvl).toBe(level);
      expect(patchEvent).not.toHaveBeenCalled();
      expect(screen.queryByText(/הוסיפו \d+ אורחים/)).toBeNull();
    });
  }
});
