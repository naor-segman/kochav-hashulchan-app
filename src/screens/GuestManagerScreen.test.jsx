// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { render, screen, fireEvent, within, waitFor } from "../test/dom.js";
import { AuthProvider } from "../hooks/useAuth.js";
import GuestManagerScreen from "./GuestManagerScreen.jsx";

/* These tests are about the list itself — 250 rows, adding, scrolling — not
 * about the package. Signed out, a draft is the free package (100 records,
 * blocked at 100 since 30.12), so the records cap is taken out of the way
 * here; it is measured in GuestManagerScreen.records.test.jsx. */
vi.mock("../hooks/useRecordsRoom.js", () => ({
  useRecordsRoom: () => ({ ready: false, plan: null, paid: null, usedIds: [], allowance: null, used: 0, room: Infinity, full: false, over: false }),
}));

/**
 * The guest edit form, which is bug class 3 — "a field ABSENT from an incoming
 * record read as an instruction to CLEAR it" — wearing a different hat.
 *
 * A guest row is the only place in this product where a host types something
 * nothing else can reconstruct: a companion's name is not derivable from
 * anything. The form seeds itself from a SUBSET of the row and writes a row
 * back, and it is one careless `Object.assign` away from erasing everything it
 * did not think to copy. It has already cost the owner eight hand-typed names
 * once — the root cause was the collab RPC, but this form was one line away
 * from being the second cause, which is why utils/guestForm.js exists.
 *
 * guestForm.test.js already pins those rules as pure functions. What it CANNOT
 * pin is that this screen still calls them: `applyGuestForm(g, form, group)`
 * "simplified" to `{ ...g, ...form }` passes every existing test in the repo and
 * destroys `arrived`, `arrivedSeats` and the gift recorded at the door. That
 * wiring is what these tests hold.
 */

// A guest carrying three kinds of field the form does NOT own:
//   • answers given at the door        — arrived / arrivedSeats
//   • money recorded on the day        — gift
//   • companion names past the seat count, which the form renders none of
const SEATED_FAMILY = {
  id: "g1",
  name: "משפחת כהן",
  phone: "050-1111111",
  side: "bride",
  group: "משפחה קרובה",
  count: 4,
  companions: ["רותי", "יובל", "נועם", "אורי", "שירה"],
  notes: "אלרגיה לאגוזים",
  rsvp: "confirmed",
  meal: "regular",
  arrived: true,
  arrivedSeats: [0, 1],
  gift: 1200,
  checkedInAt: 1750000000000,
};

const EV = {
  id: "e1",
  name: "החתונה של דנה ויוסי",
  type: "חתונה",
  guests: [SEATED_FAMILY],
  tables: [],
  seating: {},
  constraints: [],
  customGroups: [],
  tokens: {},
};

/** Render, then apply whatever updater patchEvent was handed, and return the row. */
function renderGuests(over = {}) {
  const patchEvent = vi.fn();
  const showToast = vi.fn();
  const tree = (ev) => (
    <AuthProvider>
      <GuestManagerScreen
        activeEvent={ev}
        patchEvent={patchEvent}
        go={vi.fn()}
        showToast={showToast}
      />
    </AuthProvider>
  );
  const { rerender } = render(tree({ ...EV, ...over }));
  const applyLast = () => {
    const updater = patchEvent.mock.calls.at(-1)[0];
    return typeof updater === "function" ? updater({ ...EV, ...over }) : updater;
  };
  // Simulates a cloud/collab sync landing while the form is open — the SAME
  // mounted component, new props. A second render() would leave the first copy
  // in the document and every query would match twice.
  const syncTo = (next) => rerender(tree({ ...EV, ...over, ...next }));
  return { patchEvent, showToast, applyLast, syncTo };
}

// The edit button scrolls the form into view; jsdom has no layout and logs
// "Not implemented" for every click otherwise.
window.scrollTo = () => {};

const startEditing = () => fireEvent.click(screen.getByText("עריכה"));
// The edit form opens under the row (192), next to the add form at the top —
// two forms on the page, so queries about the edit go through this.
const editor = () => screen.getByRole("group", { name: /^עריכת אורח/ });
const save = () => fireEvent.click(screen.getByText("שמרו שינויים"));

