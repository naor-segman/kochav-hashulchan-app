import { describe, it, expect } from "vitest";
import { mapLocalEventToCloudPayload, mapCloudEventToLocalEvent } from "./cloudSync.js";
import { normalizeEvent } from "./eventHelpers.js";

/* The round-trip test that actually bites.
 *
 * `cloudSync.test.js` asserts individual fields, and its `roundTrip()` helper
 * skips `normalizeEvent` on both ends and feeds the payload blob straight back
 * in. An audit ran 92 destructive mutations against the mappers and
 * `normalizeEvent`; **43 of them left the whole 334-test suite green** —
 * including the name column always `""`, the date always null, the type
 * hardcoded, and dropping constraints, vendors, messagesSent, messageTemplates,
 * coupleType, celebrantName, organizationName, contactName, ownerName,
 * albumToken, and the event site's gallery / coverPhoto / shuttles / story.
 *
 * Six of those are `payload->>` keys that public RPCs and RLS policies read, so
 * dropping one breaks the guest-facing pages served straight from Postgres —
 * with no test and no client error.
 *
 * This file closes that. It drives the REAL four stages:
 *
 *   local → normalizeEvent → toCloud → (JSONB) → fromCloud → normalizeEvent
 *
 * and asserts the whole object, so a field deleted from EITHER mapper or from
 * the normalizer fails here. Adding a new field to the app means adding it to
 * MAXIMAL below — which is the point.
 */

