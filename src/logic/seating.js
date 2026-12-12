// V1 seating algorithm and violation engine — copied verbatim from legacy/v1-seating-app.jsx
import { normalizeGroupPrefs, wishOf } from "../utils/groupPrefs.js";

function buildClusters(guests, constraints) {
  const parent = {};
  const find = id => {
    if (parent[id] === undefined) parent[id] = id;
    if (parent[id] !== id) parent[id] = find(parent[id]);
    return parent[id];
  };
  const union = (a, b) => { parent[find(a)] = find(b); };
  constraints.filter(c => c && c.type === "together").forEach(c => union(c.guestA, c.guestB));
  const clusterMap = {};
  guests.forEach(g => {
    const root = find(g.id);
    if (!clusterMap[root]) clusterMap[root] = [];
    clusterMap[root].push(g.id);
  });
  return Object.values(clusterMap);
}

/* Who may not sit with whom: guest id → Set of ids. It was a Set of
   "a___b" keys, and every check built, sorted and joined a fresh string per
   seated guest — the engine's second-hottest line on a 1,000-row event
   (192 P-04). Same answers: a pair is a pair whichever way round. */
function buildApartMap(constraints) {
  const m = new Map();
  const add = (a, b) => { if (!m.has(a)) m.set(a, new Set()); m.get(a).add(b); };
  constraints.filter(c => c && c.type === "apart").forEach(c => {
    add(c.guestA, c.guestB);
    add(c.guestB, c.guestA);
  });
  return m;
}

function apartConflict(apartMap, guestId, tableGuestIds) {
  const partners = apartMap.get(guestId);
  return !!partners && tableGuestIds.some(existing => partners.has(existing));
}

/* +3 for each guest at the table from the same side AND group, +1 for each
   from the same side only. Read off running counts kept by `sit` (192 P-04):
   it used to walk every seated guest of every candidate table for every
   family — 1 s of a 4.5 s run at 1,000 rows on a phone. */
function affinityScore(guest, t, gp = null) {
  const side = t.sides.get(guest.side);
  const same = side ? side.groups.get(guest.group) || 0 : 0;
  let score = side ? 3 * same + (side.n - same) : 0;
  // 160 — in group mode, a group the host allowed to fill with this one
  // draws it too (+2 a guest, either side), so a guest who has to go
  // somewhere else goes to the people the host named.
  const partners = gp?.pairs.get(groupNameOf(guest));
  if (partners) for (const s of t.sides.values()) for (const p of partners) score += 2 * (s.groups.get(p) || 0);
  return score;
}

/* 160 — a guest's GROUP is their group on their side: the bride's army
   friends and the groom's are different people. Guests with no group are
   nobody's group and sit wherever there is room, as before. */
export function unitOf(g) {
  const gr = typeof g?.group === "string" ? g.group.trim() : "";
  return gr ? `${g.side || ""}\u0001${gr}` : null;
}
const groupNameOf = (g) => (typeof g?.group === "string" ? g.group.trim() : "");
const unitGroup = (key) => key.slice(key.indexOf("\u0001") + 1);

function guestSeats(g) { return g.count || 1; }

// Seats taken at a table. Kept as a running total by `sit` below instead of
// re-summing `seated` on every call — that sum was the single hottest line of
// the engine at 800 guests (סב58).
function seatedCount(tState_entry) {
  return tState_entry.used;
}

/**
 * @param {object} [positions] — `floorPlan.tablePositions`: { [tableId]: {x, y} }
 *   with x/y as fractions of the sketch (0-1). Optional, and the engine is
 *   unchanged without it.
 *
 *   With it, the room stops being an abstraction. A family too large for one
 *   table gets the NEAREST next table instead of whichever happened to be
 *   emptiest, so relatives end up at adjacent tables rather than at opposite
 *   ends of the hall — which is the difference between "we were split" and
 *   "we were split but we could still see each other". That is the whole point
 *   of asking someone to upload their venue sketch.
 */
