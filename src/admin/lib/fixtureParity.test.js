import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { answerRpc, makeAdminState, IDS, HEALTH_VARIANTS } from "../../../qa/fixtures/adminRpc.js";
import { purgeHealth } from "./health.js";

/* Fixture parity (spec night2 D20, §8.6; 176). The mock fixtures were written
 * from the spec and had never been compared with what the live server sends.
 * qa/fixtures/adminRpcProdKeys.json holds the recursive KEY PATHS (no values,
 * no PII) of each read RPC as production returned them to the admin on 14.12,
 * captured read-only. This test holds the line both ways:
 *   - every key the server sends exists in the fixture (a screen tested on the
 *     mocks sees the same shape the owner's browser will);
 *   - every key the fixture invents under a container production DID sample
 *     exists on the server (a screen reading it would read undefined live).
 * Containers that were empty on production (no purchases or audit rows yet)
 * cannot be judged by this file; they were checked against the SQL by hand. */
const PROD = JSON.parse(readFileSync(`${process.cwd()}/qa/fixtures/adminRpcProdKeys.json`, "utf8")).rpcs;

/** Keys tonight's migrations add that production does not have yet. */
const NOT_YET_APPLIED = {
  admin_list_admins: ["$[].mfa_enrolled"],                  // 20261214200100_admin_ops_2
  admin_list_events: ["$.rows[].deleted_at"],              // 20261222100500_bin_admin_fixes (195 review #4)
  admin_search: ["$.events[].deleted_at"],                 // 20261222100500_bin_admin_fixes (195 review #4)
  admin_user_detail: ["$.support_bot", "$.support_bot.access", "$.support_bot.granted", "$.support_bot.granted_at"],   // 20261230100600_round3
};

const ARGS = {
  admin_user_detail: [{ p_id: IDS.U(1) }, { p_id: IDS.ADMIN_ID }],
  admin_event_detail: [{ p_id: IDS.E(1) }],
  admin_error_groups: [{ p_seen: false }, { p_seen: true }],
  admin_list_feedback: [{ p_seen: false }, { p_seen: true }],
  admin_ai_usage: [{ p_days: 14 }],
  admin_search: [{ p_q: "דנה" }],
};

function paths(v, p = "$", out = new Set()) {
  out.add(p);
  if (Array.isArray(v)) for (const x of v) paths(x, `${p}[]`, out);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) paths(x, `${p}.${k}`, out);
  return out;
}
const parentOf = (p) => p.replace(/(\.[^.[\]]+|\[\])$/, "");

describe("admin fixtures have the shape production sends", () => {
  it("covers the 15 read RPCs", () => expect(Object.keys(PROD).length).toBe(15));
  for (const [fn, prodPaths] of Object.entries(PROD)) {
    it(fn, () => {
      const P = new Set(prodPaths);
      const F = new Set();
      const state = makeAdminState();
      for (const a of ARGS[fn] ?? [{}]) {
        const r = answerRpc(fn, a, state);
        expect(r.status, `${fn} fixture answered ${r.status}`).toBe(200);
        for (const x of paths(r.body)) F.add(x);
      }
      expect([...P].filter((p) => !F.has(p)), "the server sends these; the fixture does not").toEqual([]);
      // A parent production sampled = some prod path sits under it.
      const sampled = (parent) => prodPaths.some((q) => q !== parent && parentOf(q) === parent);
      const invented = [...F].filter((p) => !P.has(p) && sampled(parentOf(p)) && !(NOT_YET_APPLIED[fn] ?? []).includes(p));
      expect(invented, "the fixture has these; the server never sends them").toEqual([]);
    });
  }
});

/* The health variants are judged against the browser's clock. Anchored to the
 * fixtures' fixed NOW, "ok" turned "stale" 26 h later and the dashboard flows
 * went red overnight with no code change (14.12). Whatever the date, each
 * variant must read as its name. */
describe("admin_health fixture variants do not age", () => {
  afterEach(() => vi.useRealTimers());
  for (const days of [0, 3, 40]) {
    it(`${days} days after the fixtures were written`, () => {
      vi.useFakeTimers({ now: Date.parse("2026-12-13T09:00:00Z") + days * 864e5 });
      for (const v of HEALTH_VARIANTS) {
        const h = answerRpc("admin_health", {}, makeAdminState({ health: v })).body;
        expect(purgeHealth(h, Date.now()).verdict, v).toBe(v);
      }
    });
  }
});
