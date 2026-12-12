// 160 — the group rules fuzzed over a REAL event (the 1,000-row seed): each
// round takes a random share of its guests, adds random locks, a locked
// table, "together" and "apart" pairs, group pairs and near/far wishes, and
// runs the engine. Every round must keep capacity, locks, the locked table,
// "apart", seats and families (against the plan the engine made before 160);
// the group rules are counted against that plan.
//
//   node qa/groupRulesSeedFuzz.mjs <seed.json> [rounds=24]
import { readFileSync } from "fs";
import { autoAssign, planWithoutGroups, computeViolations, unitOf } from "../src/logic/seating.js";
import { seatingPrefsOf } from "../src/utils/groupPrefs.js";
import { isReserve } from "../src/utils/tableOrder.js";

const [seedPath, roundsArg = "24"] = process.argv.slice(2);
if (!seedPath) { console.error("usage: node qa/groupRulesSeedFuzz.mjs <seed.json> [rounds]"); process.exit(2); }
const seed = JSON.parse(readFileSync(seedPath, "utf8"));
const base = seed.events.find(e => e.id === seed.activeEventId) || seed.events[0];

let s0 = 20261212;
const rnd = () => { s0 = (s0 * 1103515245 + 12345) % 2147483648; return s0 / 2147483648; };
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (l) => l[ri(0, l.length - 1)];

function measure(guests, tables, constraints, locked, closed, prefs, s) {
  const parent = {};
  const find = x => ((parent[x] ??= x) === x ? x : (parent[x] = find(parent[x])));
  constraints.filter(c => c.type === "together").forEach(c => { parent[find(c.guestA)] = find(c.guestB); });
  const v = computeViolations(guests, tables, constraints, s);
  const out = {
    capacity: v.filter(x => x.type === "capacity").length,
    apart: v.filter(x => x.type === "apart" && !(locked[x.guestA] && locked[x.guestB])).length,
    lockMoved: Object.entries(locked).filter(([id, t]) => s[id] !== t).length,
    closedTaken: guests.filter(g => closed.includes(s[g.id]) && locked[g.id] !== s[g.id]
      && !guests.some(o => locked[o.id] === s[g.id] && find(o.id) === find(g.id))).length,
    seats: guests.reduce((n, g) => n + (s[g.id] ? g.count || 1 : 0), 0),
  };
  const fam = {};
  guests.forEach(g => (fam[find(g.id)] ||= []).push(g.id));
  out.splits = Object.values(fam).filter(f => f.length > 1 && new Set(f.map(id => s[id] || "")).size > 1).length;
  const at = {}, total = {};
  for (const g of guests) {
    const u = unitOf(g);
    if (!u) continue;
    total[u] = (total[u] || 0) + (g.count || 1);
    if (s[g.id]) (at[s[g.id]] ||= {})[u] = (at[s[g.id]][u] || 0) + (g.count || 1);
  }
  const allowed = (a, b) => prefs.fill.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  out.alone = 0; out.unallowedPairs = 0;
  for (const [t, m] of Object.entries(at)) {
    const ks = Object.keys(m);
    for (const k of ks) {
      if (m[k] !== 1 || ks.length < 2 || total[k] < 2) continue;
      const g = guests.find(x => unitOf(x) === k && s[x.id] === t);
      if (locked[g.id] || guests.some(o => o !== g && s[o.id] === t && find(o.id) === find(g.id))) continue;
      out.alone++;
    }
    for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) {
      if (!allowed(ks[i].split("\u0001")[1], ks[j].split("\u0001")[1])) out.unallowedPairs++;
    }
  }
  return out;
}

