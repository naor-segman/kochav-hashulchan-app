import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync } from "fs";
import { NAV_ITEMS, NAV_GROUPS, navCounter } from "../lib/adminNav.js";

// THE DEFECT: "יומן פעילות" sat in the admin nav as a live link for as long as
// the panel existed. Its screen queried `activity_logs` — a table with no
// migration anywhere in supabase/ and no code that writes a row to it — so the
// link always landed on a setup box telling the operator to run a migration
// nobody ever wrote.
//
// What this test pins is the CLASS: a live nav item is a promise that the
// screen behind it has data. Every live entry is resolved to its screen through
// AdminApp's own route table; every `.from("…")` in that screen must be a table
// some migration creates, and (since 176) every `admin_*` function it calls —
// through rpc(), useAdminQuery() or useAdminList() — must be one a migration
// defines. Planned screens are in the nav as unclickable rows with a badge.

const here = (p) => new URL(p, import.meta.url);
const SRC = (p) => readFileSync(here(p), "utf8");

const APP = SRC("../AdminApp.jsx");
const LAYOUT = SRC("../layout/AdminLayout.jsx");

/** component name → screen file, from AdminApp's own imports. */
const IMPORTS = new Map(
  [...APP.matchAll(/import\s+(Admin\w+Screen)\s+from\s+"\.\/screens\/([\w.]+)"/g)].map((m) => [m[1], m[2]]),
);

