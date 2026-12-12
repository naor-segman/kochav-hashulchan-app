import { describe, it, expect } from "vitest";
import { normalizePhone, parseGuestList, storedPhone } from "./parseGuestList.js";
import { whatsappLink } from "../data/messageSequence.js";
import { applyGuestForm, newGuestFromForm, phoneProblem, emptyGuestForm } from "./guestForm.js";
import { findDuplicates } from "./guestDuplicates.js";
import { buildImportRows, editImportRow } from "./importReview.js";

/* 192 — G-07 / G-08. One number, written two ways, was two numbers: the add
 * form stored what was typed ("+972 54-765-4321"), and every comparison in
 * the guests screen compared bare digits — 972547654321 against 0547654321. */

const G = (id, name, phone) => ({ id, name, phone, count: 1, side: "bride", group: "משפחה", rsvp: "pending" });

describe("a phone typed in the guest form is stored the way the app reads phones", () => {
  it("+972 with dashes is stored as the local 05… form", () => {
    const form = { ...emptyGuestForm("משפחה"), name: "שרה כהן", phone: "+972 54-765-4321" };
    expect(newGuestFromForm(form, "n1", "משפחה").phone).toBe("0547654321");
    expect(applyGuestForm({ id: "x", phone: "" }, { ...form, phone: "050 111 2222" }, "משפחה").phone).toBe("0501112222");
  });

  it("an empty phone stays empty", () => {
    expect(newGuestFromForm({ ...emptyGuestForm("משפחה"), name: "דנה" }, "n1", "משפחה").phone).toBe("");
  });

  it("says what is wrong with a phone that is not a number — empty is fine", () => {
    expect(phoneProblem("")).toBeNull();
    expect(phoneProblem("  ")).toBeNull();
    expect(phoneProblem("052-1234567")).toBeNull();
    expect(phoneProblem("+1 (212) 555-0123")).toBeNull();
    expect(phoneProblem("abc")).toMatch(/ספרות/);
    expect(phoneProblem("050")).toMatch(/קצר/);
  });
});

describe("the same number however it was written is the same phone", () => {
  it("the duplicates card pairs +972 54-765-4321 with 0547654321", () => {
    const pairs = findDuplicates([G("a1", "שרה כהן", "+972 54-765-4321"), G("a2", "רבקה לוי", "0547654321")]);
    expect(pairs.map(p => [p.a.id, p.b.id, p.reason])).toEqual([["a1", "a2", "phone"]]);
  });

  it("the import review flags a pasted row whose phone is already on the list in another form", () => {
    const rows = buildImportRows(parseGuestList("רבקה 054-7654321"), [G("a1", "שרה כהן", "+972 54-765-4321")]);
    expect(rows[0].warnings).toContain("duplicate");
  });
});

describe("a foreign number keeps its country code (G-07)", () => {
  it("nine digits after a + are not a local number missing its zero", () => {
    expect(normalizePhone("+44 7911 123")).toBe("447911123");
    expect(normalizePhone("0044 7911 123")).toBe("447911123");
    // …while a bare nine-digit number still is.
    expect(normalizePhone("521234567")).toBe("0521234567");
  });

  it("the review's phone box, typed key by key, stores the number that was typed", () => {
    let rows = buildImportRows([{ name: "דוד לוי" }]);
    let shown = "";
    for (const ch of "+44 7911 123456") {
      shown += ch;
      rows = editImportRow(rows, rows[0].id, { phone: shown, typing: true });
      // What the box shows is what was typed, every keystroke.
      expect(rows[0].phoneDraft).toBe(shown);
    }
    rows = editImportRow(rows, rows[0].id, { phone: rows[0].phoneDraft });   // blur
    expect(rows[0].phone).toBe("+447911123456");
    expect(rows[0].phoneDraft).toBeUndefined();
  });
});

describe("a foreign number is stored with its + (192 regression)", () => {
  /* Stored as bare digits, "+44 7911 123" became "447911123", and nine bare
     digits read back as a local number: normalizePhone gave 0447911123 and
     the WhatsApp button opened wa.me/972447911123 — a stranger in Israel. */
  it("the add / edit form keeps the + of a foreign number, and an Israeli one stays local", () => {
    expect(newGuestFromForm({ ...emptyGuestForm("משפחה"), name: "דוד", phone: "+1 (212) 555-0123" }, "n1").phone).toBe("+12125550123");
    expect(newGuestFromForm({ ...emptyGuestForm("משפחה"), name: "דוד", phone: "+44 7911 123" }, "n1").phone).toBe("+447911123");
    expect(newGuestFromForm({ ...emptyGuestForm("משפחה"), name: "דוד", phone: "+972 54-765-4321" }, "n1").phone).toBe("0547654321");
  });

  it("read back, a short foreign number is still foreign — and the WhatsApp link goes abroad", () => {
    const stored = newGuestFromForm({ ...emptyGuestForm("משפחה"), name: "דוד", phone: "+44 7911 123" }, "n1").phone;
    expect(normalizePhone(stored)).toBe("447911123");
    expect(storedPhone(stored)).toBe(stored);
    expect(whatsappLink(stored, "")).toBe("https://wa.me/447911123?text=");
    // A bare nine-digit local number is still read as local.
    expect(whatsappLink("521234567", "")).toBe("https://wa.me/972521234567?text=");
  });

  it("a pasted foreign number is stored the same way, and compares equal to its other forms", () => {
    const [row] = parseGuestList("Uncle Dave 0044 7911 123");
    expect(row.phone).toBe("+447911123");
    expect(normalizePhone(row.phone)).toBe(normalizePhone("+44 7911 123"));
  });
});
