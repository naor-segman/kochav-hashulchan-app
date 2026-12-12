import { describe, it, expect } from "vitest";
import {
  VENDOR_FILE_MAX_BYTES, VENDOR_FILE_ACCEPT, checkVendorFile, vendorFileKind, vendorFilePath,
  vendorFileRefs, isVendorFileRef, formatBytes,
} from "./vendorFileRefs.js";

/* 169 — a vendor's files: what is accepted, what it is called in storage, and
 * what a stored reference must look like. */

const F = (name, type, size = 1000) => ({ name, type, size });

describe("vendorFileKind", () => {
  it("accepts a PDF and the common image types, by the reported type", () => {
    expect(vendorFileKind(F("הצעה.pdf", "application/pdf"))).toEqual({ ext: "pdf", type: "application/pdf" });
    expect(vendorFileKind(F("IMG_1.JPG", "image/jpeg"))).toEqual({ ext: "jpg", type: "image/jpeg" });
    expect(vendorFileKind(F("a.jpeg", "image/jpeg"))).toEqual({ ext: "jpeg", type: "image/jpeg" });
    expect(vendorFileKind(F("a.png", "image/png"))).toEqual({ ext: "png", type: "image/png" });
    expect(vendorFileKind(F("a.webp", "image/webp"))).toEqual({ ext: "webp", type: "image/webp" });
    expect(vendorFileKind(F("IMG_2.HEIC", "image/heic"))).toEqual({ ext: "heic", type: "image/heic" });
  });

  it("judges by the extension when the browser reports no type", () => {
    expect(vendorFileKind(F("חוזה.PDF", ""))).toEqual({ ext: "pdf", type: "application/pdf" });
    expect(vendorFileKind(F("photo.heic", "application/octet-stream"))).toEqual({ ext: "heic", type: "image/heic" });
  });

  it("a name that lies does not change the stored type", () => {
    // A PNG called .jpg is stored as what the browser says it is.
    expect(vendorFileKind(F("x.jpg", "image/png"))).toEqual({ ext: "png", type: "image/png" });
  });

  it("refuses everything else — a Word file, a video, an SVG, a disguised executable", () => {
    expect(vendorFileKind(F("a.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"))).toBeNull();
    expect(vendorFileKind(F("a.mp4", "video/mp4"))).toBeNull();
    expect(vendorFileKind(F("a.svg", "image/svg+xml"))).toBeNull();
    expect(vendorFileKind(F("a.pdf", "text/html"))).toBeNull();
    expect(vendorFileKind(F("noext", ""))).toBeNull();
    expect(vendorFileKind(null)).toBeNull();
  });

  it("the picker offers PDFs and images (and not HEIC, so an iPhone converts to JPEG)", () => {
    expect(VENDOR_FILE_ACCEPT).toContain("application/pdf");
    expect(VENDOR_FILE_ACCEPT).toContain("image/jpeg");
    expect(VENDOR_FILE_ACCEPT).not.toMatch(/heic/i);
  });
});

describe("checkVendorFile — the limits, in Hebrew", () => {
  it("passes a PDF under 10 MB, and exactly 10 MB", () => {
    expect(checkVendorFile(F("a.pdf", "application/pdf", 2_000_000))).toBeNull();
    expect(checkVendorFile(F("a.pdf", "application/pdf", VENDOR_FILE_MAX_BYTES))).toBeNull();
  });

  it("refuses a file over 10 MB and says how big it was", () => {
    const msg = checkVendorFile(F("a.pdf", "application/pdf", VENDOR_FILE_MAX_BYTES + 1));
    expect(msg).toMatch(/גדול מדי/);
    expect(msg).toContain("10 MB");
    expect(checkVendorFile(F("a.jpg", "image/jpeg", 14 * 1024 * 1024))).toContain("(14 MB)");
  });

  it("refuses a type it does not take, and names what it does", () => {
    expect(checkVendorFile(F("a.docx", "application/msword"))).toBe("אפשר לצרף רק PDF או תמונה (JPG, PNG, WEBP, HEIC)");
  });

  it("refuses an empty file", () => {
    expect(checkVendorFile(F("a.pdf", "application/pdf", 0))).toMatch(/ריק/);
    expect(checkVendorFile(null)).toMatch(/ריק/);
  });
});

describe("vendorFilePath", () => {
  it("is <event cloud id>/<vendor id>/<time>-<random>.<ext> — the first folder is what the policies check", () => {
    expect(vendorFilePath("c-1", "v-1", "pdf", 1700000000000, "abc123")).toBe("c-1/v-1/1700000000000-abc123.pdf");
  });

  it("keeps the original name OUT of the key, and makes an odd vendor id safe", () => {
    const p = vendorFilePath("c-1", "ספק/../x", "jpg", 1, "r");
    expect(p.split("/")).toHaveLength(3);
    expect(p.startsWith("c-1/")).toBe(true);
    expect(p).not.toMatch(/\.\.|ספק/);
  });

  it("two uploads in the same millisecond get different paths", () => {
    expect(vendorFilePath("c", "v", "pdf", 5)).not.toBe(vendorFilePath("c", "v", "pdf", 5));
  });

  it("refuses an event that has no cloud id", () => {
    expect(() => vendorFilePath("", "v", "pdf")).toThrow();
  });
});

describe("references", () => {
  const ok = { id: "f1", path: "c/v/1.pdf", name: "הצעה.pdf", size: 10, type: "application/pdf", addedAt: "2026-12-12T10:00:00.000Z" };
  it("a reference needs a path and a name; anything else is dropped", () => {
    expect(isVendorFileRef(ok)).toBe(true);
    expect(vendorFileRefs([ok, null, "x", [], { name: "a" }, { path: "", name: "a" }, { path: "p", name: 3 }])).toEqual([ok]);
    expect(vendorFileRefs(undefined)).toEqual([]);
  });
  it("keeps valid entries as the same objects", () => {
    expect(vendorFileRefs([ok])[0]).toBe(ok);
  });
});

describe("formatBytes", () => {
  it("KB under a megabyte, one decimal under ten MB", () => {
    expect(formatBytes(500)).toBe("1 KB");
    expect(formatBytes(850 * 1024)).toBe("850 KB");
    expect(formatBytes(2.4 * 1024 * 1024)).toBe("2.4 MB");
    expect(formatBytes(12 * 1024 * 1024)).toBe("12 MB");
    expect(formatBytes(0)).toBe("");
    expect(formatBytes("x")).toBe("");
  });
});