describe("GuestManagerScreen — editing a guest must not blank what the form never asked about", () => {
  it("keeps arrival, gift and check-in time through a name edit", () => {
    // The event is running, the greeter has checked two of the four seats in,
    // ₪1200 is recorded — and the host fixes a typo in the name. A spread of
    // the form over the row deletes all of it, silently, mid-event.
    const { applyLast } = renderGuests();
    startEditing();
    fireEvent.change(screen.getByDisplayValue("משפחת כהן"), { target: { value: "משפחת כהן־לוי" } });
    save();

    const g = applyLast().guests[0];
    expect(g.name).toBe("משפחת כהן־לוי");
    expect(g.arrived).toBe(true);
    expect(g.arrivedSeats).toEqual([0, 1]);
    expect(g.gift).toBe(1200);
    expect(g.checkedInAt).toBe(1750000000000);
  });

  it("keeps companion names the form does not even render", () => {
    // count is 4, so the form draws THREE companion boxes. Positions 4 and 5
    // exist because the host once reserved six chairs and later lowered it.
    // Saving must not be the thing that finally deletes those two names.
    const { applyLast } = renderGuests();
    startEditing();
    expect(screen.getAllByLabelText(/שם המצטרף/)).toHaveLength(3);

    fireEvent.change(screen.getByDisplayValue("אלרגיה לאגוזים"), { target: { value: "אלרגיה לאגוזים ולגלוטן" } });
    save();

    expect(applyLast().guests[0].companions).toEqual(["רותי", "יובל", "נועם", "אורי", "שירה"]);
  });

  it("changes ONE companion and leaves the other positions byte-identical", () => {
    // The owner's own complaint: "אם אני רוצה לשנות מלווה אחד אני צריך להקליד
    // שוב את כל השאר". Position is meaning — "מלווה 2" is always the second
    // seat — so a rebuild-the-array edit shifts every name after it.
    const { applyLast } = renderGuests();
    startEditing();
    fireEvent.change(screen.getByDisplayValue("יובל"), { target: { value: "יובל כהן" } });
    save();

    expect(applyLast().guests[0].companions).toEqual(["רותי", "יובל כהן", "נועם", "אורי", "שירה"]);
  });

  it("touches only the edited row and leaves the rest of the list alone", () => {
    const other = { id: "g2", name: "דוד", side: "groom", group: "חברים", count: 1, arrived: true };
    const { applyLast } = renderGuests({ guests: [SEATED_FAMILY, other] });
    fireEvent.click(screen.getAllByText("עריכה")[0]);
    fireEvent.change(screen.getByDisplayValue("משפחת כהן"), { target: { value: "כהן" } });
    save();

    const out = applyLast().guests;
    expect(out).toHaveLength(2);
    expect(out[1]).toEqual(other);
  });

  it("writes the form's TEXT fields through the converter, not raw off the inputs", () => {
    // The screen must round-trip the form through applyGuestForm rather than
    // spreading it over the row. That is easy to "simplify" to
    // `{...g, ...form}` — which keeps arrival and companions in THIS fixture,
    // so the obvious assertions above cannot see it — and it is still wrong in
    // two ways that reach real screens:
    //   • an <input type="number"> hands back a STRING. `estGift: "800"` sums
    //     as string concatenation on the budget screen, so two guests at 800
    //     and 500 become 800500 of expected income.
    //   • the name goes in untrimmed, so " כהן " sorts and dedupes as its own
    //     distinct guest.
    const { applyLast } = renderGuests();
    startEditing();
    fireEvent.change(screen.getByDisplayValue("משפחת כהן"), { target: { value: "  משפחת לוי  " } });
    fireEvent.change(within(editor()).getByPlaceholderText("0"), { target: { value: "800" } });
    save();

    const g = applyLast().guests[0];
    expect(g.name).toBe("משפחת לוי");
    expect(g.estGift).toBe(800);
    expect(typeof g.estGift).toBe("number");
  });

  it("writes the seat count as a number and the row as ONE row", () => {
    // The row/seat invariant at the point of entry. `count` is chairs; the row
    // is still one record. A screen that added `count` rows instead would look
    // fine on this form and wreck every total downstream.
    const { applyLast } = renderGuests();
    startEditing();
    fireEvent.change(screen.getByDisplayValue("4"), { target: { value: "6" } });
    save();

    const out = applyLast().guests;
    expect(out).toHaveLength(1);
    expect(out[0].count).toBe(6);
    expect(typeof out[0].count).toBe("number");
  });

  it("shows a row's seat count in the list as SEATS, not as a row count", () => {
    // "+3" is the companions badge, "4 מקומות" is the chair count. A row of
    // four people that reads "1 מקומות" is the same class of error as the hub's.
    renderGuests();
    expect(screen.getByText("+3")).toBeInTheDocument();
    expect(screen.getByText(/4 מקומות/)).toBeInTheDocument();
  });

  it("refuses to save a blank name instead of writing an empty row", () => {
    const { patchEvent, showToast } = renderGuests();
    startEditing();
    fireEvent.change(screen.getByDisplayValue("משפחת כהן"), { target: { value: "   " } });
    save();

    // Said next to the field, with the cursor in it (136 stage D: "שגיאה ליד
    // השדה") — it was a toast at the bottom of the screen.
    const name = within(editor()).getByPlaceholderText("שם ושם משפחה");
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(name.getAttribute("aria-describedby")).textContent).toMatch(/שם האורח/);
    expect(document.activeElement).toBe(name);
    expect(showToast).not.toHaveBeenCalledWith(expect.anything(), "err");
    expect(patchEvent).not.toHaveBeenCalled();
  });

  it("a companion seat with no name is flagged at the seat, not in a toast", () => {
    const { patchEvent, showToast } = renderGuests({ guests: [] });
    fireEvent.change(screen.getByPlaceholderText("שם ושם משפחה"), { target: { value: "רון" } });
    fireEvent.change(document.querySelector('input[type=number]'), { target: { value: "2" } });
    fireEvent.click(screen.getByText("+ הוסיפו אורח"));
    const seat = screen.getByLabelText("שם המצטרף 1");
    expect(seat.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(seat);
    expect(screen.getByRole("alert").textContent).toMatch(/העיקר שיהיה שם לכל מקום/);
    expect(showToast).not.toHaveBeenCalledWith(expect.anything(), "err");
    expect(patchEvent).not.toHaveBeenCalled();
  });

  it("refuses to resurrect a guest that was deleted from another device mid-edit", () => {
    // The row is loaded into the form, the collab table deletes it, the host
    // presses save. Writing the form back would recreate a guest the host
    // already removed — and it would come back with no arrival state.
    // The form lives under the row now (192), so it goes with the row — and
    // the host is told, instead of finding out when nothing happens.
    const { patchEvent, syncTo } = renderGuests();
    startEditing();
    syncTo({ guests: [] });          // the delete arrives while the form is open

    expect(screen.queryByText("שמרו שינויים")).toBeNull();
    expect(screen.getByRole("alert").textContent).toMatch(/נמחק מהרשימה בזמן העריכה/);
    expect(patchEvent).not.toHaveBeenCalled();
  });
});

