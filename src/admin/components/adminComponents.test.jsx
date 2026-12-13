// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, act } from "../../test/dom.js";

/* The panel's shared pieces (176, spec §6.1 / §6.4 / §10.5). */
vi.mock("../../lib/supabase.js", () => ({ supabase: null }));
const { default: ModeTag } = await import("./ModeTag.jsx");
const { default: ModeLegend } = await import("./ModeLegend.jsx");
const { default: NotMigrated } = await import("./NotMigrated.jsx");
const { default: StatTile } = await import("./StatTile.jsx");
const { default: AttentionQueue } = await import("./AttentionQueue.jsx");
const { default: InlineConfirm } = await import("./InlineConfirm.jsx");
const { UndoProvider } = await import("./UndoToast.jsx");
const { useUndo } = await import("../lib/undoContext.js");
const { default: AdminPageHeader } = await import("./AdminPageHeader.jsx");
const { AdminRpcError } = await import("../lib/adminRpc.js");

const wrap = (ui) => render(<MemoryRouter>{ui}</MemoryRouter>);
const flush = async () => { await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); }); };
afterEach(() => { vi.useRealTimers(); });

describe("ModeTag and the legend", () => {
  it("names the three modes in the owner's words", () => {
    wrap(<><ModeTag mode="control" /><ModeTag mode="view" /><ModeTag mode="code" /><ModeTag mode="code" label="דורש הפעלה בשרת" /></>);
    expect(screen.getByText("שליטה")).toBeTruthy();
    expect(screen.getByText("צפייה")).toBeTruthy();
    expect(screen.getByText("דורש קוד")).toBeTruthy();
    expect(screen.getByText("דורש הפעלה בשרת").dataset.mode).toBe("code");
  });
  it("the legend explains each one in a line", () => {
    wrap(<ModeLegend />);
    expect(screen.getByText("אפשר לשנות מכאן")).toBeTruthy();
    expect(screen.getByText("רק לראות")).toBeTruthy();
    expect(screen.getByText(/דורש עבודה בקוד/)).toBeTruthy();
  });
});

describe("NotMigrated and StatTile", () => {
  it("the calm box says what it waits for", () => {
    wrap(<NotMigrated />);
    expect(screen.getByRole("status").textContent).toContain("החלק הזה יעבוד אחרי עדכון השרת (מחכה לאישור שלכם).");
  });
  it("a tile shows the server's number with grouping, a dash for null, and links", () => {
    wrap(<><StatTile label="לקוחות" value={1240} context="3 חדשים השבוע" to="/admin/customers" /><StatTile label="אירועים" value={null} /></>);
    expect(screen.getByText("1,240").closest("a").getAttribute("href")).toBe("/admin/customers");
    expect(screen.getByText("—")).toBeTruthy();
  });
});

describe("AttentionQueue", () => {
  it("never disappears: empty says 'הכל בסדר'", () => {
    wrap(<AttentionQueue items={[]} />);
    expect(screen.getByRole("heading", { name: "מחכה לכם (0)" })).toBeTruthy();
    expect(screen.getByText("הכל בסדר — אין משהו שמחכה לכם.")).toBeTruthy();
  });
  it("rows link where the thing is dealt with", () => {
    wrap(<AttentionQueue items={[{ id: "errors", severity: "red", text: "שגיאה", to: "/admin/errors" }]} />);
    expect(screen.getByRole("heading", { name: "מחכה לכם (1)" })).toBeTruthy();
    expect(screen.getByText("שגיאה").closest("a").getAttribute("href")).toBe("/admin/errors");
    expect(screen.queryByText(/הכל בסדר/)).toBeNull();
  });
});

