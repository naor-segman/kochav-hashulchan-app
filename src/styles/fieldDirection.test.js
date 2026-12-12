import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/* Audit 192 M-08: every <input dir="ltr"> in the app computed RTL, because a
 * stylesheet set `direction` on form controls and an author rule beats the
 * browser's own [dir] mapping. Typing "dana.cohen@" into the login email
 * painted "@dana.cohen". The browser half of this is qa/shellPhone.mjs
 * (computed direction of the real fields); this pins the two rules that did it,
 * so it fails in the unit suite too. */

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

/** The declarations of the first rule whose selector list matches `selRe`. */
function ruleBody(css, selRe) {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(noComments))) {
    if (selRe.test(m[1].trim())) return m[2];
  }
  return null;
}

describe("form fields keep their own dir attribute", () => {
  it("reset.css does not set direction on input/button/textarea/select", () => {
    const body = ruleBody(read("./reset.css"), /^input,\s*button,\s*textarea,\s*select$/);
    expect(body).not.toBeNull();
    expect(body).not.toMatch(/\bdirection\s*:/);
  });

  it("screenBase .input/.select/.textarea does not set direction", () => {
    const body = ruleBody(read("./screenBase.module.css"), /^\.input,\s*\.select,\s*\.textarea$/);
    expect(body).not.toBeNull();
    expect(body).not.toMatch(/\bdirection\s*:/);
  });
});
