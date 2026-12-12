import { describe, it, expect } from "vitest";
import { parseVCards, fromPickerContacts, contactsToRows, canPickContacts, splitCompanions } from "./vcard.js";

// Shapes copied from real exports (names and numbers fictional).
const IPHONE = [
  "BEGIN:VCARD",
  "VERSION:3.0",
  "PRODID:-//Apple Inc.//iPhone OS 18.1//EN",
  "N:ישראלי;ישראל;;;",
  "FN:ישראל ישראלי",
  "item1.TEL;type=pref:+972 52-123-4567",
  "item1.X-ABLabel:נייד",
  "TEL;type=HOME;type=VOICE:03-555-1234",
  "END:VCARD",
  "BEGIN:VCARD",
  "VERSION:3.0",
  "N:Levi;Dana;;;",
  "FN:Dana Levi",
  "TEL;type=CELL;type=VOICE:054-765-4321",
  "END:VCARD",
  "BEGIN:VCARD",
  "VERSION:3.0",
  "N:;;;;",
  "ORG:מאפיית\\, הכיכר;",
  "TEL;type=WORK:+97231234567",
  "END:VCARD",
  "",
].join("\r\n");

// Older Android: vCard 2.1 with Hebrew as quoted-printable and a soft break.
const ANDROID_21 = [
  "BEGIN:VCARD",
  "VERSION:2.1",
  "N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=D7=9B=D7=94=D7=9F;=D7=A9=D7=A8=D7=94;;;",
  "FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=D7=A9=D7=A8=D7=94=20=D7=9B=",
  "=D7=94=D7=9F",
  "TEL;CELL;PREF:050-111-2222",
  "TEL;CELL:+972-50-111-2222",
  "END:VCARD",
  "BEGIN:VCARD",
  "VERSION:2.1",
  "TEL;CELL:0529998888",
  "END:VCARD",
  "BEGIN:VCARD",
  "VERSION:2.1",
  "FN:בלי טלפון",
  "END:VCARD",
  "BEGIN:VCARD",
  "VERSION:2.1",
  "N:;;;;",
  "END:VCARD",
].join("\n");

// vCard 4.0 (Google Contacts) with a folded line and a tel: URI.
const GOOGLE_40 = [
  "BEGIN:VCARD",
  "VERSION:4.0",
  "FN:אברהם אבינו בן תרח ומשפחתו הגדולה מא",
  " ור כשדים",
  "TEL;VALUE=uri;TYPE=cell:tel:+972-53-444-5555",
  "END:VCARD",
].join("\r\n");

describe("parseVCards", () => {
  it("reads an iPhone export: FN, item-grouped preferred phone first, ORG when there is no name", () => {
    const c = parseVCards(IPHONE);
    const byName = Object.fromEntries(c.map(x => [x.name, x.phones]));
    expect(byName["ישראל ישראלי"]).toEqual(["0521234567", "035551234"]);
    expect(byName["Dana Levi"]).toEqual(["0547654321"]);
    expect(byName["מאפיית, הכיכר"]).toEqual(["031234567"]);
    expect(c).toHaveLength(3);
  });

  it("reads Android 2.1 quoted-printable Hebrew across a soft line break", () => {
    const c = parseVCards(ANDROID_21);
    const sara = c.find(x => x.name === "שרה כהן");
    expect(sara).toBeTruthy();
    // +972-50-111-2222 is the same number — kept once.
    expect(sara.phones).toEqual(["0501112222"]);
  });

  it("keeps a contact with only a number (named by it) and one with no phone; drops an empty card", () => {
    const c = parseVCards(ANDROID_21);
    expect(c.find(x => x.name === "0529998888")?.phones).toEqual(["0529998888"]);
    expect(c.find(x => x.name === "בלי טלפון")?.phones).toEqual([]);
    expect(c).toHaveLength(3);
  });

  it("puts the preferred number first even when it is listed second", () => {
    const [c] = parseVCards("BEGIN:VCARD\nFN:א\nTEL;TYPE=HOME:03-5551234\nTEL;TYPE=CELL,pref:052-1234567\nEND:VCARD");
    expect(c.phones).toEqual(["0521234567", "035551234"]);
  });

  it("unfolds a folded line and reads a tel: URI (vCard 4.0)", () => {
    const [a] = parseVCards(GOOGLE_40);
    expect(a.name).toBe("אברהם אבינו בן תרח ומשפחתו הגדולה מאור כשדים");
    expect(a.phones).toEqual(["0534445555"]);
  });

  it("merges the same contact exported twice, sorts in Hebrew order, ids are stable", () => {
    const twice = IPHONE + "\r\n" + IPHONE;
    const c = parseVCards(twice);
    expect(c).toHaveLength(3);
    expect(c.map(x => x.id)).toEqual(["c0", "c1", "c2"]);
    // Latin before Hebrew in the he collation; Hebrew among themselves by letter.
    const heb = c.filter(x => /[א-ת]/.test(x.name)).map(x => x.name);
    expect(heb).toEqual(["ישראל ישראלי", "מאפיית, הכיכר"]);
  });

  it("never throws on garbage", () => {
    expect(parseVCards("")).toEqual([]);
    expect(parseVCards(null)).toEqual([]);
    expect(parseVCards("BEGIN:VCARD\nFN:חצי כרטיס")).toEqual([]);
    expect(parseVCards("not a vcard at all")).toEqual([]);
  });
});

