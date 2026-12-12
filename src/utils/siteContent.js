/**
 * What of the host's event-site content a guest actually gets — one rule,
 * read by the guest site and by the editor that has to explain it.
 */

const text = (v) => (typeof v === "string" || typeof v === "number") ? String(v).trim() : "";

/** Schedule steps with a time or a title. A step added and left empty showed
 *  on the guest site as a lone "•" (192 SI-10). */
export function scheduleShown(schedule) {
  return (Array.isArray(schedule) ? schedule : []).filter(s => s && (text(s.time) || text(s.title)));
}

/** Shuttles with a pick-up place or a time. */
export function shuttlesShown(shuttles) {
  return (Array.isArray(shuttles) ? shuttles : []).filter(s => s && s.id && (text(s.place) || text(s.time)));
}

/** FAQ entries with both a question and an answer — the guest site drops a
 *  question nobody answered (28.9), and the editor says so (192 SI-09). */
export function faqShown(faq) {
  return (Array.isArray(faq) ? faq : []).filter(f => f && text(f.q) && text(f.a));
}

/**
 * A link the host pasted, made into one a browser opens (192 SI-19).
 *
 * The Waze share sheet often copies "waze.com/ul?q=…" with no scheme; used as
 * an href that resolves RELATIVE to the guest's page (/invite/<token>/waze.com…)
 * and opened the app's 404 instead of navigation. No scheme → https://. Only
 * http(s) is kept: anything else ("javascript:", a typo) returns "" and the
 * caller falls back to the link it builds itself.
 */
export function externalUrl(u) {
  const s = text(u);
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?([/?#]|$)/i.test(s)) return "";
  return "https://" + s.replace(/^\/+/, "");
}