function assignOnce(guests, tables, constraints, lockedSeating = {}, positions = null, closedTableIds = [], opts = {}) {
  // A COPY, never the caller's object. Returning `lockedSeating` itself made
  // `ev.seating` and the "new" seating the same reference all the way up to
  // SeatingScreen's `patchEvent({ seating: newSeating })` — no live mutation
  // today, but an aliasing bug waiting for the first writer that mutates in
  // place, in the file where that would be least recoverable.
  if (!guests.length || !tables.length) return { ...lockedSeating };
  const guestMap = Object.fromEntries(guests.map(g => [g.id, g]));
  const apartMap = buildApartMap(constraints);

  // Distance between two tables on the sketch, or null when either is unplaced
  // (a half-placed map must not silently reorder anything).
  // All FOUR coordinates are checked, not just the two x's. Checking x alone
  // let a table with a good x and a junk y through, and `Math.hypot` on it
  // returns NaN — which compares false against everything, so that table
  // silently stopped competing instead of falling back to emptiest-first.
  const dist = (aId, bId) => {
    const a = positions?.[aId], b = positions?.[bId];
    if (!a || !b) return null;
    if (![a.x, a.y, b.x, b.y].every(Number.isFinite)) return null;
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  // Pre-populate table state with locked guests so capacity is respected
  const lockedIds = new Set(Object.keys(lockedSeating).filter(id => lockedSeating[id]));
  // Locked tables: nobody NEW sits there — except a guest the host bound
  // "together" to someone already at one. The lock's tooltip promises "לא
  // יוצעו שינויים לשולחן זה" against strangers; a together-partner is the
  // host's own instruction. Excluding the table outright (the first version of
  // this, סב9) split exactly those pairs and sent the assistant in a circle:
  // "הפעילו חשבו מחדש", which split them again (third review 30.9, סב48).
  const closed = new Set(closedTableIds);
  const tState    = tables.map(t => ({ id:t.id, capacity:t.capacity, seated:[], used:0, sides:new Map(), units:new Map() }));
  // 160 — each guest's group key, once; `units` counts seats per group at a
  // table, kept by sit/unsit like `sides`, so the group pass never rescans.
  const unitById = new Map(guests.map(g => [g.id, unitOf(g)]));
  // The ONLY way anyone joins a table, so `used` and the affinity counts
  // cannot drift from `seated`.
  const sit = (t, id) => {
    t.seated.push(id);
    const g = guestMap[id];
    t.used += guestSeats(g || {});
    if (!g) return;
    if (!t.sides.has(g.side)) t.sides.set(g.side, { n: 0, groups: new Map() });
    const side = t.sides.get(g.side);
    side.n++;
    side.groups.set(g.group, (side.groups.get(g.group) || 0) + 1);
    const u = unitById.get(id);
    if (u) t.units.set(u, (t.units.get(u) || 0) + guestSeats(g));
  };
  // Its exact reverse — only the group pass (160) ever takes anyone back.
  const unsit = (t, id) => {
    const i = t.seated.indexOf(id);
    if (i < 0) return;
    t.seated.splice(i, 1);
    const g = guestMap[id];
    t.used -= guestSeats(g || {});
    delete seating[id];
    if (!g) return;
    const side = t.sides.get(g.side);
    if (!side) return;
    side.n--;
    side.groups.set(g.group, (side.groups.get(g.group) || 0) - 1);
    const u = unitById.get(id);
    if (u) { const n = (t.units.get(u) || 0) - guestSeats(g); if (n > 0) t.units.set(u, n); else t.units.delete(u); }
  };
  guests.forEach(g => {
    if (lockedIds.has(g.id)) {
      const t = tState.find(t => t.id === lockedSeating[g.id]);
      if (t) sit(t, g.id);
    }
  });

  // Only cluster non-locked guests
  const unlockedGuests = guests.filter(g => !lockedIds.has(g.id));
  const clusters = buildClusters(unlockedGuests, constraints);
  const seating  = { ...lockedSeating };

  const clusterSeats = ids => ids.reduce((s, id) => s + guestSeats(guestMap[id] || {}), 0);

  // Pre-assign unlocked guests that have a "together" constraint with a locked guest.
  // buildClusters only receives unlockedGuests, so locked-side together constraints
  // are silently ignored otherwise — the unlocked guest would be placed by affinity alone.
  // A guest can be bound to more than one locked guest, and those locked guests
  // can sit at different tables. This map used to hold a single table per
  // guest, so the LAST constraint in the list silently won — regardless of
  // whether that table had room. With a parent locked to a roomy table and
  // another to a nearly full one, the child was pinned to the full parent,
  // their own siblings could no longer join them, and the engine split the
  // family: one child with one parent, three with the other. Two violations
  // where the host's own locks only made one unavoidable.
  const lockedTogetherMap = {};
  constraints.filter(c => c && c.type === "together").forEach(c => {
    const add = (unlockedId, lockedId) => {
      const table = lockedSeating[lockedId];
      if (!table) return;
      (lockedTogetherMap[unlockedId] ||= []).push(table);
    };
    if (lockedIds.has(c.guestA) && !lockedIds.has(c.guestB))      add(c.guestB, c.guestA);
    else if (lockedIds.has(c.guestB) && !lockedIds.has(c.guestA)) add(c.guestA, c.guestB);
  });
  Object.entries(lockedTogetherMap).forEach(([unlockedId, tableIds]) => {
    if (seating[unlockedId]) return;
    const g = guestMap[unlockedId];
    if (!g) return;
    // Whichever table is chosen, any other claim on this guest is broken — that
    // contradiction is the host's, not ours. Prefer the one with the most room,
    // because the rest of this guest's cluster has to follow them there.
    const candidates = [...new Set(tableIds)]
      .map(id => tState.find(t => t.id === id))
      .filter(Boolean)
      .sort((a, b) =>
        (b.capacity - seatedCount(b, guestMap)) - (a.capacity - seatedCount(a, guestMap)));
    for (const t of candidates) {
      if (seatedCount(t, guestMap) + guestSeats(g) > t.capacity) continue;
      if (apartConflict(apartMap, unlockedId, t.seated)) continue;
      sit(t, unlockedId);
      seating[unlockedId] = t.id;
      break;
    }
  });

  const seatCluster = (ids) => {
    // Some members may already be placed — a locked guest, or one pre-assigned
    // above because they share a "together" with a locked guest. Seating those
    // again both tore them off the table they were pinned to and pushed their
    // id into `seated` twice, so the table read as full while real chairs were
    // empty and a live guest was left standing.
    const pending = ids.filter(id => !seating[id]);
    if (!pending.length) return true;
    const pinned = ids.filter(id => seating[id]);

    // A pinned member fixes the whole cluster's destination: "together" means
    // the rest join THEM, not that everyone relocates.
    //
    // Members can be pinned to DIFFERENT tables — the host locked two people
    // who are also bound together, which is a contradiction the engine may not
    // resolve, because it is not allowed to move either of them. It used to
    // take seating[pinned[0]] and give up if that table was full, which handed
    // the rest of the family to the individual fallback and split them: with a
    // parent locked to a roomy table and another to a full one, one child went
    // to the full parent and three to the roomy one — a second violation the
    // engine invented on top of the one the host created.
    //
    // So every pinned table is a candidate, best first: where most of the
    // cluster already sits, then whichever has the most room. With a single
    // pinned table — the ordinary case — this is exactly the old behaviour.
    const pinnedTables = [...new Set(pinned.map(id => seating[id]))];
    const candidates = pinnedTables.length
      ? tState
          .filter(t => pinnedTables.includes(t.id))
          .sort((a, b) => {
            const here = t => t.seated.filter(id => ids.includes(id)).length;
            if (here(a) !== here(b)) return here(b) - here(a);
            return (b.capacity - seatedCount(b, guestMap)) - (a.capacity - seatedCount(a, guestMap));
          })
      // Between two equally good tables, the TIGHTER fit wins (best fit).
      // Without a tie-break the sort kept table order, so a small family took
      // a roomy table that a later, larger family needed whole — and that
      // family was split although a whole-family seating existed (סב34b,
      // measured 52 of 1,908 feasible events). `fitOnly` drops affinity
      // altogether; autoAssign uses it as a second opinion, never as the
      // default, because affinity is what keeps a side's guests together.
      //
      // Both keys are computed ONCE per table, before the sort (סב58). In the
      // comparator they were recomputed on every comparison — O(T log T)
      // walks over every seated row, per family. Same keys, same stable sort,
      // same order.
      : tState.filter(t => !closed.has(t.id))
          .map(t => ({
            t,
            aff: opts.fitOnly ? 0 : affinityScore(guestMap[pending[0]], t, opts.groups),
            free: opts.legacyOrder ? 0 : t.capacity - seatedCount(t, guestMap),
          }))
          .sort((a, b) => (b.aff - a.aff) || (a.free - b.free))
          .map(k => k.t);

    for (const t of candidates) {
      const used = seatedCount(t, guestMap);
      if (used + clusterSeats(pending) > t.capacity) continue;
      let ok = true;
      const combined = [...t.seated];
      for (const id of pending) {
        if (apartConflict(apartMap, id, combined)) { ok = false; break; }
        combined.push(id);
      }
      if (!ok) continue;
      pending.forEach(id => { sit(t, id); seating[id] = t.id; });
      return true;
    }
    return false;
  };

  // A "together" cluster bigger than any single table physically can't all sit
  // together. Rather than leave it unseated (the individual fallback below would
  // then scatter its members across many tables), pack it into the FEWEST tables
  // possible so it stays as grouped as it can — a minimal, not maximal, violation.
  const seatClusterBestEffort = (ids) => {
    let remaining = ids.filter(id => !seating[id]);
    // Fill the emptiest table first and take it to capacity before moving on —
    // that keeps the family dense (fewest tables) instead of one-per-table.
    //
    // Then, once the first table is chosen, the rest should spill to the table
    // NEXT TO IT. Without the sketch there is no such thing as "next to", so
    // the nearest-first rule only applies when both tables are placed; with no
    // positions this is exactly the old emptiest-first behaviour.
    const pool = tState.filter(t => !closed.has(t.id));
    const used = new Set();
    let anchorId = null;

    while (remaining.length && used.size < pool.length) {
      const free = t => t.capacity - seatedCount(t, guestMap);
      const open = pool.filter(t => !used.has(t.id));

      const next = open.reduce((best, t) => {
        if (!best) return t;
        if (anchorId) {
          const dt = dist(anchorId, t.id), db = dist(anchorId, best.id);
          // A placed table always beats an unplaced one; between two placed
          // tables the nearer wins; otherwise fall through to emptiest-first.
          if (dt !== null && db === null) return t;
          if (dt === null && db !== null) return best;
          if (dt !== null && db !== null && dt !== db) return dt < db ? t : best;
        }
        return free(t) > free(best) ? t : best;
      }, null);

      // Two tables sharing an id (a hand-edited or imported row; normalizeEvent
      // now renames them, but this function also takes raw arrays): `used`
      // counts ids, `pool` counts rows, so after the shared id was used `open`
      // came back empty while the loop condition still held, and `next.id`
      // threw on null — taking the whole seating run down (audit 3.10, L2).
      if (!next) break;
      used.add(next.id);
      const still = [];
      for (const id of remaining) {
        if (seatedCount(next, guestMap) + guestSeats(guestMap[id]) <= next.capacity
            && !apartConflict(apartMap, id, next.seated)) {
          sit(next, id);
          seating[id] = next.id;
        } else {
          still.push(id);
        }
      }
      // The anchor is the first table this family actually landed on.
      if (!anchorId && still.length !== remaining.length) anchorId = next.id;
      remaining = still;
    }
  };

  // 159/160 — the host's preferences, before anyone else chooses (owner, 8.12:
  // "פה אנחנו מעדיפים שישבו הורי הכלה… רק העדפות, וההושבה האוטומטית צריכה
  // להתחשב בזה"). A table may say "here, preferably" a group and/or a side
  // (`table.prefer`). Its matching families sit there first, largest first,
  // while they fit — never past capacity, never against an "apart", never
  // moving anyone pinned. What does not fit continues below like everyone
  // else, where affinity draws it to its own group: the group splits only
  // when it must. A table with no preference is open to all, and so are the
  // seats a preferred group leaves free.
  if (!opts.ignorePrefs) {
    for (const t of tState) {
      const pref = preferenceOf(tables.find(x => x.id === t.id));
      if (!pref || closed.has(t.id)) continue;
      const mine = clusters
        .filter(c => c.every(id => !seating[id]) && c.some(id => matchesPreference(guestMap[id], pref)))
        .sort((a, b) => clusterSeats(b) - clusterSeats(a));
      for (const c of mine) {
        if (seatedCount(t, guestMap) + clusterSeats(c) > t.capacity) continue;
        const combined = [...t.seated];
        let ok = true;
        for (const id of c) {
          if (apartConflict(apartMap, id, combined)) { ok = false; break; }
          combined.push(id);
        }
        if (!ok) continue;
        c.forEach(id => { sit(t, id); seating[id] = t.id; });
      }
    }
  }

  // 160 — groups as groups (see seatByGroups). Whoever it cannot place
  // without mixing continues below, where mixing is what it takes.
  const groupCtx = opts.groups
    ? { tState, seating, sit, unsit, guestMap, unitById, apartMap, closed, clusters, clusterSeats, dist, gp: opts.groups,
        lockedIds, prefOf: new Map(tables.map(t => [t.id, preferenceOf(t)])), ignorePrefs: !!opts.ignorePrefs,
        // Everyone in a "together" pair — including with a LOCKED guest, who
        // is left out of `clusters` and so made their partner look single.
        tied: new Set(constraints.filter(c => c && c.type === "together").flatMap(c => [c.guestA, c.guestB])) }
    : null;
  if (groupCtx) {
    // A family with someone already in place (a lock, a together-partner of
    // one) joins them BEFORE the groups fill the tables — otherwise the
    // group pass filled that very table with the rest of the locked guest's
    // group and the family no longer fitted: measured, 50 of 500 fuzzed
    // events lost the whole group plan to a family split this way.
    for (const c of clusters) {
      if (c.some(id => seating[id]) && c.some(id => !seating[id])) seatCluster(c);
    }
    seatByGroups(groupCtx);
  }

  // Largest first. `oversizedLast` moves families that cannot fit any single
  // table to the end, so the ones that CAN sit whole get first pick and the
  // big family fills what is left (סב34a) — again only as a second opinion.
  const maxCap = Math.max(0, ...tState.filter(t => !closed.has(t.id)).map(t => t.capacity));
  const over = c => (opts.oversizedLast && clusterSeats(c) > maxCap ? 1 : 0);
  [...clusters].sort((a, b) => (over(a) - over(b)) || (clusterSeats(b) - clusterSeats(a))).forEach(cluster => {
    if (cluster.every(id => seating[id])) return;
    if (!seatCluster(cluster)) seatClusterBestEffort(cluster);
  });
  if (groupCtx) repairAlone(groupCtx);

  // There used to be a final "seat whoever is left over individually" pass here.
  // It was dead code: a guest only reaches it after seatCluster failed AND
  // seatClusterBestEffort ran, and bestEffort already tries every table with
  // exactly the same two predicates (fits in the remaining capacity, no apart
  // conflict) — while tables only ever gain occupants afterwards, so those
  // predicates can never start passing later.
  //
  // Measured twice before removing it: an audit counted 49,015 candidates
  // examined and 0 guests ever seated across 5,000 events, and deleting the
  // whole block changed 0 of 4,327 outputs. Re-verified here from the other
  // direction over 4,000 random events — the number of events with a leftover
  // guest who still fitted somewhere, which is the block's own precondition,
  // was 0. It also carried a regression test that never entered it.
  return seating;
}

/* ── 160: groups sit as groups ───────────────────────────────────────────────
 * Owner, 7.12: "לא לעשות בלאגן!!! כל החברים מהצבא חייבים לשבת ביחד… רק אם יש
 * 14 חברים מהצבא ו-10 חברים מהלימודים, אז 2 חברים מהצבא אפשר להעביר לחברים
 * מהלימודים… רק השלמות וחוסרים הכרחיים!"
 *
 * Before this pass the engine knew groups only as affinity (+3 a table), and
 * guests went one family at a time to the FULLEST table with room — so two
 * groups listed interleaved ended up mixed at both tables, and the 13th army
 * friend sat alone with strangers while a table stood empty (measured on the
 * pre-160 engine: seatingGroups.test.js, 10 of 20 failed).
 *
 * Now, one group at a time — those with a near/far wish first, then the
 * largest:
 *   1. tables where the group already sits (a lock, a table's preference);
 *   2. empty tables, each the largest that the group still fills, each the
 *      nearest to the group's tables on the map — the fewest tables, side by
 *      side (or, for the first one, the one the wish points to);
 *   3. what is left (less than any empty table) — the "tail" — goes whole to
 *      a table of its own group with room, else to a table where only groups
 *      the host allowed sit ("אפשר להשלים עם…"), else to an empty table next
 *      to the group. A tail of exactly one is never made: one more stays
 *      with them.
 * Whoever still has no seat — there was no table without mixing — goes on
 * to the general pass, where mixing is the only way to seat them: the
 * "necessary" in the owner's sentence. `repairAlone` then makes sure that
 * pass did not leave anyone alone among strangers.
 */
function prepareGroupPrefs(raw, positions, tables) {
  const n = normalizeGroupPrefs(raw);
  const pairs = new Map();
  const add = (a, b) => { if (!pairs.has(a)) pairs.set(a, new Set()); pairs.get(a).add(b); };
  n.fill.forEach(([a, b]) => { add(a, b); add(b, a); });
  const aspect = Number.isFinite(raw?.aspect) && raw.aspect > 0 ? raw.aspect : 1;
  const fixtures = (Array.isArray(raw?.fixtures) ? raw.fixtures : [])
    .filter(f => f && typeof f.kind === "string" && Number.isFinite(f.x) && Number.isFinite(f.y));
  const posOf = (id) => {
    const p = positions?.[id];
    return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null;
  };
  const cache = new Map();
  // From a table to the nearest fixture of that kind, in map units (x scaled
  // by the hall's width ÷ height), or null when either has no place.
  const fixtureDist = (tableId, kind) => {
    const k = tableId + "\u0001" + kind;
    if (cache.has(k)) return cache.get(k);
    const p = posOf(tableId);
    let best = null;
    if (p) for (const f of fixtures) {
      if (f.kind !== kind) continue;
      const d = Math.hypot((p.x - f.x) * aspect, p.y - f.y);
      if (best === null || d < best) best = d;
    }
    cache.set(k, best);
    return best;
  };
  // A wish the hall cannot measure — no such fixture, or not two tables on
  // the map — is no wish at all: it must not even change the order.
  const placed = (tables || []).filter(t => posOf(t.id)).length;
  const place = {};
  if (placed >= 2) {
    for (const [g, w] of Object.entries(n.place)) if (fixtures.some(f => f.kind === w.kind)) place[g] = w;
  }
  return { pairs, place, fixtureDist };
}

const cmpNum = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
// null (no place on the map) sorts last.
const cmpNull = (a, b) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : cmpNum(a, b));

