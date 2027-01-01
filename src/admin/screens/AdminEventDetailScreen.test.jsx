// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent, within, waitFor } from "../../test/dom.js";
import { answerRpc, makeAdminState, IDS } from "../../../qa/fixtures/adminRpc.js";
import { sideWords, aiSummary } from "../lib/eventDetail.js";

/* אירוע (176, spec §4.5) on the fixtures, which keep state like the server:
 * a write is read back on reload, and undo goes through admin_undo. */
let state;
const log = [];
vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    rpc: async (name, args) => {
      log.push({ name, args });
      const a = answerRpc(name, args, state);
      return a.status === 200 ? { data: a.body, error: null, status: 200 } : { data: null, error: a.body, status: a.status };
    },
  },
}));
const { default: AdminEventDetailScreen } = await import("./AdminEventDetailScreen.jsx");
const { UndoProvider } = await import("../components/UndoToast.jsx");

const WEDDING = IDS.E(1);   // 312 seats, 12 tables, bonus 10, 38 of 30+10 used
const open = (id = WEDDING) => render(
  <MemoryRouter initialEntries={[`/admin/events/${id}`]}>
    <UndoProvider><Routes><Route path="/admin/events/:eventId" element={<AdminEventDetailScreen />} /></Routes></UndoProvider>
  </MemoryRouter>);
beforeEach(() => { state = makeAdminState(); log.length = 0; });
const side = () => screen.getByRole("heading", { name: "מתגים לאירוע" }).closest("section");
const calls = (n) => log.filter((l) => l.name === n);

describe("אירוע — what the owner sees", () => {
  it("the status strip, in words with spaces — never a bare 140/312", async () => {
    open();
    expect(await screen.findByRole("heading", { level: 1, name: "החתונה של דנה ויוסי" })).toBeTruthy();
    const strip = screen.getByRole("list", { name: "מצב האירוע" });
    expect([...strip.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "אורחים: 312", "אישרו הגעה: 140 מתוך 312", "הושבו: 82%", "זיהויי AI: 38 מתוך 40",
    ]);
    expect(document.body.textContent).not.toMatch(/\d\/\d/);
  });

  it("no guest name or phone on the screen until the logged reveal", async () => {
    open();
    await screen.findByRole("heading", { level: 1 });
    expect(document.body.textContent).not.toMatch(/טל שוורץ|050/);
    expect(calls("admin_event_guests")).toHaveLength(0);
  });

  it("the tables strip from the server summary: a glyph per table, an over-full table says so", async () => {
    open();
    const sec = (await screen.findByRole("heading", { name: "השולחנות (31)" })).closest("section");
    expect(sec.querySelectorAll("li")).toHaveLength(12);
    expect(sec.querySelectorAll("li svg")).toHaveLength(12);
    expect(within(sec).getByText("11 מתוך 10 · מעל המקומות")).toBeTruthy();
    expect(within(sec).getByText("6 מתוך 10")).toBeTruthy();
  });

  it("guest pages: the customer app's own URLs, opened as a guest in a new tab; staff links never", async () => {
    open();
    const sec = (await screen.findByRole("heading", { name: "דפי האורחים" })).closest("section");
    const links = within(sec).getAllByRole("link", { name: "פתיחה כמו אורח" });
    const hrefs = links.map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("https://plan.unica-events.co.il/invitation/inv-0001");
    expect(hrefs).toContain("https://plan.unica-events.co.il/rsvp/rsvp-0001");
    expect(hrefs).toContain("https://plan.unica-events.co.il/save-the-date/inv-0001");
    for (const a of links) { expect(a.getAttribute("target")).toBe("_blank"); expect(a.getAttribute("rel")).toMatch(/noopener/); }
    const gift = within(sec).getByText("מתנה וברכה").closest("li");
    expect(within(gift).getByText("לא נוצר")).toBeTruthy();
    expect(within(gift).queryByRole("link")).toBeNull();
    const entrance = within(sec).getByText("עמדת הכניסה").closest("li");
    expect(within(entrance).queryByRole("link")).toBeNull();
    expect(entrance.textContent).toMatch(/פעיל/);
  });

  it("the two not-built switches are disabled 'דורש קוד' rows with their WORKPLAN numbers", async () => {
    open();
    await screen.findByRole("heading", { level: 1 });
    for (const [t, why] of [["מתנות באשראי", /41.*145/], ["סגירת דפי האורחים", /186/]]) {
      const row = within(side()).getByText(t).closest("[aria-disabled]");
      expect(row.getAttribute("aria-disabled")).toBe("true");
      expect(within(row).getByText("דורש קוד")).toBeTruthy();
      expect(row.textContent).toMatch(why);
      expect(within(row).queryByRole("button")).toBeNull();
    }
  });

  it("the package shortcut opens the customer's grant form for THIS event; the audit links to the full log", async () => {
    open();
    await screen.findByRole("heading", { level: 1 });
    expect(within(side()).getByRole("link", { name: "פתיחת חבילה בתשלום" }).getAttribute("href")).toBe(`/admin/customers/${IDS.U(1)}?grant=${WEDDING}`);
    const audit = screen.getByRole("heading", { name: "פעולות מנהל על האירוע" }).closest("section");
    expect(within(audit).getByText("פתיחת חבילה בתשלום")).toBeTruthy();
    expect(within(audit).getByRole("link", { name: "לכל היומן" }).getAttribute("href")).toBe(`/admin/audit?target=event:${WEDDING}`);
  });

  it("not found → says so, with a way back", async () => {
    open("e0000000-0000-4000-8000-000000000999");
    expect((await screen.findByRole("alert")).textContent).toMatch(/לא נמצא/);
    expect(screen.getByRole("link", { name: "לרשימת האירועים" })).toBeTruthy();
  });
});

