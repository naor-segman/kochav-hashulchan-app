/* The AI calls the product makes, in the owner's words, and what each one
   roughly costs (176, spec §4.12).

   The cost is an ESTIMATE, labelled "הערכה" wherever it is shown: the real
   bill is in the AI provider's console, and the price per call moves with the
   size of the picture or the sheet. These figures are the ones the pricing
   work used (10.12): a venue-map reading on the big model ≈ ₪0.23, an Excel
   header reading ≈ ₪0.02. Change them here and nowhere else.

   The kinds are the `call_kind` strings the edge functions pass to
   claim_ai_event_call (supabase/functions/detect-floor-plan, read-guest-sheet). */
export const AI_KINDS = {
  "detect-floor-plan": { label: "זיהוי מפת אולם", ils: 0.23 },
  "excel-import":      { label: "קריאת קובץ אקסל", ils: 0.02 },
};

/** The kind in words; an unknown kind is named neutrally, never shown raw. */
export function aiKindLabel(kind) {
  return Object.prototype.hasOwnProperty.call(AI_KINDS, kind) ? AI_KINDS[kind].label : "זיהוי מסוג אחר";
}

/** Estimated ₪ for `calls` of `kind`; null when the kind has no price. */
export function estimateIls(kind, calls) {
  const k = Object.prototype.hasOwnProperty.call(AI_KINDS, kind) ? AI_KINDS[kind] : null;
  const n = Number(calls);
  if (!k || !Number.isFinite(n)) return null;
  return Math.round(k.ils * n * 100) / 100;
}

/** "₪4.60" — two decimals under ₪10, whole shekels above. */
export function formatIls(n) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return "—";
  const v = Number(n);
  return `₪${v.toLocaleString("he-IL", v < 10 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 })}`;
}

/** The daily rows: one per Jerusalem day that had calls, newest first, a column per kind. */
export function dailyRows(daily) {
  const byDay = new Map();
  for (const d of daily ?? []) {
    const row = byDay.get(d.day) ?? { day: d.day, total: 0, ils: 0, kinds: {} };
    row.kinds[d.kind] = (row.kinds[d.kind] ?? 0) + Number(d.calls || 0);
    row.total += Number(d.calls || 0);
    row.ils += estimateIls(d.kind, d.calls) ?? 0;
    byDay.set(d.day, row);
  }
  return [...byDay.values()].sort((a, b) => String(b.day).localeCompare(String(a.day)));
}