function seatByGroups(ctx) {
  const { tState, seating, sit, unsit, guestMap, unitById, apartMap, closed, clusters, clusterSeats, dist, gp } = ctx;
  const unitOfId = (id) => unitById.get(id) ?? null;
  const seatsOf = (id) => guestSeats(guestMap[id] || {});
  const isOpen = (t) => !closed.has(t.id);
  const free = (t) => t.capacity - t.used;
  const order = new Map(tState.map((t, i) => [t, i]));

  // Each family ("together" cluster) belongs to the group of its largest
  // row. A family with someone already seated is left to the general pass,
  // which takes the rest of it to them.
  const units = new Map();
  for (const c of clusters) {
    if (c.some(id => seating[id])) continue;
    let key = null, most = -1;
    for (const id of c) {
      const u = unitOfId(id);
      if (u && seatsOf(id) > most) { key = u; most = seatsOf(id); }
    }
    if (!key) continue;
    if (!units.has(key)) {
      const sample = guestMap[c.find(id => unitOfId(id) === key)];
      units.set(key, { key, group: unitGroup(key), side: sample?.side, pending: [], wish: wishOf(gp, unitGroup(key)) });
    }
    units.get(key).pending.push(c);
  }
  if (!units.size) return;

  const pendingSeats = (U) => U.pending.reduce((s, c) => s + clusterSeats(c), 0);
  const hasUnit = (t, key) => t.units.has(key);
  const tablesOf = (U) => tState.filter(t => isOpen(t) && hasUnit(t, U.key));
  const mine0 = (U) => tState.some(t => isOpen(t) && hasUnit(t, U.key));
  const nearUnit = (mine, t) => {
    let best = null;
    for (const o of mine) {
      const d = dist(o.id, t.id);
      if (d !== null && (best === null || d < best)) best = d;
    }
    return best;
  };
  const wishRank = (U, t) => {
    if (!U.wish) return 0;
    const d = gp.fixtureDist(t.id, U.wish.kind);
    if (d === null) return Infinity;
    return U.wish.want === "near" ? d : -d;
  };
  const fitsAll = (t, list) => {
    if (t.used + list.reduce((s, c) => s + clusterSeats(c), 0) > t.capacity) return false;
    const combined = [...t.seated];
    for (const c of list) for (const id of c) {
      if (apartConflict(apartMap, id, combined)) return false;
      combined.push(id);
    }
    return true;
  };
  const put = (t, c) => c.forEach(id => { sit(t, id); seating[id] = t.id; });
  // First fit decreasing into one table: the largest family first, while it fits.
  const pack = (t, U) => {
    U.pending.sort((a, b) => clusterSeats(b) - clusterSeats(a));
    const left = [], placed = [];
    for (const c of U.pending) {
      if (fitsAll(t, [c])) { put(t, c); placed.push(c); } else left.push(c);
    }
    U.pending = left;
    return placed;
  };
  // Only the groups the host allowed sit there (and at least one does).
  const partnerTable = (U, t) => {
    const partners = gp.pairs.get(U.group);
    if (!partners || !isOpen(t) || t.used === 0) return false;
    let any = false;
    for (const u of t.units.keys()) {
      if (u === U.key) continue;
      if (!partners.has(unitGroup(u))) return false;
      any = true;
    }
    return any;
  };

  const list = [...units.values()].sort((a, b) => (!!b.wish - !!a.wish) || (pendingSeats(b) - pendingSeats(a)));
  for (const U of list) {
    // 1. Where the group already sits.
    for (const t of tablesOf(U).sort((a, b) => free(a) - free(b))) {
      if (!U.pending.length) break;
      pack(t, U);
    }

    // 2. Whole tables, the largest the group still fills, next to each other.
    const tried = new Set();
    for (;;) {
      const R = pendingSeats(U);
      if (!R) break;
      const mine = tablesOf(U);
      // A group with a wish and no table yet may also start at any empty
      // table that seats all of it — one table either way, and the wish
      // chooses which (a group of 12 that wants the dance floor took a far
      // 12 while a 20 stood beside the floor, fuzz seed 90).
      const whole = !mine0(U) && U.wish;
      const cands = tState.filter(t => isOpen(t) && t.used === 0 && !tried.has(t.id) && (t.capacity <= R || whole))
        .map(t => ({ t, near: mine.length ? nearUnit(mine, t) : null, wish: wishRank(U, t) }))
        .sort((a, b) => (whole ? cmpNum(a.wish, b.wish) || (Math.abs(a.t.capacity - R) - Math.abs(b.t.capacity - R)) : 0)
          || (b.t.capacity - a.t.capacity) || cmpNull(a.near, b.near) || cmpNum(a.wish, b.wish)
          || (order.get(a.t) - order.get(b.t)));
      if (!cands.length) break;
      const t = cands[0].t;
      tried.add(t.id);
      const placed = pack(t, U);
      if (!placed.length) continue;
      // A tail of one would sit alone among strangers (rule 4): one more of
      // the group goes with them — unless the one fits with the group.
      if (pendingSeats(U) === 1 && !tablesOf(U).some(o => free(o) > 0)) {
        const here = t.units.get(U.key) || 0;
        const back = here >= 3 && [...placed].reverse().find(c => c.length === 1 && seatsOf(c[0]) === 1);
        if (back) { unsit(t, back[0]); U.pending.push(back); }
      }
    }

    // 3. The tail, whole: its own group's table, a table of groups the host
    // allowed, or an empty table beside the group.
    if (!U.pending.length) continue;
    const tail = U.pending;
    const mine = tablesOf(U);
    const own = mine.filter(t => fitsAll(t, tail)).sort((a, b) => free(a) - free(b) || order.get(a) - order.get(b));
    const sameSide = (t) => t.seated.some(id => guestMap[id]?.side === U.side && unitOfId(id) !== U.key) ? 0 : 1;
    const partner = own.length ? [] : tState.filter(t => partnerTable(U, t) && fitsAll(t, tail))
      .sort((a, b) => (sameSide(a) - sameSide(b)) || (free(a) - free(b)) || (order.get(a) - order.get(b)));
    const empty = own.length || partner.length ? [] : tState.filter(t => isOpen(t) && t.used === 0 && fitsAll(t, tail))
      .map(t => ({ t, near: mine.length ? nearUnit(mine, t) : null, wish: wishRank(U, t) }))
      .sort((a, b) => cmpNull(a.near, b.near) || cmpNum(a.wish, b.wish) || (a.t.capacity - b.t.capacity)
        || (order.get(a.t) - order.get(b.t)))
      .map(k => k.t);
    const target = own[0] || partner[0] || empty[0];
    if (target) { tail.forEach(c => put(target, c)); U.pending = []; }
  }
}

