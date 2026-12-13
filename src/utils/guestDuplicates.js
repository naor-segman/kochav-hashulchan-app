/**
 * Possible duplicates in the guest list, and merging two into one
 * (owner 11.12: "כן תבנה את מה שהצעת" — "הדודה רוחמה" written by the mother
 * in the shared table and again in the couple's Excel).
 *
 * The import already flags a row whose name or phone is in the list (and, since
 * 11.12, a full name listed as someone's companion). The other direction had
 * nothing: a shared-table row that arrives AFTER the import merges only on an
 * exact name AND phone, and otherwise lands as a second guest with no sign.
 * This looks at the list as it stands, from any source.
 *
 * Pure. The pairs are suggestions: two rows with one phone are often a couple
 * on one line, so the host decides — merge, or "שני אנשים שונים", remembered
 * in `ev.dismissedDuplicates` so the pair is not raised again.
 */
import { nameMatchKey, normalizePhone } from "./parseGuestList.js";
import { remapGuestId } from "./guestRemap.js";
import { isLinkToken } from "./guestLink.js";

/* One key per NUMBER, however it was written: "+972 54-765-4321" and
   "0547654321" are the same phone (192, G-08 — bare digits kept the 972). */
const phoneKey = (s) => normalizePhone(s);
const fullName = (s) => String(s ?? "").trim().split(/\s+/).filter(Boolean).length >= 2;

/** The key a dismissed pair is remembered by — the same whichever comes first. */
export const pairKey = (a, b) => [String(a), String(b)].sort().join("|");

export const DUP_REASONS = {
  name:      "אותו שם",
  phone:     "אותו טלפון",
  companion: "רשום/ה גם כמצטרף/ת",
};

/**
 * @param {object[]} guests
 * @param {string[]} [dismissed]  pair keys the host said are different people
 * @returns {{a: object, b: object, reason: "name"|"phone"|"companion"}[]}
 *          each pair once, `a` the one listed first, strongest reason first
 */
export function findDuplicates(guests, dismissed = []) {
  const list = Array.isArray(guests) ? guests.filter(g => g && g.id != null) : [];
  const skip = new Set(dismissed || []);
  const pos = new Map(list.map((g, i) => [g.id, i]));
  const found = new Map();   // pairKey → pair
  const add = (x, y, reason) => {
    if (x.id === y.id) return;
    const k = pairKey(x.id, y.id);
    if (skip.has(k) || found.has(k)) return;
    const [a, b] = pos.get(x.id) <= pos.get(y.id) ? [x, y] : [y, x];
    found.set(k, { a, b, reason });
  };
  const groupBy = (keyOf) => {
    const m = new Map();
    for (const g of list) {
      const k = keyOf(g);
      if (!k) continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(g);
    }
    return [...m.values()].filter(v => v.length > 1);
  };
  // Strongest first: a pair already found by name is not raised again by phone.
  for (const grp of groupBy(g => nameMatchKey(g.name))) {
    for (let i = 1; i < grp.length; i++) add(grp[0], grp[i], "name");
  }
  for (const grp of groupBy(g => (phoneKey(g.phone).length >= 9 ? phoneKey(g.phone) : ""))) {
    for (let i = 1; i < grp.length; i++) add(grp[0], grp[i], "phone");
  }
  // A full name on its own row, and the same name as someone's companion.
  const byName = new Map(list.filter(g => fullName(g.name)).map(g => [nameMatchKey(g.name), g]));
  for (const g of list) {
    for (const c of Array.isArray(g.companions) ? g.companions : []) {
      if (!fullName(c)) continue;
      const other = byName.get(nameMatchKey(c));
      if (other && other.id !== g.id) add(g, other, "companion");
    }
  }
  return [...found.values()].sort((p, q) => pos.get(p.a.id) - pos.get(q.a.id));
}

const RSVP_WEIGHT = { confirmed: 3, maybe: 2, declined: 1, pending: 0 };

/**
 * Merge guest `dropId` into guest `keepId`: one guest, with everything both
 * knew — the larger party, every companion name, the phone if only one had it,
 * the answer if only one had answered, an arrival at the door — and every
 * reference to the dropped one (seat, constraints, locks, messages sent) moved
 * to the kept one. Removing the dropped row from `guests` is what makes the
 * app write its tombstone, so the shared table cannot bring it back.
 */
