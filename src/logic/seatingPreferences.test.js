import { describe, it, expect } from "vitest";
import { autoAssign, preferenceOf, matchesPreference } from "./seating.js";

/* 159/160 (owner, 8.12): "פה אנחנו מעדיפים שישבו הורי הכלה, פה חברים, פה
 * משפחה רחוקה. רק העדפות, וההושבה האוטומטית צריכה להתחשב בזה. אם הם לא
 * סימנו שום דבר באחד השולחנות, כנראה שזה לא כזה משנה להם." */

const G = (id, group, side = "bride", count = 1) => ({ id, name: id, group, side, count, rsvp: "confirmed" });
const T = (id, capacity, prefer) => ({ id, name: id, capacity, ...(prefer ? { prefer } : {}) });
const at = (seating, tid) => Object.keys(seating).filter(g => seating[g] === tid).sort();
const together = (a, b) => ({ id: a + b, type: "together", guestA: a, guestB: b });
const apart = (a, b) => ({ id: a + b, type: "apart", guestA: a, guestB: b });

describe("a table's preference (159)", () => {
  it("the preferred group sits at its table, not where it would have landed", () => {
    const guests = [G("a1", "חברים"), G("a2", "חברים"), G("f1", "משפחה"), G("f2", "משפחה")];
    // Without a preference the first table takes whoever comes first.
    const plain = autoAssign(guests, [T("t1", 2), T("t2", 2)], []);
    expect(at(plain, "t2")).not.toEqual(["a1", "a2"]);
    const s = autoAssign(guests, [T("t1", 2), T("t2", 2, { group: "חברים" })], []);
    expect(at(s, "t2")).toEqual(["a1", "a2"]);
    expect(at(s, "t1")).toEqual(["f1", "f2"]);
  });

  it("group and side both have to hold: 'הורי הכלה' is parents on the bride's side", () => {
    // The groom's parents come first, so a check that ignored the side would
    // hand them the bride's parents' table.
    const guests = [G("pg", "הורים", "groom", 2), G("pb", "הורים", "bride", 2), G("x", "חברים", "bride", 2)];
    const s = autoAssign(guests, [T("t1", 2), T("t2", 2), T("t3", 2, { group: "הורים", side: "bride" })], []);
    expect(at(s, "t3")).toEqual(["pb"]);
  });

  it("a group bigger than its table fills it, and the rest sit together elsewhere — nobody left over", () => {
    const army = [...Array(14)].map((_, i) => G("a" + i, "חברים מהצבא"));
    const others = [...Array(8)].map((_, i) => G("o" + i, "עבודה", "groom"));
    const s = autoAssign([...army, ...others], [T("t1", 12, { group: "חברים מהצבא" }), T("t2", 12)], []);
    expect(Object.keys(s)).toHaveLength(22);
    expect(at(s, "t1").every(id => id.startsWith("a"))).toBe(true);
    expect(at(s, "t1")).toHaveLength(12);
    // The two who did not fit are together at the other table.
    expect(army.filter(g => s[g.id] === "t2")).toHaveLength(2);
  });

  it("an 'apart' between two of the group is kept", () => {
    const guests = [G("a1", "חברים"), G("a2", "חברים"), G("a3", "חברים")];
    const s = autoAssign(guests, [T("t1", 3, { group: "חברים" }), T("t2", 3)], [apart("a1", "a2")]);
    expect(s.a1).not.toBe(s.a2);
    expect(Object.keys(s)).toHaveLength(3);
  });

  it("a locked guest is not moved, and a locked table takes no one new", () => {
    const guests = [G("a1", "חברים"), G("a2", "חברים"), G("z", "משפחה")];
    const s = autoAssign(guests, [T("t1", 3, { group: "חברים" }), T("t2", 3)], [], { a1: "t2" });
    expect(s.a1).toBe("t2");
    const s2 = autoAssign(guests, [T("t1", 3, { group: "חברים" }), T("t2", 3)], [], {}, null, ["t1"]);
    expect(at(s2, "t1")).toEqual([]);
  });

  it("a preference never leaves anyone standing that the plan without it would seat", () => {
    // The family of 10 fits only at t1. Honouring "חברים here" first would
    // leave no room for them; the plan without the preference seats everyone.
    const guests = [G("x1", "חברים"), G("x2", "חברים"), G("x3", "חברים"), G("x4", "חברים"),
      ...[...Array(10)].map((_, i) => G("f" + i, "משפחה", "groom"))];
    const fam = [...Array(9)].map((_, i) => together("f0", "f" + (i + 1)));
    const s = autoAssign(guests, [T("t1", 10, { group: "חברים" }), T("t2", 8)], fam);
    expect(Object.keys(s)).toHaveLength(14);
    expect(new Set(guests.filter(g => g.id.startsWith("f")).map(g => s[g.id])).size).toBe(1);   // the family is whole
  });

  it("tables with no preference are open to everyone", () => {
    const guests = [G("a1", "חברים"), G("b1", "משפחה"), G("b2", "משפחה")];
    const s = autoAssign(guests, [T("t1", 2, { group: "חברים" }), T("t2", 2)], []);
    expect(Object.keys(s)).toHaveLength(3);
    expect(s.a1).toBe("t1");
  });
});

