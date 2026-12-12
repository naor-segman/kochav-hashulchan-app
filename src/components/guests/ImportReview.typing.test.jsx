// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "../../test/dom.js";
import ImportReview from "./ImportReview.jsx";
import { buildImportRows, readyImportRows } from "../../utils/importReview.js";

/* Fifth review 30.9, measured in a browser: typing "מיכל ציוני" into the names
 * box stored "מיכלציוני"; clearing the seats box to type 12 cut the names and
 * then read "112". */

const store = { rows: null };   // what the screen last handed back
function Harness() {
  const [rows, setRows] = useState(() => buildImportRows([{ name: "משפחת כהן", phone: "0501234567", count: 3, companions: ["דנה", "רון"] }]));
  const onChange = (next) => { store.rows = next; setRows(next); };
  return <ImportReview rows={rows} existingGuests={[]} onChange={onChange} onConfirm={() => {}} onCancel={() => {}} />;
}
const type = (el, v) => fireEvent.change(el, { target: { value: v } });

describe("the review step keeps what the host types", () => {
  it("a space typed in a companion's name stays", () => {
    render(<Harness />);
    const names = screen.getByDisplayValue("דנה, רון");
    // Keystroke by keystroke, each appended to what the box shows — as a
    // browser does.
    for (const ch of ", מיכל ציוני") type(names, names.value + ch);
    expect(names.value).toBe("דנה, רון, מיכל ציוני");
    expect(readyImportRows(store.rows)[0].companions).toEqual(["דנה", "רון", "מיכל ציוני"]);
  });

  it("clearing the seats to type 12 keeps the names, and reads 12", () => {
    render(<Harness />);
    const seats = screen.getByDisplayValue("3");
    type(seats, "");
    type(seats, "1");
    type(seats, "12");
    fireEvent.blur(seats);
    expect(seats.value).toBe("12");
    expect(store.rows[0].count).toBe(12);
    expect(store.rows[0].companions).toEqual(["דנה", "רון"]);
  });
});

/* 192, G-07: the phone box normalised on every keystroke — "+44 7911 123456"
 * became 0447911123456, a "-" typed mid-number was refused and the caret
 * jumped to the end. */
describe("the review's phone box", () => {
  it("shows what is typed, LTR, and reads it when the host leaves the box", () => {
    render(<Harness />);
    const phone = screen.getByDisplayValue("0501234567");
    expect(phone.getAttribute("dir")).toBe("ltr");
    expect(phone.getAttribute("type")).toBe("tel");
    type(phone, "");
    for (const ch of "+44 7911 123456") type(phone, phone.value + ch);
    expect(phone.value).toBe("+44 7911 123456");
    fireEvent.blur(phone);
    expect(store.rows[0].phone).toBe("+447911123456");
  });

  it("a dash typed into a number stays where it was typed", () => {
    render(<Harness />);
    const phone = screen.getByDisplayValue("0501234567");
    type(phone, "050-1234567");
    expect(phone.value).toBe("050-1234567");
    fireEvent.blur(phone);
    expect(store.rows[0].phone).toBe("0501234567");
  });
});
