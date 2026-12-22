// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen } from "../../test/dom.js";

/* 174 — the owner said "כן" (13.12) to the "✦ AI" tag on "העלו את מפת האולם".
   164: a button that runs AI for the host carries the tag. Both forms of the
   button — the big one on an empty hall and the quiet one beside the hall —
   and "זהו את השולחנות בצילום", which reads a photo already on the device
   (195.3: it replaced the sketch editor's "זיהוי שולחנות אוטומטי"). */

vi.mock("../../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: { id: "u1" }, loading: false }),
  AuthProvider: ({ children }) => children,
}));
vi.mock("../../hooks/usePlan.js", () => ({ usePlan: () => ({ plan: "free", limits: {} }) }));
vi.mock("../../lib/supabase.js", () => ({ supabase: { functions: { invoke: vi.fn() } }, isSupabaseConfigured: true }));
const { default: HallDetect } = await import("./HallDetect.jsx");

const EV = { id: "e1", name: "e", guests: [], tables: [], seating: {}, cloudId: "c1" };
const tagIn = (el) => el.querySelector("[data-ai-tag]");

describe("✦ AI on the venue-map buttons (174)", () => {
  it("the big button on an empty hall carries the tag", () => {
    render(<MemoryRouter><HallDetect ev={EV} patchEvent={vi.fn()} showToast={vi.fn()} prominent /></MemoryRouter>);
    const btn = screen.getByRole("button", { name: /יש לכם מפה מהאולם/ });
    expect(tagIn(btn)?.textContent).toBe("✦ AI");
    // The star is decoration; the accessible name ends in "AI".
    expect(btn.textContent).toMatch(/✦ AI/);
  });

  it("the quiet 'העלו את מפת האולם' carries it", () => {
    render(<MemoryRouter><HallDetect ev={{ ...EV, tables: [{ id: "t1", capacity: 10 }] }} patchEvent={vi.fn()} showToast={vi.fn()} /></MemoryRouter>);
    const btn = screen.getByRole("button", { name: /העלו את מפת האולם/ });
    expect(tagIn(btn)?.textContent).toBe("✦ AI");
  });

  it("reading the photo already on the device carries it, big and small", () => {
    const ev = { ...EV, floorPlan: { image: "data:image/png;base64,AA", tablePositions: {} } };
    render(<MemoryRouter><HallDetect ev={ev} patchEvent={vi.fn()} showToast={vi.fn()} variant="stored" />
      <HallDetect ev={ev} patchEvent={vi.fn()} showToast={vi.fn()} variant="stored" small /></MemoryRouter>);
    const btns = screen.getAllByRole("button", { name: /זהו את השולחנות בצילום/ });
    expect(btns).toHaveLength(2);
    for (const b of btns) expect(tagIn(b)?.textContent).toBe("✦ AI");
  });

  // C24 (audit 3.10): where the image goes is said under the button that sends
  // it — it was on the sketch editor only, and the hall's own upload said nothing.
  it("every reading button says the image goes to Anthropic, with the privacy link", () => {
    const ev = { ...EV, floorPlan: { image: "data:image/png;base64,AA", tablePositions: {} } };
    const { unmount } = render(<MemoryRouter><HallDetect ev={EV} patchEvent={vi.fn()} showToast={vi.fn()} prominent /></MemoryRouter>);
    const note = screen.getByText(/התמונה נשלחת לניתוח בשירות AI חיצוני \(Anthropic\) ולא נשמרת אצלנו/);
    expect(note.querySelector('a[href="/privacy"]')).not.toBeNull();
    unmount();
    render(<MemoryRouter><HallDetect ev={ev} patchEvent={vi.fn()} showToast={vi.fn()} variant="stored" /></MemoryRouter>);
    expect(screen.getByText(/\(Anthropic\) ולא נשמרת אצלנו/)).toBeTruthy();
  });

  it("says what the privacy policy says — Anthropic, sent for analysis, not kept by us", async () => {
    const { readFileSync } = await import("node:fs");
    const privacy = readFileSync("src/screens/PrivacyScreen.jsx", "utf8");
    expect(privacy).toMatch(/<strong>Anthropic<\/strong> — ניתוח תמונת סקיצה של האולם/);
    expect(privacy).toMatch(/התמונה נשלחת לניתוח \(ראו סעיף 6\) ולא נשמרת אצלנו/);
  });
});
