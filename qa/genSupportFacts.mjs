/* Regenerate supabase/functions/_shared/supportFacts.js from src/data (WORKPLAN 195, 16c/16d).
 *
 *   node qa/genSupportFacts.mjs
 *
 * The support assistant answers from these facts; Supabase deploys
 * supabase/functions only, so it cannot read src/data itself. Run this after
 * any change to the help page's answers (the FAQ in src/screens/HelpScreen.jsx), the event's
 * screens (src/data/eventAreas.js) or src/data/supportBotFacts.js —
 * supabase/tests/supportFacts.test.js fails until you do.
 */
import { writeFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { renderSupportFacts } from "./supportFactsRender.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "supabase/functions/_shared/supportFacts.js");
writeFileSync(OUT, await renderSupportFacts());
console.log(`wrote ${OUT}`);
