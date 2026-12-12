// 160 — prove the group-rule tests guard the engine: each mutant breaks one
// rule in src/logic/seating.js, the seating suites run against it, and the
// mutant must turn at least one of its EXPECTED tests red. The file is
// restored from the bytes read at start (never `git checkout`), also on
// Ctrl-C or a crash.
//
//   node qa/groupRulesMutants.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = path.join(root, "src/logic/seating.js");
const original = readFileSync(file, "utf8");
const restore = () => writeFileSync(file, original);
process.on("SIGINT", () => { restore(); process.exit(130); });
process.on("uncaughtException", (e) => { restore(); throw e; });

const SUITES = ["src/logic/seatingGroups.test.js", "src/logic/seatingPreferences.test.js",
  "src/logic/seatingGolden.test.js", "src/logic/seatingSplits.test.js", "src/logic/seating.test.js"];

// [name, find, replace, a test name (substring) that must fail, optional second find/replace]
const MUTANTS = [
  ["no group pass at all (pre-160 behaviour)",
    "    seatByGroups(groupCtx);", "", "two groups listed interleaved"],
  ["rule 2: the tail ignores where the group already sits",
    "      .sort((a, b) => cmpNull(a.near, b.near) || cmpNum(a.wish, b.wish) || (a.t.capacity - b.t.capacity)",
    "      .sort((a, b) => cmpNum(a.wish, b.wish) || (a.t.capacity - b.t.capacity)", "the 2 sit at their own table next to the 12"],
  ["rule 2: whole tables are not taken next to each other",
    "          || (b.t.capacity - a.t.capacity) || cmpNull(a.near, b.near) || cmpNum(a.wish, b.wish)",
    "          || (b.t.capacity - a.t.capacity) || cmpNum(a.wish, b.wish)", "side by side on the map"],
  ["rule 3: no allowed group is ever used",
    "    const target = own[0] || partner[0] || empty[0];", "    const target = own[0] || empty[0];", "the owner's example"],
  ["rule 3: any group counts as allowed",
    "      if (!partners.has(unitGroup(u))) return false;", "", "a group the host did not allow is never used"],
  ["rule 4: nothing repairs a guest left alone by the general pass",
    "  if (groupCtx) repairAlone(groupCtx);", "", "even when every seat is needed"],
  ["rule 4: a tail of one is not given a companion",
    "        if (back) { unsit(t, back[0]); U.pending.push(back); }", "", "even when every seat is needed"],
  ["rule 4: neither (no companion, no repair)",
    "        if (back) { unsit(t, back[0]); U.pending.push(back); }", "", "the 13th is not left alone", "  if (groupCtx) repairAlone(groupCtx);", ""],
  ["near/far: the wish is ignored",
    "    return U.wish.want === \"near\" ? d : -d;", "    return 0;", "near the dance floor takes the table"],
  ["near/far: near and far swapped",
    "    return U.wish.want === \"near\" ? d : -d;", "    return U.wish.want === \"near\" ? -d : d;", "far from the stage takes"],
  ["host's rules: a family with a locked member is not seated first",
    "      if (c.some(id => seating[id]) && c.some(id => !seating[id])) seatCluster(c);", "", "capacity, locks, locked tables"],
  ["host's rules: the repair may move a guest tied 'together' to a locked one",
    "c.length === 1 && !tied.has(c[0])", "c.length === 1", "capacity, locks, locked tables"],
  ["the guard: the group plan is kept even when it seats fewer or splits more",
    "      if (!best || p.seats > best.seats || (p.seats === best.seats && p.splits < best.splits)) best = p;",
    "      if (!best) best = p;", "capacity, locks, locked tables"],
];

const results = [];
try {
  for (const [name, find, replace, mustFail, find2, replace2] of MUTANTS) {
    let src = original;
    for (const [f, r] of [[find, replace], ...(find2 ? [[find2, replace2]] : [])]) {
      const at = src.indexOf(f);
      if (at < 0 || src.indexOf(f, at + 1) >= 0) throw new Error(`mutant "${name}": anchor not found exactly once`);
      src = src.slice(0, at) + r + src.slice(at + f.length);
    }
    writeFileSync(file, src);
    let out = "";
    try {
      out = execFileSync("npx", ["vitest", "run", ...SUITES, "--reporter=json"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 << 20 });
    } catch (e) { out = e.stdout || ""; }
    const json = JSON.parse(out.slice(out.indexOf("{")));
    const failed = json.testResults.flatMap(f => f.assertionResults.filter(a => a.status === "failed").map(a => a.title));
    const ok = mustFail ? failed.some(t => t.includes(mustFail)) : true;
    results.push({ name, failed: failed.length, expected: mustFail || "(informational)", caught: ok, examples: failed.slice(0, 3) });
    restore();
  }
} finally {
  restore();
}
for (const r of results) {
  console.log(`${r.caught ? "CAUGHT " : "MISSED "} ${r.name}\n         ${r.failed} failing; expected "${r.expected}"\n         ${r.examples.join(" | ")}`);
}
const missed = results.filter(r => !r.caught);
console.log(`\n${results.length - missed.length} of ${results.length} mutants caught`);
process.exit(missed.length ? 1 : 0);
