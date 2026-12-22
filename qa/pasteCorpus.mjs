// 195.1 — how many of the realistic free-text lines in src/utils/pasteCorpus195.js
// the paste reader gets exactly right (main name, companions, seats, phone, and
// the "בדקו" flag where the line is genuinely ambiguous).
//
//   node qa/pasteCorpus.mjs          # prints the score and every miss
//   node qa/pasteCorpus.mjs --json   # machine-readable
import { parseGuestList } from "../src/utils/parseGuestList.js";
import { buildImportRows } from "../src/utils/importReview.js";
import { PASTE_CORPUS } from "../src/utils/pasteCorpus195.js";

export function scoreLine({ line, rows, unsure }) {
  const parsed = parseGuestList(line);
  const got = parsed.map(r => ({ name: r.name, count: r.count || 1, companions: r.companions || [], phone: r.phone || "" }));
  const review = buildImportRows(parsed, []);
  const flagged = review.some(r => (r.warnings || []).includes("unsure"));
  const rowsOk = JSON.stringify(got) === JSON.stringify(rows);
  // An ambiguous line must be flagged; a clear one must NOT be (a flag on
  // every row teaches the host to ignore it).
  const flagOk = unsure ? flagged : !flagged;
  return { line, ok: rowsOk && flagOk, rowsOk, flagOk, got, want: rows, flagged, unsure: !!unsure };
}

const results = PASTE_CORPUS.map(scoreLine);
const ok = results.filter(r => r.ok).length;
if (process.argv.includes("--json")) {
  console.log(JSON.stringify({ ok, total: results.length, misses: results.filter(r => !r.ok) }, null, 1));
} else {
  for (const r of results.filter(x => !x.ok)) {
    console.log(`✗ ${r.line}`);
    if (!r.rowsOk) console.log(`    got  ${JSON.stringify(r.got)}\n    want ${JSON.stringify(r.want)}`);
    if (!r.flagOk) console.log(`    flag: got ${r.flagged}, want ${r.unsure}`);
  }
  console.log(`\n${ok}/${results.length} correct (${Math.round((100 * ok) / results.length)}%)`);
}
process.exitCode = ok === results.length ? 0 : 1;