describe("GuestManagerScreen — adding guests", () => {
  // The paste no longer commits on one click. It goes through a review step —
  // "this is what I understood" — because no parser on free text is ever 100%
  // and the fix for that is not a better guess, it is letting the host see the
  // guess before it becomes their guest list. These walk the real two steps.
  const pasteAndReview = (text) => {
    fireEvent.click(screen.getByText("להדביק רשימה שכבר יש לכם"));
    const box = screen.getByLabelText("הדביקו כאן את רשימת השמות");
    fireEvent.change(box, { target: { value: text } });
    fireEvent.click(screen.getByText(/בדקו .* לפני ההוספה/));
  };

  it("adds a pasted list as one row per line, each row one seat", () => {
    // parseGuestList is tested on its own; this pins that the screen turns each
    // parsed line into a ROW with count 1, rather than folding them together.
    const { applyLast } = renderGuests({ guests: [] });
    pasteAndReview("דנה כהן, 050-1234567\nיוסי לוי\nרותי");
    fireEvent.click(screen.getByText(/הוסיפו 3 אורחים/));

    const out = applyLast().guests;
    expect(out).toHaveLength(3);
    expect(out.map(g => g.count)).toEqual([1, 1, 1]);
    expect(out[0].name).toBe("דנה כהן");
    expect(out[0].phone).toBe("0501234567");   // parseGuestList strips separators
  });

  it("nothing reaches the guest list until the host confirms", () => {
    // The whole point. Pasting used to BE importing.
    const { patchEvent } = renderGuests({ guests: [] });
    pasteAndReview("דנה כהן\nיוסי לוי");
    expect(patchEvent).not.toHaveBeenCalled();
    expect(screen.getByText("ככה הבנתי את הרשימה")).toBeTruthy();
  });

  it("a row the host corrects is imported as CORRECTED", () => {
    const { applyLast } = renderGuests({ guests: [] });
    pasteAndReview("דנה כהן\nיוסי לוי");
    fireEvent.change(screen.getByLabelText("שם, שורה 1"), { target: { value: "דנה לוי" } });
    fireEvent.click(screen.getByText(/הוסיפו 2 אורחים/));
    expect(applyLast().guests.map(g => g.name)).toEqual(["דנה לוי", "יוסי לוי"]);
  });

  it("a row the host removes is not imported at all", () => {
    const { applyLast } = renderGuests({ guests: [] });
    pasteAndReview("דנה כהן\nיוסי לוי");
    fireEvent.click(screen.getByLabelText("הסירו את דנה כהן מהייבוא"));
    fireEvent.click(screen.getByText(/הוסיפו אורח אחד/));   // not "1 אורחים"
    expect(applyLast().guests.map(g => g.name)).toEqual(["יוסי לוי"]);
  });

  it("cancelling the review goes back to the paste box, list intact", () => {
    const { patchEvent } = renderGuests({ guests: [] });
    pasteAndReview("דנה כהן");
    fireEvent.click(screen.getByText("חזרה לרשימה"));
    expect(screen.getByLabelText("הדביקו כאן את רשימת השמות").value).toBe("דנה כהן");
    expect(patchEvent).not.toHaveBeenCalled();
  });

  it("carries real CSS Modules classes on the guest rows", () => {
    // Bug class 9 at screen scale: screenBase.module.css is shared by every
    // screen, so one rename there strips the layout off all of them at once and
    // nothing throws.
    const { container } = render(
      <AuthProvider>
        <GuestManagerScreen activeEvent={EV} patchEvent={vi.fn()} go={vi.fn()} showToast={vi.fn()} />
      </AuthProvider>
    );
    expect(container.innerHTML).not.toContain('class="undefined"');
    expect(container.innerHTML).not.toContain("undefined ");
  });
});

describe("GuestManagerScreen — meal chips count meals (107)", () => {
  it("counts seats of guests who are coming, not rows", () => {
    const ev = {
      id: "e1", name: "החתונה", type: "חתונה", tables: [], seating: {}, constraints: [], tokens: {},
      guests: [
        { id: "a", name: "משפחת כהן", side: "bride", group: "משפחה", count: 4, meal: "vegetarian", rsvp: "confirmed" },
        { id: "b", name: "דנה",       side: "groom", group: "חברים", count: 1, meal: "vegetarian", rsvp: "pending" },
        { id: "c", name: "יוסי",      side: "groom", group: "חברים", count: 2, meal: "vegetarian", rsvp: "declined" },
        { id: "d", name: "רון",       side: "bride", group: "חברים", count: 1, meal: "regular",    rsvp: "confirmed" },
      ],
    };
    render(<AuthProvider><GuestManagerScreen activeEvent={ev} patchEvent={vi.fn()} go={vi.fn()} showToast={vi.fn()} /></AuthProvider>);
    // 4 + 1 coming; the declined 2 eat nothing. Rows would say 3.
    const chips = [...document.querySelectorAll("[class*=statChip]")].map(el => el.textContent.replace(/\s+/g, " ").trim());
    expect(chips).toContain("5 מנות צמחוני");
    expect(chips).toContain("1 מנה רגיל");
  });

  it("says the meal count includes guests who have not answered yet (ב3, owner 2.10)", () => {
    const ev = {
      id: "e1", name: "החתונה", type: "חתונה", tables: [], seating: {}, constraints: [], tokens: {},
      guests: [
        { id: "a", name: "משפחת כהן", side: "bride", group: "משפחה", count: 4, meal: "vegetarian", rsvp: "confirmed" },
        { id: "b", name: "דנה",       side: "groom", group: "חברים", count: 1, meal: "vegetarian", rsvp: "pending" },
        { id: "e", name: "משפחת לוי", side: "groom", group: "חברים", count: 2, meal: "regular",    rsvp: "maybe" },
      ],
    };
    render(<AuthProvider><GuestManagerScreen activeEvent={ev} patchEvent={vi.fn()} go={vi.fn()} showToast={vi.fn()} /></AuthProvider>);
    const chips = [...document.querySelectorAll("[class*=statChip]")].map(el => el.textContent.replace(/\s+/g, " ").trim());
    expect(chips).toContain("כולל 3 מקומות שעוד לא ענו");
  });

  /* audit 3.10, C7: the door marks arrival only — the gift field left the
   * entrance screen — so the header must not promise it records gifts. */
  it("the header says the door records who came, not what they gave", () => {
    render(<AuthProvider><GuestManagerScreen activeEvent={EV} patchEvent={vi.fn()} go={vi.fn()} showToast={vi.fn()} /></AuthProvider>);
    expect(screen.getByText(/מי באמת הגיע נרשם ביום האירוע, בעמדת הכניסה\./)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/ומה הוא נתן/);
  });
});

