import { describe, it, expect } from "vitest";
import { autoAssign, computeViolations, planWithoutGroups } from "./seating.js";

/* 160 (owner, 7.12): "לא לעשות בלאגן!!! כל החברים מהצבא חייבים לשבת ביחד…
 * רק אם יש 14 חברים מהצבא ו-10 חברים מהלימודים, אז 2 חברים מהצבא אפשר
 * להעביר לחברים מהלימודים… רק השלמות וחוסרים הכרחיים!"
 *
 * The four rules as the WORKPLAN states them, each its own test, written
 * before the engine changed (12.12). A "group" is the guest's group on their
 * side — the bride's army friends and the groom's are different people. */

const G = (id, group, side = "bride", count = 1) => ({ id, name: id, group, side, count, rsvp: "confirmed" });
const T = (id, capacity) => ({ id, name: id, capacity });
const many = (prefix, n, group, side = "bride") => [...Array(n)].map((_, i) => G(prefix + i, group, side));
// The groups at each table: { t1: { צבא: 12 }, t2: { לימודים: 10, צבא: 2 } }
const byTable = (seating, guests) => {
  const out = {};
  for (const g of guests) {
    const t = seating[g.id];
    if (!t) continue;
    out[t] ||= {};
    out[t][g.group] = (out[t][g.group] || 0) + (g.count || 1);
  }
  return out;
};
const tablesOf = (seating, guests, group) => new Set(guests.filter(g => g.group === group && seating[g.id]).map(g => seating[g.id]));
// Rule 4: a table where someone is the only one of their group, among others.
const alone = (seating, guests) => {
  const bt = byTable(seating, guests);
  const size = {};
  guests.forEach(g => { size[g.group] = (size[g.group] || 0) + (g.count || 1); });
  return Object.entries(bt).flatMap(([t, m]) =>
    Object.keys(m).length > 1 ? Object.entries(m).filter(([gr, n]) => n === 1 && size[gr] > 1).map(([gr]) => `${gr}@${t}`) : []);
};
const row = (n, cap) => [...Array(n)].map((_, i) => T("t" + i, cap));
const rowPositions = (n, y = 0.5) => Object.fromEntries([...Array(n)].map((_, i) => ["t" + i, { x: 0.1 + i * (0.8 / Math.max(1, n - 1)), y }]));
// Tables in a row on the map, but NOT in list order — so "next to each other"
// cannot pass by the list's luck. `order` is the left-to-right order.
const mapRow = (order) => Object.fromEntries(order.map((id, i) => [id, { x: 0.1 + i * (0.8 / Math.max(1, order.length - 1)), y: 0.5 }]));

describe("rule 1 — a group sits together when it fits one table", () => {
  it("two groups listed interleaved still get a table each", () => {
    const guests = [];
    for (let i = 0; i < 10; i++) guests.push(G("a" + i, "צבא"), G("b" + i, "לימודים"));
    const s = autoAssign(guests, [T("t1", 12), T("t2", 12)], []);
    expect(Object.keys(s)).toHaveLength(20);
    expect(tablesOf(s, guests, "צבא").size).toBe(1);
    expect(tablesOf(s, guests, "לימודים").size).toBe(1);
  });

  it("a small group does not drop into another group's leftover seats while a table stands empty", () => {
    // 12 army fill t1 exactly; 5 work and 5 neighbours: two empty tables, so
    // nobody has to share.
    const guests = [...many("a", 12, "צבא"), ...many("w", 5, "עבודה"), ...many("n", 5, "שכנים")];
    const s = autoAssign(guests, [T("t1", 12), T("t2", 12), T("t3", 12)], []);
    const bt = byTable(s, guests);
    for (const m of Object.values(bt)) expect(Object.keys(m)).toHaveLength(1);
  });

  it("the bride's army friends and the groom's are two groups", () => {
    const guests = [...many("ba", 6, "צבא", "bride"), ...many("ga", 6, "צבא", "groom")];
    const s = autoAssign(guests, [T("t1", 8), T("t2", 8)], []);
    expect(new Set(guests.filter(g => g.side === "bride").map(g => s[g.id])).size).toBe(1);
    expect(new Set(guests.filter(g => g.side === "groom").map(g => s[g.id])).size).toBe(1);
    expect(s.ba0).not.toBe(s.ga0);
  });
});

