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

async function pickTwo(container) {
  await screen.findByDisplayValue("משפחת כהן");
  fireEvent.click(btn(/מאנשי הקשר בטלפון/));
  const file = new File([VCF], "c.vcf", { type: "text/vcard" });
  await act(async () => { fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [file] } }); });
  await screen.findByText("3 אנשי קשר");
  const boxes = [...container.querySelectorAll('ul input[type="checkbox"]')];
  act(() => { boxes[1].click(); boxes[2].click(); });   // דנה, רון
}

beforeEach(() => { upsert.mockClear(); localStorage.clear(); });

describe("shared table — from the phone's contacts (152b)", () => {
  it("cannot add before saying which side and which group", async () => {
    const { container } = open();
    await pickTwo(container);
    // אבי כהן's phone is already a row in the table.
    expect(screen.getByText("כבר ברשימה")).toBeTruthy();
    expect(btn(/הוסיפו לטבלה/).disabled).toBe(true);
    expect(screen.getByText("בחרו כאן מאיזה צד אתם.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "צד יוסי" }));
    expect(btn(/הוסיפו לטבלה/).disabled).toBe(true);
    expect(screen.getByText("בחרו כאן קבוצה.")).toBeTruthy();
  });

  it("adds the picked contacts as rows on the chosen side and group, written to the table", async () => {
    const { container } = open();
    await pickTwo(container);
    fireEvent.click(screen.getByRole("button", { name: "צד יוסי" }));
    fireEvent.change(screen.getByLabelText("הקבוצה של מי שתבחרו"), { target: { value: "חברים" } });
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
    await pickTwo(container);
    fireEvent.click(screen.getByRole("button", { name: "צד דנה" }));
    fireEvent.change(screen.getByLabelText("הקבוצה של מי שתבחרו"), { target: { value: "חברים" } });
    await act(async () => { btn(/הוסיפו לטבלה/).click(); });
    await waitFor(() => expect(upsert).toHaveBeenCalledTimes(2));
    expect(most).toBe(1);
  });

  // 192 G-15: the side and group sat above the contact list, ~800px from the
  // button they unlock on a 320px phone. They are in the footer, beside it.
  it("the side and group choice sits in the picker's footer, beside the add button, and folds to one line", async () => {
    const { container } = open();
    await pickTwo(container);
    const add = btn(/הוסיפו לטבלה/);
    const footer = add.parentElement;
    expect(footer.contains(screen.getByRole("group", { name: "מאיזה צד אתם" }))).toBe(true);
    expect(footer.contains(screen.getByLabelText("הקבוצה של מי שתבחרו"))).toBe(true);
    expect(footer.contains(screen.getByText("בחרו כאן מאיזה צד אתם."))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "צד יוסי" }));
    fireEvent.change(screen.getByLabelText("הקבוצה של מי שתבחרו"), { target: { value: "חברים" } });
    expect(footer.textContent).toMatch(/יתווספו לצד יוסי · חברים/);
    expect(screen.queryByRole("group", { name: "מאיזה צד אתם" })).toBeNull();
    expect(add.disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "שינוי" }));
    expect(screen.getByRole("group", { name: "מאיזה צד אתם" })).toBeTruthy();
  });
});
