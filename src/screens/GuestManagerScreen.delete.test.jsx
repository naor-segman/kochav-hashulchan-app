// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { render, screen, fireEvent } from "../test/dom.js";

/* 192 — G-17 / M-14. The delete confirm said, on every delete, that the guest
 * would also leave the family's shared table — signed out, never shared —
 * because every event is minted a collab token. And a guest at "שולחן 12"
 * was "שובץ לשולחן שולחן 12". */
vi.mock("../hooks/useAuth.js", () => ({ useAuth: () => ({ user: null, loading: false }), AuthProvider: ({ children }) => children }));
vi.mock("../lib/supabase.js", () => ({ supabase: null, isSupabaseConfigured: true }));
window.scrollTo = () => {};
const GuestManagerScreen = (await import("./GuestManagerScreen.jsx")).default;

const ev = (over = {}) => ({
  id: "e1", name: "החתונה", type: "חתונה", constraints: [], tokens: { collab: "c0ll4b" },
  tables: [{ id: "t12", name: "שולחן 12", capacity: 10 }, { id: "tf", name: "המשפחה", capacity: 10 }],
  seating: { a: "t12", b: "tf" },
  guests: [
    { id: "a", name: "דנה כהן", side: "bride", group: "חברים", count: 1 },
    { id: "b", name: "יוסי לוי", side: "groom", group: "חברים", count: 1 },
    { id: "c", name: "רון אבן", side: "groom", group: "חברים", count: 1 },
  ],
  ...over,
});
const askDelete = async (name) => {
  fireEvent.click(screen.getByRole("button", { name: "מחקו: " + name }));
  return (await screen.findByRole("alertdialog")).textContent;
};

describe("the delete confirm (192)", () => {
  it("does not mention a shared table the event does not have (signed out — no cloud copy)", async () => {
    render(<GuestManagerScreen activeEvent={ev()} patchEvent={vi.fn()} go={vi.fn()} showToast={vi.fn()} />);
    expect(await askDelete("רון אבן")).not.toMatch(/הטבלה השיתופית/);
  });

  it("mentions it where the shared table exists and its link is on", async () => {
    render(<GuestManagerScreen activeEvent={ev({ cloudId: "cl1" })} patchEvent={vi.fn()} go={vi.fn()} showToast={vi.fn()} />);
    expect(await askDelete("רון אבן")).toMatch(/יימחק גם מהטבלה השיתופית/);
  });

  it("…and not once the host has closed the link", async () => {
    render(<GuestManagerScreen activeEvent={ev({ cloudId: "cl1", collabActive: false })} patchEvent={vi.fn()} go={vi.fn()} showToast={vi.fn()} />);
    expect(await askDelete("רון אבן")).not.toMatch(/הטבלה השיתופית/);
  });

  it('says "שובץ לשולחן 12", not "לשולחן שולחן 12"; a named table keeps "לשולחן"', async () => {
    const { unmount } = render(<GuestManagerScreen activeEvent={ev()} patchEvent={vi.fn()} go={vi.fn()} showToast={vi.fn()} />);
    const t = await askDelete("דנה כהן");
    expect(t).toMatch(/שובץ לשולחן 12 —/);
    expect(t).not.toMatch(/שולחן שולחן/);
    unmount();
    render(<GuestManagerScreen activeEvent={ev()} patchEvent={vi.fn()} go={vi.fn()} showToast={vi.fn()} />);
    expect(await askDelete("יוסי לוי")).toMatch(/שובץ לשולחן המשפחה —/);
  });

  it("on a touch screen the page behind the in-app confirm does not scroll (M-14)", () => {
    const css = readFileSync("src/styles/global.css", "utf8");
    const block = css.match(/@media \(pointer: coarse\) \{\s*html:has\(dialog\[open\]\),[\s\S]*?\}\s*\}/)?.[0] || "";
    expect(block).toMatch(/html:has\(\[role="alertdialog"\]\[aria-modal="true"\]\)/);
    expect(block).toMatch(/overflow: hidden/);
  });
});