describe("rule 2 — a group bigger than a table: the fewest tables, next to each other", () => {
  it("30 army at tables of 12 take three tables, side by side on the map", () => {
    const guests = [];
    for (let i = 0; i < 30; i++) guests.push(G("a" + i, "צבא"));
    for (let i = 0; i < 24; i++) guests.push(G("o" + i, i % 2 ? "עבודה" : "שכנים", "groom"));
    const order = ["t0", "t5", "t2", "t7", "t1", "t4", "t6", "t3"];
    const s = autoAssign(guests, row(8, 12), [], {}, mapRow(order));
    const ts = [...tablesOf(s, guests, "צבא")].map(id => order.indexOf(id)).sort((a, b) => a - b);
    expect(ts).toHaveLength(3);
    expect(ts[2] - ts[0]).toBe(2);   // three neighbours on the map, no gaps
  });

  it("without a map it still takes the fewest tables", () => {
    const guests = [...many("a", 25, "צבא"), ...many("w", 7, "עבודה", "groom")];
    const s = autoAssign(guests, row(5, 12), []);
    expect(tablesOf(s, guests, "צבא").size).toBe(3);
    expect(Object.keys(s)).toHaveLength(32);
  });
});

describe("rule 3 — leftover seats are filled only from a group the host allowed", () => {
  const army = many("a", 14, "צבא"), studies = many("s", 10, "לימודים"), work = many("w", 10, "עבודה");

  it("the owner's example: 2 of the 14 army friends complete the 10 from studies", () => {
    const guests = [...army, ...studies, ...work];
    const s = autoAssign(guests, row(4, 12), [], {}, null, [], { fill: [["צבא", "לימודים"]] });
    const bt = byTable(s, guests);
    expect(Object.keys(s)).toHaveLength(34);
    // Army: one table of 12 of their own, the 2 others with studies.
    const studiesTable = [...tablesOf(s, guests, "לימודים")];
    expect(studiesTable).toHaveLength(1);
    expect(bt[studiesTable[0]]).toEqual({ לימודים: 10, צבא: 2 });
    // Work was not allowed: nobody joins them.
    const workTable = [...tablesOf(s, guests, "עבודה")];
    expect(bt[workTable[0]]).toEqual({ עבודה: 10 });
    // Three tables used, one left empty.
    expect(Object.keys(bt)).toHaveLength(3);
  });

  it("the allowed group is used even when another group's table is the tighter fit", () => {
    // Work has 10 at a 12 (2 free), studies 8 at a 12 (4 free): best fit
    // alone would put the army's 2 with work.
    const guests = [...army, ...many("s", 8, "לימודים"), ...work];
    const s = autoAssign(guests, row(3, 12), [], {}, null, [], { fill: [["לימודים", "צבא"]] });
    const bt = byTable(s, guests);
    const w = [...tablesOf(s, guests, "עבודה")][0];
    expect(bt[w]).toEqual({ עבודה: 10 });
    expect(Object.keys(s)).toHaveLength(32);
  });

  it("with no group allowed, the 2 sit at their own table next to the 12 rather than with strangers", () => {
    const guests = [...army, ...studies, ...work];
    const order = ["t0", "t3", "t1", "t2"];
    const s = autoAssign(guests, row(4, 12), [], {}, mapRow(order));
    const bt = byTable(s, guests);
    for (const m of Object.values(bt)) expect(Object.keys(m)).toHaveLength(1);
    const ts = [...tablesOf(s, guests, "צבא")].map(id => order.indexOf(id)).sort((a, b) => a - b);
    expect(ts).toHaveLength(2);
    expect(ts[1] - ts[0]).toBe(1);
  });

  it("a group the host did not allow is never used to complete — even when its table has room", () => {
    // Work's 4 left over sit at a table with 8 free before the army's 2 are
    // placed; only studies is allowed for the army.
    const guests = [...many("w", 16, "עבודה"), ...army, ...many("s", 9, "לימודים")];
    const s = autoAssign(guests, row(4, 12), [], {}, null, [], { fill: [["צבא", "לימודים"]] });
    const bt = byTable(s, guests);
    for (const t of tablesOf(s, guests, "עבודה")) expect(Object.keys(bt[t])).toEqual(["עבודה"]);
    expect(bt[[...tablesOf(s, guests, "לימודים")][0]]).toEqual({ צבא: 2, לימודים: 9 });
    expect(Object.keys(s)).toHaveLength(39);
  });

  it("when there is no spare table, mixing is necessary — and everyone still sits", () => {
    const guests = [...army, ...studies, ...work];
    const s = autoAssign(guests, row(3, 12), []);
    expect(Object.keys(s)).toHaveLength(34);
    expect(computeViolations(guests, row(3, 12), [], s)).toEqual([]);
  });

  it("a pair is the host's word in both directions", () => {
    const guests = [...army, ...studies, ...work];
    const a = autoAssign(guests, row(4, 12), [], {}, null, [], { fill: [["צבא", "לימודים"]] });
    const b = autoAssign(guests, row(4, 12), [], {}, null, [], { fill: [["לימודים", "צבא"]] });
    expect(byTable(a, guests)).toEqual(byTable(b, guests));
  });
});

