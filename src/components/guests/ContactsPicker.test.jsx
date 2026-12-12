// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, fireEvent, act, screen } from "../../test/dom.js";
import ContactsPicker from "./ContactsPicker.jsx";

// 152 — the contacts picker, driven the way a host drives it.

const VCF = [
  "BEGIN:VCARD", "VERSION:3.0", "FN:ישראל ישראלי", "TEL;type=CELL:052-1234567", "TEL;type=HOME:03-5551234", "END:VCARD",
  "BEGIN:VCARD", "VERSION:3.0", "FN:דנה לוי", "TEL;type=CELL:054-7654321", "END:VCARD",
  "BEGIN:VCARD", "VERSION:3.0", "FN:אבי כהן", "TEL;type=CELL:050-1112222", "END:VCARD",
].join("\r\n");

async function upload(container, text = VCF) {
  const input = container.querySelector('input[type="file"]');
  const file = new File([text], "contacts.vcf", { type: "text/vcard" });
  await act(async () => { fireEvent.change(input, { target: { files: [file] } }); });
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
}
const btn = (re) => screen.getAllByRole("button").find(b => re.test(b.textContent));

afterEach(() => { delete globalThis.navigator.contacts; localStorage.clear(); });

describe("ContactsPicker", () => {
  it("before a file: upload is offered, the Android picker only where it exists", () => {
    render(<ContactsPicker onPicked={() => {}} onCancel={() => {}} />);
    expect(btn(/העלו קובץ אנשי קשר/)).toBeTruthy();
    expect(btn(/בחרו ישר מאנשי הקשר/)).toBeFalsy();
  });

  it("list mode: tick two, set a count and companion names, continue → rows for the review", async () => {
    const onPicked = vi.fn();
    const { container } = render(<ContactsPicker onPicked={onPicked} onCancel={() => {}} existingGuests={[{ name: "דנה לוי", phone: "" }]} />);
    await upload(container);
    expect(screen.getByText("3 אנשי קשר")).toBeTruthy();
    // Already on the guest list → marked.
    expect(screen.getAllByText("כבר ברשימה")).toHaveLength(1);

    const boxes = () => [...container.querySelectorAll('ul input[type="checkbox"]')];
    // Hebrew order: אבי, דנה, ישראל.
    act(() => { boxes()[2].click(); });
    act(() => { boxes()[0].click(); });
    const more = screen.getAllByRole("button", { name: "יותר" });
    act(() => { more[1].click(); });   // ישראל → 2
    act(() => { screen.getAllByRole("button", { name: "יותר" })[1].click(); });   // → 3
    fireEvent.change(screen.getByLabelText("שמות המצטרפים — ישראל ישראלי"), { target: { value: "מיכל, אורי" } });
    expect(screen.getByText(/נבחרו 2 · 4 מקומות/)).toBeTruthy();

    act(() => { btn(/המשך לבדיקה/).click(); });
    expect(onPicked).toHaveBeenCalledWith([
      { name: "אבי כהן", phone: "0501112222", count: 1, companions: [], notes: "" },
      { name: "ישראל ישראלי", phone: "0521234567", count: 3, companions: ["מיכל", "אורי"], notes: "טלפון נוסף: 035551234" },
    ]);
  });

  it("search narrows by name and by digits", async () => {
    const { container } = render(<ContactsPicker onPicked={() => {}} onCancel={() => {}} />);
    await upload(container);
    const search = screen.getByLabelText("חיפוש באנשי הקשר");
    fireEvent.change(search, { target: { value: "דנה" } });
    expect(container.querySelectorAll("ul li")).toHaveLength(1);
    fireEvent.change(search, { target: { value: "111" } });
    expect(container.querySelector("ul li").textContent).toMatch(/אבי כהן/);
  });

  it("one at a time: invite with a count, skip, undo, keyboard arrows, then continue", async () => {
    const onPicked = vi.fn();
    const { container } = render(<ContactsPicker onPicked={onPicked} onCancel={() => {}} />);
    await upload(container);
    act(() => { btn(/^לבחור בהחלקה$/).click(); });
    expect(screen.getByText("1 מתוך 3")).toBeTruthy();
    // אבי: 2 people, invite.
    act(() => { screen.getByRole("button", { name: "יותר" }).click(); });
    act(() => { btn(/^\s*מוזמן$/).click(); });
    // דנה: skip, then undo, then invite by keyboard.
    act(() => { btn(/לדלג/).click(); });
    expect(screen.getByText("3 מתוך 3")).toBeTruthy();
    act(() => { btn(/חזרה אחורה/).click(); });
    expect(screen.getByText("2 מתוך 3")).toBeTruthy();
    const card = container.querySelector('[tabindex="0"]');
    act(() => { fireEvent.keyDown(card, { key: "ArrowRight" }); });
    // ישראל: skip by keyboard.
    act(() => { fireEvent.keyDown(container.querySelector('[tabindex="0"]'), { key: "ArrowLeft" }); });
    expect(screen.getByText(/עברתם על כל אנשי הקשר/)).toBeTruthy();
    act(() => { btn(/המשך לבדיקה/).click(); });
    expect(onPicked.mock.calls[0][0].map(r => [r.name, r.count])).toEqual([["אבי כהן", 2], ["דנה לוי", 1]]);
  });

  it("the Android picker: whoever it returns starts ticked", async () => {
    globalThis.navigator.contacts = {
      select: vi.fn().mockResolvedValue([
        { name: ["מיכל"], tel: ["+972 52-000-1111"] },
        { name: ["תמר"], tel: [] },
      ]),
    };
    const onPicked = vi.fn();
    render(<ContactsPicker onPicked={onPicked} onCancel={() => {}} />);
    await act(async () => { btn(/בחרו ישר מאנשי הקשר/).click(); });
    expect(globalThis.navigator.contacts.select).toHaveBeenCalledWith(["name", "tel"], { multiple: true });
    expect(screen.getByText(/נבחרו 2/)).toBeTruthy();
    act(() => { btn(/המשך לבדיקה/).click(); });
    expect(onPicked.mock.calls[0][0].map(r => r.phone)).toEqual(["0520001111", ""]);
  });

  it("a file that is not contacts says so", async () => {
    const { container } = render(<ContactsPicker onPicked={() => {}} onCancel={() => {}} />);
    await upload(container, "שם,טלפון\nדנה,050");
    expect(screen.getByRole("alert").textContent).toMatch(/לא מצאנו אנשי קשר/);
  });

  // Owner 11.12: "חשוב שזה ישמור את מה שהם עושים, כי למחוק את מה שעשו תמיד
  // יש להם אופציה".
  it("what was picked survives leaving and coming back — same card, same picks", async () => {
    const first = render(<ContactsPicker draftKey="contactsDraft:event:e1" onPicked={() => {}} onCancel={() => {}} />);
    await upload(first.container);
    act(() => { btn(/^לבחור בהחלקה$/).click(); });
    act(() => { screen.getByRole("button", { name: "יותר" }).click(); });
    act(() => { btn(/^\s*מוזמן$/).click(); });
    act(() => { btn(/לדלג/).click(); });
    expect(screen.getByText("3 מתוך 3")).toBeTruthy();
    first.unmount();

    render(<ContactsPicker draftKey="contactsDraft:event:e1" onPicked={() => {}} onCancel={() => {}} />);
    expect(screen.getByText("3 אנשי קשר")).toBeTruthy();
    expect(screen.getByText("3 מתוך 3")).toBeTruthy();
    expect(screen.getByText(/נבחרו 1 · 2 מקומות/)).toBeTruthy();
    expect(screen.getByText(/הבחירה נשמרת במכשיר/)).toBeTruthy();
  });

  it("'להתחיל מחדש' asks first, then clears the saved picks", async () => {
    const { container } = render(<ContactsPicker draftKey="contactsDraft:event:e1" onPicked={() => {}} onCancel={() => {}} />);
    await upload(container);
    act(() => { container.querySelectorAll('ul input[type="checkbox"]')[0].click(); });
    expect(localStorage.getItem("contactsDraft:event:e1")).toMatch(/"picks":\{"c0"/);
    await act(async () => { btn(/^להתחיל מחדש$/).click(); });
    await act(async () => { btn(/^למחוק ולהתחיל מחדש$/).click(); });
    expect(btn(/העלו קובץ אנשי קשר/)).toBeTruthy();
    expect(localStorage.getItem("contactsDraft:event:e1")).toBeNull();
  });

  it("the count says what it counts: 'כמות מוזמנים', then 'סך הכל N אנשים'", async () => {
    const { container } = render(<ContactsPicker onPicked={() => {}} onCancel={() => {}} />);
    await upload(container);
    act(() => { container.querySelectorAll('ul input[type="checkbox"]')[0].click(); });
    expect(screen.getByText("כמות מוזמנים")).toBeTruthy();
    expect(screen.getByRole("group", { name: /^כמות מוזמנים — / })).toBeTruthy();
    act(() => { screen.getByRole("button", { name: "יותר" }).click(); });
    act(() => { screen.getByRole("button", { name: "יותר" }).click(); });
    expect(screen.getByText("סך הכל 3 אנשים")).toBeTruthy();
    expect(screen.queryByText("כמות מוזמנים")).toBeNull();
  });

  // 192 G-24: a foreign contact's number keeps its "+" now — and a guest
  // already on the list with the same number typed without it is still found.
  it("a foreign number already on the list is still marked, + or not", async () => {
    const foreign = ["BEGIN:VCARD", "VERSION:3.0", "FN:Avi Smith", "TEL:+1 212 555 1234", "END:VCARD"].join("\r\n");
    const { container } = render(<ContactsPicker onPicked={() => {}} onCancel={() => {}} existingGuests={[{ name: "דוד", phone: "12125551234" }]} />);
    await upload(container, foreign);
    expect(screen.getAllByText("כבר ברשימה")).toHaveLength(1);
  });
});

/* 192 — G-11 / G-08. The phone's contacts app shows "+972 52-…"; searching
 * that found nothing, a reversed name found nothing, and a guest typed with
 * +972 was not recognised as the contact already on the list. */
describe("ContactsPicker — searching the way the phone shows it (192)", () => {
  it("finds +972 52…, 972…, 00972… and a name in either order", async () => {
    const { container } = render(<ContactsPicker onPicked={() => {}} onCancel={() => {}} />);
    await upload(container);
    const search = screen.getByLabelText("חיפוש באנשי הקשר");
    const names = () => [...container.querySelectorAll("ul li")].map(li => li.textContent);
    fireEvent.change(search, { target: { value: "+972 52" } });
    expect(names()).toHaveLength(1);
    expect(names()[0]).toMatch(/ישראל ישראלי/);
    fireEvent.change(search, { target: { value: "00972-54-765" } });
    expect(names()[0]).toMatch(/דנה לוי/);
    fireEvent.change(search, { target: { value: "972" } });
    expect(names()).toHaveLength(3);
    fireEvent.change(search, { target: { value: "כהן אבי" } });
    expect(names()).toHaveLength(1);
    expect(names()[0]).toMatch(/אבי כהן/);
  });

  it("a guest typed as +972… is the contact already on the list", async () => {
    const { container } = render(<ContactsPicker onPicked={() => {}} onCancel={() => {}} existingGuests={[{ name: "דנה ל.", phone: "+972 54-765-4321" }]} />);
    await upload(container);
    expect(screen.getAllByText("כבר ברשימה")).toHaveLength(1);
  });
});

/* 192 — G-10. In swipe mode "מוזמן" sat on the LEFT while the hint said
 * "ימינה — מוזמן", and a left swipe on a contact picked earlier in the list
 * took the pick (seats, names) back without a word. */
describe("ContactsPicker — one at a time, after picking in the list (192)", () => {
  it("'מוזמן' comes first in the row (the right side in RTL), where the invite swipe goes", async () => {
    const { container } = render(<ContactsPicker onPicked={() => {}} onCancel={() => {}} />);
    await upload(container);
    act(() => { btn(/^לבחור בהחלקה$/).click(); });
    const decide = [...container.querySelectorAll("button")].filter(b => /^\s*(מוזמן|לדלג)$/.test(b.textContent));
    expect(decide.map(b => b.textContent.trim())).toEqual(["מוזמן", "לדלג"]);
  });

  it("a card picked earlier says so, and skipping it says it was taken back — with the way back", async () => {
    const { container } = render(<ContactsPicker onPicked={() => {}} onCancel={() => {}} />);
    await upload(container);
    // Pick the first contact (אבי) in the list, with 3 seats.
    act(() => { container.querySelectorAll('ul input[type="checkbox"]')[0].click(); });
    act(() => { screen.getAllByRole("button", { name: "יותר" })[0].click(); });
    act(() => { screen.getAllByRole("button", { name: "יותר" })[0].click(); });
    expect(screen.getByText(/נבחרו 1 · 3 מקומות/)).toBeTruthy();
    act(() => { btn(/^לבחור בהחלקה$/).click(); });
    expect(screen.getByText("נבחר כבר · 3 מקומות")).toBeTruthy();
    act(() => { btn(/לדלג/).click(); });
    expect(screen.getByText(/אבי כהן הוסר\/ה מהבחירה/)).toBeTruthy();
    act(() => { btn(/להחזיר/).click(); });
    expect(screen.getByText(/נבחרו 1 · 3 מקומות/)).toBeTruthy();
  });
});
