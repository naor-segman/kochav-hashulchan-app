// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { render, screen, fireEvent, act } from "../test/dom.js";

/* 192 audit, the shared album:
 *  G-19 the heading read "האלבום של החתונה של דנה ויוסי";
 *  G-20 an upload that worked said nothing — the drop zone just went back to
 *       "בחרו תמונות להעלאה". */
vi.mock("../lib/supabase.js", async (orig) => ({ ...(await orig()), isSupabaseConfigured: true }));
let failNext = 0;
vi.mock("../utils/publicTokens.js", async (orig) => ({
  ...(await orig()),
  fetchEventByToken: async () => ({ cloudId: "c1", name: "החתונה של דנה ויוסי", type: "חתונה", brideName: "דנה", groomName: "יוסי" }),
  fetchAlbumPhotos: async () => [],
  uploadAlbumPhoto: async () => { if (failNext > 0) { failNext--; throw new TypeError("Failed to fetch"); } },
}));
vi.mock("../utils/imageCompress.js", () => ({
  compressImage: async () => ({ blob: new Blob(["re-encoded"], { type: "image/webp" }), ext: "webp" }),
}));
const { default: AlbumScreen } = await import("./AlbumScreen.jsx");
const open = () => render(<MemoryRouter initialEntries={["/album/tok12345"]}><Routes>
  <Route path="/album/:token" element={<AlbumScreen />} />
</Routes></MemoryRouter>);
const pick = async (container, n) => {
  const files = Array.from({ length: n }, (_, i) => new File(["x" + i], `IMG_${i}.jpg`, { type: "image/jpeg" }));
  await act(async () => { fireEvent.change(container.querySelector('input[type="file"]'), { target: { files } }); });
};

describe("the shared album (192)", () => {
  it("G-19: the heading names the hosts, not 'the album of the wedding of'", async () => {
    open();
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("האלבום של דנה ויוסי");
  });

  it("G-20: says how many photos went up", async () => {
    const { container } = open();
    await screen.findByRole("heading", { level: 1 });
    await pick(container, 3);
    expect(await screen.findByText("הועלו 3 תמונות לאלבום 🎉")).toHaveAttribute("role", "status");
    await pick(container, 1);
    expect(await screen.findByText("התמונה הועלתה לאלבום 🎉")).toBeTruthy();
  });

  it("G-20: a partly failed batch says both what landed and what did not", async () => {
    failNext = 1;
    const { container } = open();
    await screen.findByRole("heading", { level: 1 });
    await pick(container, 3);
    expect(await screen.findByText("הועלו 2 תמונות לאלבום 🎉")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/תמונה אחת לא הועלתה/);
  });
});