// Everything a screen can write, with values that are all distinguishable from
// their defaults (a field that defaults to "" would survive being dropped).
const MAXIMAL = {
  id: "e-local-1",
  name: "החתונה של דנה ויוסי",
  // NOT "חתונה": that is also normalizeEvent's fallback, so a hardcoded type
  // column would pass a fixture that happens to be a wedding (bug class 1).
  type: "בר מצווה",
  date: "2027-06-01",
  venue: "אולמי הגן",
  startTime: "19:00",
  receptionTime: "19:30",
  personalGreeting: "היי {שם}, איזה כיף שבאתם 💛",
  brideName: "דנה",
  groomName: "יוסי",
  coupleType: "bride-bride",
  parentsType: "mother-mother",
  sideLabels: { bride: "צד דנה", groom: "צד יוסי" },
  celebrantName: "עידו",
  organizationName: "חברת אלפא",
  contactName: "רותי",
  ownerName: "ישראל",
  noShowPct: 7,
  guests: [
    { id: "g1", name: "טל שוורץ", side: "bride", group: "משפחה", count: 3,
      phone: "0501234567", rsvp: "confirmed", meal: "vegan", notes: "ליד ההורים",
      arrived: true, arrivedSeats: [0, 2], giftAmount: 500, estGift: 750,
      companions: ["רון", "מיה"] },
    { id: "g2", name: "רון לוי", side: "groom", group: "חברים", count: 1,
      phone: "0521234567", rsvp: "pending", meal: "regular", notes: "",
      arrived: false, giftAmount: 0, companions: [] },
  ],
  tables: [
    { id: "t1", name: "שולחן 1", capacity: 10, type: "regular", shape: "round" },
    { id: "t2", name: "אביר", capacity: 12, type: "vip", shape: "rect" },
  ],
  seating: { g1: "t1", g2: "t2" },
  constraints: [{ id: "c1", type: "together", guestA: "g1", guestB: "g2" }],
  lockedGuests: ["g1"],
  lockedTables: ["t2"],
  dismissedDuplicates: ["g1|g2"],
  customGroups: ["שכנים", "צבא"],
  customTableTypes: ["ילדים"],
  // 160 — a pair and a near/far wish.
  groupPrefs: { fill: [["לימודים", "צבא"]], place: { "משפחה": { want: "far", kind: "stage" } } },
  tasks: [{ id: "k1", title: "לסגור אולם", status: "doing", priority: "high",
            due: "2027-05-01", note: "לבקש הנחה" }],
  // 195.6 — a renamed built-in, a deleted one and a topic of the host's own.
  taskTopics: { labels: { venue: "האולם שלנו" }, hidden: ["invites"], custom: [{ id: "t-1", label: "ירח דבש" }] },
  vendors: [{ id: "v1", name: "להקת הכוכבים", category: "music", status: "booked",
              payment: "partial", price: 6000, paid: 2000, phone: "0501112233",
              contact: "אבי", note: "כולל הגברה",
              // 169: attached files ride on the row as references.
              files: [{ id: "f1", path: "c-1/v1/1700000000000-abc.pdf", name: "חוזה.pdf", size: 120000,
                        type: "application/pdf", addedAt: "2026-12-12T10:00:00.000Z" }] }],
  costs: { catering: { planned: 90000, actual: 88000 } },
  messagesSent: { g1: { invite: 1700000000000 } },
  // Tombstones. Stamped relative to NOW because normalizeEvent ages them out
  // past TOMBSTONE_TTL_MS — a fixed 2023 constant here would be pruned by the
  // normalizer and the assertion would pass for the wrong reason, which is
  // precisely the failure mode this file exists to catch.
  deletedRows: { guests: { gDeleted: Date.now() - 1000 },
                 tables: { tDeleted: Date.now() - 2000 } },
  messageTemplates: { invite: "בואו לחגוג {{אירוע}}" },
  collabActive: false,
  hostessWriteActive: false,
  tokensRotatedAt: 1_700_000_500_000,
  // 195.7a — the server's restore stamp; the merge reads it on every device.
  restoredAt: 1_797_955_218_686,
  tokenRotations: { rsvp: 1_700_000_400_000, hostess: 1_700_000_450_000 },
  // RSVP responses already applied to the guest list. Lost on the way up, a
  // second device re-applies every old answer over the host's manual changes.
  rsvpApplied: ["resp-1", "resp-2"],
  giftBitPhone: "0501234567",
  giftPayboxLink: "https://payboxapp.page.link/abc",
  tokens: { rsvp: "TK-rsvp", album: "TK-album", invite: "TK-invite",
            gift: "TK-gift", hostess: "TK-hostess", collab: "TK-collab" },
  // 171 — every key away from DEFAULT_CARD_DESIGN.
  cardDesign: { template: "modern", font: "rubik", ink: "navy", topLine: "החתונה של דנה ויוסי",
                sizes: { card: { w: 85, h: 55 }, table: { w: 148, h: 105 } },
                logo: "data:image/png;base64,LOGO", logoMode: "bg", logoOpacity: 0.4 },
  eventSite: {
    // Every boolean here is the OPPOSITE of its default, or dropping it would
    // pass unnoticed.
    enabled: true, heroEn: "Dana & Yossi",
    coverPhoto: "data:image/png;base64,COVER", story: "אחרי שבע שנים",
    gallery: ["data:image/png;base64,G1", "data:image/png;base64,G2"],
    countdown: false, dressCode: "אלגנטי",
    address: "רחוב הגפן 3, רמת גן", parkingNote: "חניון בתשלום מאחורי האולם",
    rsvpMessage: "מחכים לכם!",
    sections: { countdown: false, gallery: false, schedule: false, location: false,
                shuttles: true, dressCode: true, gift: false, blessings: false, faq: false },
    schedule: [{ id: "s1", time: "19:00", title: "קבלת פנים", icon: "🥂" }],
    shuttles: [{ id: "sh1", from: "תל אביב", time: "18:00", contact: "רן",
                 phone: "0500000000", note: "ליד התחנה" }],
    wazeUrl: "https://waze.com/ul/abc",
    themeKey: "plum", fontKey: "display", customDomain: "dana-yossi.co.il",
    faq: [{ id: "f1", q: "חניה?", a: "יש" }],
    contactPhone: "0509998877",
    // Photo retention. `photosKeepUntil` is the host's answer to "your photos
    // are about to be deleted" — if it does not survive this round trip the
    // button confirms, the next load forgets, and the server deletes on
    // schedule anyway. `photosPurgedAt` is the only record that it happened,
    // so losing it turns an explained empty gallery into an unexplained one.
    photosKeepUntil: "2027-01-15",
    photosPurgedAt:  "2026-12-01",
  },
  announcements: {
    // Booleans inverted from defaultAnnouncement(), layouts not the default.
    invitation: { enabled: true, themeKey: "plum", fontKey: "display", layout: "bottom",
                  headline: "בואו לחגוג איתנו", subheadline: "בשעה טובה",
                  message: "נשמח לראותכם",
                  photo: "data:image/png;base64,PH",
                  // 151: the host's own finished invitation, shown instead.
                  mode: "ready",
                  ready: { kind: "pdf", src: "https://x.supabase.co/storage/v1/object/public/event-site/c/inv.pdf",
                           name: "הזמנה.pdf", width: null, height: null },
                  showCountdown: true, showRsvp: false, showSite: false, showLocation: false },
    saveTheDate: { enabled: true, themeKey: "sand", fontKey: "display", layout: "card",
                   headline: "תשמרו לנו את הערב", subheadline: "יוני 2027",
                   message: "הזמנה בהמשך",
                   photo: "data:image/png;base64,STD",
                   mode: "ready",
                   ready: { kind: "image", src: "data:image/webp;base64,UklG", name: "std.png", width: 1080, height: 1920 },
                   showCountdown: false, showRsvp: true, showSite: false, showLocation: true },
  },
  floorPlan: {
    image: "data:image/png;base64,PLAN",
    tablePositions: { t1: { x: 0.1, y: 0.2, size: 1.4 } },
    elements: [{ id: "el1", kind: "chuppah", x: 0.5, y: 0.5 }],
  },
  createdAt: 1700000000000,
  updatedAt: 1700000900000,
  version: 4,
  cloudId: null,
};

