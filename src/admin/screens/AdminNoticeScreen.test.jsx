// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, within, waitFor } from "../../test/dom.js";
import { answerRpc, makeAdminState } from "../../../qa/fixtures/adminRpc.js";

/* הודעה ללקוחות (176, spec night2 §2.2) on the stateful fixtures. */
let state;
const log = [];
const forced = {};
vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    rpc: async (name, args) => {
      log.push({ name, args });
      const f = forced[name]; delete forced[name];
      const a = f ?? answerRpc(name, args, state);
      return a.status === 200 ? { data: a.body, error: null, status: 200 } : { data: null, error: a.body, status: a.status };
    },
  },
}));
const { default: AdminNoticeScreen } = await import("./AdminNoticeScreen.jsx");
const { UndoProvider } = await import("../components/UndoToast.jsx");

const open = () => render(<MemoryRouter><UndoProvider><AdminNoticeScreen /></UndoProvider></MemoryRouter>);
beforeEach(() => { state = makeAdminState(); log.length = 0; });
const calls = (n) => log.filter((l) => l.name === n);
const text = () => screen.getByLabelText("הטקסט");

describe("הודעה ללקוחות — the form", () => {
  it("reads the saved row: off, empty, the counter at 0 of 240", async () => {
    open();
    expect((await screen.findByTestId("notice-status")).dataset.state).toBe("off");
    expect(screen.getByTestId("notice-count").textContent).toBe("0 מתוך 240");
    expect(screen.getByRole("button", { name: "שמירה" })).toBeDisabled();
  });

  it("the counter counts characters and turns red past 240; the save refuses", async () => {
    open();
    await screen.findByTestId("notice-status");
    fireEvent.change(text(), { target: { value: "🎉".repeat(241) } });
    expect(screen.getByTestId("notice-count").textContent).toBe("241 מתוך 240");
    fireEvent.click(screen.getByRole("button", { name: "שמירה" }));
    expect(screen.getByRole("alert")).toHaveTextContent("עד 240");
    expect(calls("admin_set_site_notice")).toHaveLength(0);
  });

  it("the preview IS the customer bar, with the draft's text, kind and link", async () => {
    open();
    await screen.findByTestId("notice-status");
    fireEvent.change(text(), { target: { value: "עבודות תחזוקה הלילה" } });
    fireEvent.click(screen.getByLabelText("עבודות תחזוקה"));
    fireEvent.click(screen.getByLabelText("דף באתר"));
    fireEvent.change(screen.getByLabelText("כתובת הדף, אחרי שם האתר"), { target: { value: "pricing" } });
    const bar = within(screen.getByTestId("notice-preview")).getByTestId("site-notice");
    expect(bar.dataset.noticeKind).toBe("maintenance");
    expect(bar).toHaveTextContent("עבודות תחזוקה הלילה");
    expect(within(bar).getByRole("link")).toHaveAttribute("href", "https://plan.unica-events.co.il/pricing");
    // maintenance: the customer bar has no close button — nor does the preview.
    expect(within(bar).queryByRole("button", { name: "סגירת ההודעה" })).toBeNull();
    expect(screen.getByText(/שורה אחת שאי אפשר לסגור/)).toBeInTheDocument();
  });

  it("a bad page path is refused before any call", async () => {
    open();
    await screen.findByTestId("notice-status");
    fireEvent.change(text(), { target: { value: "x" } });
    fireEvent.click(screen.getByLabelText("דף באתר"));
    fireEvent.change(screen.getByLabelText("כתובת הדף, אחרי שם האתר"), { target: { value: "javascript:alert(1)" } });
    fireEvent.click(screen.getByRole("button", { name: "שמירה" }));
    expect(screen.getByRole("alert")).toHaveTextContent("לא תקינה");
    expect(calls("admin_set_site_notice")).toHaveLength(0);
  });

  it("an end before the start is refused; an end already past says 'פג תוקף'", async () => {
    open();
    await screen.findByTestId("notice-status");
    fireEvent.change(text(), { target: { value: "x" } });
    fireEvent.change(screen.getByLabelText("מ־"), { target: { value: "2030-01-02T10:00" } });
    fireEvent.change(screen.getByLabelText("עד"), { target: { value: "2030-01-02T09:00" } });
    fireEvent.click(screen.getByRole("button", { name: "שמירה" }));
    expect(screen.getByRole("alert")).toHaveTextContent("אחרי מועד ההתחלה");
    fireEvent.change(screen.getByLabelText("מ־"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("עד"), { target: { value: "2020-01-02T09:00" } });
    expect(screen.getByText("פג תוקף — לא מוצגת ללקוחות.")).toBeInTheDocument();
  });
});

describe("הודעה ללקוחות — saving is tier 1", () => {
  it("before → after → אישור sends only the whitelisted keys with the version read; undo re-saves before", async () => {
    open();
    await screen.findByTestId("notice-status");
    fireEvent.click(screen.getByLabelText("פעילה — מוצגת ללקוחות"));
    fireEvent.change(text(), { target: { value: "  גרסה חדשה עלתה  " } });
    fireEvent.change(screen.getByLabelText("עד"), { target: { value: "2030-01-02T09:00" } });
    fireEvent.click(screen.getByRole("button", { name: "שמירה" }));
    expect(screen.getByTestId("confirm-before")).toHaveTextContent("לא מוצגת");
    expect(screen.getByTestId("confirm-after")).toHaveTextContent("מוצגת");
    expect(screen.getByTestId("confirm-after")).toHaveTextContent("גרסה חדשה עלתה");
    expect(screen.getByTestId("confirm-after").querySelector("bdi[dir=ltr]")).toHaveTextContent("02.01.2030");
    expect(calls("admin_set_site_notice")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "אישור" }));
    await waitFor(() => expect(screen.getByTestId("notice-status").dataset.state).toBe("shown"));
    // The form remounts on the new version; the success line must survive it,
    // and the saved row (the server writes "+00:00") must not read as edited.
    expect(screen.getByText("ההודעה נשמרה.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "שמירה" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "חזרה למה שנשמר" })).toBeNull();
    const sent = calls("admin_set_site_notice")[0].args;
    expect(sent.p_expected_version).toBe(0);
    expect(Object.keys(sent.p).sort()).toEqual(["active", "ends_at", "kind", "link_label", "link_url", "message", "starts_at"]);
    expect(sent.p).toMatchObject({ active: true, kind: "info", message: "גרסה חדשה עלתה", ends_at: "2030-01-02T07:00:00.000Z" });
    expect(state.notice.version).toBe(1);
    expect(state.audit.filter((a) => a.action === "notice.set")).toHaveLength(1);
    // undo: re-saves the row as it was, against the NEW version
    fireEvent.click(await screen.findByRole("button", { name: "ביטול" }));
    await waitFor(() => expect(screen.getByTestId("notice-status").dataset.state).toBe("off"));
    const undo = calls("admin_set_site_notice")[1].args;
    expect(undo.p_expected_version).toBe(1);
    expect(undo.p).toMatchObject({ active: false, message: "" });
    expect(state.notice.version).toBe(2);
    expect(state.audit.filter((a) => a.action === "notice.set")).toHaveLength(2);
  });

  it("a stale version says another tab changed it, and keeps the draft", async () => {
    open();
    await screen.findByTestId("notice-status");
    state.notice.version = 7;   // someone saved in another tab
    fireEvent.change(text(), { target: { value: "טיוטה שלי" } });
    fireEvent.click(screen.getByRole("button", { name: "שמירה" }));
    fireEvent.click(screen.getByRole("button", { name: "אישור" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("בלשונית אחרת");
    expect(text().value).toBe("טיוטה שלי");
  });

  it("a server without the migration shows the calm box", async () => {
    forced.admin_site_notice = { status: 404, body: { code: "PGRST202", message: "Could not find the function" } };
    open();
    expect((await screen.findAllByText(/מחכה/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "שמירה" })).toBeNull();
  });
});

describe("הודעה ללקוחות — the status line", () => {
  it("a saved window, as the server writes it, does not read as an edit (review 14.12)", async () => {
    state = makeAdminState({ notice: { active: true, message: "x", starts_at: "2030-01-02T07:00:00+00:00", ends_at: "2030-01-03T07:00:00+00:00", version: 4 } });
    open();
    await screen.findByTestId("notice-status");
    expect(screen.getByRole("button", { name: "שמירה" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "חזרה למה שנשמר" })).toBeNull();
  });

  it("scheduled and active-with-end", async () => {
    state = makeAdminState({ notice: { active: true, message: "x", starts_at: "2030-01-02T07:00:00.000Z", version: 3 } });
    const { unmount } = open();
    const st = await screen.findByTestId("notice-status");
    expect(st.dataset.state).toBe("scheduled");
    expect(st).toHaveTextContent("מתוזמנת ל־");
    expect(st.querySelectorAll("bdi[dir=ltr]")).toHaveLength(2);
    unmount();
    state = makeAdminState({ notice: { active: true, message: "x", ends_at: "2030-01-02T07:00:00.000Z", version: 3 } });
    open();
    expect(await screen.findByTestId("notice-status")).toHaveTextContent("מוצגת עכשיו ללקוחות (עד 02.01.2030 בשעה 09:00)");
  });
});