describe("rule 4 — nobody sits alone without someone from their own group", () => {
  it("13 army at tables of 12: the 13th is not left alone among strangers", () => {
    const guests = [...many("a", 13, "צבא"), ...many("w", 5, "עבודה"), ...many("n", 5, "שכנים")];
    const s = autoAssign(guests, row(3, 12), [], {}, null, [], { fill: [["צבא", "עבודה"]] });
    expect(Object.keys(s)).toHaveLength(23);
    expect(alone(s, guests)).toEqual([]);
  });

  it("even when every seat is needed", () => {
    const guests = [...many("a", 13, "צבא"), ...many("w", 11, "עבודה")];
    const s = autoAssign(guests, row(2, 12), []);
    expect(Object.keys(s)).toHaveLength(24);
    expect(alone(s, guests)).toEqual([]);
  });
});

describe("the host's rules still win over group preferences", () => {
  it("'together' across two groups is kept", () => {
    const guests = [...many("a", 10, "צבא"), ...many("s", 10, "לימודים")];
    const cons = [{ id: "c", type: "together", guestA: "a0", guestB: "s0" }];
    const s = autoAssign(guests, row(2, 12), cons);
    expect(s.a0).toBe(s.s0);
    expect(Object.keys(s)).toHaveLength(20);
  });

  it("'apart' inside a group is kept, even if it splits the group", () => {
    const guests = many("a", 8, "צבא");
    const cons = [{ id: "c", type: "apart", guestA: "a0", guestB: "a1" }];
    const s = autoAssign(guests, row(2, 12), cons);
    expect(s.a0).not.toBe(s.a1);
    expect(alone(s, guests)).toEqual([]);   // and a0 is not left by themselves
  });

  it("a locked guest is not moved, a locked table takes no one new", () => {
    const guests = [...many("a", 10, "צבא"), ...many("s", 10, "לימודים")];
    const s = autoAssign(guests, row(3, 12), [], { a0: "t2" }, null, ["t0"]);
    expect(s.a0).toBe("t2");
    expect(guests.filter(g => s[g.id] === "t0")).toEqual([]);
    expect(Object.keys(s)).toHaveLength(20);
  });
});

/* "רחוק/קרוב" — a group's wish about where in the hall: near the dance floor,
 * far from the stage. Measured from the fixture on the map. */
