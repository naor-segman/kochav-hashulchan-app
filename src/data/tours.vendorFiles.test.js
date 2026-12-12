import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { TOURS } from "./tours.js";

/* 169: the vendors screens gained files. Both tours and the help page say so
 * (the owner, 11.12: "לא עדכנת את כל ההסברים !!!"). */
describe("vendor files are explained where the screens are", () => {
  for (const key of ["vendors", "quotes"]) {
    it(`${key}: a step points at the files button and names what it takes`, () => {
      const s = TOURS[key].find(x => x.target === "vendors.files");
      expect(s).toBeTruthy();
      for (const word of ["PDF", "תמונה", "10 MB", "חשבון", "פרטיים"]) expect(s.text).toContain(word);
    });
  }
  it("the help page answers it", () => {
    const help = readFileSync("src/screens/HelpScreen.jsx", "utf8");
    expect(help).toContain("כפתור \\\"קבצים\\\"");
    expect(help).toContain("עד 10 MB");
  });
});
