// What the floating assistant's button says (195.5) — its own file so the
// component module exports components only (react-refresh).

const plural = (n, one, many) => (n === 1 ? one : `${n} ${many}`);

/**
 * What the button says, in words — never colour alone.
 *   problems: violations on the board (over-full table, a rule not kept)
 *   waiting:  active rows with no table, counted only once anyone is seated
 *             (before the first run the run button is the answer, not this)
 */
export function assistantStatus({ suggestions = [], problems = 0, waiting = 0 }) {
  if (problems > 0) return { tone: "bad",  text: plural(problems, "בעיה אחת", "בעיות") };
  if (waiting > 0)  return { tone: "warn", text: waiting === 1 ? "אחד ממתין" : `${waiting} ממתינים` };
  if (suggestions.length === 0) return { tone: "ok", text: "הכל תקין" };
  return { tone: "info", text: plural(suggestions.length, "הצעה אחת", "הצעות") };
}
