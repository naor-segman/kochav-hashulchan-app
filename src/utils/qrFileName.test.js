import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { pngName } from "./qrFileName.js";

describe("pngName (192 SI-22)", () => {
  it("adds .png once", () => {
    expect(pngName("שמרו את התאריך")).toBe("שמרו את התאריך.png");
    expect(pngName("שמרו את התאריך.png")).toBe("שמרו את התאריך.png");
    expect(pngName("qr-rsvp")).toBe("qr-rsvp.png");
    expect(pngName("")).toBe("qr.png");
    expect(pngName(undefined)).toBe("qr.png");
  });
  it("the QR button names its download through it", () => {
    const src = readFileSync(new URL("../components/ui/QrCode.jsx", import.meta.url), "utf8");
    expect(src).toMatch(/download=\{pngName\(/);
  });
});
