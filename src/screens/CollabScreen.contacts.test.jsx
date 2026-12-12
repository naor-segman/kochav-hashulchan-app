// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent, waitFor, act } from "../test/dom.js";

/* 152b (owner 11.12): the contacts picker in the shared table, so parents and
 * both sides can pick from their own phones. Each person says which side they
 * are on ONCE; every contact they pick lands there, with the group they chose,
 * and is written to the shared table — one request after another. */
const upsert = vi.fn(async () => {});
vi.mock("../utils/publicTokens.js", async (orig) => ({
  ...(await orig()),
  fetchCollabEvent: async () => ({ cloudId: "c1", name: "החתונה", type: "חתונה", brideName: "דנה", groomName: "יוסי" }),
  fetchCollabGuests: async () => [{ id: "r1", name: "משפחת כהן", phone: "0501112222", side: "bride", guest_group: "משפחה", guests_count: 1, companions: [] }],
  deleteCollabGuest: async () => {},
  upsertCollabGuest: (...a) => upsert(...a),
}));
const { default: CollabScreen } = await import("./CollabScreen.jsx");
const open = () => render(<MemoryRouter initialEntries={["/collab/tok12345"]}><Routes>
  <Route path="/collab/:token" element={<CollabScreen />} />
</Routes></MemoryRouter>);

const VCF = [
  "BEGIN:VCARD", "FN:אבי כהן", "TEL:050-1112222", "END:VCARD",
  "BEGIN:VCARD", "FN:דנה לוי", "TEL:054-7654321", "END:VCARD",
  "BEGIN:VCARD", "FN:רון גל", "TEL:052-3334444", "END:VCARD",
].join("\n");

const btn = (re) => screen.getAllByRole("button").find(b => re.test(b.textContent));

// Side and group are asked before the contacts (192 r3).
async function chooseWho(side = "צד יוסי", group = "חברים") {
  fireEvent.click(screen.getByRole("button", { name: side }));
  fireEvent.change(screen.getByLabelText("הקבוצה של מי שתבחרו"), { target: { value: group } });
}

async function pickTwo(container) {
  const file = new File([VCF], "c.vcf", { type: "text/vcard" });
  await act(async () => { fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [file] } }); });
  await screen.findByText("3 אנשי קשר");
  const boxes = [...container.querySelectorAll('ul input[type="checkbox"]')];
  act(() => { boxes[1].click(); boxes[2].click(); });   // דנה, רון
}

async function openContacts() {
  await screen.findByDisplayValue("משפחת כהן");
  fireEvent.click(btn(/מאנשי הקשר בטלפון/));
}

beforeEach(() => { upsert.mockClear(); localStorage.clear(); });