/* Rule 4, after everyone has a seat: nobody is the only one of their group at
 * a table of others. For each such guest, in order: move them to a table of
 * their group with room; bring one of their group to them from a table where
 * the group has three or more; or swap that one with someone at this table
 * whose own group stays at least two on both sides. Only single guests move —
 * never a locked one, a "together" family, or someone at the table that asked
 * for them. Every move takes the count of lone guests down by one and makes
 * no new one. */
function repairAlone(ctx) {
  const { tState, seating, sit, unsit, guestMap, unitById, apartMap, closed, clusters, lockedIds, prefOf, ignorePrefs, tied } = ctx;
  const unitOfId = (id) => unitById.get(id) ?? null;
  const single = new Set(clusters.filter(c => c.length === 1 && !tied.has(c[0])).map(c => c[0]));
  const unitTotal = new Map();
  for (const g of Object.values(guestMap)) {
    const u = unitOf(g);
    if (u) unitTotal.set(u, (unitTotal.get(u) || 0) + guestSeats(g));
  }
  const seatsOf = (id) => guestSeats(guestMap[id] || {});
  const countAt = (t, key) => t.units.get(key) || 0;
  // Who may be moved: a guest alone in their "together" family, not locked,
  // and not at the table that asked for them. `one` — a single seat.
  const movableAny = (id, t) => {
    if (!single.has(id) || lockedIds.has(id) || closed.has(t.id)) return false;
    const p = ignorePrefs ? null : prefOf.get(t.id);
    return !(p && matchesPreference(guestMap[id], p));
  };
  const movable = (id, t) => seatsOf(id) === 1 && movableAny(id, t);
  const free = (t) => t.capacity - t.used;
  const noApart = (id, t, without = null) => !apartConflict(apartMap, id, t.seated.filter(x => x !== without));
  const move = (id, from, to) => { unsit(from, id); sit(to, id); seating[id] = to.id; };
  const lone = (t) => {
    if (t.seated.length < 2) return [];
    return t.seated.filter(id => {
      const u = unitOfId(id);
      return u && seatsOf(id) === 1 && countAt(t, u) === 1 && (unitTotal.get(u) || 0) > 1;
    });
  };
  const partnersOf = (U) => ctx.gp.pairs.get(unitGroup(U));

  const fix = (t, x) => {
    const U = unitOfId(x);
    const others = tState.filter(o => o !== t && !closed.has(o.id));
    // a) to their group
    if (movable(x, t)) {
      const to = others.filter(o => free(o) >= 1 && countAt(o, U) >= 1 && noApart(x, o))
        .sort((a, b) => countAt(b, U) - countAt(a, U))[0];
      if (to) { move(x, t, to); return true; }
    }
    if (closed.has(t.id)) return false;
    // b) one of the group to them, from a table where the group stays two or more
    const donors = others.filter(o => countAt(o, U) >= 3);
    for (const o of donors) {
      const y = o.seated.find(id => unitOfId(id) === U && movableAny(id, o) && free(t) >= seatsOf(id)
        && countAt(o, U) - seatsOf(id) >= 2 && noApart(id, t));
      if (y) { move(y, o, t); return true; }
    }
    // c) the rest of the group from a table where they are few: all of them
    // to here — or, with no room here, them and this guest to a table that
    // has room for all (a table of a group the host allowed first, then an
    // empty one, then the roomiest).
    const partners = partnersOf(U);
    const allowed = (o) => (partners && o.seated.some(id => { const u = unitOfId(id); return u && partners.has(unitGroup(u)); })) ? 1 : 0;
    const roomFor = (n, ids, not) => others.filter(d => !not.includes(d) && free(d) >= n && ids.every(id => noApart(id, d))
        && !ids.some((id, i) => apartConflict(apartMap, id, ids.slice(0, i))))
      .sort((a, b) => (allowed(b) - allowed(a)) || ((a.used === 0 ? 0 : 1) - (b.used === 0 ? 0 : 1)) || (free(b) - free(a)))[0];
    const few = others.map(o => ({ o, n: countAt(o, U) })).filter(k => k.n > 0).sort((a, b) => a.n - b.n);
    for (const { o, n } of few) {
      const ids = o.seated.filter(id => unitOfId(id) === U);
      if (!ids.every(id => movableAny(id, o))) continue;
      if (free(t) >= n) {
        const combined = [...t.seated];
        if (ids.some(id => { const bad = apartConflict(apartMap, id, combined); combined.push(id); return bad; })) continue;
        ids.forEach(id => move(id, o, t));
        return true;
      }
      if (!movable(x, t)) continue;
      const d = roomFor(n + 1, [x, ...ids], [o]);
      if (d) { move(x, t, d); ids.forEach(id => move(id, o, d)); return true; }
    }
    // d) swap one of the group with someone here whose own group stays two or more on both tables
    for (const o of donors) {
      for (const y of o.seated) {
        if (unitOfId(y) !== U || !movable(y, o)) continue;
        const z = t.seated.find(id => {
          if (id === x || !movable(id, t)) return false;
          const v = unitOfId(id);
          if (v && (countAt(t, v) < 3 || countAt(o, v) < 1)) return false;
          return noApart(y, t, id) && noApart(id, o, y);
        });
        if (z) { move(y, o, t); move(z, t, o); return true; }
      }
    }
    if (!movable(x, t)) return false;
    // e) both of them to a table with two seats free: a table of a group the
    // host allowed first, then an empty one, then the roomiest. The other one
    // comes from a table where the group stays two or more — or is alone
    // there too, and the move mends two.
    const lonelyToo = others.filter(o => countAt(o, U) === 1 && o.seated.length > 1);
    for (const o of [...donors, ...lonelyToo]) {
      const y = o.seated.find(id => unitOfId(id) === U && movable(id, o));
      if (!y) continue;
      const to = others.filter(o2 => o2 !== o && free(o2) >= 2 && noApart(x, o2) && noApart(y, o2) && !apartConflict(apartMap, x, [y]))
        .sort((a, b) => (allowed(b) - allowed(a)) || ((a.used === 0 ? 0 : 1) - (b.used === 0 ? 0 : 1)) || (free(b) - free(a)))[0];
      if (to) { move(x, t, to); move(y, o, to); return true; }
    }
    return false;
  };

  // Each fix removes a lone guest and adds none, so this ends; three rounds
  // let a fix that opened a seat help the next one.
  for (let round = 0; round < 3; round++) {
    let changed = false;
    for (const t of tState) {
      for (const x of lone(t)) {
        if (!t.seated.includes(x) || countAt(t, unitOfId(x)) !== 1) continue;
        if (fix(t, x)) changed = true;
      }
    }
    if (!changed) break;
  }
}

