/**
 * The line a guest's personal link greets them with (138).
 *
 * Owner 13.12: "הנוסח צריך להיות קצת יותר קליל, זה אירוע משמח, גם ככה הם
 * יכולים לשנות אותו". The formal "לכבוד <name>" became a light, plural line,
 * and the host can write their own (`personalGreeting` on the event, edited
 * in the invitation and site editors). The same line opens the invitation,
 * the event site and the RSVP form when they are opened from a personal link.
 *
 * `{שם}` is the guest's name. `{{שם}}` — the messages screen's spelling —
 * works too, so a host who learned it there is not caught out.
 *
 * Stored as null until the host writes something, so the default can still
 * improve for every event that never changed it; "" (the host cleared the
 * field) also reads as the default. The server serves it only alongside a
 * resolved guest (personal_guest_by_token, migration 20261213000300).
 */
export const DEFAULT_PERSONAL_GREETING = "{שם}, מחכים לכם! 🎉";
export const PERSONAL_GREETING_MAX = 120;

const NAME_RE = /\{\{?שם\}?\}/g;

/** What a stored value becomes: the string, capped, or null. */
export function normalizePersonalGreeting(v) {
  if (typeof v !== "string") return null;
  return v.slice(0, PERSONAL_GREETING_MAX);
}

/**
 * The greeting cut at every name placeholder: strings, and `{ name }` where
 * the guest's name goes — so the page can wrap the name in <bdi>.
 */
export function greetingParts(template, name) {
  const t = typeof template === "string" && template.trim() ? template.trim() : DEFAULT_PERSONAL_GREETING;
  const out = [];
  let last = 0;
  for (const m of t.matchAll(NAME_RE)) {
    if (m.index > last) out.push(t.slice(last, m.index));
    out.push({ name });
    last = m.index + m[0].length;
  }
  if (last < t.length) out.push(t.slice(last));
  return out;
}

/** The greeting as plain text (for a preview line, a test). */
export function greetingText(template, name) {
  return greetingParts(template, name).map(p => (typeof p === "string" ? p : p.name)).join("");
}
