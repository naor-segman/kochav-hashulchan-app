import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { ownedPaths, purgeHeartbeat } from "../functions/_shared/purgePaths.js";

/* The rule that decides what the nightly photo purge deletes — with the SERVICE
 * ROLE, which bypasses every RLS policy in the project.
 *
 * Kept OUTSIDE supabase/functions/, like netlify/tests/: a test file inside a
 * deployed function directory is the shape that once killed every Netlify build
 * for eleven days (an `import … from "vitest"` a Deno bundler cannot resolve).
 *
 * THE ATTACK this pins shut (28.9 security audit, B2): the URLs come from the
 * due event's payload, which its owner can write. Paste another customer's
 * public photo URLs into your own gallery, set your date in the past, and the
 * old code deleted THEIR files on the next run. */

const BUCKET = "event-site";
const MINE   = "11111111-1111-4111-8111-111111111111";
const THEIRS = "22222222-2222-4222-8222-222222222222";
const url = (path) => `https://proj.supabase.co/storage/v1/object/public/${BUCKET}/${path}`;

describe("ownedPaths — the purge deletes only this event's own files", () => {
  it("keeps a photo inside this event's folder", () => {
    expect(ownedPaths([url(`${MINE}/cover.jpg`)], MINE, BUCKET)).toEqual([`${MINE}/cover.jpg`]);
  });

  it("REFUSES another customer's photo pasted into this payload", () => {
    // The attack, exactly.
    expect(ownedPaths([url(`${THEIRS}/cover.jpg`)], MINE, BUCKET)).toEqual([]);
  });

  it("refuses a path that climbs out of the folder", () => {
    // A first-segment check means nothing if the rest can walk out of it.
    expect(ownedPaths([url(`${MINE}/../${THEIRS}/cover.jpg`)], MINE, BUCKET)).toEqual([]);
    expect(ownedPaths([url(`${MINE}/%2E%2E/${THEIRS}/x.jpg`)], MINE, BUCKET)).toEqual([]);
    expect(ownedPaths([url(`${MINE}//x.jpg`)], MINE, BUCKET)).toEqual([]);
  });

  it("refuses the bare folder itself", () => {
    expect(ownedPaths([url(`${MINE}`)], MINE, BUCKET)).toEqual([]);
  });

  it("ignores other buckets, data URLs, junk and a missing event id", () => {
    expect(ownedPaths([`https://x/storage/v1/object/public/event-album/${MINE}/a.jpg`], MINE, BUCKET)).toEqual([]);
    expect(ownedPaths(["data:image/png;base64,AAAA", "", null, 42], MINE, BUCKET)).toEqual([]);
    expect(ownedPaths([url(`${MINE}/a.jpg`)], "", BUCKET)).toEqual([]);
    expect(ownedPaths(null, MINE, BUCKET)).toEqual([]);
  });

  it("strips a query string and a fragment", () => {
    expect(ownedPaths([url(`${MINE}/a.jpg?t=1#x`)], MINE, BUCKET)).toEqual([`${MINE}/a.jpg`]);
  });

  it("keeps the good paths from a payload that mixes both", () => {
    const got = ownedPaths([url(`${MINE}/a.jpg`), url(`${THEIRS}/b.jpg`), url(`${MINE}/g/c.jpg`)], MINE, BUCKET);
    expect(got).toEqual([`${MINE}/a.jpg`, `${MINE}/g/c.jpg`]);
  });
});

describe("the purge function actually uses the fence", () => {
  // A correct helper that the function does not call protects nothing.
  const fn = readFileSync("supabase/functions/purge-event-photos/index.ts", "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

  it("imports ownedPaths and passes it the event id", () => {
    expect(fn).toMatch(/import \{ ownedPaths(, purgeHeartbeat)? \} from "\.\.\/_shared\/purgePaths\.js"/);
    expect(fn).toMatch(/ownedPaths\(row\.urls \?\? \[\], row\.event_id, BUCKET\)/);
  });

  it("has no second, unfenced path extractor left behind", () => {
    expect(fn).not.toMatch(/function storagePath/);
  });
});

describe("edge functions pin their remote imports (102, 28.9)", () => {
  // `esm.sh/stripe@14` resolves to whatever the newest 14.x is on the day of
  // the deploy — a payment path whose code can change without a commit.
  // Pinned to exactly what the ranges resolved to on 28.9 (14.25.0, 2.117.2).
  it("every esm.sh import names an exact version", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const root = "supabase/functions";
    const loose = [];
    // EVERY remote specifier, then its version checked — the first version of
    // this matched only specifiers that already carried an "@version", so
    // `https://esm.sh/stripe` with none at all passed (29.9 review). Every
    // .ts/.js file, _shared included.
    const files = readdirSync(root, { recursive: true }).filter(f => /\.(ts|js)$/.test(f));
    for (const f of files) {
      const file = `${root}/${f}`;
      try { if (!statSync(file).isFile()) continue; } catch { continue; }
      for (const m of readFileSync(file, "utf8").matchAll(/["'](https:\/\/esm\.sh\/[^"']+|npm:[^"']+|jsr:[^"']+)["']/g)) {
        const spec = m[1].replace(/^https:\/\/esm\.sh\/|^npm:|^jsr:/, "").split(/[?#]/)[0];
        const v = /^(?:@[^/@]+\/)?[^/@]+@([^/]+)/.exec(spec)?.[1];
        if (!v || !/^\d+\.\d+\.\d+$/.test(v)) loose.push(`${f}: ${m[1]}`);
      }
    }
    expect(files.length).toBeGreaterThan(0);
    expect(loose).toEqual([]);
  });
});

/* The heartbeat (176, spec night2 D14): what admin_health() reads to say "ran
 * last night and succeeded". Written only after the secret check, and a failed
 * write never changes the purge (try/catch in index.ts). */
describe("purgeHeartbeat", () => {
  const now = new Date("2026-12-15T01:00:05Z");
  it("a clean run is ok, with the counts", () => {
    expect(purgeHeartbeat({ scanned: 3, purged: 3, objectsRemoved: 12, failures: [] }, null, now)).toEqual({
      key: "photo_purge", ok: true, at: "2026-12-15T01:00:05.000Z",
      detail: { files_removed: 12, events: 3, scanned: 3, failures: 0 },
    });
  });
  it("one failed event makes the run not ok", () => {
    expect(purgeHeartbeat({ scanned: 2, purged: 1, objectsRemoved: 4, failures: [{ eventId: "e", reason: "remove_failed" }] }, null, now).ok).toBe(false);
  });
  it("a run that failed before it started is not ok and carries the reason, cut to 300", () => {
    const hb = purgeHeartbeat(null, "x".repeat(400), now);
    expect(hb.ok).toBe(false);
    expect(hb.detail.error).toHaveLength(300);
    expect(hb.detail.files_removed).toBe(0);
  });
  it("index.ts beats only after the secret check, inside a try/catch, on both exits", () => {
    const src = readFileSync(new URL("../functions/purge-event-photos/index.ts", import.meta.url), "utf8");
    const secretCheck = src.indexOf('return json({ error: "forbidden" }, 403);');
    const firstBeat = src.indexOf("await beat(");
    expect(secretCheck).toBeGreaterThan(0);
    expect(firstBeat).toBeGreaterThan(secretCheck);
    expect(src.match(/await beat\(/g)).toHaveLength(2);
    expect(src).toMatch(/const beat = async[\s\S]*?try \{[\s\S]*?system_heartbeat[\s\S]*?\} catch/);
  });
});