describe("GuestManagerScreen — an error does not follow the host into an edit (review 6.10)", () => {
  it("opening a guest for editing does not carry the add form's empty-name error", () => {
    // Since 192 the add form and the edit form are two forms: the add form's
    // error stays where it was made, and the edit form opens clean.
    renderGuests();
    fireEvent.click(screen.getByText("+ הוסיפו אורח"));
    expect(screen.getByRole("alert").textContent).toMatch(/בלי שם אי אפשר לשמור/);
    startEditing();
    expect(within(editor()).queryByRole("alert")).toBeNull();
    expect(screen.getByDisplayValue("משפחת כהן").getAttribute("aria-invalid")).not.toBe("true");
  });
});

describe("GuestManagerScreen — the seat count shows what will be saved (review 6.10)", () => {
  it("99 shows 50, 0 shows 1", () => {
    renderGuests();
    const input = document.querySelector("input[type=number][max=\"50\"]");
    fireEvent.change(input, { target: { value: "99" } });
    expect(input.value).toBe("50");
    fireEvent.change(input, { target: { value: "0" } });
    expect(input.value).toBe("1");
  });
});

/* 192 — G-01 / M-02 / AV-01. Editing threw the host to the top of a 25,000px
 * page (window.scrollTo(0, 0)), left the keyboard focus down in the list, and
 * after saving the host was ~28 screens from their row. The form now opens
 * under the row it edits and hands the focus back to that row. */
describe("GuestManagerScreen — editing keeps your place in the list (192)", () => {
  const ROWS = Array.from({ length: 6 }, (_, i) => ({
    id: "r" + i, name: "אורח " + i, side: "bride", group: "חברים", count: 1,
  }));

  it("opens the form right under the row, with the cursor in its name field, and never jumps to the top", () => {
    const scrolled = vi.spyOn(window, "scrollTo");
    renderGuests({ guests: ROWS });
    const btn = screen.getByRole("button", { name: "עריכה: אורח 4" });
    fireEvent.click(btn);

    const form = editor();
    const row = btn.closest("[data-gid]");
    expect(row.nextElementSibling).toBe(form);
    expect(document.activeElement).toBe(within(form).getByPlaceholderText("שם ושם משפחה"));
    expect(document.activeElement.value).toBe("אורח 4");
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(scrolled).not.toHaveBeenCalled();
    scrolled.mockRestore();
  });

  it("Escape cancels, and the focus goes back to the row's own edit button", async () => {
    const { patchEvent } = renderGuests({ guests: ROWS });
    fireEvent.click(screen.getByRole("button", { name: "עריכה: אורח 3" }));
    fireEvent.change(within(editor()).getByDisplayValue("אורח 3"), { target: { value: "שונה" } });
    fireEvent.keyDown(document.activeElement, { key: "Escape" });

    expect(screen.queryByRole("group", { name: /^עריכת אורח/ })).toBeNull();
    expect(patchEvent).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "עריכה: אורח 3" })));
  });

  it("saving returns the focus to the edited row, not to the add form at the top", async () => {
    const { applyLast } = renderGuests({ guests: ROWS });
    fireEvent.click(screen.getByRole("button", { name: "עריכה: אורח 5" }));
    fireEvent.change(within(editor()).getByDisplayValue("אורח 5"), { target: { value: "אורח חמש" } });
    fireEvent.click(within(editor()).getByText("שמרו שינויים"));

    expect(applyLast().guests[5].name).toBe("אורח חמש");
    // The prop has not been re-fed in this harness, so the row still carries
    // its old name — what matters is WHICH element holds the focus.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "עריכה: אורח 5" })));
    expect(document.activeElement).not.toBe(screen.getByPlaceholderText("שם ושם משפחה"));
  });

  it("while a guest's form is open, the phone's sticky search bar lets go of the top (192 regression)", async () => {
    // Stuck at top 62px it covered the editor's heading and side buttons on
    // an iPhone 13 (the name field was centred, the 64px bar sat on the rest).
    const { readFileSync } = await import("node:fs");
    const css = readFileSync("src/screens/GuestManagerScreen.module.css", "utf8");
    const phone = css.slice(css.indexOf("@media (max-width: 767px) {"));
    expect(phone).toMatch(/\.filterBarEditing\s*\{\s*position:\s*static;/);
    renderGuests({ guests: ROWS });
    const bar = document.querySelector("[data-tour='guests.filter']");
    expect(bar.className).not.toMatch(/filterBarEditing/);
    fireEvent.click(screen.getByRole("button", { name: "עריכה: אורח 2" }));
    expect(bar.className).toMatch(/filterBarEditing/);
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(bar.className).not.toMatch(/filterBarEditing/);
  });

  it("a half-typed new guest in the add form survives editing another row", () => {
    renderGuests({ guests: ROWS });
    const addName = screen.getByPlaceholderText("שם ושם משפחה");
    fireEvent.change(addName, { target: { value: "דנה בהקלדה" } });
    fireEvent.click(screen.getByRole("button", { name: "עריכה: אורח 1" }));
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(addName.value).toBe("דנה בהקלדה");
  });
});