// What the pipeline is ALLOWED to change, each with the reason it is allowed.
const EXPECTED_DIFFS = {
  // The floor-plan image is deliberately withheld from the cloud (base64 is far
  // too large for a JSONB payload); it stays in localStorage.
  "floorPlan.image": null,
  // Assigned by the DB row, not by the client.
  cloudId: "cloud-uuid-1",
  // This client's knowledge of the row, set by the fromCloud mapper.
  syncedVersion: 4,
  // Whose row it is (events.user_id), set by the fromCloud mapper (195.7c).
  ownerId: "user-1",
};

function pipeline(local) {
  const n1  = normalizeEvent(local);
  const row = mapLocalEventToCloudPayload(n1, "user-1");
  // Simulate what Postgres stores and returns: the payload goes through JSONB,
  // the scalars come back as columns.
  const dbRow = {
    id: "cloud-uuid-1",
    user_id: row.user_id,
    name: row.name, type: row.type, date: row.date, venue: row.venue,
    guest_count: row.guest_count, table_count: row.table_count,
    seated_pct: row.seated_pct, version: row.version,
    rsvp_token: row.rsvp_token, invite_token: row.invite_token,
    gift_token: row.gift_token, hostess_token: row.hostess_token,
    collab_token: row.collab_token,
    created_at: new Date(n1.createdAt).toISOString(),
    updated_at: row.updated_at,
    payload: JSON.parse(JSON.stringify(row.payload)),
  };
  return { n1, row, dbRow, n2: normalizeEvent(mapCloudEventToLocalEvent(dbRow)) };
}

// Walk two objects and return every path whose value differs.
function diffPaths(a, b, path = "", out = []) {
  const ta = a === null ? "null" : Array.isArray(a) ? "array" : typeof a;
  const tb = b === null ? "null" : Array.isArray(b) ? "array" : typeof b;
  if (ta !== tb) { out.push(path); return out; }
  if (ta === "object") {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      diffPaths(a[k], b[k], path ? `${path}.${k}` : k, out);
    }
    return out;
  }
  if (ta === "array") {
    if (a.length !== b.length) { out.push(path); return out; }
    a.forEach((v, i) => diffPaths(v, b[i], `${path}.${i}`, out));
    return out;
  }
  if (a !== b) out.push(path);
  return out;
}

// Every path of `def` whose value in `max` is identical. Plain objects are
// walked key by key (eventSite, announcements.*, floorPlan, tokens …); an
// object whose default is EMPTY is a map keyed by ids (costs, messagesSent)
// and is compared whole, since it has no default keys to walk.
function defaultPaths(def, max, path = "", out = []) {
  const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  for (const k of Object.keys(def)) {
    const p = path ? `${path}.${k}` : k;
    if (plain(def[k]) && plain(max?.[k]) && Object.keys(def[k]).length) {
      defaultPaths(def[k], max[k], p, out);
    } else if (JSON.stringify(def[k]) === JSON.stringify(max?.[k])) {
      out.push(p);
    }
  }
  return out;
}

