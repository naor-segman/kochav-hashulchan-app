import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import { dirname, join, relative } from "path";
import { fileURLToPath } from "url";

/**
 * CLAUDE.md's CSS rule: no NEW use of the semantic token system
 * (--space-*, --font-size-*) in component CSS — the V1 tokens and the --step-*
 * ladder are what components use. The system is not dead (reset.css and
 * utilities.css stand on it), so it cannot be deleted; this holds the line.
 *
 * The uses below were already there when the line was drawn (12.12). A file
 * may lose them; none may gain one, and no other module may start. A review of
 * 192 r3 caught two new ones in LandingScreen.module.css by reading the diff —
 * nothing in the suite was looking.
 */

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");
const ALREADY = {
  "components/marketing/HelpChoose.module.css": 1,
  "screens/AlbumScreen.module.css": 1,
  "screens/CollabScreen.module.css": 2,
  "screens/GiftScreen.module.css": 2,
};

function modules(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return modules(p);
    return name.endsWith(".module.css") ? [p] : [];
  });
}

describe("semantic tokens in component CSS", () => {
  const files = modules(SRC);

  it("found the modules at all — an empty walk would pass everything", () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it("no module uses more --space-* / --font-size-* than it already did", () => {
    const over = files.flatMap((f) => {
      const rel = relative(SRC, f).replace(/\\/g, "/");
      const n = (readFileSync(f, "utf8").match(/var\(--(?:space|font-size)-[\w-]+/g) || []).length;
      return n > (ALREADY[rel] ?? 0) ? [`${rel}: ${n}`] : [];
    });
    expect(over).toEqual([]);
  });
});
