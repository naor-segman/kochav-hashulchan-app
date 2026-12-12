/**
 * Constraints that cannot all be kept (192 SEAT-07).
 *
 * "Together" is transitive in the engine — buildClusters() in seating.js puts
 * every guest linked by a chain of "together" rules at ONE table. So with
 * A–B together and B–C together, "A apart from C" is not a new rule but an
 * impossible one: no seating keeps all three. The constraints screen used to
 * refuse only the same pair stated both ways, accepted the chain, and the
 * seating screen then told the host "חשבו מחדש" would fix a violation that no
 * run can ever fix.
 *
 * Pure, so the screen that refuses the rule and the seating screen that
 * explains an existing contradiction answer from the same code.
 */

const valid = c => c && typeof c === "object" && c.guestA && c.guestB;

/** Adjacency of the "together" graph: id → Set of ids. */
function togetherGraph(constraints) {
  const adj = new Map();
  const link = (a, b) => {
    if (!adj.has(a)) adj.set(a, new Set());
    adj.get(a).add(b);
  };
  for (const c of constraints || []) {
    if (!valid(c) || c.type !== "together") continue;
    link(c.guestA, c.guestB);
    link(c.guestB, c.guestA);
  }
  return adj;
}

/** Shortest chain of "together" links from a to b (both ends included), or null. */
function chain(adj, a, b) {
  if (a === b) return [a];
  const prev = new Map([[a, null]]);
  const queue = [a];
  while (queue.length) {
    const x = queue.shift();
    for (const y of adj.get(x) || []) {
      if (prev.has(y)) continue;
      prev.set(y, x);
      if (y === b) {
        const path = [b];
        for (let p = x; p !== null; p = prev.get(p)) path.unshift(p);
        return path;
      }
      queue.push(y);
    }
  }
  return null;
}

/** Everyone linked to `a` through "together" rules, `a` included. */
function groupOf(adj, a) {
  const seen = new Set([a]);
  const queue = [a];
  while (queue.length) {
    for (const y of adj.get(queue.shift()) || []) {
      if (!seen.has(y)) { seen.add(y); queue.push(y); }
    }
  }
  return seen;
}

/**
 * Would adding `{ type, guestA: a, guestB: b }` make the set impossible?
 *
 * @returns {null | { apart: [string, string], chain: string[] }}
 *   `apart` is the pair that may not share a table, `chain` the "together"
 *   links that force them to (guest ids, in order, both ends included) — once
 *   the new rule is added. null when the rule can be kept.
 */
export function constraintConflict(constraints, type, a, b) {
  if (!a || !b || a === b) return null;
  const list = (constraints || []).filter(valid);
  const adj = togetherGraph(list);

  if (type === "apart") {
    const path = chain(adj, a, b);
    return path ? { apart: [a, b], chain: path } : null;
  }

  if (type === "together") {
    const ga = groupOf(adj, a);
    const gb = groupOf(adj, b);
    for (const c of list) {
      if (c.type !== "apart") continue;
      let x = null, y = null;
      if (ga.has(c.guestA) && gb.has(c.guestB))      { x = c.guestA; y = c.guestB; }
      else if (ga.has(c.guestB) && gb.has(c.guestA)) { x = c.guestB; y = c.guestA; }
      // Both already in ONE group: an old contradiction, not one this rule makes.
      if (x === null || ga.has(y) || gb.has(x)) continue;
      return { apart: [x, y], chain: [...chain(adj, x, a), ...chain(adj, b, y)] };
    }
  }
  return null;
}

/**
 * Pairs in an existing set whose rules contradict each other: every "apart"
 * pair that "together" chains also bind to one table. Keys are
 * `${guestA}|${guestB}` in both orders, so a caller can look a pair up either
 * way round.
 */
export function contradictedPairs(constraints) {
  const list = (constraints || []).filter(valid);
  const adj = togetherGraph(list);
  const out = new Set();
  for (const c of list) {
    if (c.type !== "apart") continue;
    if (!chain(adj, c.guestA, c.guestB)) continue;
    // The "apart" pair itself, and every "together" pair in the group that
    // binds them — the engine seats such a group as one family, so any of
    // those rules can be the one it breaks, and no run can keep them all.
    out.add(c.guestA + "|" + c.guestB);
    out.add(c.guestB + "|" + c.guestA);
    const group = groupOf(adj, c.guestA);
    for (const t of list) {
      if (t.type === "together" && group.has(t.guestA)) {
        out.add(t.guestA + "|" + t.guestB);
        out.add(t.guestB + "|" + t.guestA);
      }
    }
  }
  return out;
}