describe("preferenceOf / matchesPreference", () => {
  it("an empty or broken preference is none", () => {
    expect(preferenceOf({ prefer: { group: "  " } })).toBeNull();
    expect(preferenceOf({ prefer: { side: "both" } })).toBeNull();
    expect(preferenceOf({})).toBeNull();
    expect(preferenceOf({ prefer: { group: " חברים ", side: "groom" } })).toEqual({ group: "חברים", side: "groom" });
  });
  it("matches by group, by side, or both", () => {
    expect(matchesPreference(G("x", "חברים", "groom"), { group: "חברים", side: null })).toBe(true);
    expect(matchesPreference(G("x", "חברים", "groom"), { group: null, side: "bride" })).toBe(false);
    expect(matchesPreference(G("x", "חברים", "bride"), { group: "חברים", side: "bride" })).toBe(true);
  });
});

describe("fuzz: preferences never cost a seat, a family, a capacity or an 'apart' (159)", () => {
  // Seeded, so a failure reproduces.
  const rng = (seed) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const GROUPS = ["הורים", "חברים", "משפחה", "עבודה", "צבא"];
  it("over 400 random events", () => {
    let preferred = 0, honoured = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const r = rng(seed);
      const nT = 2 + Math.floor(r() * 6);
      const tables = [...Array(nT)].map((_, i) => {
        const cap = 6 + Math.floor(r() * 7);
        const prefer = r() < 0.4 ? { group: GROUPS[Math.floor(r() * 5)], side: r() < 0.3 ? (r() < 0.5 ? "bride" : "groom") : null } : null;
        return T("t" + i, cap, prefer);
      });
      const nG = Math.floor(tables.reduce((s, t) => s + t.capacity, 0) * (0.6 + r() * 0.5));
      const guests = [...Array(nG)].map((_, i) => G("g" + i, GROUPS[Math.floor(r() * 5)], r() < 0.5 ? "bride" : "groom", r() < 0.15 ? 2 : 1));
      const cons = [];
      for (let k = 0; k < Math.floor(r() * 4); k++) {
        const a = guests[Math.floor(r() * nG)]?.id, b = guests[Math.floor(r() * nG)]?.id;
        if (a && b && a !== b) cons.push(r() < 0.5 ? together(a, b) : apart(a, b));
      }
      const withP = autoAssign(guests, tables, cons);
      const plain = autoAssign(guests, tables.map(t => { const c = { ...t }; delete c.prefer; return c; }), cons);
      const seats = (s) => guests.reduce((n, g) => n + (s[g.id] ? g.count : 0), 0);
      expect(seats(withP), `seed ${seed}: seats`).toBeGreaterThanOrEqual(seats(plain));
      for (const t of tables) {
        expect(guests.filter(g => withP[g.id] === t.id).reduce((n, g) => n + g.count, 0), `seed ${seed}: capacity of ${t.id}`).toBeLessThanOrEqual(t.capacity);
      }
      for (const c of cons.filter(c => c.type === "apart")) {
        if (withP[c.guestA] && withP[c.guestB]) expect(withP[c.guestA], `seed ${seed}: apart`).not.toBe(withP[c.guestB]);
      }
      // How often a preferred table actually got its own people.
      for (const t of tables.filter(t => preferenceOf(t))) {
        const p = preferenceOf(t);
        const mine = guests.filter(g => matchesPreference(g, p));
        // Only where the preferred people exist, and are not already the
        // people of an EARLIER table that asked for them (a group of 5 asked
        // for at two tables fills the first) — measured 8.12: those two
        // reasons were 36 of the 37 tables left without their people.
        if (!mine.length) continue;
        const taken = mine.every(g => tables.some(o => o !== t && withP[g.id] === o.id && preferenceOf(o) && matchesPreference(g, preferenceOf(o))));
        if (taken) continue;
        preferred++;
        if (guests.some(g => withP[g.id] === t.id && matchesPreference(g, preferenceOf(t)))) honoured++;
      }
    }
    // Not a hard guarantee — the plan without preferences wins when it keeps a
    // family whole that honouring them would split (1 table in 665, seed 185).
    // Without the preference pass the same events honour about two thirds,
    // by chance.
    expect(honoured / preferred, `${honoured} of ${preferred}`).toBeGreaterThan(0.99);
  });
});