// Fields MAXIMAL may leave at their default, each with the reason. All of them
// are CLIENT-SIDE ONLY: they describe this browser's knowledge of the row, are
// deliberately in neither mapper, and so cannot be given a value here without
// the round-trip diff (correctly) reporting them as lost.
const ALLOWED_AT_DEFAULT = {
  cloudId:       "assigned by the DB row; see EXPECTED_DIFFS",
  syncedVersion: "set by the fromCloud mapper; see EXPECTED_DIFFS",
  syncBase:      "the merge ancestor, rebuilt locally after each sync (syncBase.js)",
  localEdits:    "counts this device's edits; no cloud row carries it",
  ownerId:       "the row's user_id, set by the fromCloud mapper (195.7c); see EXPECTED_DIFFS",
};

// Paths whose default is RANDOM (uid() ids, Date.now()) differ from MAXIMAL
// whatever MAXIMAL says, so defaultPaths() cannot see them. For those, require
// that MAXIMAL at least states the path.
function randomDefaultPaths() {
  const a = normalizeEvent({ id: "probe" });
  const b = normalizeEvent({ id: "probe", createdAt: 1, updatedAt: 1 });
  // Timestamps default to Date.now(): make them differ explicitly rather than
  // depend on the clock ticking between the two calls.
  const differ = [];
  (function walk(x, y, path) {
    for (const k of Object.keys(x)) {
      const p = path ? `${path}.${k}` : k;
      const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
      if (plain(x[k]) && plain(y[k]) && Object.keys(x[k]).length) walk(x[k], y[k], p);
      else if (JSON.stringify(x[k]) !== JSON.stringify(y[k])) differ.push(p);
    }
  })(a, b, "");
  return differ;
}