/* 192 — G-18 / M-23. "return" added a guest only from the name field: in the
 * phone or a companion's field it did nothing, the phone keyboard was given no
 * hint, and the seat count opened the full keyboard on iOS. */
describe("GuestManagerScreen — the keyboard's action key adds from every field (192)", () => {
  it("Enter in the phone field adds the guest", () => {
    const { applyLast } = renderGuests({ guests: [] });
    fireEvent.change(screen.getByPlaceholderText("שם ושם משפחה"), { target: { value: "אבי פרץ" } });
    const phone = screen.getByPlaceholderText("052-1234567");
    fireEvent.change(phone, { target: { value: "0521234567" } });
    fireEvent.keyDown(phone, { key: "Enter" });
    expect(applyLast().guests.map(g => g.name)).toEqual(["אבי פרץ"]);
  });

  it("Enter in a companion's field adds the guest with that companion", () => {
    const { applyLast } = renderGuests({ guests: [] });
    fireEvent.change(screen.getByPlaceholderText("שם ושם משפחה"), { target: { value: "רון" } });
    fireEvent.change(document.querySelector("input[type=number][max='50']"), { target: { value: "2" } });
    const seat = screen.getByLabelText("שם המצטרף 1");
    fireEvent.change(seat, { target: { value: "מיכל" } });
    fireEvent.keyDown(seat, { key: "Enter" });
    expect(applyLast().guests[0]).toMatchObject({ name: "רון", count: 2, companions: ["מיכל"] });
  });

  it("tells the phone keyboard what its action key does, and asks for digits where digits go", () => {
    renderGuests({ guests: [] });
    const add = screen.getByPlaceholderText("שם ושם משפחה");
    expect(add.getAttribute("enterkeyhint")).toBe("next");
    expect(screen.getByPlaceholderText("052-1234567").getAttribute("enterkeyhint")).toBe("next");
    const count = document.querySelector("input[type=number][max='50']");
    expect(count.getAttribute("inputmode")).toBe("numeric");
    expect(screen.getByPlaceholderText("0").getAttribute("inputmode")).toBe("numeric");
  });
});

/* 192 — G-08. "abc" in the phone field was saved and got a WhatsApp button
 * that opened wa.me with no recipient. */
describe("GuestManagerScreen — a phone that is not a number (192)", () => {
  it("is refused at the field, with the cursor in it", () => {
    const { patchEvent } = renderGuests({ guests: [] });
    fireEvent.change(screen.getByPlaceholderText("שם ושם משפחה"), { target: { value: "טל" } });
    const phone = screen.getByPlaceholderText("052-1234567");
    fireEvent.change(phone, { target: { value: "abc" } });
    fireEvent.click(screen.getByText("+ הוסיפו אורח"));
    expect(phone.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(phone.getAttribute("aria-describedby")).textContent).toMatch(/ספרות/);
    expect(document.activeElement).toBe(phone);
    expect(patchEvent).not.toHaveBeenCalled();
  });

  it("a guest stored with a partial phone can still have their answer changed — the phone untouched (192 regression)", () => {
    const { applyLast } = renderGuests({ guests: [
      { id: "a", name: "טל", phone: "050-123", side: "bride", group: "חברים", count: 1, rsvp: "pending" },
    ] });
    fireEvent.click(screen.getByRole("button", { name: "עריכה: טל" }));
    fireEvent.change(within(editor()).getByDisplayValue("ממתין"), { target: { value: "confirmed" } });
    fireEvent.click(within(editor()).getByText("שמרו שינויים"));
    expect(screen.queryByText(/המספר קצר מדי/)).toBeNull();
    const saved = applyLast().guests[0];
    expect(saved.rsvp).toBe("confirmed");
    expect(saved.phone).toBe("050-123");
  });

  it("…but a phone typed into the edit form is still checked", () => {
    const { patchEvent } = renderGuests({ guests: [
      { id: "a", name: "טל", phone: "050-123", side: "bride", group: "חברים", count: 1, rsvp: "pending" },
    ] });
    fireEvent.click(screen.getByRole("button", { name: "עריכה: טל" }));
    fireEvent.change(within(editor()).getByDisplayValue("050-123"), { target: { value: "050-12" } });
    fireEvent.click(within(editor()).getByText("שמרו שינויים"));
    expect(within(editor()).getByText(/המספר קצר מדי/)).toBeTruthy();
    expect(patchEvent).not.toHaveBeenCalled();
  });

  it("a foreign number in the row is isolated LTR, so its '+' stays in front (192)", () => {
    renderGuests({ guests: [{ id: "a", name: "טל", phone: "+447911123", side: "bride", group: "חברים", count: 1 }] });
    const row = screen.getByRole("button", { name: "עריכה: טל" }).closest("[data-gid]");
    const bdi = [...row.querySelectorAll("bdi")].find(x => x.textContent === "+447911123");
    expect(bdi?.getAttribute("dir")).toBe("ltr");
  });

  it("a stored phone WhatsApp cannot open gets no WhatsApp button", () => {
    renderGuests({ guests: [
      { id: "a", name: "טל", phone: "abc", side: "bride", group: "חברים", count: 1 },
      { id: "b", name: "רון", phone: "052-1234567", side: "bride", group: "חברים", count: 1 },
    ] });
    expect(screen.queryByRole("button", { name: "וואטסאפ: טל" })).toBeNull();
    expect(screen.getByRole("button", { name: "וואטסאפ: רון" })).toBeInTheDocument();
  });
});

