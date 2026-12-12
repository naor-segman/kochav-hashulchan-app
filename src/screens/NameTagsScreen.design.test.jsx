// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, within, waitFor } from "../test/dom.js";

vi.mock("../utils/imageCompress.js", () => ({
  compressImage: vi.fn(async () => ({ blob: new Blob(["x"], { type: "image/webp" }), ext: "webp" })),
  blobToDataUrl: vi.fn(async () => "data:image/webp;base64,eA=="),
}));
const upload = vi.fn(async () => "https://x.supabase.co/storage/v1/object/public/event-site/EV-1/logo.webp");
vi.mock("../utils/sitePhotos.js", () => ({
  uploadSitePhoto: (...a) => upload(...a),
  deleteSitePhoto: vi.fn(),
}));

import NameTagsScreen from "./NameTagsScreen.jsx";

/* 171 (owner, 7.12): the cards keep their built-in template but the host can
   change it, add a logo or background, and set the size in centimetres. */

const guests = [...Array(20)].map((_, i) => ({ id: "g" + i, name: "אורח " + i, count: 1, rsvp: "confirmed" }));
const EV = {
  id: "e1", name: "החתונה של דנה ויוסי",
  guests,
  tables: [{ id: "t1", name: "שולחן 1", capacity: 20 }],
  seating: Object.fromEntries(guests.map(g => [g.id, "t1"])),
};

function Harness({ ev0, onState }) {
  const [ev, setEv] = useState(ev0);
  const patchEvent = fn => setEv(prev => { const next = fn(prev); onState(next); return next; });
  return <NameTagsScreen activeEvent={ev} patchEvent={patchEvent} showToast={vi.fn()} />;
}
const mount = (extra = {}) => {
  let last = null;
  const utils = render(<Harness ev0={{ ...EV, ...extra }} onState={s => { last = s; }} />);
  return { ...utils, design: () => last?.cardDesign };
};

describe("NameTagsScreen — design (171)", () => {
  it("a template sets its frame, font and ink, and the ink can be changed after", () => {
    const { design, container } = mount();
    fireEvent.click(within(screen.getByRole("group", { name: "תבנית" })).getByRole("button", { name: /מודרני/ }));
    expect(design()).toMatchObject({ template: "modern", font: "rubik", ink: "navy" });
    expect(container.querySelector("[class*='frame_bar']")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "בורדו" }));
    expect(design()).toMatchObject({ template: "modern", ink: "bordeaux" });
  });

  it("the host's own line prints on every card", () => {
    const { design, container } = mount();
    const line = screen.getByLabelText(/שורה משלכם/);
    fireEvent.change(line, { target: { value: "דנה ויוסי · 10.6" } });
    // Handed to the cards on a pause or on leaving the field, not per key
    // (192 SI-17): every change re-fits every card.
    fireEvent.blur(line);
    expect(design().topLine).toBe("דנה ויוסי · 10.6");
    // A tent has two faces, each with the line.
    expect([...container.querySelectorAll("[class*='topLine']")].map(e => e.textContent)).toEqual(["דנה ויוסי · 10.6", "דנה ויוסי · 10.6"]);
  });
});

describe("NameTagsScreen — sizes (171)", () => {
  it("a business-card size puts 10 place cards on a page, and the count says so", () => {
    const { design, container } = mount();
    fireEvent.click(screen.getByText("כרטיס מקום"));
    expect(container.textContent).toContain("8 בעמוד · 3 דפים");
    fireEvent.click(within(screen.getByRole("group", { name: "גודל הכרטיס" })).getByRole("button", { name: /כרטיס ביקור/ }));
    expect(design().sizes.card).toEqual({ w: 85, h: 55 });
    expect(container.textContent).toContain("10 בעמוד · 2 דפים");
    expect(container.querySelectorAll("[data-page]")).toHaveLength(2);
  });

  it("a custom size in centimetres is kept in millimetres and clamped to the page", () => {
    const { design } = mount();
    fireEvent.click(screen.getByText("תג שם"));
    fireEvent.click(screen.getByRole("button", { name: /מידה אישית/ }));
    const w = screen.getByRole("spinbutton", { name: /רוחב/ });
    fireEvent.change(w, { target: { value: "7.5" } });
    fireEvent.blur(w);
    expect(design().sizes.tag).toEqual({ w: 75, h: 69 });
    const h = screen.getByRole("spinbutton", { name: /גובה/ });
    fireEvent.change(h, { target: { value: "99" } });
    fireEvent.blur(h);
    expect(design().sizes.tag.h).toBe(277);
  });

  it("a value past the limit shows the size that will print (review 8.12)", () => {
    mount({ cardDesign: { sizes: { tag: { w: 190, h: 69 } } } });
    fireEvent.click(screen.getByText("תג שם"));
    const w = screen.getByRole("spinbutton", { name: /רוחב/ });
    fireEvent.change(w, { target: { value: "25" } });
    fireEvent.blur(w);
    expect(screen.getByRole("spinbutton", { name: /רוחב/ }).value).toBe("19");
  });

  it("the table card keeps its own size when another kind changes", () => {
    const { design } = mount({ cardDesign: { sizes: { table: { w: 148, h: 105 } } } });
    fireEvent.click(screen.getByText("מדבקה קטנה"));
    fireEvent.click(within(screen.getByRole("group", { name: "גודל הכרטיס" })).getByRole("button", { name: /מדבקה ארוכה/ }));
    expect(design().sizes).toEqual({ table: { w: 148, h: 105 }, small: { w: 95, h: 38 } });
  });
});

describe("NameTagsScreen — logo (171)", () => {
  const file = new File(["x"], "logo.png", { type: "image/png" });
  const pick = container => fireEvent.change(container.querySelector("input[type=file]"), { target: { files: [file] } });

  it("a local-only event keeps the image itself; it prints on every card", async () => {
    const { design, container } = mount();
    pick(container);
    await waitFor(() => expect(design()?.logo).toBe("data:image/webp;base64,eA=="));
    expect(upload).not.toHaveBeenCalled();
    expect(container.querySelectorAll("[class*='logoTop']")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "תמונת רקע" }));
    expect(design().logoMode).toBe("bg");
    expect(container.querySelectorAll("[class*='logoBg']")).toHaveLength(2);
  });

  it("a synced event uploads to its own cloud folder", async () => {
    const { design, container } = mount({ cloudId: "EV-1" });
    pick(container);
    await waitFor(() => expect(design()?.logo).toMatch(/event-site\/EV-1\//));
    expect(upload).toHaveBeenCalledWith("EV-1", expect.any(Blob), "webp");
  });
});