describe("InlineConfirm — tier 1", () => {
  it("shows before and after in separate boxes, 'שומר…' while saving, and closes only on success", async () => {
    let resolve;
    const onConfirm = vi.fn(() => new Promise((r) => { resolve = r; }));
    const onDone = vi.fn();
    wrap(<InlineConfirm title="מתן חבילה" before="חינם באהבה" after="רץ אוטומטי" note onConfirm={onConfirm} onDone={onDone} onCancel={() => {}} />);
    expect(screen.getByTestId("confirm-before").textContent).toBe("חינם באהבה");
    expect(screen.getByTestId("confirm-after").textContent).toBe("רץ אוטומטי");
    fireEvent.change(screen.getByLabelText(/הערה/), { target: { value: "  פיצוי  " } });
    fireEvent.click(screen.getByRole("button", { name: "אישור" }));
    expect(screen.getByRole("button", { name: "שומר…" }).disabled).toBe(true);
    expect(onConfirm).toHaveBeenCalledWith("פיצוי");
    expect(onDone).not.toHaveBeenCalled();
    await act(async () => { resolve({ id: "s1" }); });
    expect(onDone).toHaveBeenCalledWith({ id: "s1" });
  });
  it("a failure stays open with the server's reason", async () => {
    const onDone = vi.fn();
    wrap(<InlineConfirm title="x" before="1" after="2" onConfirm={async () => { throw new AdminRpcError("invalid", { message: "תאריך הסיום כבר עבר" }); }} onDone={onDone} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "אישור" }));
    expect((await screen.findByRole("alert")).textContent).toBe("תאריך הסיום כבר עבר");
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "אישור" }).disabled).toBe(false);
  });
});

function Trigger({ undo, onUndone, ms }) {
  const show = useUndo();
  return <button type="button" onClick={() => show({ message: "החבילה ניתנה", undo, onUndone, ms })}>עשה</button>;
}

describe("UndoToast — timing and outcome", () => {
  it("shows for 10 seconds by default, then goes", async () => {
    vi.useFakeTimers();
    wrap(<UndoProvider><Trigger undo={async () => {}} /></UndoProvider>);
    fireEvent.click(screen.getByText("עשה"));
    expect(screen.getByText("החבילה ניתנה")).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(9_900); });
    expect(screen.getByRole("button", { name: "ביטול" })).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(200); });
    expect(screen.queryByText("החבילה ניתנה")).toBeNull();
  });
  it("tier 0 is 8 seconds", async () => {
    vi.useFakeTimers();
    wrap(<UndoProvider><Trigger undo={async () => {}} ms={8000} /></UndoProvider>);
    fireEvent.click(screen.getByText("עשה"));
    await act(async () => { vi.advanceTimersByTime(8_001); });
    expect(screen.queryByText("החבילה ניתנה")).toBeNull();
  });
  it("'ביטול' runs the undo, says so, and calls onUndone", async () => {
    const undo = vi.fn(async () => ({ conflict: false }));
    const onUndone = vi.fn();
    wrap(<UndoProvider><Trigger undo={undo} onUndone={onUndone} /></UndoProvider>);
    fireEvent.click(screen.getByText("עשה"));
    fireEvent.click(screen.getByRole("button", { name: "ביטול" }));
    await flush();
    expect(undo).toHaveBeenCalledTimes(1);
    expect(onUndone).toHaveBeenCalledTimes(1);
    expect(screen.getByText("הפעולה בוטלה")).toBeTruthy();
  });
  it("a conflict says the values moved on, and nothing is called 'undone'", async () => {
    const onUndone = vi.fn();
    wrap(<UndoProvider><Trigger undo={async () => { throw new AdminRpcError("conflict"); }} onUndone={onUndone} /></UndoProvider>);
    fireEvent.click(screen.getByText("עשה"));
    fireEvent.click(screen.getByRole("button", { name: "ביטול" }));
    await flush();
    expect(screen.getByText(/לא בוטל: הערכים השתנו בלשונית אחרת — טענו מחדש/)).toBeTruthy();
    expect(onUndone).not.toHaveBeenCalled();
  });
});

describe("AdminPageHeader", () => {
  it("one h1, the mode tags, 'עודכן', refresh, and the help sheet that Esc closes", async () => {
    const onRefresh = vi.fn();
    wrap(<AdminPageHeader title="לקוחות" modes={["view", "control"]} explainer="כל מי שנרשם."
      updatedAt={new Date(Date.now() - 3 * 60_000)} onRefresh={onRefresh}
      help={{ see: ["רשימת הלקוחות"], change: ["כלום"], code: ["מחיקה"] }} />);
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["לקוחות"]);
    expect(screen.getByText("צפייה")).toBeTruthy();
    expect(screen.getByText("עודכן לפני 3 דקות")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /רענון/ }));
    expect(onRefresh).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /מה עושים כאן/ }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("רשימת הלקוחות");
    expect(dialog.textContent).toContain("מה דורש קוד");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
