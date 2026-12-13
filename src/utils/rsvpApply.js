/**
 * Applying an RSVP answer onto a guest row.
 *
 * Extracted from RSVPResponsesScreen so it can be tested, because this is the
 * shape that has already destroyed data twice in this codebase: a field that is
 * ABSENT from an incoming record is read as an instruction to CLEAR it. It
 * wiped companion names typed in the shared table, and it would wipe a meal the
 * host recorded by hand for a guest who then answered the link without picking
 * one. Silence is not an answer.
 */
import { normalizePhone } from "./parseGuestList.js";

/**
 * The meal to store for a guest, given one RSVP response and whatever the guest
 * row already had.
 *
 * The guest's own answer wins — they are the one who knows. An empty answer
 * means "no special request", which is not the same as "delete what is there",
 * so the existing value survives. Returns `undefined` when there is nothing to
 * store, so spreading the result never writes an empty string over a field.
 *
 * @param {{meal?: string}} response one row from `rsvp_responses`
 * @param {string} [existing] the guest row's current `meal`
 * @returns {string|undefined}
 */
export function pickMeal(response, existing) {
  const answered = typeof response?.meal === "string" ? response.meal.trim() : "";
  if (answered) return answered;
  const current = typeof existing === "string" ? existing.trim() : "";
  return current || undefined;
}

/**
 * The companion names to store for a guest, given one RSVP response and
 * whatever the guest row already had.
 *
 * The RSVP form renders `guestsCount - 1` OPTIONAL name boxes and drops the
 * blanks, so a guest who says "nine of us are coming" and types one name sends
 * exactly one name. Replacing an eight-name list with that one name — which is
 * what "non-empty wins" did — deletes seven names the host typed by hand, while
 * leaving `count` at nine. Measured: stored 8, response carried 1, result was 1.
 *
 * The rule that survives both cases: an answer only replaces the stored list
 * when it carries AT LEAST AS MANY names. Fewer names is a partially filled
 * form, not a deletion — the guest was never shown what the host already had,
 * so they cannot have meant to remove it.
 *
 * @param {{companions?: string[]}} response one row from `rsvp_responses`
 * @param {string[]} [existing] the guest row's current `companions`
 * @returns {string[]}
 */
export function pickCompanions(response, existing) {
  const answered = Array.isArray(response?.companions)
    ? response.companions.map(c => (c || "").trim()).filter(Boolean)
    : [];
  const current = Array.isArray(existing)
    ? existing.map(c => (c || "").trim()).filter(Boolean)
    : [];
  return answered.length >= current.length ? answered : current;
}

// Normalize a display name for fuzzy matching between an RSVP response and a
// guest-list row: trim, collapse inner whitespace, lowercase.
export function normName(s) {
  return (s || "").trim().replace(/\s+/g, " ").toLowerCase();
}

// Normalize an Israeli phone to a comparable local form (05x…) for matching.
// ONE normaliser — the one the guest list stores numbers with (audit 3.10, L3).
// This was a third hand-copied version that missed two shapes the list's own
// handles: "+972 (0)52-…" became "00521234567" and a bare 9-digit "521234567"
// stayed 9 digits, so an answer with either never matched its guest by phone
// and fell back to a name match — or to a NEW guest.
export const normPhone = normalizePhone;

// A response's answer: prefer the new status column, fall back to the boolean.
export const respStatus = (r) => r.status || (r.attending ? "yes" : "no");

/**
 * Each respondent's LATEST answer, for counting (107/ת4, 28.9). A respondent
 * is the guest the answer belongs to when that is known (`guest_id` from a
 * personal link, or `guestIdOf(r)` — the screen's own match), else their
 * phone when they gave one, else their name — the same keys the screen
 * matches guests with. Rows without any are kept as they are.
 * Input order is kept for the survivors.
 *
 * @param {object[]} responses rows from rsvp_responses
 * @param {(r: object) => (string|null)} [guestIdOf] the guest-list id a row matched
 */
export function latestPerRespondent(responses, guestIdOf) {
  const list = Array.isArray(responses) ? responses : [];
  // A "no" is sent WITHOUT a phone (RSVPScreen's decline form asks for none),
  // so a guest who answered "yes" with their phone and then changed their mind
  // was two respondents — counted as coming, and on the bus (29.9 review). A
  // name-only answer therefore joins the respondent who gave that name with a
  // phone — but only when exactly ONE phone gave it; two different phones
  // under one name are two people, and a name-only answer between them is
  // ambiguous and stays on its own.
  const phonesByName = new Map();
  for (const r of list) {
    const p = normPhone(r?.phone), n = normName(r?.guest_name);
    if (p && n) phonesByName.set(n, (phonesByName.get(n) || new Set()).add(p));
  }
  const key = r => {
    // A known guest is the respondent (138): an answer from a guest's personal
    // link carries their id from the server, and the screen can name the guest
    // an ordinary answer matched. So "yes" from the general link (by phone)
    // and a later "no" from the personal link (no phone) are ONE guest's two
    // answers, and only the "no" counts.
    // With a resolver the screen decides (it knows a guest deleted since, and a
    // link forwarded to a friend); without one, the server's guest_id.
    const gid = guestIdOf ? guestIdOf(r) : ((typeof r?.guest_id === "string" && r.guest_id) || null);
    if (gid) return "g:" + gid;
    const p = normPhone(r?.phone);
    if (p) return "p:" + p;
    const n = normName(r?.guest_name);
    if (!n) return null;
    const ph = phonesByName.get(n);
    return ph && ph.size === 1 ? "p:" + [...ph][0] : "n:" + n;
  };
  const ts  = r => new Date(r?.created_at).getTime() || 0;
  const best = new Map();
  for (const r of list) {
    const k = key(r);
    if (!k) continue;
    const prev = best.get(k);
    if (!prev || ts(r) >= ts(prev)) best.set(k, r);
  }
  return list.filter(r => { const k = key(r); return !k || best.get(k) === r; });
}

/**
 * Could these two names be the same person? (138.) A personal link prefills
 * the guest's name and the guest may complete it — "דנה" becomes "דנה כהן",
 * "משפחת לוי" becomes "יוסי ורותי לוי". A link forwarded to someone else comes
 * back with a different name altogether. One shared word (two letters or more)
 * is enough to be the same guest; none, and the answer waits for the host
 * instead of overwriting the row of the guest who forwarded it.
 */
export function namesOverlap(a, b) {
  const words = (s) => new Set(normName(s).split(" ").filter(w => w.length >= 2 && w !== "משפחת"));
  const wa = words(a), wb = words(b);
  if (wa.size === 0 || wb.size === 0) return normName(a) === normName(b);
  for (const w of wa) if (wb.has(w)) return true;
  return false;
}
