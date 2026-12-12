import { describe, it, expect } from "vitest";
import { parseGuestList } from "./parseGuestList.js";
import { buildImportRows } from "./importReview.js";

/* 192 — G-09. Lines measured going wrong in the paste box, each now read the
 * way the host meant it — or, where the rules cannot settle it, flagged on the
 * review screen instead of going in silently wrong. */
const review = (text) => buildImportRows(parseGuestList(text));
const one = (text) => { const r = review(text); expect(r).toHaveLength(1); return r[0]; };

describe("parseGuestList — G-09", () => {
  it("takes the WhatsApp chat header off a copied message (iPhone and Android)", () => {
    expect(one("[12/11/2026, 21:04:11] אמא: דוד לוי 0521234567")).toMatchObject({ name: "דוד לוי", phone: "0521234567" });
    expect(one("12/11/2026, 21:04 - אמא: שרה כהן").name).toBe("שרה כהן");
    expect(one("[12.11.26, 9:04:11 PM] Mom: נועה לוי").name).toBe("נועה לוי");
  });

  it("full names separated by commas are that many guests", () => {
    expect(review("דוד לוי, שרה כהן, יוסי מזרחי").map(r => [r.name, r.count])).toEqual([["דוד לוי", 1], ["שרה כהן", 1], ["יוסי מזרחי", 1]]);
  });

  it("…but a description or a place after the comma is a note on that guest, not a guest (192 regression)", () => {
    // Two to four words is also the shape of a description: split, these
    // made a second, fake guest that nothing flagged.
    expect(one("רונית לוי, אמא של הכלה")).toMatchObject({ name: "רונית לוי", notes: "אמא של הכלה" });
    expect(one("דוד לוי, תל אביב")).toMatchObject({ name: "דוד לוי", notes: "תל אביב" });
    expect(one("דוד לוי, שכן מהבניין")).toMatchObject({ name: "דוד לוי", notes: "שכן מהבניין" });
    // Names and a description mixed: not guessed — one row, flagged.
    expect(one("דוד לוי, שרה כהן, שכנים מהבניין").warnings).toContain("unsure");
    // Two plain names are still two guests.
    expect(review("דוד לוי, שרה כהן").map(r => r.name)).toEqual(["דוד לוי", "שרה כהן"]);
  });

  it("a city after the comma is a note, whatever words stand with it (192 r3)", () => {
    expect(one("עדי לוי, חיפה הדר")).toMatchObject({ name: "עדי לוי", notes: "חיפה הדר" });
    expect(one("שרה לוי, ירושלים")).toMatchObject({ name: "שרה לוי", notes: "ירושלים" });
    // A city that is also a first name is a name.
    expect(review("אריאל כהן, נועה לוי").map(r => r.name)).toEqual(["אריאל כהן", "נועה לוי"]);
  });

  it("a city that is also a first name is a guest, unless it stands alone (192 r3 verify)", () => {
    expect(review("דוד כהן, אילת לוי").map(r => r.name)).toEqual(["דוד כהן", "אילת לוי"]);
    expect(review("דנה לוי, שוהם כהן").map(r => r.name)).toEqual(["דנה לוי", "שוהם כהן"]);
    expect(review("רון לוי, ירוחם כהן").map(r => r.name)).toEqual(["רון לוי", "ירוחם כהן"]);
    expect(review("דוד כהן, אילת לוי, משה פרץ").map(r => r.name)).toEqual(["דוד כהן", "אילת לוי", "משה פרץ"]);
    expect(one("שרה לוי, אילת")).toMatchObject({ name: "שרה לוי", notes: "אילת" });
  });

  it('a place that opens with "גבעת", "כפר", "קרית"… is a note, not a guest (192 r3 verify)', () => {
    expect(one("עדי לוי, גבעת עדה")).toMatchObject({ name: "עדי לוי", notes: "גבעת עדה" });
    expect(one("עדי לוי, כפר ורדים")).toMatchObject({ name: "עדי לוי", notes: "כפר ורדים" });
    expect(one("עדי לוי, קיבוץ יגור")).toMatchObject({ name: "עדי לוי", notes: "קיבוץ יגור" });
  });

  it("a name that opens with a kinship word, or a description first, is a guest like the others (192 r3)", () => {
    expect(review("אבא אבן, דוד כהן").map(r => r.name)).toEqual(["אבא אבן", "דוד כהן"]);
    expect(review("סבא משה, סבתא רחל").map(r => r.name)).toEqual(["סבא משה", "סבתא רחל"]);
    expect(review("השכן דוד, שרה כהן").map(r => r.name)).toEqual(["השכן דוד", "שרה כהן"]);
    // …while a kinship word alone, or with "של"/"שלי", still describes.
    expect(one("רונית לוי, אמא")).toMatchObject({ name: "רונית לוי", notes: "אמא" });
    expect(one("רונית לוי, אמא שלי")).toMatchObject({ name: "רונית לוי", notes: "אמא שלי" });
  });

  it("…but a name and its phone, or a surname written first, stay one guest", () => {
    expect(one("שרה כהן, 054-7654321")).toMatchObject({ name: "שרה כהן", phone: "0547654321" });
    expect(one("כהן, דוד").name).toBe("כהן דוד");
  });

  it('"X ו-Y כהן וילדיהם" is flagged, not one quiet seat', () => {
    expect(one("אבי ואילנה כהן וילדיהם").warnings).toContain("unsure");
  });

  it('"דוד ושרה לוי +2" is the couple and two more: four seats, the partner named', () => {
    const r = one("דוד ושרה לוי +2");
    expect(r).toMatchObject({ name: "דוד לוי", count: 4, companions: ["שרה לוי"] });
    expect(r.warnings).toContain("missingNames");
  });

  it("a heading wrapped in dashes is a heading", () => {
    expect(review("— חברים מהצבא —\nדוד לוי").map(r => r.name)).toEqual(["דוד לוי"]);
    expect(review("– צד כלה –\nשרה כהן").map(r => r.name)).toEqual(["שרה כהן"]);
  });

  it("a number glued into a name (one digit too many for a phone) is flagged", () => {
    const r = one("אורי לוי 05012345678");
    expect(r.phone).toBe("");
    expect(r.warnings).toContain("unsure");
  });

  it("emoji are not part of a name", () => {
    expect(one("👰 נועה כהן").name).toBe("נועה כהן");
    expect(one("דוד לוי 👍🏽").name).toBe("דוד לוי");
  });
});