/** A table's preference, or null when it has none worth acting on. */
export function preferenceOf(table) {
  const p = table?.prefer;
  if (!p || typeof p !== "object") return null;
  const group = typeof p.group === "string" && p.group.trim() ? p.group.trim() : null;
  const side  = p.side === "bride" || p.side === "groom" ? p.side : null;
  return group || side ? { group, side } : null;
}

/** Does this guest fit the preference? Group and side both have to hold when both are set. */
export function matchesPreference(guest, pref) {
  if (!guest || !pref) return false;
  if (pref.group && (guest.group || "").trim() !== pref.group) return false;
  if (pref.side && guest.side !== pref.side) return false;
  return true;
}

function seatsPlaced(guests, seating) {
  return guests.reduce((s, g) => s + (seating[g.id] ? guestSeats(g) : 0), 0);
}

/**
 * Proximity is a preference, never a cost.
 *
 * Reading the sketch changes which table a spilled family lands on, and that
 * choice cascades: the tables it leaves behind are the tables every later
 * cluster has to fit into, and an `apart` constraint three clusters downstream
 * can turn a slightly different but equally valid spill into a guest with
 * nowhere to sit. Fuzzed over 5,000 random events, the position-aware pass
 * seated MORE people 105 times and FEWER people 67 times — worst case six
 * extra seats left standing. Net favourable is not good enough: nobody uploads
 * a venue sketch to have a cousin end up standing.
 *
 * The loss is not a local mistake in the spill choice, so it cannot be fixed
 * there. The candidate rule "prefer the nearest table that can still fit the
 * largest remaining row" was implemented and fuzzed over the same 5,000
 * events: 67 losses became 65, while the wins dropped from 105 to 100. It
 * moves the symptom, not the cause.
 *
 * So the guarantee is made where it can be kept: run the room-aware pass, and
 * if it seated fewer SEATS than the plain one would have, hand back the plain
 * one. Ties go to the room-aware pass, because there proximity really is free.
 * The second pass only runs when somebody is left over — an event with enough
 * chairs, which is most of them, pays nothing.
 */