describe("near / far from a fixture", () => {
  // The dance floor at the far end of the row, so table order cannot pass these by luck.
  const fixtures = [{ id: "f1", kind: "dancefloor", x: 0.98, y: 0.5 }, { id: "f2", kind: "stage", x: 0.02, y: 0.5 }];
  const guests = [...many("a", 8, "צבא"), ...many("f", 8, "משפחה")];

  it("near the dance floor takes the table by the dance floor", () => {
    const s = autoAssign(guests, row(5, 10), [], {}, rowPositions(5), [],
      { place: { "משפחה": { want: "near", kind: "dancefloor" } }, fixtures });
    expect(s.f0).toBe("t4");
  });

  it("far from the stage takes the table farthest from it", () => {
    const s = autoAssign(guests, row(5, 10), [], {}, rowPositions(5), [],
      { place: { "צבא": { want: "far", kind: "stage" } }, fixtures });
    expect(s.a0).toBe("t4");
    const s2 = autoAssign(guests, row(5, 10), [], {}, rowPositions(5), [],
      { place: { "צבא": { want: "near", kind: "stage" } }, fixtures });
    expect(s2.a0).toBe("t0");
  });

  it("a group bigger than a table spreads out from the fixture, table by table", () => {
    const big = many("a", 25, "צבא");
    const s = autoAssign(big, row(6, 10), [], {}, rowPositions(6), [],
      { place: { "צבא": { want: "near", kind: "dancefloor" } }, fixtures });
    expect([...tablesOf(s, big, "צבא")].sort()).toEqual(["t3", "t4", "t5"]);
  });

  it("no map, or no such fixture: the wish does nothing and breaks nothing", () => {
    const plain = autoAssign(guests, row(5, 10), []);
    expect(autoAssign(guests, row(5, 10), [], {}, null, [], { place: { "משפחה": { want: "near", kind: "dancefloor" } }, fixtures })).toEqual(plain);
    expect(autoAssign(guests, row(5, 10), [], {}, rowPositions(5), [], { place: { "משפחה": { want: "near", kind: "bar" } }, fixtures }).f0)
      .toBe(autoAssign(guests, row(5, 10), [], {}, rowPositions(5)).f0);
  });

  it("a lock outranks the wish", () => {
    const s = autoAssign(guests, row(5, 10), [], { f0: "t0" }, rowPositions(5), [],
      { place: { "משפחה": { want: "near", kind: "dancefloor" } }, fixtures });
    expect(s.f0).toBe("t0");
  });
});

describe("a group may be called anything", () => {
  // `place["constructor"]` is Object's constructor: read as a wish, it put
  // the group first in line and changed everyone's tables (12.12).
  it("'constructor' or 'toString' is a group like any other", () => {
    const tables = row(3, 10);
    for (const odd of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      const guests = [...many("c", 5, odd), ...many("a", 8, "צבא")];
      const plain = [...many("c", 5, "קבוצה"), ...many("a", 8, "צבא")];
      const s = autoAssign(guests, tables, [], {}, null, [], {});
      const p = autoAssign(plain, tables, [], {}, null, [], {});
      expect(s, odd).toEqual(p);
    }
  });
});

/* ── Fuzz: every rule at once, against the plan the engine made before 160 ──
 * A fuzz once cleared this engine on capacity and locks while a broken
 * "together" went straight through, because nothing checked it. This one
 * checks all of them on every event: capacity, locks, locked tables,
 * together, apart — and the four group rules and near/far, as counts against
 * the pre-160 plan (`planWithoutGroups`) on the same event. */
function lcg(seed) {
  let s = seed;
  const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  return { rnd, ri: (a, b) => a + Math.floor(rnd() * (b - a + 1)) };
}
const SIDES = ["bride", "groom"], GROUPS = ["משפחה", "חברים", "עבודה", "צבא", "לימודים", "שכנים"];
function makeEvent(seed) {
  const { rnd, ri } = lcg(seed);
  const nt = ri(4, 16);
  const tables = [...Array(nt)].map((_, i) => ({ id: "t" + i, name: "T" + i, capacity: [8, 10, 10, 12, 12, 20][ri(0, 5)] }));
  const cap = tables.reduce((a, t) => a + t.capacity, 0);
  const target = cap * (0.6 + rnd() * 0.5);
  const guests = [], constraints = [];
  let seats = 0, gid = 0;
  while (seats < target) {
    const k = rnd() < 0.1 ? ri(2, 4) : 1;
    const side = SIDES[ri(0, 1)], group = rnd() < 0.08 ? "" : GROUPS[ri(0, 5)];
    const rows = [...Array(k)].map(() => ({ id: "g" + gid++, name: "x", side, group, count: rnd() < 0.7 ? 1 : ri(2, 4), rsvp: "confirmed" }));
    rows.forEach(r => { seats += r.count; });
    guests.push(...rows);
    for (let i = 1; i < rows.length; i++) constraints.push({ id: "c" + gid + "_" + i, type: "together", guestA: rows[0].id, guestB: rows[i].id });
  }
  for (let i = ri(0, 4); i > 0; i--) {
    const a = guests[ri(0, guests.length - 1)].id, b = guests[ri(0, guests.length - 1)].id;
    if (a !== b) constraints.push({ id: "a" + i, type: rnd() < 0.5 ? "apart" : "together", guestA: a, guestB: b });
  }
  const locked = {}, used = {};
  for (let i = ri(0, 3); i > 0; i--) {
    const g = guests[ri(0, guests.length - 1)], t = tables[ri(0, nt - 1)];
    if ((used[t.id] || 0) + g.count <= t.capacity && !locked[g.id]) { locked[g.id] = t.id; used[t.id] = (used[t.id] || 0) + g.count; }
  }
  const closed = rnd() < 0.2 ? [tables[ri(0, nt - 1)].id] : [];
  const positions = rnd() < 0.7
    ? Object.fromEntries(tables.map((t, i) => [t.id, { x: 0.05 + 0.9 * ((i % 4) / 3), y: 0.1 + 0.2 * Math.floor(i / 4) }]))
    : null;
  const fixtures = [{ id: "d", kind: "dancefloor", x: rnd(), y: rnd() }, { id: "s", kind: "stage", x: rnd(), y: rnd() }];
  const fill = [], place = {};
  for (let i = ri(0, 3); i > 0; i--) { const a = GROUPS[ri(0, 5)], b = GROUPS[ri(0, 5)]; if (a !== b) fill.push([a, b]); }
  for (let i = ri(0, 2); i > 0; i--) place[GROUPS[ri(0, 5)]] = { want: rnd() < 0.5 ? "near" : "far", kind: rnd() < 0.5 ? "dancefloor" : "stage" };
  return { guests, tables, constraints, locked, closed, positions, prefs: { fill, place, fixtures, aspect: 1.5 }, cap, seats };
}

