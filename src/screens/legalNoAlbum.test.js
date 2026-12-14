import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { ALBUM_ENABLED } from "../data/features.js";

// 183/172 (owner 14.12, "כן"): the album is hidden, so the terms and the
// privacy policy do not describe it. The day ALBUM_ENABLED comes back, this
// test fails on purpose — the album's paragraphs go back with it (git log of
// this file's commit holds the removed text).
describe("legal pages and the hidden album", () => {
  it.each(["TermsScreen.jsx", "PrivacyScreen.jsx"])("%s does not mention the album while it is hidden", (f) => {
    const src = readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
    if (!ALBUM_ENABLED) expect(src).not.toMatch(/אלבום/);
  });
});