export function mergeGuests(ev, keepId, dropId) {
  const guests = ev.guests || [];
  const keep = guests.find(g => g.id === keepId);
  const drop = guests.find(g => g.id === dropId);
  if (!keep || !drop || keepId === dropId) return ev;

  const companions = [...(keep.companions || [])];
  for (const c of drop.companions || []) {
    const t = String(c ?? "").trim();
    if (t && !companions.some(x => nameMatchKey(x) === nameMatchKey(t)) && nameMatchKey(t) !== nameMatchKey(keep.name)) companions.push(t);
  }
  // "Merge" means one person written twice, so the other row's name is not
  // added as a companion: a couple on one line is "שני אנשים שונים".
  const filled = companions.filter(c => String(c).trim()).length;
  const count = Math.min(50, Math.max(keep.count || 1, drop.count || 1, filled + 1));
  const rsvp = (RSVP_WEIGHT[drop.rsvp] || 0) > (RSVP_WEIGHT[keep.rsvp] || 0) ? drop.rsvp : keep.rsvp;
  const notes = [...new Set([keep.notes, drop.notes].map(s => String(s ?? "").trim()).filter(Boolean))].join(" · ");
  const merged = {
    ...drop, ...keep,
    phone: keep.phone || drop.phone || "",
    count,
    companions: companions.slice(0, count - 1),
    rsvp: rsvp || "pending",
    notes,
    ...(keep.giftAmount || drop.giftAmount ? { giftAmount: keep.giftAmount || drop.giftAmount } : {}),
    ...(keep.arrived || drop.arrived ? {
      arrived: true,
      arrivedSeats: Math.max(keep.arrivedSeats || 0, drop.arrivedSeats || 0) || undefined,
      arrivedAt: [keep.arrivedAt, drop.arrivedAt].filter(Boolean).sort()[0],
      arrivedBy: keep.arrivedBy || drop.arrivedBy,
    } : {}),
  };

  // The personal link (138, review 13.12). A link already sent under the
  // dropped row's token must keep working: the kept row keeps its own token
  // and lists the other in linkTokenAliases, which the server resolves to the
  // kept guest (migration 20261213000300). What the dropped id collected —
  // view rows and answers keyed by guest id — counts for the kept row through
  // formerIds. "Sent" is true if either was sent.
  const uniq = (xs, cap) => [...new Set(xs.filter(Boolean))].slice(-cap);
  const kt = isLinkToken(keep.linkToken) ? keep.linkToken : null;
  const dt = isLinkToken(drop.linkToken) ? drop.linkToken : null;
  const aliases = uniq([...(keep.linkTokenAliases || []), ...(kt && dt && dt !== kt ? [dt] : []), ...(drop.linkTokenAliases || [])]
    .filter(isLinkToken), 20);
  const dropCollected = dt || (drop.linkTokenAliases || []).length || (drop.formerIds || []).length;
  const formerIds = uniq([...(keep.formerIds || []), ...(dropCollected ? [String(dropId)] : []), ...(drop.formerIds || [])], 50);
  const sentAt = Math.max(Number(keep.linkSentAt) || 0, Number(drop.linkSentAt) || 0);
  // A replace time ("החליפו קישור") belongs to the token the row keeps: the
  // dropped row's, taken by the plain spread above, would hide the kept
  // guest's own opens from before it.
  const replacedAt = kt ? keep.linkReplacedAt : dt ? drop.linkReplacedAt : undefined;
  delete merged.linkTokenAliases; delete merged.formerIds; delete merged.linkSentAt; delete merged.linkReplacedAt;
  Object.assign(merged,
    { linkToken: kt || dt || undefined },
    aliases.length ? { linkTokenAliases: aliases } : {},
    formerIds.length ? { formerIds } : {},
    sentAt ? { linkSentAt: sentAt } : {},
    replacedAt ? { linkReplacedAt: replacedAt } : {});
  if (!merged.linkToken) delete merged.linkToken;

  // The kept guest's seat wins; with none, it takes the other's.
  const seat = ev.seating?.[keepId] ?? ev.seating?.[dropId];
  const moved = remapGuestId(ev, dropId, keepId);
  const seating = { ...moved.seating };
  if (seat !== undefined) seating[keepId] = seat; else delete seating[keepId];

  // remapGuestId can leave a guest constrained to itself, the same pair
  // twice, and the same id locked twice.
  const seen = new Set();
  const constraints = (moved.constraints || []).filter(c => {
    if (c.guestA === c.guestB) return false;
    const k = `${c.type}|${pairKey(c.guestA, c.guestB)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  return {
    ...moved,
    guests: guests.filter(g => g.id !== dropId).map(g => (g.id === keepId ? merged : g)),
    seating,
    constraints,
    lockedGuests: [...new Set(moved.lockedGuests || [])],
    dismissedDuplicates: (ev.dismissedDuplicates || []).filter(k => !k.split("|").includes(String(dropId))),
  };
}

/** "These are two different people" — remembered on the event. */
export function dismissDuplicate(ev, aId, bId) {
  const k = pairKey(aId, bId);
  const prev = Array.isArray(ev.dismissedDuplicates) ? ev.dismissedDuplicates : [];
  return prev.includes(k) ? ev : { ...ev, dismissedDuplicates: [...prev, k] };
}
