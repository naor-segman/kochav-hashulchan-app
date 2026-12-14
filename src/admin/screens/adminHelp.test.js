import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

/* A help block on every screen (spec night2 §2.5 / D19, 176): the "?" in the
 * page header opens "מה רואים / מה אפשר לשנות כאן / מה דורש קוד". The owner is
 * one non-developer person; a screen without it is a screen he has to guess.
 * The two doors (login, reset password) come before the frame and have none. */
const dir = `${process.cwd()}/src/admin/screens/`;
const DOORS = ["AdminLoginScreen.jsx", "AdminResetPasswordScreen.jsx"];
const screens = readdirSync(dir).filter((f) => /^Admin\w+Screen\.jsx$/.test(f) && !DOORS.includes(f));

function helpBlock(src) {
  const m = src.match(/const HELP = \{([\s\S]*?)\n\};/);
  return m ? m[1] : null;
}

describe("every admin screen has a help block with all three parts", () => {
  it("found the screens", () => expect(screens.length).toBeGreaterThanOrEqual(18));
  for (const f of screens) {
    it(f, () => {
      const src = readFileSync(dir + f, "utf8");
      expect(src).toMatch(/help=\{HELP\}/);
      const h = helpBlock(src);
      expect(h, "no `const HELP = { … };` block").not.toBeNull();
      for (const part of ["see", "change", "code"]) {
        expect(h, `HELP.${part} is missing or empty`).toMatch(new RegExp(`\\b${part}:\\s*\\[\\s*"[^"]+`));
      }
    });
  }
});