describe("shared table — from the phone's contacts (152b)", () => {
  it("asks which side and which group first, then opens the contacts", async () => {
    const { container } = open();
    await openContacts();
    expect(screen.getByText("קודם, מאיזה צד אתם ולאיזו קבוצה?")).toBeTruthy();
    expect(container.querySelector('input[type="file"]')).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "צד יוסי" }));
    expect(container.querySelector('input[type="file"]')).toBeNull();     // the group too
    fireEvent.change(screen.getByLabelText("הקבוצה של מי שתבחרו"), { target: { value: "חברים" } });
    expect(container.querySelector('input[type="file"]')).not.toBeNull();
    expect(document.activeElement?.closest("button, input, select")).toBeTruthy();   // focus not dropped to <body>
    await pickTwo(container);
    // אבי כהן's phone is already a row in the table.
    expect(screen.getByText("כבר ברשימה")).toBeTruthy();
    expect(btn(/הוסיפו לטבלה/).disabled).toBe(false);
  });

  it("'ביטול' on the question closes the contacts", async () => {
    open();
    await openContacts();
    fireEvent.click(screen.getByRole("button", { name: "ביטול" }));
    expect(screen.queryByText("קודם, מאיזה צד אתם ולאיזו קבוצה?")).toBeNull();
    expect(btn(/מאנשי הקשר בטלפון/).getAttribute("aria-expanded")).toBe("false");
  });

  it("adds the picked contacts as rows on the chosen side and group, written to the table", async () => {
    const { container } = open();
    await openContacts();
    await chooseWho();
    await pickTwo(container);
    await act(async () => { btn(/הוסיפו לטבלה/).click(); });
    await waitFor(() => expect(upsert).toHaveBeenCalledTimes(2));
    const sent = upsert.mock.calls.map(c => c[1]);
    expect(sent.map(r => [r.name, r.phone, r.side, r.guest_group])).toEqual([
      ["דנה לוי", "0547654321", "groom", "חברים"],
      ["רון גל", "0523334444", "groom", "חברים"],
    ]);
    expect(upsert.mock.calls[0][0]).toBe("tok12345");
    // On screen, complete, alongside the existing row.
    expect(screen.getByDisplayValue("דנה לוי")).toBeTruthy();
    expect(screen.getByDisplayValue("משפחת כהן")).toBeTruthy();
    // The side is remembered for next time, on this device, for this link.
    expect(localStorage.getItem("collab_side:tok12345")).toBe("groom");
  });

  it("one request at a time, not all at once", async () => {
    let inFlight = 0, most = 0;
    upsert.mockImplementation(async () => { inFlight++; most = Math.max(most, inFlight); await new Promise(r => setTimeout(r, 5)); inFlight--; });
    const { container } = open();
    await openContacts();
    await chooseWho("צד דנה");
    await pickTwo(container);
    await act(async () => { btn(/הוסיפו לטבלה/).click(); });
    await waitFor(() => expect(upsert).toHaveBeenCalledTimes(2));
    expect(most).toBe(1);
  });

  // 192 G-15 / r3: the choice in the picker's footer is one line beside the
  // add button, and "שינוי" opens it there.
  it("in the picker the choice is one line in the footer, beside the add button, and can be changed there", async () => {
    const { container } = open();
    await openContacts();
    await chooseWho();
    await pickTwo(container);
    const add = btn(/הוסיפו לטבלה/);
    const footer = add.parentElement;
    expect(footer.textContent).toMatch(/יתווספו לצד יוסי · חברים/);
    expect(screen.queryByRole("group", { name: "מאיזה צד אתם" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "שינוי" }));
    expect(footer.contains(screen.getByRole("group", { name: "מאיזה צד אתם" }))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "צד דנה" }));
    expect(footer.textContent).toMatch(/יתווספו לצד דנה · חברים/);
    expect(add.disabled).toBe(false);
  });

  // 192 r3 verifier: focus followed the pressed control into nowhere — a
  // footer change landed on the picker's "להתחיל מחדש" off screen, and
  // "ביטול" / "סגירה" dropped to <body>.
  it("changing side in the footer keeps focus in the footer, on 'שינוי'", async () => {
    const { container } = open();
    await openContacts();
    await chooseWho();
    await pickTwo(container);
    fireEvent.click(screen.getByRole("button", { name: "שינוי" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "צד יוסי" }));
    fireEvent.click(screen.getByRole("button", { name: "צד דנה" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "שינוי" }));
  });

  it("'ביטול' on the question and 'סגירה' in the picker give focus back to the contacts button", async () => {
    const { container } = open();
    await openContacts();
    fireEvent.click(screen.getByRole("button", { name: "ביטול" }));
    expect(document.activeElement).toBe(btn(/מאנשי הקשר בטלפון/));
    fireEvent.click(btn(/מאנשי הקשר בטלפון/));
    await chooseWho();
    fireEvent.click(btn(/^ביטול$/));                    // the picker's own, before a file
    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(document.activeElement).toBe(btn(/מאנשי הקשר בטלפון/));
    fireEvent.click(btn(/מאנשי הקשר בטלפון/));
    await pickTwo(container);
    fireEvent.click(btn(/^סגירה$/));
    expect(screen.queryByText("3 אנשי קשר")).toBeNull();
    expect(document.activeElement).toBe(btn(/מאנשי הקשר בטלפון/));
  });

  it("a side remembered from an earlier visit is kept; only the group is asked", async () => {
    localStorage.setItem("collab_side:tok12345", "bride");
    const { container } = open();
    await openContacts();
    expect(screen.getByRole("button", { name: "צד דנה" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.change(screen.getByLabelText("הקבוצה של מי שתבחרו"), { target: { value: "משפחה קרובה" } });
    expect(container.querySelector('input[type="file"]')).not.toBeNull();
  });
});