/** route segment → component name, from AdminApp's own <Route> tree. */
const ROUTES = new Map(
  [...APP.matchAll(/path="([\w:/]+)"\s+element=\{<(Admin\w+Screen)\b/g)].map((m) => [m[1], m[2]]),
);
/** route segment → redirect target (`<Moved to=…>`). */
const MOVED = new Map([...APP.matchAll(/path="([\w/]+)" element=\{<Moved to="([^"]+)" \/>\}/g)].map((m) => [m[1], m[2]]));

function walkSql(fn) {
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(full);
      else if (e.name.endsWith(".sql")) fn(readFileSync(full, "utf8"));
    }
  };
  walk(new URL("../../../supabase", import.meta.url).pathname);
}
function createdTables() {
  const found = new Set();
  walkSql((sql) => { for (const m of sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?(\w+)"?/gi)) found.add(m[1]); });
  return found;
}
function definedFunctions() {
  const found = new Set();
  walkSql((sql) => { for (const m of sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?"?(\w+)"?\s*\(/gi)) found.add(m[1]); });
  return found;
}
/** The file a screen import names — `./X.jsx` — plus the files it imports from ./ (one level). */
function screenSources(file) {
  const src = SRC(`./${file}`);
  const local = [...src.matchAll(/from\s+"\.\/([\w.]+\.jsx?)"/g)].map((m) => m[1]).filter((f) => existsSync(here(`./${f}`)));
  return [src, ...local.map((f) => SRC(`./${f}`))].join("\n");
}

describe("the admin nav's route table is intact", () => {
  it("parsed AdminApp — if this is empty every assertion below is vacuous", () => {
    expect(ROUTES.size).toBeGreaterThanOrEqual(15);
    expect(IMPORTS.size).toBeGreaterThanOrEqual(10);
    expect(NAV_ITEMS.length).toBe(18);   // + מדריך (night2 §2.8), + לידים (195, 17)
  });

  it("every nav item points at a route that exists", () => {
    for (const item of NAV_ITEMS) {
      const seg = item.path.replace(/^\/admin\//, "");
      expect(ROUTES.has(seg), `${item.path} has no <Route> in AdminApp`).toBe(true);
    }
  });

  it("follows the spec's groups and order (§3)", () => {
    expect(NAV_GROUPS.map((g) => g.label)).toEqual([null, "לקוחות", "כסף", "שליטה", "מה קורה במערכת", "עוד"]);
    expect(NAV_ITEMS.map((i) => i.key)).toEqual([
      "dashboard", "customers", "events", "leads", "purchases", "plans", "limits", "overrides", "notice",
      "health", "errors", "feedback", "ai", "audit", "admins", "templates", "settings", "guide",
    ]);
  });

  it("the legacy addresses redirect, keeping their query", () => {
    expect(Object.fromEntries(MOVED)).toEqual({ users: "/admin/customers", subscriptions: "/admin/purchases", activity: "/admin/audit" });
    expect(APP).toMatch(/<Navigate to=\{to \+ search\} replace \/>/);
  });

  it("the guard is mounted ONCE, around the layout — not per route", () => {
    expect(APP.match(/<AdminGuard\b/g)).toHaveLength(1);
    expect(APP).toMatch(/<Route element=\{<AdminGuard \/>\}>\s*<Route element=\{<AdminLayout \/>\}>/);
  });
});

describe("a live nav item has data behind it", () => {
  const TABLES = createdTables();
  const FUNCS = definedFunctions();

  it("read the migrations — an empty set would pass everything", () => {
    expect(TABLES.size).toBeGreaterThanOrEqual(10);
    expect(TABLES.has("events")).toBe(true);
    expect(FUNCS.has("admin_overview")).toBe(true);
  });

  it("every table a live screen queries is created in supabase/", () => {
    const missing = [];
    for (const item of NAV_ITEMS.filter((i) => i.live)) {
      const file = IMPORTS.get(ROUTES.get(item.path.replace(/^\/admin\//, "")));
      for (const m of screenSources(file).matchAll(/\.from\("(\w+)"\)/g)) {
        if (!TABLES.has(m[1])) missing.push(`${item.label} (${file}) → ${m[1]}`);
      }
    }
    expect(missing, "live nav item whose screen queries a table with no migration").toEqual([]);
  });

  it("every admin_* function any routed screen calls is defined in supabase/", () => {
    // All screens AdminApp routes to, not only the nav's: the customer screen
    // is reached from a row, and its controls write through admin_* calls.
    const missing = [];
    let seen = 0;
    for (const file of new Set(IMPORTS.values())) {
      for (const m of screenSources(file).matchAll(/(?:rpc|useAdminQuery|useAdminList)\(\s*"(admin_\w+)"/g)) {
        seen++;
        if (!FUNCS.has(m[1])) missing.push(`${file} → ${m[1]}`);
      }
    }
    expect(seen, "found too few admin_* calls — the regex went blind").toBeGreaterThanOrEqual(6);
    expect(missing).toEqual([]);
  });

  it("the layout's own poll is a defined function too", () => {
    const fn = LAYOUT.match(/useAdminQuery\(\s*"(admin_\w+)"/)?.[1];
    expect(fn).toBe("admin_overview");
    expect(FUNCS.has(fn)).toBe(true);
  });

  it("keeps יומן פעילות out of the nav until activity_logs exists", () => {
    // The dead screen's address now redirects to the audit log (spec §3); no
    // nav row may point at it, and the table it wanted still does not exist.
    expect(NAV_ITEMS.find((i) => i.path === "/admin/activity")).toBeUndefined();
    expect(TABLES.has("activity_logs"), "activity_logs now exists — revisit the redirect").toBe(false);
  });

  it("the old activity screen is deleted, and its address lands on the audit log", () => {
    // Deleted in track 4 (176): it read activity_logs, which no migration
    // creates. Its replacement is the audit log, which a migration does create.
    expect(existsSync(here("./AdminActivityScreen.jsx"))).toBe(false);
    expect(existsSync(here("../lib/activityConfig.js"))).toBe(false);
    expect(MOVED.get("activity")).toBe("/admin/audit");
    expect(TABLES.has("admin_audit_log")).toBe(true);
  });

  it("a planned item renders the badge it carries and is not a link", () => {
    expect(LAYOUT).toContain("{item.badge}");
    expect(LAYOUT).toMatch(/item\.live \?/);
    for (const item of NAV_ITEMS.filter((i) => !i.live)) expect(item.badge, item.key).toBeTruthy();
  });
});

describe("every admin access is audited — no direct table calls (spec night2 §2.7, D11)", () => {
  /** Every non-test .js/.jsx under src/admin, as [relative path, source]. */
  function adminSources() {
    const out = [];
    const root = new URL("../", import.meta.url).pathname;
    const walk = (dir) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const full = `${dir}/${e.name}`;
        if (e.isDirectory()) walk(full);
        else if (/\.(js|jsx)$/.test(e.name) && !/\.test\./.test(e.name)) out.push([full.slice(root.length), readFileSync(full, "utf8")]);
      }
    };
    walk(root.replace(/\/$/, ""));
    return out;
  }
  it("read the panel's code — an empty walk would pass everything", () => {
    const files = adminSources();
    expect(files.length).toBeGreaterThan(40);
    expect(files.some(([f]) => f.endsWith("AdminTemplatesScreen.jsx"))).toBe(true);
  });
  it("no admin file calls .from(\"<table>\") — except adminAccess.js's profiles.role fallback", () => {
    const hits = [];
    for (const [file, src] of adminSources()) {
      for (const m of src.matchAll(/(?<![\w.]Array)\.from\(\s*["'`](\w+)["'`]/g)) {
        if (/storage\s*$/.test(src.slice(Math.max(0, m.index - 12), m.index))) continue;
        hits.push(`${file} → ${m[1]}`);
      }
    }
    expect(hits).toEqual(["lib/adminAccess.js → profiles"]);
  });
  it("the templates screen in particular: its four table calls are RPCs now", () => {
    const src = SRC("./AdminTemplatesScreen.jsx");
    expect(src).not.toMatch(/\.from\(\s*["']templates["']/);
    for (const fn of ["admin_list_templates", "admin_save_template"]) expect(src).toContain(`rpc("${fn}"`);
  });
});

describe("navCounter", () => {
  const ov = { queue: { errors_unseen_groups: 3, feedback_unseen: 2 } };
  it("errors and feedback carry the overview's unseen counts; others none", () => {
    const by = Object.fromEntries(NAV_ITEMS.map((i) => [i.key, navCounter(i, ov)]));
    expect(by.errors).toBe(3);
    expect(by.feedback).toBe(2);
    expect(by.customers).toBe(0);
    expect(navCounter(NAV_ITEMS.find((i) => i.key === "errors"), null)).toBe(0);
  });
});