/* 192 — G-04 / G-16 / G-03. Re-importing a list already in (the host's own
 * Excel export, a second paste of the same WhatsApp list) flagged every row
 * "כבר ברשימה" and then added every row again. */
describe("GuestManagerScreen — importing a list that is partly in already (192)", () => {
  const LISTED = [
    { id: "a", name: "דנה כהן", phone: "0501234567", side: "bride", group: "חברים", count: 1 },
    { id: "b", name: "יוסי לוי", phone: "", side: "bride", group: "חברים", count: 1 },
  ];
  const paste = (text) => {
    fireEvent.click(screen.getByText("להדביק רשימה שכבר יש לכם"));
    fireEvent.change(screen.getByLabelText("הדביקו כאן את רשימת השמות"), { target: { value: text } });
    fireEvent.click(screen.getByText(/בדקו .* לפני ההוספה/));
  };

  it("leaves out who is already listed by default, and says so on the button and in the toast", () => {
    const { applyLast, showToast } = renderGuests({ guests: LISTED });
    paste("דנה כהן 050-1234567\nיוסי לוי\nרון אבן");
    const skip = screen.getByLabelText(/לא להוסיף את מי שכבר ברשימה \(2\)/);
    expect(skip.checked).toBe(true);
    fireEvent.click(screen.getByText(/הוסיפו אורח אחד/));
    expect(applyLast().guests.map(g => g.name)).toEqual(["דנה כהן", "יוסי לוי", "רון אבן"]);
    expect(showToast.mock.calls.at(-1)[0]).toMatch(/2 שכבר ברשימה לא נוספו שוב/);
  });

  it("unticked, everything goes in — the host's call", () => {
    const { applyLast } = renderGuests({ guests: LISTED });
    paste("דנה כהן\nרון אבן");
    fireEvent.click(screen.getByLabelText(/לא להוסיף את מי שכבר ברשימה/));
    fireEvent.click(screen.getByText(/הוסיפו 2 אורחים/));
    expect(applyLast().guests).toHaveLength(4);
  });

  it("all of them listed already: nothing to add, and the button says why", () => {
    renderGuests({ guests: LISTED });
    paste("דנה כהן\nיוסי לוי");
    const btn = screen.getByText("כולם כבר ברשימה").closest("button");
    expect(btn.disabled).toBe(true);
  });

  it("a row missing companion names is noted quietly, not painted as a problem (G-16)", () => {
    renderGuests({ guests: [] });
    paste("משפחת כהן +3\nדנה לוי\nיוסי לוי");
    const review = screen.getByText("ככה הבנתי את הרשימה").closest("div").parentElement;
    expect(review.textContent).not.toMatch(/שורות? מסומנ/);
    expect(review.textContent).toMatch(/לשורה אחת חסרים שמות של מי שמצטרף/);
    expect(review.querySelector("[class*='rowWarn']")).toBeNull();
  });

  it("'only the flagged rows' shows just those (G-03)", () => {
    renderGuests({ guests: LISTED });
    paste("דנה כהן\nרון אבן\nטל שמש\nנוי בר");
    const names = () => screen.getAllByLabelText(/^שם, שורה/).map(i => i.value);
    expect(names()).toHaveLength(4);
    fireEvent.click(screen.getByLabelText(/להציג רק את השורות המסומנות \(1\)/));
    expect(names()).toEqual(["דנה כהן"]);
  });
});

/* 192 — G-06. "220 סה״כ" when 476 people were invited: every pill counted
 * rows, and a family of five counted as one. */
describe("GuestManagerScreen — the header counts people (192)", () => {
  it("leads with the people invited, gives the rows apart, and counts answers and seats in people", () => {
    const guests = [
      { id: "a", name: "משפחת כהן", side: "bride", group: "משפחה", count: 5, rsvp: "confirmed" },
      { id: "b", name: "דנה", side: "groom", group: "חברים", count: 1, rsvp: "declined" },
      { id: "c", name: "יוסי", side: "groom", group: "חברים", count: 2, rsvp: "pending" },
    ];
    renderGuests({ guests, seating: { a: "t1" }, tables: [{ id: "t1", name: "שולחן 1", capacity: 10 }] });
    const pills = [...document.querySelector("[data-tour='guests.counts']").children].map(p => p.textContent.replace(/\s+/g, " ").trim());
    // Each with its unit (192 r3, AV-03): people are "אורחים", rows "רשומות".
    expect(pills).toEqual(["8אורחים הוזמנו", "3רשומות ברשימה", "5אורחים אישרו", "1אורח סירב", "5אורחים שובצו"]);
    const strip = [...document.querySelectorAll("[class*=statChip]")]
      .filter(el => el.className.split(/\s+/).some(c => /statChip$/.test(c)))
      .map(el => el.textContent.replace(/\s+/g, " ").trim());
    expect(strip[0]).toMatch(/^5 /);    // the bride's side: five people in one row
    expect(strip[1]).toMatch(/^3 /);
  });
});

