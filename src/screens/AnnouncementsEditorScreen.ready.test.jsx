// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { render, screen, fireEvent, act } from "../test/dom.js";
import { normalizeEvent } from "../utils/eventHelpers.js";

/* 151 — the host uploads a ready-made invitation / save-the-date (owner 7.12:
 * "אפשרות להעלות משלהם אחת מוכנה (נגיד שהם מכינים בקאנבה)"; 12.12: an image
 * AND a PDF, and the guest sees only it). The editor side: the choice, the
 * upload into the same bucket as the photos, the limits, replace and remove. */
let signedIn = true;
vi.mock("../hooks/useAuth.js", () => ({
  useAuth: () => ({ user: signedIn ? { id: "u1" } : null, loading: false }),
  AuthProvider: ({ children }) => children,
}));
const uploads = [];
const deleted = [];
let uploadFails = false;
vi.mock("../utils/sitePhotos.js", () => ({
  uploadSitePhoto: vi.fn(async (cloudId, blob, ext) => {
    if (uploadFails) throw new Error("mime type application/pdf is not supported");
    uploads.push({ cloudId, type: blob.type, ext });
    return `https://x.supabase.co/storage/v1/object/public/event-site/${cloudId}/${uploads.length}.${ext}`;
  }),
  deleteSitePhoto: (src) => { if (src) deleted.push(src); },
}));
const compressCalls = [];
vi.mock("../utils/imageCompress.js", async (orig) => ({
  ...(await orig()),
  compressImage: async (file, maxPx, q) => {
    compressCalls.push({ maxPx, q });
    return { blob: new Blob(["x"], { type: "image/webp" }), ext: "webp", width: 1080, height: 1920 };
  },
  blobToDataUrl: async () => "data:image/webp;base64,eA==",
}));

const AnnouncementsEditorScreen = (await import("./AnnouncementsEditorScreen.jsx")).default;

afterEach(() => { signedIn = true; uploadFails = false; uploads.length = 0; deleted.length = 0; compressCalls.length = 0; });

const makeEvent = (patch = {}) => normalizeEvent({
  id: "e1", name: "החתונה של דנה ויוסי", type: "חתונה", date: "2027-06-10",
  cloudId: "c1", tokens: { invite: "tok-invite-1234" }, ...patch,
});

function mount(ev = makeEvent()) {
  const out = { ev, toasts: [] };
  function Host() {
    const [e, setE] = useState(ev);
    const patchEvent = (fn) => setE(prev => { const n = fn(prev); out.ev = n; return n; });
    return <AnnouncementsEditorScreen activeEvent={e} patchEvent={patchEvent} showToast={(m) => out.toasts.push(m)} />;
  }
  render(<MemoryRouter><Host /></MemoryRouter>);
  return out;
}

const chooseReady = () => fireEvent.click(screen.getByRole("button", { name: /להעלות הזמנה מוכנה/ }));
const pick = async (file) => {
  const input = document.querySelector("input[data-ready-input]");
  await act(async () => { fireEvent.change(input, { target: { files: [file] } }); });
};
const pdf = (size = 1000, name = "הזמנה.pdf", type = "application/pdf") => {
  const f = new File(["%PDF-1.4"], name, { type });
  Object.defineProperty(f, "size", { value: size });
  return f;
};
const png = (size = 2000) => {
  const f = new File(["png"], "canva.png", { type: "image/png" });
  Object.defineProperty(f, "size", { value: size });
  return f;
};

describe("151 — the choice", () => {
  it("both ways are offered, 'design here' is the default, and the choice is stored per page", () => {
    const out = mount();
    const design = screen.getByRole("button", { name: /לעצב כאן/ });
    expect(design.getAttribute("aria-pressed")).toBe("true");
    chooseReady();
    expect(out.ev.announcements.saveTheDate.mode).toBe("ready");
    expect(out.ev.announcements.invitation.mode).toBe("design");
    expect(document.querySelector("input[data-ready-input]")).not.toBeNull();
  });

  it("the file picker takes images and PDFs (a phone offers Photos and Files)", () => {
    mount();
    chooseReady();
    const accept = document.querySelector("input[data-ready-input]").getAttribute("accept");
    for (const t of ["image/jpeg", "image/png", "image/webp", "application/pdf"]) expect(accept).toContain(t);
  });
});