describe("אירוע — the guest list is a logged reveal", () => {
  it("asks, calls admin_event_guests with the reason, leaves a guests.view row, masks phones", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "הצגת רשימת האורחים (נרשם ביומן)" }));
    expect(calls("admin_event_guests")).toHaveLength(0);
    fireEvent.change(screen.getByLabelText(/סיבה/), { target: { value: "הלקוח ביקש עזרה" } });
    fireEvent.click(screen.getByRole("button", { name: "הצגה" }));
    const list = await screen.findByTestId("guest-list");
    expect(calls("admin_event_guests")[0].args).toEqual({ p_id: WEDDING, p_reason: "הלקוח ביקש עזרה" });
    expect(state.audit[0]).toMatchObject({ action: "guests.view", target_id: WEDDING, note: "הלקוח ביקש עזרה" });
    const phones = within(list).getAllByTestId("guest-phone");
    expect(phones.map((p) => p.textContent)).toEqual(["05X-XXX-4567", "05X-XXX-6543"]);
    expect(phones[0].closest("[dir]").getAttribute("dir")).toBe("ltr");
    fireEvent.click(within(list).getAllByRole("button", { name: "הצגת טלפון" })[0]);
    expect(within(list).getAllByTestId("guest-phone")[0].textContent).toBe("0501234567");
    // sides in the event's own words (getSideLabels with the couple's names), not "bride"
    expect(list.textContent).toMatch(/צד דנה/);
    expect(list.textContent).toMatch(/צד יוסי/);
    expect(list.textContent).not.toMatch(/bride|groom/);
  });
});

describe("אירוע — extra AI calls (tier 1)", () => {
  it("+5: before → after read from the confirm, אישור writes, the value is read back, undo restores", async () => {
    open();
    const row = await screen.findByTestId("ai-bonus");
    expect(row.textContent).toMatch(/נוצלו 38 מתוך 40 · תוספת: 10/);
    fireEvent.click(within(row).getByRole("button", { name: "הוספת 5 זיהויים" }));
    expect(screen.getByTestId("confirm-before").textContent).toBe("40 זיהויים");
    expect(screen.getByTestId("confirm-after").textContent).toBe("45 זיהויים");
    fireEvent.click(within(row).getByRole("button", { name: "אישור" }));
    await waitFor(() => expect(screen.getByTestId("ai-bonus").textContent).toMatch(/תוספת: 15/));
    expect(state.bonus[WEDDING].extra).toBe(15);
    expect(screen.getByRole("list", { name: "מצב האירוע" }).textContent).toMatch(/זיהויי AI: 38 מתוך 45/);
    fireEvent.click(screen.getByRole("button", { name: "ביטול", exact: true }));
    await screen.findByText("הפעולה בוטלה");
    expect(calls("admin_undo")).toHaveLength(1);
    expect(state.bonus[WEDDING].extra).toBe(10);
    await waitFor(() => expect(screen.getByTestId("ai-bonus").textContent).toMatch(/תוספת: 10/));
  });

  it("a custom total outside 0–1000 is refused before any call, with the server's own words", async () => {
    open();
    const row = await screen.findByTestId("ai-bonus");
    fireEvent.change(within(row).getByLabelText(/תוספת כוללת/), { target: { value: "1001" } });
    fireEvent.click(within(row).getByRole("button", { name: "המשך" }));
    expect(within(row).getByRole("alert").textContent).toBe("התוספת צריכה להיות בין 0 ל־1000");
    expect(calls("admin_set_ai_bonus")).toHaveLength(0);
  });

  it("an undo after someone else changed the value is refused with the reload message", async () => {
    open();
    const row = await screen.findByTestId("ai-bonus");
    fireEvent.click(within(row).getByRole("button", { name: "הוספת 20 זיהויים" }));
    fireEvent.click(within(row).getByRole("button", { name: "אישור" }));
    await waitFor(() => expect(state.bonus[WEDDING].extra).toBe(30));
    state.bonus[WEDDING] = { extra: 99, note: null };   // another tab
    fireEvent.click(screen.getByRole("button", { name: "ביטול", exact: true }));
    expect((await screen.findByText(/לא בוטל/)).textContent).toMatch(/הערכים השתנו בלשונית אחרת — טענו מחדש/);
    expect(state.bonus[WEDDING].extra).toBe(99);
  });
});