/* 192 — G-14, on the screen: the search box finds a guest by phone and by a
 * companion's name, and a trailing space does not empty the list. */
describe("GuestManagerScreen — the search box (192)", () => {
  it("finds by phone, by companion, and ignores a trailing space", () => {
    renderGuests({ guests: [
      { id: "a", name: "מאיה ביטון", phone: "0527768476", side: "bride", group: "משפחה", count: 2, companions: ["זבולון"] },
      { id: "b", name: "דוד לוי", phone: "0501111111", side: "groom", group: "חברים", count: 1 },
    ] });
    const box = screen.getByRole("searchbox", { name: /^חיפוש אורח/ });
    const shown = () => screen.queryAllByRole("button", { name: /^מחקו: / }).map(b => b.getAttribute("aria-label"));
    fireEvent.change(box, { target: { value: "052776" } });
    expect(shown()).toEqual(["מחקו: מאיה ביטון"]);
    fireEvent.change(box, { target: { value: "זבולון" } });
    expect(shown()).toEqual(["מחקו: מאיה ביטון"]);
    fireEvent.change(box, { target: { value: "דוד לוי " } });
    expect(shown()).toEqual(["מחקו: דוד לוי"]);
  });
});

/* 192 — G-02: the list had one order (the order of adding) and a guest added
 * by hand went in last, unseen. */
describe("GuestManagerScreen — the list's order, and the guest just added (192)", () => {
  const ROWS = [
    { id: "a", name: "תמר", side: "bride", group: "חברים", count: 1 },
    { id: "b", name: "אבי", side: "bride", group: "חברים", count: 1 },
    { id: "c", name: "מיכל", side: "bride", group: "חברים", count: 1 },
  ];
  const order = () => screen.getAllByRole("button", { name: /^מחקו: / }).map(b => b.getAttribute("aria-label").slice(6));

  it("sorts by name, newest first, and unseated first", () => {
    renderGuests({ guests: ROWS, seating: { b: "t1" }, tables: [{ id: "t1", name: "שולחן 1", capacity: 10 }] });
    const sort = screen.getByLabelText("סדר הרשימה");
    expect(order()).toEqual(["תמר", "אבי", "מיכל"]);
    fireEvent.change(sort, { target: { value: "name" } });
    expect(order()).toEqual(["אבי", "מיכל", "תמר"]);
    fireEvent.change(sort, { target: { value: "newest" } });
    expect(order()).toEqual(["מיכל", "אבי", "תמר"]);
    fireEvent.change(sort, { target: { value: "unseated" } });
    expect(order()).toEqual(["תמר", "מיכל", "אבי"]);
  });

  it("names the guest just added under the form, with a way to their row", () => {
    const { syncTo, applyLast } = renderGuests({ guests: ROWS });
    fireEvent.change(screen.getByPlaceholderText("שם ושם משפחה"), { target: { value: "נוי" } });
    fireEvent.keyDown(screen.getByPlaceholderText("שם ושם משפחה"), { key: "Enter" });
    syncTo({ guests: applyLast().guests });   // the add lands, as the app would feed it back
    const line = screen.getByRole("status");
    expect(line.textContent).toMatch(/נוסף\/ה לרשימה: נוי/);
    expect(within(line).getByRole("button", { name: "הראו ברשימה" })).toBeInTheDocument();
  });
});

/* 192 — G-19: picks kept on the device from an earlier visit were not
 * mentioned when the host came back; G-20: the paste sample broke mid-number. */
describe("GuestManagerScreen — coming back to saved contacts (192)", () => {
  it("says there is a saved selection, and one tap goes back to it", async () => {
    const { saveContactsDraft, hostDraftKey, clearContactsDraft } = await import("../utils/contactsDraft.js");
    const contacts = [{ id: "c1", name: "אבי כהן", phones: ["0501112222"] }, { id: "c2", name: "דנה לוי", phones: [] }, { id: "c3", name: "רון", phones: [] }];
    saveContactsDraft(hostDraftKey("e1"), { contacts, picks: { c1: { count: 2, text: "" }, c3: { count: 1, text: "" } }, at: 1, mode: "swipe" });
    try {
      renderGuests();
      const line = screen.getByText("בחרתם 2 אנשי קשר ועוד לא הוספתם אותם.").parentElement;
      fireEvent.click(within(line).getByRole("button", { name: "להמשיך מאיפה שעצרתם" }));
      expect(screen.getByText(/נבחרו 2 · 3 מקומות/)).toBeTruthy();
      expect(screen.queryByText(/ועוד לא הוספתם/)).toBeNull();
    } finally {
      clearContactsDraft(hostDraftKey("e1"));
    }
  });

  it("no saved selection, no line", () => {
    renderGuests();
    expect(screen.queryByText(/ועוד לא הוספתם/)).toBeNull();
  });

  it("the paste sample's phone numbers have no dash to break at", () => {
    renderGuests();
    fireEvent.click(screen.getByText("להדביק רשימה שכבר יש לכם"));
    const ph = screen.getByLabelText("הדביקו כאן את רשימת השמות").getAttribute("placeholder");
    expect(ph.split("\n")[0]).toMatch(/0521234567$/);
    expect(ph).not.toMatch(/\d-\d/);
  });
});

/* 192 — G-02 (second pass). Rows on an iPhone 13 were still 104–127px: the
 * name, the companions, the meta, the table chip and a line of three buttons.
 * A phone row is now the name and one wrapping line of details, with two
 * buttons beside it; deleting is in the edit form. And the guest just added is
 * shown, as stored, where the host is typing. */
