// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, within, act } from "../../test/dom.js";

/* 169 — a vendor's files on the vendors screen: attach, list, open, delete,
 * and the line a signed-out host sees instead. The network half is replaced
 * (its own tests are in utils/vendorFiles.test.js); the limits are the real ones. */
let user;
vi.mock("../../lib/supabase.js", () => ({ supabase: {}, isSupabaseConfigured: true }));
vi.mock("../../hooks/useAuth.js", () => ({ useAuth: () => ({ user }) }));
const net = vi.hoisted(() => ({
  uploadVendorFile: vi.fn(), openVendorFile: vi.fn(), deleteVendorFile: vi.fn(), deleteVendorFiles: vi.fn(),
}));
vi.mock("../../utils/vendorFiles.js", async (orig) => ({ ...(await orig()), ...net }));
const { default: VendorsScreen } = await import("../../screens/VendorsScreen.jsx");

const V = (id, o = {}) => ({ id, name: id, category: "photographer", status: "booked", contact: "", phone: "",
  price: "", paid: "", payment: "none", note: "", ...o });
const REF = (n, o = {}) => ({ id: "f" + n, path: `c1/v1/${n}.pdf`, name: `הצעה ${n}.pdf`, size: 2.4 * 1024 * 1024,
  type: "application/pdf", addedAt: "2026-12-12T10:00:00.000Z", ...o });

let toast;
function Harness({ ev0, onState }) {
  const [ev, setEv] = useState(ev0);
  const patchEvent = fn => setEv(prev => { const next = fn(prev); onState(next); return next; });
  return <MemoryRouter initialEntries={["/events/e1/vendors"]}><VendorsScreen view="booked" activeEvent={ev} patchEvent={patchEvent} showToast={toast} /></MemoryRouter>;
}
const mount = (ev0) => {
  let last = ev0;
  render(<Harness ev0={ev0} onState={s => { last = s; }} />);
  return () => last;
};
const flush = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
const openFiles = (name = /קבצים/) => fireEvent.click(screen.getByRole("button", { name }));
const pickFiles = async (files) => {
  const input = screen.getByLabelText(/צירוף קובץ ל/);
  await act(async () => { fireEvent.change(input, { target: { files } }); });
  await flush();
};
const file = (name, type, size) => { const f = new File(["x"], name, { type }); Object.defineProperty(f, "size", { value: size }); return f; };

beforeEach(() => {
  user = { id: "u1" };
  toast = vi.fn();
  Object.values(net).forEach(f => f.mockReset());
});

