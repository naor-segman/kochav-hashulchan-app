import { describe, it, expect } from "vitest";
import {
  normalizeAnnouncement, normalizeReadyFile, readyInvitation, readyKindOf, defaultAnnouncement,
} from "./announcementTemplates.js";
import { normalizeEvent, duplicateEvent } from "../utils/eventHelpers.js";
import { eventPhotoUrls } from "../utils/photoRetention.js";
import { embeddedPhotos, replacePhoto } from "../utils/embeddedPhotos.js";

/* 151 — the host uploads a ready-made invitation / save-the-date (an image or
 * a PDF, owner 12.12 "גם וגם") and the guest sees only it. These pin where the
 * file lives in the event and every place that has to know about it: the
 * migration gateway, the photo retention list, the embedded-photo sweep and
 * the duplicate. */

const URL_PDF = "https://x.supabase.co/storage/v1/object/public/event-site/c1/1-a.pdf";
const URL_IMG = "https://x.supabase.co/storage/v1/object/public/event-site/c1/1-b.webp";
const DATA_IMG = "data:image/webp;base64,UklGRg==";

describe("the stored shape", () => {
  it("a new announcement is designed here, with no file", () => {
    const a = defaultAnnouncement("invitation", "חתונה");
    expect(a.mode).toBe("design");
    expect(a.ready).toBeNull();
    expect(readyInvitation(a)).toBeNull();
  });

  it("normalizeAnnouncement keeps the host's choice and the file", () => {
    const a = normalizeAnnouncement({ mode: "ready", ready: { kind: "pdf", src: URL_PDF, name: "הזמנה.pdf" } }, "invitation", "חתונה");
    expect(a.mode).toBe("ready");
    expect(a.ready).toEqual({ kind: "pdf", src: URL_PDF, name: "הזמנה.pdf", width: null, height: null });
    expect(readyInvitation(a)?.src).toBe(URL_PDF);
  });

  it("an unknown mode is 'design'", () => {
    expect(normalizeAnnouncement({ mode: "canva" }, "saveTheDate", "חתונה").mode).toBe("design");
  });

  it("'design' with a file kept: the guest gets the designed page", () => {
    const a = normalizeAnnouncement({ mode: "design", ready: { kind: "image", src: URL_IMG } }, "invitation", "חתונה");
    expect(a.ready?.src).toBe(URL_IMG);
    expect(readyInvitation(a)).toBeNull();
  });

  it("'ready' with no file: the guest gets the designed page, not an empty one", () => {
    expect(readyInvitation(normalizeAnnouncement({ mode: "ready", ready: null }, "invitation", "חתונה"))).toBeNull();
  });

  // The src ends up in an <a href> on every guest's phone, and the host writes it.
  it("refuses anything that is not a web address or an embedded image", () => {
    for (const src of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", " javascript:x", "data:text/html;base64,PHNjcmlwdD4=",
      "https://x/a\" onerror=\"x", "", "  ", "/relative.pdf", "vbscript:x"]) {
      expect(normalizeReadyFile({ kind: "image", src }), src).toBeNull();
    }
    // A PDF has no embedded form — it is stored in the cloud or not at all.
    expect(normalizeReadyFile({ kind: "pdf", src: DATA_IMG })).toBeNull();
    expect(normalizeReadyFile({ kind: "image", src: DATA_IMG })?.src).toBe(DATA_IMG);
    expect(normalizeReadyFile({ kind: "video", src: URL_IMG })).toBeNull();
  });

  it("keeps only sane dimensions and a bounded name", () => {
    const r = normalizeReadyFile({ kind: "image", src: URL_IMG, width: 1080, height: -4, name: "x".repeat(300) });
    expect(r.width).toBe(1080);
    expect(r.height).toBeNull();
    expect(r.name).toHaveLength(120);
  });

  it("readyKindOf: by type, then by name when a phone sends no type", () => {
    expect(readyKindOf({ type: "application/pdf", name: "a" })).toBe("pdf");
    expect(readyKindOf({ type: "", name: "Invite.PDF" })).toBe("pdf");
    expect(readyKindOf({ type: "image/png", name: "a.png" })).toBe("image");
    expect(readyKindOf({ type: "", name: "a.jpeg" })).toBe("image");
    expect(readyKindOf({ type: "image/heic", name: "a.heic" })).toBeNull();
    expect(readyKindOf({ type: "image/gif", name: "a.gif" })).toBeNull();
    expect(readyKindOf({ type: "application/zip", name: "a.pdf" })).toBeNull();
  });

  it("survives normalizeEvent (the localStorage gateway)", () => {
    const ev = normalizeEvent({ id: "e1", name: "x", type: "חתונה",
      announcements: { saveTheDate: { mode: "ready", ready: { kind: "image", src: URL_IMG, width: 1080, height: 1920 } } } });
    expect(ev.announcements.saveTheDate.mode).toBe("ready");
    expect(ev.announcements.saveTheDate.ready).toMatchObject({ kind: "image", src: URL_IMG, width: 1080, height: 1920 });
    expect(ev.announcements.invitation.mode).toBe("design");
  });
});

describe("everything that tracks an event's files knows about it", () => {
  const ev = {
    date: "2026-09-01",
    announcements: {
      invitation:  { mode: "ready", ready: { kind: "pdf", src: URL_PDF } },
      saveTheDate: { mode: "design", ready: { kind: "image", src: URL_IMG } },
    },
  };

  it("photo retention counts both ready files (a kept one too: it is still an object)", () => {
    const urls = eventPhotoUrls(ev);
    expect(urls).toContain(URL_PDF);
    expect(urls).toContain(URL_IMG);
  });

  it("the embedded-photo sweep finds an image kept on the device, and swaps in the stored URL", () => {
    const local = { announcements: { invitation: { mode: "ready", photo: null, ready: { kind: "image", src: DATA_IMG, name: "a.png" } } } };
    expect(embeddedPhotos(local)).toEqual([DATA_IMG]);
    const next = replacePhoto(local, DATA_IMG, URL_IMG);
    expect(next.announcements.invitation.ready).toEqual({ kind: "image", src: URL_IMG, name: "a.png" });
    expect(next.announcements.invitation.mode).toBe("ready");
  });

  it("a duplicated event does not point at the original's file — it goes back to the designed page", () => {
    const copy = duplicateEvent(normalizeEvent({ id: "e1", name: "x", type: "חתונה", ...ev }));
    expect(copy.announcements.invitation.ready).toBeNull();
    expect(copy.announcements.invitation.mode).toBe("design");
    expect(copy.announcements.saveTheDate.ready).toBeNull();
  });
});