describe("GuestManagerScreen — a phone row, and the guest just added (192)", () => {
  const css = () => readFileSync("src/screens/GuestManagerScreen.module.css", "utf8");
  const phoneBlock = () => {
    const c = css();
    const at = c.indexOf("@media (max-width: 560px) {\n  .gRow {");
    return c.slice(at, c.indexOf("\n}\n", at));
  };

  it("on a phone the row is two columns, without the delete button or the table chip", () => {
    const b = phoneBlock();
    expect(b).toMatch(/\.gRow \{[^}]*display: grid;/);
    expect(b).toMatch(/\.rowDelete \{ display: none; \}/);
    expect(b).toMatch(/\.tableChip \{ display: none; \}/);
    expect(b).toMatch(/\.tableInline \{[^}]*display: inline;/);
  });

  it("the table is named inside the row's details too, for the phone layout", () => {
    renderGuests({ guests: [
      { id: "a", name: "אבי", side: "bride", group: "חברים", count: 1 },
      { id: "b", name: "רון", side: "bride", group: "חברים", count: 1 },
    ], seating: { a: "t1" }, tables: [{ id: "t1", name: "שולחן 4", capacity: 10 }] });
    const rowA = screen.getByRole("button", { name: "עריכה: אבי" }).closest("[data-gid]");
    const rowB = screen.getByRole("button", { name: "עריכה: רון" }).closest("[data-gid]");
    expect([...rowA.querySelectorAll("[class*='tableInline']")].map(x => x.textContent)).toEqual(["שולחן 4"]);
    expect([...rowB.querySelectorAll("[class*='tableInline']")].map(x => x.textContent)).toEqual(["טרם שובץ"]);
  });

  it("the edit form can delete the guest, after the same confirm as the row's button", async () => {
    const { applyLast } = renderGuests({ guests: [
      { id: "a", name: "אבי", side: "bride", group: "חברים", count: 1 },
      { id: "b", name: "רון", side: "bride", group: "חברים", count: 1 },
    ] });
    fireEvent.click(screen.getByRole("button", { name: "עריכה: רון" }));
    fireEvent.click(within(editor()).getByRole("button", { name: "מחקו את האורח" }));
    const dlg = await screen.findByRole("alertdialog");
    expect(dlg.textContent).toMatch(/למחוק את "רון"/);
    fireEvent.click(within(dlg).getByRole("button", { name: "מחקו" }));
    await waitFor(() => expect(applyLast().guests.map(g => g.id)).toEqual(["a"]));
  });

  it("the guest just added is shown under the form as stored: seats, side, group, phone, companions", () => {
    const { syncTo, applyLast } = renderGuests({ guests: [] });
    fireEvent.change(screen.getByPlaceholderText("שם ושם משפחה"), { target: { value: "נוי לוי" } });
    fireEvent.change(screen.getByPlaceholderText("052-1234567"), { target: { value: "+972 52-123-4567" } });
    fireEvent.keyDown(screen.getByPlaceholderText("שם ושם משפחה"), { key: "Enter" });
    syncTo({ guests: applyLast().guests });
    const line = screen.getByRole("status");
    expect(line.textContent).toMatch(/נוסף\/ה לרשימה: נוי לוי/);
    expect(line.textContent).toContain("0521234567");
    expect(line.textContent).toMatch(/· חברים|· משפחה/);
  });
});

/* 192 — P-05 (second pass). All 1,000 rows were mounted. Now 200 are drawn,
 * the rest one tap away — and search, filters and bulk actions still cover the
 * whole list. */
describe("GuestManagerScreen — a long list is drawn 200 rows at a time (192)", () => {
  const MANY = Array.from({ length: 250 }, (_, i) => ({ id: "m" + i, name: i === 240 ? "זהבה מיוחדת" : "אורח " + i, side: "bride", group: "חברים", count: 1 }));
  const rows = () => document.querySelectorAll("[data-tour='guests.list'] [data-gid]").length;

  it("draws 200, says so, and draws the rest on request", () => {
    renderGuests({ guests: MANY });
    expect(rows()).toBe(200);
    expect(screen.getByText(/מוצגים 200 מתוך 250/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "הציגו עוד 50 (מתוך 50 שנותרו)" }));
    expect(rows()).toBe(250);
    expect(screen.queryByText(/מוצגים/)).toBeNull();
  });

  it("the search still finds a guest past the first 200", async () => {
    renderGuests({ guests: MANY });
    expect(screen.queryByRole("button", { name: "עריכה: זהבה מיוחדת" })).toBeNull();
    fireEvent.change(screen.getByLabelText(/^חיפוש אורח/), { target: { value: "זהבה" } });
    expect(await screen.findByRole("button", { name: "עריכה: זהבה מיוחדת" })).toBeTruthy();
  });

  it("'הראו ברשימה' reaches a guest added as row 251", () => {
    const { syncTo, applyLast } = renderGuests({ guests: MANY });
    fireEvent.change(screen.getByPlaceholderText("שם ושם משפחה"), { target: { value: "נוי חדשה" } });
    fireEvent.keyDown(screen.getByPlaceholderText("שם ושם משפחה"), { key: "Enter" });
    syncTo({ guests: applyLast().guests });
    expect(screen.queryByRole("button", { name: "עריכה: נוי חדשה" })).toBeNull();
    fireEvent.click(within(screen.getByRole("status")).getByRole("button", { name: "הראו ברשימה" }));
    expect(screen.getByRole("button", { name: "עריכה: נוי חדשה" })).toBeTruthy();
  });
});