function roomAwareAssign(guests, tables, constraints, lockedSeating, positions, closedTableIds, opts) {
  const withPositions = assignOnce(guests, tables, constraints, lockedSeating, positions, closedTableIds, opts);

  // `ev.floorPlan.tablePositions` is `{}` for every event that has never been
  // near a sketch, and one placed table has nothing to be near — neither can
  // change the answer, so neither pays for a second pass.
  const placed = positions ? Object.keys(positions).length : 0;
  if (placed < 2) return withPositions;

  // Nobody standing — no plan can beat that, so do not compute one.
  if (guests.every(g => withPositions[g.id])) return withPositions;

  const withoutPositions = assignOnce(guests, tables, constraints, lockedSeating, null, closedTableIds, opts);
  return seatsPlaced(guests, withPositions) >= seatsPlaced(guests, withoutPositions)
    ? withPositions
    : withoutPositions;
}

/**
 * The same guarantee, applied to families (סב34a/b).
 *
 * The greedy pass is one order of many. When it leaves anybody standing or a
 * "together" family split, other orders are tried — the pre-34b order (no
 * best-fit tie-break), best fit without affinity, and oversized families
 * last — and the plan kept is the one that seats the most people, and among
 * those, splits the fewest families. Seats are never traded for togetherness,
 * and the result never seats fewer than the pre-34b engine did, because that
 * engine's own plan is one of the candidates. An event where everybody sits
 * and every family is whole (most of them) pays for nothing.
 */
