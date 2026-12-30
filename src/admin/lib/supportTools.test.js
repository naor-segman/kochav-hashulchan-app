import { describe, it, expect } from "vitest";
import { guestExportRows, exportFileName, rotatableLinks, EXPORT_HEADER } from "./supportTools.js";

describe("support tools — helpers (195.7b)", () => {
  it("the guest file: header, the event's own side words, RSVP in Hebrew", () => {
    const rows = guestExportRows({
      labels: { type: "חתונה", coupleType: "bride-groom", brideName: "דנה", groomName: "יוסי" },
      guests: [{ name: "טל", count: 2, side: "bride", group: "משפחה", phone: "0501", table: "שולחן 1", rsvp: "confirmed" },
               { name: "רון", count: null, side: null, group: null, phone: null, table: null, rsvp: "pending" }],
    });
    expect(rows[0]).toEqual(EXPORT_HEADER);
    expect(rows[1][0]).toBe("טל");
    expect(rows[1][2]).toMatch(/דנה/);
    expect(rows[1][6]).toBe("מגיע/ה");
    expect(rows[2]).toEqual(["רון", 1, "", "", "", "", "עוד לא ענו"]);
  });
  it("the file name keeps Hebrew and drops what a file system refuses", () => {
    expect(exportFileName("החתונה של דנה/יוסי: 2027")).toBe("אורחים-החתונה של דנהיוסי 2027.xlsx");
    expect(exportFileName("")).toBe("אורחים-אירוע.xlsx");
  });
  it("only the links the event has can be replaced", () => {
    expect(rotatableLinks({ rsvp: true, invite: true, gift: false, hostess: true, collab: false, album: true })).toEqual(["rsvp", "invite", "album", "hostess"]);
    expect(rotatableLinks(null)).toEqual([]);
  });
});

describe("swapNote — the old owner after a move to the second manager (review of 30.12 #6)", () => {
  it("stays on as the second manager", async () => {
    const { swapNote } = await import("./supportTools.js");
    expect(swapNote({ roles_swapped: true, old_owner_kept: true }, "a@x.test")).toBe(" הוחלפו תפקידים: a@x.test נשאר/ה כמנהל/ת נוסף/ת.");
  });
  it("says so when the 20-shared ceiling kept them off", async () => {
    const { swapNote } = await import("./supportTools.js");
    expect(swapNote({ roles_swapped: true, old_owner_kept: false }, "a@x.test")).toContain("לא נוסף/ה כמנהל/ת נוסף/ת");
  });
});