describe("vendor files — signed in", () => {
  it("attaches a PDF and an image; both are listed with name, kind, size and date", async () => {
    let n = 0;
    net.uploadVendorFile.mockImplementation(async (cloudId, vendorId, f) =>
      ({ id: "n" + ++n, path: `${cloudId}/${vendorId}/${n}`, name: f.name, size: f.size, type: f.type, addedAt: "2026-12-12T10:00:00.000Z" }));
    const state = mount({ id: "e1", cloudId: "c1", vendors: [V("v1")] });
    openFiles();
    await pickFiles([file("חוזה.pdf", "application/pdf", 300_000), file("תפריט.jpg", "image/jpeg", 2 * 1024 * 1024)]);
    expect(net.uploadVendorFile).toHaveBeenCalledTimes(2);
    expect(net.uploadVendorFile.mock.calls[0].slice(0, 2)).toEqual(["c1", "v1"]);
    expect(state().vendors[0].files.map(f => f.name)).toEqual(["חוזה.pdf", "תפריט.jpg"]);
    const list = screen.getByRole("list", { name: /הקבצים של v1/ });
    expect(within(list).getByText("חוזה.pdf")).toBeTruthy();
    const metas = within(list).getAllByRole("listitem").map(li => li.textContent);
    expect(metas[0]).toMatch(/PDF · 293 KB · \d/);
    expect(metas[1]).toMatch(/תמונה · 2\.0 MB · \d/);
    expect(screen.getByRole("button", { name: /קבצים \(2\)/ })).toBeTruthy();
    expect(toast).toHaveBeenCalledWith("2 קבצים צורפו ✓");
  });

  it("refuses a file over 10 MB and a Word file, says why under the button, and uploads only the good one", async () => {
    net.uploadVendorFile.mockImplementation(async (c, v, f) => ({ ...REF(9), name: f.name }));
    const state = mount({ id: "e1", cloudId: "c1", vendors: [V("v1")] });
    openFiles();
    await pickFiles([file("גדול.pdf", "application/pdf", 11 * 1024 * 1024), file("a.docx", "application/msword", 10), file("ok.png", "image/png", 10)]);
    expect(net.uploadVendorFile).toHaveBeenCalledTimes(1);
    const alert = screen.getByRole("alert").textContent;
    expect(alert).toContain("גדול.pdf: הקובץ גדול מדי (11 MB)");
    expect(alert).toContain("a.docx: אפשר לצרף רק PDF או תמונה");
    expect(state().vendors[0].files.map(f => f.name)).toEqual(["ok.png"]);
  });

  it("opens a file through a signed URL", async () => {
    mount({ id: "e1", cloudId: "c1", vendors: [V("v1", { files: [REF(1)] })] });
    openFiles(/קבצים \(1\)/);
    fireEvent.click(screen.getByRole("button", { name: "פתחו את הצעה 1.pdf" }));
    await flush();
    expect(net.openVendorFile).toHaveBeenCalledWith("c1/v1/1.pdf");
  });

  it("deletes a file after a confirm — from storage first, then from the row", async () => {
    const state = mount({ id: "e1", cloudId: "c1", vendors: [V("v1", { files: [REF(1), REF(2)] })] });
    openFiles(/קבצים \(2\)/);
    fireEvent.click(screen.getByRole("button", { name: "מחיקת הקובץ הצעה 1.pdf" }));
    await flush();
    expect(net.deleteVendorFile).not.toHaveBeenCalled();          // nothing before the confirm
    fireEvent.click(screen.getByRole("button", { name: "מחקו" }));
    await flush();
    expect(net.deleteVendorFile).toHaveBeenCalledWith("c1/v1/1.pdf");
    expect(state().vendors[0].files.map(f => f.id)).toEqual(["f2"]);
  });

  it("a delete the server refused keeps the file listed", async () => {
    net.deleteVendorFile.mockRejectedValue(new Error("המחיקה לא הצליחה — בדקו את החיבור ונסו שוב"));
    const state = mount({ id: "e1", cloudId: "c1", vendors: [V("v1", { files: [REF(1)] })] });
    openFiles(/קבצים \(1\)/);
    fireEvent.click(screen.getByRole("button", { name: "מחיקת הקובץ הצעה 1.pdf" }));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "מחקו" }));
    await flush();
    expect(state().vendors[0].files).toHaveLength(1);
    expect(toast).toHaveBeenCalledWith("המחיקה לא הצליחה — בדקו את החיבור ונסו שוב", "err");
  });

  it("deleting the vendor deletes its files too, and the confirm says so", async () => {
    mount({ id: "e1", cloudId: "c1", vendors: [V("v1", { files: [REF(1), REF(2)] })] });
    fireEvent.click(screen.getByRole("button", { name: "מחיקת v1" }));
    await flush();
    expect(screen.getByText(/גם 2 הקבצים שצירפתם יימחקו/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "מחקו" }));
    await flush();
    expect(net.deleteVendorFiles).toHaveBeenCalledWith([REF(1), REF(2)]);
  });

  it("an event not in the cloud yet says so instead of offering a picker", () => {
    mount({ id: "e1", cloudId: null, vendors: [V("v1")] });
    openFiles();
    expect(screen.getByText(/האירוע עוד לא נשמר בחשבון/)).toBeTruthy();
    expect(screen.queryByLabelText(/צירוף קובץ ל/)).toBeNull();
  });
});

describe("vendor files — signed out", () => {
  it("says files need an account and offers the sign-up, with no picker", () => {
    user = null;
    mount({ id: "e1", cloudId: null, vendors: [V("v1")] });
    openFiles();
    expect(screen.getByText(/כדי לצרף קבצים צריך חשבון/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "פתחו חשבון חינם" }).getAttribute("href")).toBe("/signup");
    expect(screen.queryByLabelText(/צירוף קובץ ל/)).toBeNull();
  });
});