const SECOND_OPINIONS = [
  { legacyOrder: true },
  { fitOnly: true },
  { oversizedLast: true },
  { fitOnly: true, oversizedLast: true },
];

/**
 * @param {object} [groupPrefs] 160 — `seatingPrefsOf(ev)` (utils/groupPrefs.js):
 *   `{ fill, place, fixtures, aspect }`. Optional; groups sit as groups either
 *   way, this only adds the host's pairs and near/far wishes.
 */
export function autoAssign(guests, tables, constraints, lockedSeating = {}, positions = null, closedTableIds = [], groupPrefs = null) {
  // 160 — an event whose guests have groups seats them as groups. Like a
  // table's preference this is a wish, never a cost: the plans below are
  // tried in order — groups and table preferences, groups alone, table
  // preferences alone, neither — and the one kept seats the most people,
  // then splits the fewest "together" families; between equals, the first.
  // A plan that seats everyone and splits nobody cannot be beaten, so the
  // first such plan ends the search (the usual case, and the cheap one).
  if (guests.some(g => unitOf(g))) {
    const gp = prepareGroupPrefs(groupPrefs, positions, tables);
    const tablePrefs = tables.some(preferenceOf);
    const runs = tablePrefs
      ? [{ groups: gp }, { groups: gp, ignorePrefs: true }, {}, { ignorePrefs: true }]
      : [{ groups: gp }, { ignorePrefs: true }];
    const everyone = guests.reduce((s, g) => s + guestSeats(g), 0);
    let best = null;
    for (const extra of runs) {
      const p = bestPlan(guests, tables, constraints, lockedSeating, positions, closedTableIds, extra);
      if (!best || p.seats > best.seats || (p.seats === best.seats && p.splits < best.splits)) best = p;
      if (best.seats === everyone && best.splits === 0) break;
    }
    return best.seating;
  }
  const best = bestPlan(guests, tables, constraints, lockedSeating, positions, closedTableIds, {});
  // A preference is a wish, never a cost (159). The host's rules outrank it:
  // when honouring the preferences seats fewer people, or splits a family the
  // host bound "together" that ignoring them would have kept whole, the plan
  // without them wins. An event with no preferences never gets here — its
  // plan is exactly the one it always was (seatingGolden pins that).
  if (!tables.some(preferenceOf)) return best.seating;
  const plain = bestPlan(guests, tables, constraints, lockedSeating, positions, closedTableIds, { ignorePrefs: true });
  const plainWins = plain.seats > best.seats || (plain.seats === best.seats && plain.splits < best.splits);
  return plainWins ? plain.seating : best.seating;
}