function measure(ev, s) {
  const { guests, tables, constraints, locked, closed, prefs } = ev;
  const unit = g => (g.group ? g.side + "|" + g.group : null);
  const v = computeViolations(guests, tables, constraints, s);
  const parent = {};
  const find = x => ((parent[x] ??= x) === x ? x : (parent[x] = find(parent[x])));
  constraints.filter(c => c.type === "together").forEach(c => { parent[find(c.guestA)] = find(c.guestB); });
  const out = {
    capacity: v.filter(x => x.type === "capacity").length,
    apart: v.filter(x => x.type === "apart" && !(locked[x.guestA] && locked[x.guestB])).length,
    lockMoved: Object.entries(locked).filter(([id, t]) => s[id] !== t).length,
    // A closed table takes only its locked guests and their families.
    closedTaken: guests.filter(g => closed.includes(s[g.id]) && locked[g.id] !== s[g.id]
      && !guests.some(o => locked[o.id] === s[g.id] && find(o.id) === find(g.id))).length,
    seats: guests.reduce((n, g) => n + (s[g.id] ? g.count : 0), 0),
  };
  const fam = {};
  guests.forEach(g => (fam[find(g.id)] ||= []).push(g.id));
  out.splits = Object.values(fam).filter(f => f.length > 1 && new Set(f.map(id => s[id] || "")).size > 1).length;

  const at = {}, total = {}, tablesOf = {};
  for (const g of guests) {
    const u = unit(g);
    if (!u) continue;
    total[u] = (total[u] || 0) + g.count;
    if (!s[g.id]) continue;
    (at[s[g.id]] ||= {})[u] = (at[s[g.id]][u] || 0) + g.count;
    (tablesOf[u] ||= new Set()).add(s[g.id]);
  }
  const allowed = (a, b) => prefs.fill.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  const minCap = Math.min(...tables.map(t => t.capacity)), maxCap = Math.max(...tables.map(t => t.capacity));
  out.alone = 0; out.unallowedPairs = 0; out.splitThoughFits = 0; out.extraTables = 0;
  for (const [t, m] of Object.entries(at)) {
    const ks = Object.keys(m);
    for (const k of ks) {
      if (m[k] !== 1 || ks.length < 2 || total[k] < 2) continue;
      // Not alone: locked here, or with someone they are bound "together" to.
      const g = guests.find(x => unit(x) === k && s[x.id] === t);
      if (locked[g.id] || guests.some(o => o !== g && s[o.id] === t && find(o.id) === find(g.id))) continue;
      out.alone++;
    }
    for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) {
      if (!allowed(ks[i].split("|")[1], ks[j].split("|")[1])) out.unallowedPairs++;
    }
  }
  for (const [u, ts] of Object.entries(tablesOf)) {
    if (total[u] <= minCap && ts.size > 1) out.splitThoughFits++;
    out.extraTables += Math.max(0, ts.size - Math.ceil(total[u] / maxCap));
  }
  return out;
}

