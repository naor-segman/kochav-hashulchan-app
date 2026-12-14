/* Regenerate supabase/functions/_shared/advisorFacts.js from src/data (WORKPLAN 181).
 *
 *   node qa/genAdvisorFacts.mjs
 *
 * The package-help edge function answers from these facts; Supabase deploys
 * supabase/functions only, so it cannot read src/data itself. Run this after
 * any change to the packages, their lines or the price curve —
 * supabase/tests/advisorFacts.test.js fails until you do.
 */
import { writeFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { renderAdvisorFacts } from "./advisorFactsRender.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "supabase/functions/_shared/advisorFacts.js");
writeFileSync(OUT, await renderAdvisorFacts());
console.log(`wrote ${OUT}`);