function bestPlan(guests, tables, constraints, lockedSeating, positions, closedTableIds, extra) {
  const base = roomAwareAssign(guests, tables, constraints, lockedSeating, positions, closedTableIds, { ...extra });

  const families = buildClusters(guests, constraints || []).filter(c => c.length > 1);
  const splits = seating =>
    families.filter(ids => new Set(ids.map(id => seating[id] || "")).size > 1).length;
  const allSeated = seating => guests.every(g => seating[g.id]);

  let best = base, bestSplits = splits(base), bestSeats = seatsPlaced(guests, base);
  for (const opts of SECOND_OPINIONS) {
    if (!bestSplits && allSeated(best)) break;
    const alt = roomAwareAssign(guests, tables, constraints, lockedSeating, positions, closedTableIds, { ...opts, ...extra });
    const altSeats = seatsPlaced(guests, alt), altSplits = splits(alt);
    if (altSeats > bestSeats || (altSeats === bestSeats && altSplits < bestSplits)) {
      best = alt; bestSplits = altSplits; bestSeats = altSeats;
    }
  }
  return { seating: best, seats: bestSeats, splits: bestSplits };
}

/** The plan the engine made before 160 — no groups, no table preferences.
 *  Every plan autoAssign keeps is measured against it (tests use it too). */
export function planWithoutGroups(guests, tables, constraints, lockedSeating = {}, positions = null, closedTableIds = []) {
  return bestPlan(guests, tables, constraints, lockedSeating, positions, closedTableIds, { ignorePrefs: true }).seating;
}

export function computeViolations(guests, tables, constraints, seating) {
  const violations = [];
  const guestMap   = Object.fromEntries(guests.map(g => [g.id, g]));
  const tableMap   = Object.fromEntries(tables.map(t => [t.id, t]));

  constraints.forEach(c => {
    // normalizeEvent checks that `constraints` is an array, not that its
    // elements are objects. A single null entry threw here and took the whole
    // Seating screen down with it.
    if (!c || typeof c !== "object") return;
    const ga = guestMap[c.guestA];
    const gb = guestMap[c.guestB];
    if (!ga || !gb) return;
    // A guest who declined is not coming, so a pair with them in it cannot
    // conflict — the same rule as the export and seatingTotals (סב7, RG10c).
    if (ga.rsvp === "declined" || gb.rsvp === "declined") return;
    const ta = seating[c.guestA];
    const tb = seating[c.guestB];

    if (c.type === "together") {
      // A violation is a CONFLICT: both seated, at different tables.
      //
      // A pair where one member is not seated yet used to be counted here and a
      // pair where NEITHER is seated was silent — so seating the first of the
      // two took the red count from 0 to 1 for doing the right thing, and the
      // quality score dropped 15 points with no suggestion to explain it.
      // Not-yet-seated is not a conflict; it is the unassigned problem, and
      // seatingAnalysis now raises a specific `together_pending` suggestion
      // naming the pair and where the seated one already sits.
      if (ta && tb && ta !== tb)
        violations.push({ type:"together",
          text: ga.name + " ו" + gb.name + " צריכים לשבת יחד, אך שובצו לשולחנות שונים (" + (tableMap[ta]?.name || "?") + " ו" + (tableMap[tb]?.name || "?") + ")",
          tableA: tableMap[ta]?.name, tableB: tableMap[tb]?.name,
          guestA: c.guestA, guestB: c.guestB, tableIdA: ta, tableIdB: tb });
    }
    if (c.type === "apart") {
      if (ta && tb && ta === tb)
        violations.push({ type:"apart",
          text: ga.name + " ו" + gb.name + " לא יכולים לשבת יחד — שניהם שובצו ל" + (tableMap[ta]?.name || "אותו שולחן"),
          tableA: tableMap[ta]?.name, guestA: c.guestA, guestB: c.guestB, tableIdA: ta });
    }
  });

  // Chairs, not rows: a declined guest still listed at the table holds no
  // chair. Counting them here said "חריגה" while the venue export, which
  // skips them, printed the same table as fitting (RG10c).
  // Counted in one pass over the guests, not one pass per table: this runs on
  // every edit, and 150 tables × 600 guests made the table sheet stutter on a
  // phone (11.12).
  const chairsAt = new Map();
  for (const g of guests) {
    const tid = seating[g.id];
    if (tid && g.rsvp !== "declined") chairsAt.set(tid, (chairsAt.get(tid) || 0) + (g.count || 1));
  }
  tables.forEach(t => {
    const count  = chairsAt.get(t.id) || 0;
    if (count > t.capacity)
      violations.push({ type:"capacity",
        text: t.name + ": " + count + " מושבים על " + t.capacity + " מקומות (חריגה של " + (count - t.capacity) + ")",
        tableId: t.id });
  });

  return violations;
}