describe("full cloud round-trip", () => {
  it("changes nothing except the documented exceptions", () => {
    const { n1, n2 } = pipeline(MAXIMAL);
    const differing = diffPaths(n1, n2);
    expect(differing.sort()).toEqual(Object.keys(EXPECTED_DIFFS).sort());
    for (const [path, expected] of Object.entries(EXPECTED_DIFFS)) {
      const got = path.split(".").reduce((o, k) => o?.[k], n2);
      expect(got, path).toEqual(expected);
    }
  });

  it("carries every scalar COLUMN, not just the payload blob", () => {
    // The old round-trip helper fed the payload straight back in, so a dropped
    // column was invisible. These four are read by the admin panel and by the
    // public-token RPCs directly from the columns.
    const { row } = pipeline(MAXIMAL);
    expect(row.name).toBe("החתונה של דנה ויוסי");
    expect(row.type).toBe("בר מצווה");
    expect(row.date).toBe("2027-06-01");
    expect(row.venue).toBe("אולמי הגן");
    expect(row.collab_token).toBe("TK-collab");
    expect(row.rsvp_token).toBe("TK-rsvp");
    expect(row.guest_count).toBe(4);   // 3 + 1 seats, not 2 rows
    expect(row.table_count).toBe(2);
  });

  it("keeps the payload keys the database itself reads", () => {
    // Public RPCs and RLS policies select these out of the JSONB. Dropping one
    // breaks a guest-facing page with no client-side error at all.
    const { row } = pipeline(MAXIMAL);
    for (const k of ["localId", "coupleType", "parentsType", "celebrantName",
                     "organizationName", "contactName", "ownerName", "albumToken",
                     "receptionTime", "personalGreeting"]) {
      expect(row.payload[k], k).toBeTruthy();
    }
  });

  it("brings the actual VALUES back, not just a symmetric shape", () => {
    // The diff above compares n1 to n2, and both pass through normalizeEvent —
    // so a mutation INSIDE the normalizer hits both sides equally and the diff
    // stays empty. (Verified: dropping gallery / story / coverPhoto from
    // normalizeEventSite survived the diff test.) These assert the literals.
    const { n2 } = pipeline(MAXIMAL);
    expect(n2.eventSite.gallery).toEqual(MAXIMAL.eventSite.gallery);
    expect(n2.eventSite.story).toBe("אחרי שבע שנים");
    expect(n2.receptionTime).toBe("19:30");   // 137: the Hebrew date reads it
    expect(n2.personalGreeting).toBe("היי {שם}, איזה כיף שבאתם 💛");   // 138: the personal link reads it
    expect(n2.eventSite.coverPhoto).toBe("data:image/png;base64,COVER");
    expect(n2.eventSite.shuttles).toEqual(MAXIMAL.eventSite.shuttles);
    expect(n2.eventSite.schedule).toEqual(MAXIMAL.eventSite.schedule);
    expect(n2.eventSite.customDomain).toBe("dana-yossi.co.il");
    expect(n2.eventSite.photosKeepUntil).toBe("2027-01-15");
    expect(n2.eventSite.photosPurgedAt).toBe("2026-12-01");
    expect(n2.announcements.invitation.photo).toBe("data:image/png;base64,PH");
    expect(n2.constraints).toEqual(MAXIMAL.constraints);
    expect(n2.vendors).toEqual(MAXIMAL.vendors);
    expect(n2.vendors[0].files).toEqual(MAXIMAL.vendors[0].files);   // 169
    expect(n2.tasks).toEqual(MAXIMAL.tasks);
    expect(n2.taskTopics).toEqual(MAXIMAL.taskTopics);   // 195.6
    expect(n2.messagesSent).toEqual(MAXIMAL.messagesSent);
    // Dropped from the UP mapper, the other device never hears about the
    // delete and resurrects the row; dropped from the DOWN mapper, this device
    // forgets its own delete and does the same. Either way it is silent.
    expect(n2.deletedRows).toEqual(MAXIMAL.deletedRows);
    expect(n2.messageTemplates).toEqual(MAXIMAL.messageTemplates);
    expect(n2.costs).toEqual(MAXIMAL.costs);
    expect(n2.lockedGuests).toEqual(["g1"]);
    // 11.12 — "two different people", or the possible-duplicate comes back on
    // the other device (bug class 3).
    expect(n2.dismissedDuplicates).toEqual(["g1|g2"]);
    expect(n2.lockedTables).toEqual(["t2"]);
    expect(n2.customGroups).toEqual(["שכנים", "צבא"]);
    expect(n2.customTableTypes).toEqual(["ילדים"]);
    expect(n2.floorPlan.elements).toEqual(MAXIMAL.floorPlan.elements);
    expect(n2.floorPlan.tablePositions).toEqual(MAXIMAL.floorPlan.tablePositions);
    expect(n2.noShowPct).toBe(7);
    expect(n2.coupleType).toBe("bride-bride");
    // Losing this one does not throw — it silently reverts a family with two
    // mothers to "משפחת האם / משפחת האב" on the next device that syncs.
    expect(n2.parentsType).toBe("mother-mother");
    // The shared-table switch. It is read by a public RPC out of the payload,
    // so losing it silently re-opens a link the host closed.
    expect(n2.collabActive).toBe(false);
    // The entrance link's write switch, same story: enforced by
    // hostess_writes_active(e) out of the payload, so dropping it here re-opens
    // a door the host closed.
    expect(n2.hostessWriteActive).toBe(false);
    // Losing this makes a revoked public link come back: the merge uses it to
    // decide which side rotated deliberately.
    expect(n2.tokensRotatedAt).toBe(1_700_000_500_000);
    expect(n2.restoredAt).toBe(1_797_955_218_686);   // 195.7a: a restore wins on every device
    // Per-person arrival. `guests` passes through whole, which is exactly why
    // this needs pinning — nothing else would notice if it stopped.
    expect(n2.guests[0].arrivedSeats).toEqual([0, 2]);
    // estGift is one of the ten fields the guest form writes and it was missing
    // from this fixture. It survives today because guests pass through both
    // mappers whole — which is exactly why nothing would notice if that stopped.
    expect(n2.guests[0].estGift).toBe(750);
    expect(n2.sideLabels).toEqual(MAXIMAL.sideLabels);
  });

  it("MAXIMAL sets every field normalizeEvent knows about", () => {
    // The diff above can only catch a dropped field if MAXIMAL gives it a value
    // that differs from its default: a field left at default survives being
    // dropped, because normalizeEvent puts the default back on the far side.
    // Measured 1.10: rsvpApplied, tokenRotations, type and six eventSite keys
    // were all at default here, so none of them was actually covered.
    //
    // This fails when a NEW field is added to normalizeEvent and not to
    // MAXIMAL — which is the moment it would otherwise go untested.
    // Against BOTH the bare default and the default for MAXIMAL's own type:
    // headlines, themes and schedules are seeded per type, and a value equal to
    // that type's seed survives being dropped just as well.
    const max = normalizeEvent(MAXIMAL);
    const atDefault = new Set([
      ...defaultPaths(normalizeEvent({ id: "probe" }), max),
      ...defaultPaths(normalizeEvent({ id: "probe", type: MAXIMAL.type }), max)
        .filter(p => p !== "type"),
    ]);
    expect([...atDefault].sort()).toEqual(Object.keys(ALLOWED_AT_DEFAULT).sort());

    const random = randomDefaultPaths();
    // Sanity: the probe really found the random ones (timestamps, tokens, the
    // seeded FAQ's uid() ids).
    expect(random).toEqual(expect.arrayContaining(["createdAt", "tokens.rsvp", "eventSite.faq"]));
    const unstated = random.filter(p => p.split(".").reduce((o, k) => o?.[k], MAXIMAL) === undefined);
    expect(unstated).toEqual([]);
  });

  it("carries a NON-default event type", () => {
    // "חתונה" is also the fallback, so a hardcoded type column passes a fixture
    // that happens to be a wedding. Event types are the Hebrew strings in
    // constants.js EVENT_TYPES — CLAUDE.md bug class #1.
    // MAXIMAL itself is a bar mitzvah now; a second non-default type makes a
    // column hardcoded to MAXIMAL's value fail too.
    const { row, n2 } = pipeline({ ...MAXIMAL, type: "ברית" });
    expect(row.type).toBe("ברית");
    expect(n2.type).toBe("ברית");
  });

  it("survives a cloud row written before the album token existed", () => {
    // The album token has no column; a pre-album row carries neither the column
    // nor payload.albumToken, and reading it back must not mint a new one here.
    const { dbRow } = pipeline(MAXIMAL);
    delete dbRow.payload.albumToken;
    delete dbRow.payload.tokens;
    const back = mapCloudEventToLocalEvent(dbRow);
    expect(back.tokens.album).toBeNull();     // absent, not invented
    expect(back.tokens.rsvp).toBe("TK-rsvp"); // the columns still carry theirs
  });
});