const GROUPS = [...new Set(base.guests.map(g => (g.group || "").trim()).filter(Boolean))];
const KINDS = [...new Set((base.floorPlan?.elements || []).map(e => e.kind))];
const rounds = Number(roundsArg);
let fails = 0, fallbacks = 0;
const sum = { now: {}, before: {} };
const t0 = Date.now();
for (let r = 1; r <= rounds; r++) {
  const share = 0.55 + rnd() * 0.5;                      // roomy to over capacity
  const guests = base.guests.filter(g => g.rsvp !== "declined" && rnd() < share);
  const tables = base.tables;
  const constraints = [...(base.constraints || [])];
  // Half of each kind INSIDE one group — where the group pass decides who
  // sits with whom, so a broken "together" or "apart" there is seen. (A
  // pair drawn from 700 guests at random is almost never in one group.)
  const byUnit = {};
  guests.forEach(g => { const u = unitOf(g); if (u) (byUnit[u] ||= []).push(g); });
  const unitsList = Object.values(byUnit).filter(l => l.length > 1);
  for (let i = ri(4, 12); i > 0; i--) {
    const inside = rnd() < 0.5 && unitsList.length;
    const pool = inside ? pick(unitsList) : guests;
    const a = pick(pool).id, b = pick(pool).id;
    if (a !== b) constraints.push({ id: "x" + r + i, type: rnd() < 0.5 ? "together" : "apart", guestA: a, guestB: b });
  }
  const locked = {}, used = {};
  for (let i = ri(0, 6); i > 0; i--) {
    const g = pick(guests), t = pick(tables);
    if (!isReserve(t) && (used[t.id] || 0) + (g.count || 1) <= t.capacity && !locked[g.id]) { locked[g.id] = t.id; used[t.id] = (used[t.id] || 0) + (g.count || 1); }
  }
  // A locked table, usually one that holds a locked guest — the case where
  // a group might be tempted to join them.
  const lockedAt = Object.values(locked);
  const closed = [...tables.filter(isReserve).map(t => t.id),
    ...(rnd() < 0.5 ? [lockedAt.length && rnd() < 0.8 ? pick(lockedAt) : pick(tables).id] : [])];
  const groupPrefs = { fill: [], place: {} };
  for (let i = ri(0, 3); i > 0; i--) { const a = pick(GROUPS), b = pick(GROUPS); if (a !== b) groupPrefs.fill.push([a, b]); }
  for (let i = ri(0, 2); i > 0 && KINDS.length; i--) groupPrefs.place[pick(GROUPS)] = { want: rnd() < 0.5 ? "near" : "far", kind: pick(KINDS) };
  const prefs = seatingPrefsOf({ ...base, groupPrefs });
  const args = [guests, tables, constraints, locked, base.floorPlan?.tablePositions, closed];

  const result = autoAssign(...args, prefs), plain = planWithoutGroups(...args);
  const now = measure(guests, tables, constraints, locked, closed, prefs, result);
  const before = measure(guests, tables, constraints, locked, closed, prefs, plain);
  // The group plan was thrown away for the old one (it seated fewer or split
  // more). Rare by design; a broken group pass makes it common, and the guard
  // would otherwise hide that.
  if (guests.every(g => (result[g.id] || null) === (plain[g.id] || null))) fallbacks++;
  const bad = [];
  if (now.capacity) bad.push("capacity");
  if (now.apart) bad.push("apart");
  if (now.lockMoved) bad.push("lock moved");
  if (now.closedTaken) bad.push("locked table took someone");
  if (now.seats < before.seats) bad.push(`seats ${now.seats} < ${before.seats}`);
  if (now.seats === before.seats && now.splits > before.splits) bad.push(`families split ${now.splits} > ${before.splits}`);
  if (bad.length) fails++;
  for (const k of Object.keys(now)) { sum.now[k] = (sum.now[k] || 0) + now[k]; sum.before[k] = (sum.before[k] || 0) + before[k]; }
  console.log(`round ${String(r).padStart(2)}  ${guests.length} rows  ${bad.length ? "FAIL " + bad.join(", ") : "ok  "}  alone ${before.alone}→${now.alone}  unallowed pairs ${before.unallowedPairs}→${now.unallowedPairs}  split ${before.splits}→${now.splits}  seats ${before.seats}→${now.seats}`);
}
console.log(`\n${rounds} rounds, ${((Date.now() - t0) / 1000).toFixed(0)}s`);
console.log("before 160:", JSON.stringify(sum.before));
console.log("now:       ", JSON.stringify(sum.now));
console.log(`the old plan was kept in ${fallbacks} of ${rounds} rounds`);
// Measured 12.12: 0 of 24. More than one in six means the group pass is losing.
const tooMany = fallbacks > Math.floor(rounds / 6);
if (tooMany) console.log("FAIL the group plan was thrown away too often");
console.log(fails ? `${fails} rounds FAILED` : "every round kept capacity, locks, the locked table, apart, seats and families");
process.exit(fails || tooMany ? 1 : 0);