describe("אירוע — catalog switches render from the server's flags", () => {
  it("production's catalog is empty: no switch rows at all", async () => {
    open();
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByTestId("flag-test_switch")).toBeNull();
  });

  it("a yes/no key: three positions, the effective state, before → after, undo", async () => {
    state = makeAdminState({ catalog: true });
    open();
    const row = await screen.findByTestId("flag-test_switch");
    const pos = within(row).getAllByRole("button").map((b) => [b.textContent, b.getAttribute("aria-pressed")]);
    expect(pos).toEqual([["ברירת מחדל", "true"], ["פתוח", "false"], ["סגור", "false"]]);
    expect(row.textContent).toMatch(/בפועל: סגור \(ברירת מחדל\)/);
    fireEvent.click(within(row).getByRole("button", { name: "פתוח" }));
    expect(within(row).getByTestId("confirm-before").textContent).toBe("סגור (ברירת מחדל)");
    expect(within(row).getByTestId("confirm-after").textContent).toBe("פתוח");
    fireEvent.click(within(row).getByRole("button", { name: "אישור" }));
    await waitFor(() => expect(screen.getByTestId("flag-test_switch").textContent).toMatch(/בפועל: פתוח/));
    expect(state.flags[`${WEDDING}:test_switch`].value).toBe(true);
    expect(calls("admin_set_event_flag")[0].args).toMatchObject({ p_event: WEDDING, p_key: "test_switch", p_value: true });
    fireEvent.click(screen.getByRole("button", { name: "ביטול", exact: true }));
    await screen.findByText("הפעולה בוטלה");
    expect(state.flags[`${WEDDING}:test_switch`]).toBeUndefined();
  });

  it("a number key: out of its bounds is refused with the range; inside them it confirms", async () => {
    state = makeAdminState({ catalog: true });
    open();
    const row = await screen.findByTestId("flag-test_number");
    fireEvent.change(within(row).getByLabelText(/מספר \(0 עד 50\)/), { target: { value: "51" } });
    fireEvent.click(within(row).getByRole("button", { name: "המשך" }));
    expect(within(row).getByRole("alert").textContent).toBe("הערך מחוץ לטווח (0 עד 50)");
    fireEvent.change(within(row).getByLabelText(/מספר \(0 עד 50\)/), { target: { value: "25" } });
    fireEvent.click(within(row).getByRole("button", { name: "המשך" }));
    expect(within(row).getByTestId("confirm-after").textContent).toBe("25");
  });
});

/* סב39, kept from the old event screen's test: the guest sides are named in
 * the event's own words — the same getSideLabels() the customer app uses. */
describe("sides in the event's own words", () => {
  it("a bar mitzvah lists by family; two brides are not 'חתן'; a host's own labels win; old free text stays", () => {
    expect(sideWords({ type: "בר מצווה", parentsType: "mother-father" }, "bride")).toBe("משפחת האם");
    expect(sideWords({ type: "בר מצווה", parentsType: "mother-father" }, "groom")).toBe("משפחת האב");
    expect(sideWords({ type: "חתונה", coupleType: "bride-bride", brideName: "דנה", groomName: "מיה" }, "groom")).toBe("צד מיה");
    expect(sideWords({ type: "אירוע עסקי", sideLabels: { bride: "מטה", groom: "סניפים" } }, "groom")).toBe("סניפים");
    expect(sideWords({ type: "חתונה" }, "כלה")).toBe("כלה");
    expect(sideWords(null, null)).toBeNull();
  });
  it("aiSummary: the busiest kind against the cap plus the bonus", () => {
    expect(aiSummary({ by_kind: [{ kind: "a", used: 3 }, { kind: "b", used: 9 }], cap: 30, bonus: 5 })).toMatchObject({ used: 9, cap: 35, base: 30, bonus: 5 });
  });
});