// updatedAt is the comparator mergeCloudWithLocal uses to decide which copy of
// an event survives, so where it is READ from is not a detail. The payload
// carries the value the app itself stamped when the host last edited; the
// column is touched by anything server-side. Reading the column in preference
// makes an untouched cloud row look newer than local work that is genuinely
// ahead of it — and the merge then discards the local side.
describe("the timestamps the merge compares come from the payload, not the column", () => {
  const row = (payloadOver, colOver) => ({
    id: "cloud-1", user_id: "u1", name: "החתונה", type: "חתונה",
    version: 3,
    created_at: new Date(colOver?.created ?? 5_000).toISOString(),
    updated_at: new Date(colOver?.updated ?? 9_000).toISOString(),
    payload: { localId: "e1", guests: [], tables: [], seating: {}, constraints: [],
               createdAt: 1_000, updatedAt: 2_000, ...payloadOver },
  });

  it("prefers the payload's updatedAt over a server-touched column", () => {
    expect(mapCloudEventToLocalEvent(row()).updatedAt).toBe(2_000);
  });

  it("prefers the payload's createdAt too", () => {
    expect(mapCloudEventToLocalEvent(row()).createdAt).toBe(1_000);
  });

  // The column is the fallback, not the source — a row written before the app
  // started stamping the payload still has to produce a usable timestamp.
  it("falls back to the column when the payload has no stamp", () => {
    const legacy = mapCloudEventToLocalEvent(row({ updatedAt: undefined, createdAt: undefined }));
    expect(legacy.updatedAt).toBe(9_000);
    expect(legacy.createdAt).toBe(5_000);
  });
});