describe("fuzz: 300 events — the host's rules hold everywhere, the group rules far more often than before", () => {
  it("capacity, locks, locked tables, together, apart; then groups, pairs and near/far", () => {
    const sum = { now: {}, before: {} };
    let roomyAlone = 0, nearN = 0, nearCloser = 0, farN = 0, farFarther = 0, wishWorse = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const ev = makeEvent(seed * 7919);
      const args = [ev.guests, ev.tables, ev.constraints, ev.locked, ev.positions, ev.closed];
      const s = autoAssign(...args, ev.prefs);
      const now = measure(ev, s), before = measure(ev, planWithoutGroups(...args));
      // Hard, on every event.
      expect(now.capacity, `seed ${seed}: capacity`).toBe(0);
      expect(now.apart, `seed ${seed}: apart`).toBe(0);
      expect(now.lockMoved, `seed ${seed}: a locked guest moved`).toBe(0);
      expect(now.closedTaken, `seed ${seed}: a locked table took someone`).toBe(0);
      // Never a seat or a family for a group: the plan before is the floor.
      expect(now.seats, `seed ${seed}: seats`).toBeGreaterThanOrEqual(before.seats);
      if (now.seats === before.seats) expect(now.splits, `seed ${seed}: families split`).toBeLessThanOrEqual(before.splits);
      for (const k of Object.keys(now)) {
        sum.now[k] = (sum.now[k] || 0) + now[k];
        sum.before[k] = (sum.before[k] || 0) + before[k];
      }
      if (ev.seats <= 0.85 * ev.cap) roomyAlone += now.alone;

      // Near / far: the group's mean distance to its fixture, against the
      // same event with no wishes.
      if (!ev.positions || !Object.keys(ev.prefs.place).length) continue;
      const noWish = autoAssign(...args, { ...ev.prefs, place: {} });
      for (const [gr, w] of Object.entries(ev.prefs.place)) {
        const f = ev.prefs.fixtures.find(x => x.kind === w.kind);
        const mean = (seating) => {
          const gs = ev.guests.filter(g => g.group === gr && seating[g.id]);
          const n = gs.reduce((k, g) => k + g.count, 0);
          return n ? gs.reduce((k, g) => { const p = ev.positions[seating[g.id]]; return k + Math.hypot((p.x - f.x) * 1.5, p.y - f.y) * g.count; }, 0) / n : null;
        };
        const a = mean(s), b = mean(noWish);
        if (a === null) continue;
        if (w.want === "near") { nearN++; if (a < b - 1e-9) nearCloser++; if (a > b + 1e-9) wishWorse++; }
        else { farN++; if (a > b + 1e-9) farFarther++; if (a < b - 1e-9) wishWorse++; }
      }
    }
    // Measured 12.12 on these 300 seeds (before → now). Bounds are the
    // measured values: a regression in the group pass shows up as a rise.
    expect(sum.now.splits).toBeLessThanOrEqual(sum.before.splits);           // 39 → 15
    expect(sum.now.seats).toBeGreaterThanOrEqual(sum.before.seats);           // 31,103 → 31,104
    expect(sum.now.alone).toBeLessThanOrEqual(289);                           // 2,979 → 289
    expect(roomyAlone).toBeLessThanOrEqual(20);                               // with seats to spare
    expect(sum.now.unallowedPairs).toBeLessThanOrEqual(3376);                 // 21,112 → 3,376
    expect(sum.now.splitThoughFits).toBeLessThanOrEqual(452);                 // 1,434 → 452
    expect(sum.now.extraTables).toBeLessThanOrEqual(1668);                    // 6,952 → 1,668
    expect({ nearN, farN }).toEqual({ nearN: 99, farN: 82 });
    expect(nearCloser).toBeGreaterThanOrEqual(84);                             // of 99
    expect(farFarther).toBeGreaterThanOrEqual(65);                             // of 82
    // The other 20 (of 181): mostly events with every seat taken, or one or
    // two of a group on the other side — the fewest-tables rule outranks the
    // wish, and so does seating everybody.
    expect(wishWorse, "a wish that moved the group the wrong way").toBeLessThanOrEqual(20);
  });
});
