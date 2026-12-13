import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

/* The old panel's --adm-* palette is retired (176, track 4, spec D10): the
 * panel is on the V1 tokens. Two things are pinned:
 *   1. nothing under src/admin reads an --adm-* token again;
 *   2. tokens.css defines only --adm-* tokens something still reads (today:
 *      SectionMark's six), and every one read is defined — a dangling var()
 *      paints nothing and says nothing (bug class 9's cousin). */
const root = new URL("../../", import.meta.url).pathname;
function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(full, out);
    else if (/\.(css|jsx?)$/.test(e.name) && !/\.test\./.test(e.name)) out.push(full);
  }
  return out;
}
const files = walk(root.replace(/\/$/, ""));
const tokens = readFileSync(`${root}styles/tokens.css`, "utf8");
const defined = new Set([...tokens.matchAll(/^\s*(--adm-[\w-]+)\s*:/gm)].map((m) => m[1]));
const used = new Map();
for (const f of files) {
  if (f.endsWith("styles/tokens.css")) continue;
  for (const m of readFileSync(f, "utf8").matchAll(/var\((--adm-[\w-]+)/g)) used.set(m[1], [...(used.get(m[1]) ?? []), f.slice(root.length)]);
}

describe("the --adm-* palette is retired", () => {
  it("walked the tree (an empty walk would pass anything)", () => {
    expect(files.length).toBeGreaterThan(200);
  });
  it("no file under src/admin reads an --adm-* token", () => {
    const inAdmin = [...used.entries()].flatMap(([t, fs]) => fs.filter((f) => f.startsWith("admin/")).map((f) => `${f} → ${t}`));
    expect(inAdmin).toEqual([]);
  });
  it("tokens.css keeps only the --adm-* tokens something reads, and defines every one that is read", () => {
    expect([...defined].filter((t) => !used.has(t)), "defined, read by nothing").toEqual([]);
    expect([...used.keys()].filter((t) => !defined.has(t)), "read, never defined").toEqual([]);
    expect(defined.size).toBeLessThanOrEqual(6);
  });
});
