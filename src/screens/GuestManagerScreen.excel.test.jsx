// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "../test/dom.js";

/* 192 — G-15: the guest export is a right-to-left sheet with the table, like
 * the template; its file name keeps the spaces. */
vi.mock("../hooks/useAuth.js", () => ({ useAuth: () => ({ user: null, loading: false }), AuthProvider: ({ children }) => children }));
const written = [];
vi.mock("xlsx", () => ({
  utils: { aoa_to_sheet: (aoa) => ({ aoa }), book_new: () => ({ sheets: [] }), book_append_sheet: (wb, ws) => { wb.sheets.push(ws); } },
  writeFile: (wb, name) => { written.push({ wb, name }); },
}));
window.scrollTo = () => {};
const GuestManagerScreen = (await import("./GuestManagerScreen.jsx")).default;

describe("the guest list export (192, G-15)", () => {
  it("is right to left, names each guest's table, and keeps the name's spaces", async () => {
    const ev = {
      id: "e1", name: 'החתונה של דנה/יוסי: "הגדולה"', type: "חתונה", tokens: {}, constraints: [],
      tables: [{ id: "t4", name: "שולחן 4", capacity: 10 }], seating: { a: "t4" },
      guests: [
        { id: "a", name: "דנה כהן", side: "bride", group: "חברים", count: 1 },
        { id: "b", name: "יוסי לוי", side: "groom", group: "חברים", count: 1 },
      ],
    };
    render(<GuestManagerScreen activeEvent={ev} patchEvent={vi.fn()} go={vi.fn()} showToast={vi.fn()} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /הורדה לאקסל/ })); });
    const [{ wb, name }] = written;
    expect(wb.Workbook?.Views?.[0]?.RTL).toBe(true);
    expect(name).toBe("אורחים-החתונה של דנה יוסי הגדולה.xlsx");
    const aoa = wb.sheets[0].aoa;
    const col = aoa[0].indexOf("שולחן");
    expect(aoa.find(r => r[0] === "דנה כהן")[col]).toBe("שולחן 4");
    expect(aoa.find(r => r[0] === "יוסי לוי")[col]).toBe("");
  });
});
