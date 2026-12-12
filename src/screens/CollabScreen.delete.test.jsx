// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent, waitFor, act } from "../test/dom.js";

/* 192 G-01 (audit, iPhone 13): one tap on the X — 8px from the name field —
 * sent collab_delete_by_token at once. The host's app then removes that guest
 * from the guest list, strips their seat and every rule naming them. No
 * question, no undo: a stray thumb from any relative holding the link erased
 * a seated guest. */
const del = vi.fn(async () => {});
vi.mock("../utils/publicTokens.js", async (orig) => ({
  ...(await orig()),
  fetchCollabEvent: async () => ({ cloudId: "c1", name: "החתונה", type: "חתונה", brideName: "דנה", groomName: "יוסי" }),
  fetchCollabGuests: async () => [{ id: "r1", name: "משפחת כהן", phone: "0501112222", side: "bride", guest_group: "משפחה", guests_count: 1, companions: [] }],
  deleteCollabGuest: (...a) => del(...a),
  upsertCollabGuest: async () => {},
}));
const { default: CollabScreen } = await import("./CollabScreen.jsx");
const open = () => render(<MemoryRouter initialEntries={["/collab/tok12345"]}><Routes>
  <Route path="/collab/:token" element={<CollabScreen />} />
</Routes></MemoryRouter>);

beforeEach(() => { del.mockClear(); localStorage.clear(); });

describe("deleting a row of the shared table (192 G-01)", () => {
  it("one tap asks first, and says the host's guest list loses them too", async () => {
    open();
    await screen.findByDisplayValue("משפחת כהן");
    fireEvent.click(screen.getByRole("button", { name: "מחיקת השורה של משפחת כהן" }));
    const dlg = await screen.findByRole("alertdialog");
    expect(dlg.textContent).toMatch(/למחוק את משפחת כהן/);
    expect(dlg.textContent).toMatch(/השורה תימחק גם מרשימת האורחים של דנה ויוסי, כולל המקום/);
    await act(async () => {});
    expect(del).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue("משפחת כהן")).toBeTruthy();
  });

  it("cancel keeps the row; confirm deletes it", async () => {
    open();
    await screen.findByDisplayValue("משפחת כהן");
    fireEvent.click(screen.getByRole("button", { name: "מחיקת השורה של משפחת כהן" }));
    fireEvent.click(await screen.findByRole("button", { name: "ביטול" }));
    await act(async () => {});
    expect(del).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue("משפחת כהן")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "מחיקת השורה של משפחת כהן" }));
    fireEvent.click(await screen.findByRole("button", { name: "מחיקה" }));
    await waitFor(() => expect(del).toHaveBeenCalledWith("tok12345", "r1"));
    expect(screen.queryByDisplayValue("משפחת כהן")).toBeNull();
  });

  it("an empty draft nobody saved goes without a question", async () => {
    open();
    await screen.findByDisplayValue("משפחת כהן");
    fireEvent.click(screen.getByRole("button", { name: /הוסיפו שורה/ }));
    fireEvent.click(screen.getByRole("button", { name: "מחיקת השורה של שורה ריקה" }));
    await act(async () => {});
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "מחיקת השורה של שורה ריקה" })).toBeNull();
    expect(del).toHaveBeenCalledTimes(1);          // the draft's own (harmless) delete; the saved row is untouched
    expect(screen.getByDisplayValue("משפחת כהן")).toBeTruthy();
  });

  it("a row that is not complete is not said to be in the hosts' list for certain (192 round 2)", async () => {
    open();
    await screen.findByDisplayValue("משפחת כהן");
    fireEvent.click(screen.getByRole("button", { name: /הוסיפו שורה/ }));
    fireEvent.change(screen.getAllByLabelText("שם מלא")[0], { target: { value: "רון" } });
    fireEvent.click(screen.getByRole("button", { name: "מחיקת השורה של רון" }));
    const dlg = await screen.findByRole("alertdialog");
    expect(dlg.textContent).toMatch(/למחוק את רון מהטבלה/);
    expect(dlg.textContent).toMatch(/אם השורה כבר נכנסה לרשימת האורחים של דנה ויוסי, היא תימחק גם משם/);
    expect(dlg.textContent).not.toMatch(/כולל המקום שנקבע לה בהושבה/);
  });

  it("the delete is not beside the name field", async () => {
    open();
    const nameInput = await screen.findByDisplayValue("משפחת כהן");
    const btn = screen.getByRole("button", { name: "מחיקת השורה של משפחת כהן" });
    expect(nameInput.parentElement.contains(btn)).toBe(false);
  });
});