describe("fromPickerContacts", () => {
  it("takes the first name and every distinct phone", () => {
    const c = fromPickerContacts([
      { name: ["מיכל לוי"], tel: ["+972 52-000-1111", "052-000-1111", "03-6000000"] },
      { name: [], tel: ["0500000000"] },
      { name: [], tel: [] },
    ]);
    expect(c).toEqual([
      { id: "c0", name: "0500000000", phones: ["0500000000"] },
      { id: "c1", name: "מיכל לוי", phones: ["0520001111", "036000000"] },
    ]);
  });
});

describe("contactsToRows", () => {
  const contacts = [
    { id: "c0", name: "ישראל ישראלי", phones: ["0521234567", "035551234"] },
    { id: "c1", name: "דנה", phones: [] },
    { id: "c2", name: "לא נבחר", phones: ["0500000000"] },
  ];
  it("only the picked, with count, companions capped to count-1, extra phones in notes", () => {
    const rows = contactsToRows(contacts, {
      c0: { count: 3, companions: ["מיכל", " אורי ", "תמר", ""] },
      c1: { count: 1 },
    });
    expect(rows).toEqual([
      { name: "ישראל ישראלי", phone: "0521234567", count: 3, companions: ["מיכל", "אורי"], notes: "טלפון נוסף: 035551234" },
      { name: "דנה", phone: "", count: 1, companions: [], notes: "" },
    ]);
  });
  it("a nonsense count becomes 1, a huge one 30", () => {
    expect(contactsToRows(contacts, { c1: { count: "x" } })[0].count).toBe(1);
    expect(contactsToRows(contacts, { c1: { count: 500 } })[0].count).toBe(30);
  });
});

describe("canPickContacts / splitCompanions", () => {
  it("detects the picker only where select is a function", () => {
    expect(canPickContacts({ contacts: { select: () => {} } })).toBe(true);
    expect(canPickContacts({ contacts: {} })).toBe(false);
    expect(canPickContacts({})).toBe(false);
    expect(canPickContacts(null)).toBe(false);
  });
  it("splits on commas only — a surname starting with ו stays whole", () => {
    expect(splitCompanions("מיכל, אורי ,תמר")).toEqual(["מיכל", "אורי", "תמר"]);
    expect(splitCompanions("דוד ויסמן")).toEqual(["דוד ויסמן"]);
    expect(splitCompanions("")).toEqual([]);
  });
});

/* 192 G-24: a contact abroad lost the "+" of their own country code —
 * "+1 212 555 1234" was stored "12125551234". */
describe("a foreign number keeps its country code's +", () => {
  const card = (tel) => ["BEGIN:VCARD", "FN:Avi Smith", `TEL:${tel}`, "END:VCARD"].join("\n");
  it("from a .vcf", () => {
    expect(parseVCards(card("+1 212 555 1234"))[0].phones).toEqual(["+12125551234"]);
    expect(parseVCards(card("+44 20 7946 0958"))[0].phones).toEqual(["+442079460958"]);
    expect(parseVCards(card("0044 20 7946 0958"))[0].phones).toEqual(["+442079460958"]);
  });
  it("an Israeli number is still the local 05… form, however it is written", () => {
    expect(parseVCards(card("+972 52-123-4567"))[0].phones).toEqual(["0521234567"]);
    expect(parseVCards(card("+972 (0)52-123-4567"))[0].phones).toEqual(["0521234567"]);
    expect(parseVCards(card("052-123-4567"))[0].phones).toEqual(["0521234567"]);
  });
  it("from the Contact Picker", () => {
    expect(fromPickerContacts([{ name: ["Avi"], tel: ["+1 (212) 555-1234"] }])[0].phones).toEqual(["+12125551234"]);
  });
  it("reaches the row the table and the guest list get", () => {
    const [c] = parseVCards(card("+1 212 555 1234"));
    expect(contactsToRows([c], { [c.id]: { count: 1, text: "" } })[0].phone).toBe("+12125551234");
  });
});
