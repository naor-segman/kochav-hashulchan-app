/* The help page's questions and answers, read out of src/screens/HelpScreen.jsx
 * for the support assistant's facts (WORKPLAN 195, 16c/16d).
 *
 * The FAQ stays where it is — in the screen, where a dozen tests and every
 * other track read it — and this reads the `const FAQ = [ … ];` literal and
 * evaluates it with COMPANY in scope (its answers use COMPANY.name). The
 * literal holds only strings, template strings and comments. If its shape
 * changes this throws, and supabase/tests/supportFacts.test.js also renders
 * the page and checks that every question read here is on it.
 */
import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { COMPANY } from "../../src/data/company.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export function readHelpFaq(file = join(ROOT, "src/screens/HelpScreen.jsx")) {
  const src = readFileSync(file, "utf8");
  const start = src.indexOf("const FAQ = [");
  const end = src.indexOf("\n];\n", start);
  if (start < 0 || end < 0) throw new Error("readHelpFaq: `const FAQ = [ … ];` not found in HelpScreen.jsx");
  const literal = src.slice(start + "const FAQ = ".length, end + 2);
  const faq = new Function("COMPANY", `"use strict"; return ${literal};`)(COMPANY);
  if (!Array.isArray(faq) || faq.length < 5 || !faq.every(x => x && typeof x.q === "string" && typeof x.a === "string" && x.q && x.a)) {
    throw new Error("readHelpFaq: the FAQ is not a list of { q, a } strings any more");
  }
  return faq.map(({ q, a }) => ({ q, a }));
}
