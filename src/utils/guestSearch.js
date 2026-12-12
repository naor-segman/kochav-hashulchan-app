/**
 * The guests screen's search box (192, G-14).
 *
 * It matched `g.name.includes(query)` and nothing else: a guest's phone found
 * nobody, a companion's name found nobody, and the trailing space iOS
 * predictive text adds after a word found nobody either.
 *
 * Now: every word of the query, in any order, in the guest's name or a
 * companion's; or, with three digits or more, the phone — however it was
 * written ("+972 52…", "052-…", "52…" all find 0521234567).
 */
import { normalizePhone } from "./parseGuestList.js";
import { guestCompanionNames } from "./eventHelpers.js";

/** Read a query once, so a list of a thousand guests does not re-parse it per row. */
export function guestSearch(query) {
  const q = String(query ?? "").trim();
  if (!q) return null;
  const words = q.toLowerCase().split(/\s+/).filter(w => /\p{L}/u.test(w));
  const raw = q.replace(/\D/g, "").replace(/^00/, "");
  const withCode = raw.startsWith("972");
  const digits = withCode ? raw.replace(/^9720?/, "0") : raw;
  const byPhone = withCode || digits.length >= 3;
  return (g) => {
    if (!g) return false;
    if (words.length) {
      const text = [g.name, ...guestCompanionNames(g)].join(" ").toLowerCase();
      if (words.every(w => text.includes(w))) return true;
    }
    if (byPhone) {
      const p = normalizePhone(g.phone);
      if (p && (withCode ? p.startsWith(digits) : p.includes(digits))) return true;
    }
    // Neither a word nor a number ("05", "-"): the name as typed, as before.
    return !words.length && !byPhone && String(g.name ?? "").includes(q);
  };
}