describe("151 — uploading", () => {
  it("a PDF goes to the event's folder as application/pdf, and the page switches to it", async () => {
    const out = mount();
    chooseReady();
    await pick(pdf());
    expect(uploads).toEqual([{ cloudId: "c1", type: "application/pdf", ext: "pdf" }]);
    const a = out.ev.announcements.saveTheDate;
    expect(a.mode).toBe("ready");
    expect(a.ready).toMatchObject({ kind: "pdf", name: "הזמנה.pdf" });
    expect(a.ready.src).toMatch(/\/event-site\/c1\/1\.pdf$/);
    expect(out.toasts).toContain("ההזמנה הועלתה ✓");
    expect(document.querySelector('[data-ready-preview="pdf"]')).not.toBeNull();
  });

  it("a PDF a phone hands over with no type is still stored as application/pdf", async () => {
    mount();
    chooseReady();
    await pick(pdf(1000, "invite.pdf", ""));
    expect(uploads[0]).toMatchObject({ type: "application/pdf", ext: "pdf" });
  });

  it("an image is re-encoded large enough to keep its print sharp, with its size kept", async () => {
    const out = mount();
    chooseReady();
    await pick(png());
    expect(compressCalls).toEqual([{ maxPx: 2400, q: 0.9 }]);
    expect(out.ev.announcements.saveTheDate.ready).toMatchObject({ kind: "image", width: 1080, height: 1920, name: "canva.png" });
    expect(document.querySelector('[data-ready-preview="image"] img')).not.toBeNull();
  });

  it("an image without a cloud row is kept in the event (and swept to the cloud later)", async () => {
    const out = mount(makeEvent({ cloudId: null }));
    chooseReady();
    await pick(png());
    expect(uploads).toEqual([]);
    expect(out.ev.announcements.saveTheDate.ready.src).toBe("data:image/webp;base64,eA==");
  });

  it("a PDF over 10MB is refused, in Hebrew, under the button — nothing is uploaded", async () => {
    const out = mount();
    chooseReady();
    await pick(pdf(11 * 1024 * 1024));
    expect(uploads).toEqual([]);
    expect(screen.getByRole("alert").textContent).toMatch(/גדול מדי \(11\.0MB\).*עד 10\.0MB/);
    expect(out.ev.announcements.saveTheDate.ready).toBeNull();
  });

  it("an image over 25MB is refused", async () => {
    mount();
    chooseReady();
    await pick(png(26 * 1024 * 1024));
    expect(compressCalls).toEqual([]);
    expect(screen.getByRole("alert").textContent).toMatch(/התמונה גדולה מדי/);
  });

  it("another kind of file is refused with what IS accepted", async () => {
    mount();
    chooseReady();
    await pick(new File(["x"], "a.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }));
    expect(screen.getByRole("alert").textContent).toBe("אפשר להעלות תמונה (JPG, PNG או WEBP) או קובץ PDF.");
  });

  it("a PDF with no account: says an account is needed, offers the image route", async () => {
    signedIn = false;
    mount(makeEvent({ cloudId: null }));
    chooseReady();
    await pick(pdf());
    expect(uploads).toEqual([]);
    expect(screen.getByRole("alert").textContent).toMatch(/צריך חשבון.*כתמונה/);
  });

  it("a refused PDF upload is said, and nothing is saved", async () => {
    uploadFails = true;
    const out = mount();
    chooseReady();
    await pick(pdf());
    expect(screen.getByRole("alert").textContent).toMatch(/^ההעלאה נכשלה: mime type/);
    expect(out.ev.announcements.saveTheDate.ready).toBeNull();
  });
});

describe("151 — replace and remove", () => {
  const existing = "https://x.supabase.co/storage/v1/object/public/event-site/c1/old.webp";
  const withFile = () => makeEvent({ announcements: { invitation: { mode: "ready", ready: { kind: "image", src: existing } } } });
  const toInvitation = () => fireEvent.click(screen.getByRole("button", { name: /הזמנה דיגיטלית/ }));

  it("replacing deletes the old file from storage", async () => {
    const out = mount(withFile());
    toInvitation();
    await pick(pdf());
    expect(deleted).toEqual([existing]);
    expect(out.ev.announcements.invitation.ready.kind).toBe("pdf");
    expect(out.toasts).toContain("ההזמנה הוחלפה ✓");
  });

  it("removing deletes the file and returns the guest to the designed page", () => {
    const out = mount(withFile());
    toInvitation();
    fireEvent.click(screen.getByRole("button", { name: "הסירו וחזרו לדף המעוצב" }));
    expect(deleted).toEqual([existing]);
    expect(out.ev.announcements.invitation.mode).toBe("design");
    expect(out.ev.announcements.invitation.ready).toBeNull();
  });

  it("with a file up, the content / design / show cards are out of the way — and come back on 'design here'", () => {
    mount(withFile());
    toInvitation();
    expect(document.querySelector('[data-tour="announce.design"]')).toBeNull();
    expect(document.querySelector('[data-tour="announce.content"]')).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /לעצב כאן/ }));
    expect(document.querySelector('[data-tour="announce.design"]')).not.toBeNull();
    // The upload is kept for a change of mind, and the host is told so.
    expect(document.body.textContent).toContain("ההזמנה שהעליתם שמורה, אבל האורחים רואים את הדף שמעוצב כאן.");
  });
});

/* 31.12: the guest can answer from under the uploaded invitation — and the
 * host decides, on the one switch that applies to it. */
describe("the RSVP button under a ready invitation", () => {
  const READY = { mode: "ready", ready: { kind: "image", src: "https://x.supabase.co/storage/v1/object/public/event-site/c1/a.webp" } };
  const box = () => screen.queryByRole("checkbox", { name: "כפתור אישור הגעה מתחת להזמנה" });
  it("is on by default, and switching it off is stored", () => {
    const out = mount(makeEvent({ announcements: { invitation: READY } }));
    fireEvent.click(screen.getByRole("button", { name: /הזמנה דיגיטלית/ }));
    expect(box().checked).toBe(true);
    fireEvent.click(box());
    expect(out.ev.announcements.invitation.showRsvp).toBe(false);
    expect(out.ev.announcements.invitation.mode).toBe("ready");
  });
  it("is not offered on a save-the-date", () => {
    mount(makeEvent({ announcements: { saveTheDate: READY } }));
    expect(box()).toBeNull();
  });
});
