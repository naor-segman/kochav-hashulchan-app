import { uid } from "./uid.js";
import { defaultEventSite } from "../data/eventSiteTemplates.js";
import { normalizeAnnouncements } from "../data/announcementTemplates.js";
// The canonical predicate, imported rather than re-typed: a second copy of a
// one-line rule is exactly the drift this codebase has already paid for.
import { isStoredPhoto } from "./sitePhotos.js";
import { normalizeCardDesign } from "../data/cardDesign.js";
import { vendorFileRefs } from "./vendorFileRefs.js";
import { normalizeGroupPrefs } from "./groupPrefs.js";
import { normalizeTaskTopics } from "./taskTopics.js";
import { normalizePersonalGreeting } from "./personalGreeting.js";
import { publishedString } from "./publishedPages.js";

// ── Event schema helpers ──────────────────────────────────────────────────────
//
// These functions are the single source of truth for the event data shape.
// All event creation, mutation, and loading must pass through here so that
// schema changes (new fields, renames) are applied consistently.
//
// TODO(cloud-sync): normalizeEvent is also the right place to apply
// server-side schema migrations when pulling remote events.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Every public-page token an event carries. One list, used by both
 * normalizeEvent and duplicateEvent — they drifted apart once (a duplicated
 * event came back without an `album` token, leaving its album link dead) and a
 * shared list is what stops that from happening again.
 */
export const TOKEN_KEYS = ["rsvp", "album", "invite", "gift", "hostess", "collab"];

/**
 * The id-keyed collections a row can be deleted from, and therefore the ones a
 * tombstone can name. `seating` is keyed by guest id but is a map, not rows —
 * it follows its guests and needs no tombstone of its own.
 */
export const TOMBSTONED_COLLECTIONS = ["guests", "tables", "constraints", "tasks", "vendors"];

/**
 * How long a tombstone is kept: 180 days.
 *
 * A tombstone only has to outlive the slowest device that still holds the
 * deleted row. Keeping them forever would grow the event payload without
 * bound — every guest ever removed from a 400-person wedding, on every sync,
 * for the life of the account. Half a year is far longer than the gap between
 * a phone and a laptop opening the same event, and an event is over within
 * weeks of its date.
 */
export const TOMBSTONE_TTL_MS = 180 * 24 * 60 * 60 * 1000;

/** How many applied RSVP response ids an event keeps — the newest, oldest dropped. */
export const RSVP_APPLIED_MAX = 2000;

/**
 * Coerce whatever came out of storage or the cloud into
 * `{ collection: { rowId: timestamp } }`, dropping anything expired or
 * malformed. Runs inside normalizeEvent, so it is the single gateway for this
 * field exactly like every other one.
 */
export function normalizeDeletedRows(raw, now = Date.now()) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const key of TOMBSTONED_COLLECTIONS) {
    const bucket = raw[key];
    if (!bucket || typeof bucket !== "object" || Array.isArray(bucket)) continue;
    const kept = {};
    for (const [rowId, at] of Object.entries(bucket)) {
      // A non-finite stamp cannot be aged out, so it would live forever.
      if (!rowId || !Number.isFinite(at)) continue;
      if (now - at > TOMBSTONE_TTL_MS) continue;
      kept[rowId] = at;
    }
    if (Object.keys(kept).length) out[key] = kept;
  }
  return out;
}

/**
 * Ensure an event has all required fields.
 * Safe to run on events loaded from localStorage that predate this schema.
 * Never overwrites existing valid values — only fills gaps.
 *
 * TODO(cloud-sync): extend to merge server-sent fields that don't exist locally.
 */
/* ── Rows and text as the screens assume them (third review 30.9, סב49) ──────
   Every screen reads a guest as an object and its name as a string. The data
   does not promise either: a hand-edited cloud row, corrupted storage or a
   future writer bug can put `null` in `guests` or a number in `name` — and one
   null guest row took down the dashboard AND every screen of the event, with
   the "back to home" button looping into the same crash; a number in
   `sideLabels.bride` threw inside normalizeEvent itself, which runs in the
   state initializer, so the whole site showed the error page. Nothing in the
   app writes these shapes today; this is where they stop, once, instead of at
   forty reading sites. */
const str  = (v) => (typeof v === "string" ? v : v == null ? "" : String(v));
const rows = (arr) => (Array.isArray(arr)
  ? arr.filter(x => x && typeof x === "object" && !Array.isArray(x)) : []);
const intIn = (v, lo, hi, dflt) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
/* A vendor's attached files (169) are references only — path, name, size,
   type, addedAt. A malformed entry is dropped; a row with nothing to drop is
   returned AS IS, so the fingerprint the merge took of it still matches. */
function normVendor(v) {
  if (!("files" in v)) return v;
  const files = vendorFileRefs(v.files);
  return Array.isArray(v.files) && files.length === v.files.length ? v : { ...v, files };
}
const TEXT_GUEST_FIELDS = ["name", "phone", "group", "notes", "side"];
function normGuest(g) {
  const out = { ...g };
  for (const k of TEXT_GUEST_FIELDS) if (k in g && typeof g[k] !== "string") out[k] = str(g[k]);
  // The name ALWAYS, present or not (audit 3.10, L5). `{ name: undefined }`
  // survives JSON as a row with no name key at all, `"name" in g` was false,
  // and the guest list's search (`g.name.includes(…)`) threw on it.
  if (typeof out.name !== "string") out.name = str(g.name);
  // 1..50, the width every other writer uses (guest form, shared table CHECK).
  // "3" was concatenated into "032" seats; "abc" became NaN on every counter.
  if ("count" in g) out.count = intIn(g.count, 1, 50, 1);
  if ("companions" in g) out.companions = Array.isArray(g.companions) ? g.companions.map(str) : [];
  return out;
}
function normTable(t) {
  const out = { ...t };
  if ("name" in t && typeof t.name !== "string") out.name = str(t.name);
  // A table with NO capacity too (FZ6): every writer in the app sets one, but a
  // row without it rendered "undefined" in the table list and summed to NaN
  // seats. 0 — the same value a malformed capacity already gets — rather than
  // a guessed size: a table that holds nobody until the host says otherwise
  // cannot overbook a real table of six.
  out.capacity = intIn(t.capacity, 0, 500, 0);
  return out;
}

/* A seat may only point at a table that exists (FZ6). The merge already
 * prunes such seats (pruneArrangement), but one that reached storage any other
 * way — a hand-edited row, an older build — was counted as seated by
 * seatingTotals and shown at no table, so the guest was in nobody's
 * "unassigned" list either.
 * Seats of a guest id not in `guests` are left alone: no counter reads them
 * (they count per guest), and the merge relies on them — a cloud row's seat
 * for a guest only the other device lists is how that guest keeps its seat
 * (useEvents.mutants.test.js, found by fuzz). */
/* Two tables sharing an id (audit 3.10, L2). Nothing in the app writes one —
 * every table gets uid() — but a hand-edited or imported row can, and every
 * by-id reader then breaks a different way: React keys collide, both cards
 * claim the same guests, and the seating engine threw. The first keeps its id,
 * so every seat, lock and sketch position that names it still lands there;
 * each later one gets "<id>-2", "<id>-3"… — DETERMINISTIC, so two devices and
 * the cloud copy, each normalising on its own, agree on the new ids instead of
 * minting different ones and merging both in. */
function uniqueTableIds(tables) {
  const all = new Set(tables.map(t => t.id));
  if (all.size === tables.length) return tables;
  const used = new Set();
  return tables.map(t => {
    if (t.id == null || !used.has(t.id)) { used.add(t.id); return t; }
    let n = 2, id;
    do { id = `${t.id}-${n++}`; } while (used.has(id) || all.has(id));
    used.add(id);
    return { ...t, id };
  });
}

/** { [tableId]: {…} } — a plain object of objects, or {}. See floorPlan in
 *  normalizeEvent. The x/y values themselves are left to the readers, which
 *  already check them (hallLayout's and HallBuilder's Number.isFinite). */
function tablePositionsOf(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const entries = Object.entries(v);
  const kept = entries.filter(([, p]) => p && typeof p === "object" && !Array.isArray(p));
  return kept.length === entries.length ? v : Object.fromEntries(kept);
}

function liveSeating(seating, tables) {
  if (!seating || typeof seating !== "object" || Array.isArray(seating)) return {};
  const t = new Set(tables.map(x => x.id));
  const entries = Object.entries(seating);
  const kept = entries.filter(([, tid]) => t.has(tid));
  return kept.length === entries.length ? seating : Object.fromEntries(kept);
}
/** A venue map's width ÷ height, or null. 0.1–10 covers any real plan; a
 *  value outside it is a broken write, not a very long hall. */
export function aspectOf(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0.1 && v <= 10 ? Math.round(v * 1000) / 1000 : null;
}
const finiteOr = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : d);

export function normalizeEvent(ev) {
  if (!ev || typeof ev !== "object" || Array.isArray(ev)) return null;
  const now = Date.now();
  const tables = uniqueTableIds(rows(ev.tables).map(normTable));
  const guests = rows(ev.guests).map(normGuest);
  return {
    // Core identity — generate a fresh uid if the stored id is missing/undefined
    id:          ev.id ?? uid(),
    // Display fields — default to empty strings
    name:        str(ev.name),
    type:        ev.type        ?? "חתונה",
    date:        str(ev.date),
    venue:       str(ev.venue),
    // "שעת קבלת פנים", "HH:MM" Israel time, or "" (137, owner 6.10): after
    // sunset the event's Hebrew date is the next day's. Anything else is "".
    receptionTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(str(ev.receptionTime)) ? str(ev.receptionTime) : "",
    // The line a personal link greets the guest with (138, owner 13.12) —
    // null until the host writes their own (src/utils/personalGreeting.js).
    personalGreeting: normalizePersonalGreeting(ev.personalGreeting),
    brideName:        str(ev.brideName),
    groomName:        str(ev.groomName),
    // Couple composition for weddings/engagements/henna — drives the default
    // side-role wording so same-sex couples get correct labels.
    // "bride-groom" (default) | "groom-groom" | "bride-bride".
    coupleType:       ev.coupleType       ?? "bride-groom",
    parentsType:      ev.parentsType      ?? "mother-father",
    // Custom side labels — optional per-event override of the two side names,
    // available for EVERY event type. Both must be non-empty to take effect;
    // otherwise getSideLabels() falls back to the type-based defaults.
    sideLabels: (ev.sideLabels && typeof ev.sideLabels === "object")
      ? { bride: str(ev.sideLabels.bride).trim(), groom: str(ev.sideLabels.groom).trim() }
      : null,
    // Personal fields — populated depending on event type (bar/bat mitzvah, business, etc.)
    celebrantName:    str(ev.celebrantName),
    organizationName: str(ev.organizationName),
    contactName:      str(ev.contactName),
    ownerName:        str(ev.ownerName),
    // Custom groups created by the user for this event.
    // Standard groups come from constants.js GROUP_OPTIONS; this holds only user-created ones.
    customGroups: Array.isArray(ev.customGroups) ? ev.customGroups : [],
    // Custom table types created by the user (strings, e.g. "שולחן ילדים").
    // Standard types live in constants.js TABLE_TYPES; this holds only extras.
    customTableTypes: Array.isArray(ev.customTableTypes) ? ev.customTableTypes : [],
    // 160 — which groups may fill each other's empty seats, and a group's
    // near/far wish about a fixture in the hall (utils/groupPrefs.js).
    groupPrefs: normalizeGroupPrefs(ev.groupPrefs),
    // 195.6 — the tasks board's topics as the host changed them: renamed and
    // deleted built-ins, and their own (utils/taskTopics.js).
    taskTopics: normalizeTaskTopics(ev.taskTopics),
    // Collections — default to empty arrays/objects
    tables,
    guests,
    seating:     liveSeating(ev.seating, tables),
    // Rows, not just an array: one `null` in it took the seating AND the
    // constraints screens down ("אירעה שגיאה בלתי צפויה") — the engine was
    // guarded against it, eight readers in the analysis and the constraints
    // screen were not (second review, סב16).
    constraints: Array.isArray(ev.constraints)
      ? ev.constraints.filter(c => c && typeof c === "object")
      : [],
    // Metadata — fall back gracefully for events that predate these fields
    createdAt:   finiteOr(ev.createdAt, now),
    // updatedAt defaults to the RESOLVED createdAt (not raw ev.createdAt) so an
    // event missing both timestamps doesn't get updatedAt=0 (epoch 1970).
    updatedAt:   finiteOr(ev.updatedAt, finiteOr(ev.createdAt, now)),
    // version 1 = "exists but was never edited under the new schema"
    version:     finiteOr(ev.version, 1),
    // cloudId — UUID of the Supabase events row; null = never pushed to cloud.
    // Set by cloudSync.createCloudEvent() after first successful upload.
    // Preserved here so it survives localStorage ↔ normalizeEvent round-trips.
    cloudId:     ev.cloudId                    ?? null,
    // The cloud `version` this client last read or wrote — the base for the
    // optimistic-concurrency predicate in updateCloudEvent. Client-side only:
    // deliberately NOT a column and NOT inside `payload`, because it describes
    // this browser's knowledge of the row, not the row itself. null = never
    // synced, in which case the update falls back to the old unconditional
    // write rather than blocking a legacy event from syncing at all.
    syncedVersion: Number.isFinite(ev.syncedVersion) ? ev.syncedVersion : null,
    // 195.7c — the account that owns the cloud row (events.user_id), from the
    // last read. Client-side only, like syncedVersion. Another account's id
    // here means the event is SHARED with this one (a second manager).
    ownerId: typeof ev.ownerId === "string" && ev.ownerId ? ev.ownerId : null,
    localEdits: Number.isFinite(ev.localEdits) ? ev.localEdits : 0,
    // Fingerprints of the scalar fields as the cloud held them at
    // `syncedVersion` — the common ancestor for the merge (סב55, syncBase.js).
    // Client-side only, like syncedVersion.
    syncBase: (ev.syncBase && typeof ev.syncBase === "object" && !Array.isArray(ev.syncBase))
      ? {
          // A base from before 31.12 does not say what is published. While
          // nothing is waiting to be sent, this copy IS the cloud's — so it is
          // filled here, before the first tap on "publish" needs it (107).
          ...(Number.isFinite(ev.syncedVersion) && ev.version === ev.syncedVersion ? { pub: publishedString(ev) } : {}),
          ...Object.fromEntries(Object.entries(ev.syncBase).filter(([k, v]) => typeof v === "string"
            || (["guests", "tables", "tasks", "vendors"].includes(k) && v && typeof v === "object" && !Array.isArray(v)))),
        }
      : null,
    // Locking — guests/tables excluded from smart-assistant suggestions.
    // Must be preserved here so locks survive page reload (localStorage round-trip).
    lockedGuests: Array.isArray(ev.lockedGuests) ? ev.lockedGuests : [],
    lockedTables: Array.isArray(ev.lockedTables) ? ev.lockedTables : [],
    // Pairs the host said are two different people (guestDuplicates.js) —
    // "idA|idB", so the possible-duplicates list does not raise them again.
    dismissedDuplicates: Array.isArray(ev.dismissedDuplicates) ? ev.dismissedDuplicates.filter(k => typeof k === "string") : [],
    // Planning checklist. Kept on the event (not a separate store) so it
    // duplicates, syncs and exports with everything else.
    tasks:        rows(ev.tasks),
    // Vendor tracking sits beside the budget, not inside it: the budget says
    // how much, this says who and whether they are actually booked.
    vendors:      rows(ev.vendors).map(normVendor),
    // Per-stage record of who was already messaged, and any template the
    // host edited. Both survive an automated-sending switch untouched.
    messagesSent:     (ev.messagesSent && typeof ev.messagesSent === "object") ? ev.messagesSent : {},
    messageTemplates: (ev.messageTemplates && typeof ev.messageTemplates === "object") ? ev.messageTemplates : {},
    // RSVP response ids already applied to the guest list (ת3, 28.9). Lived in
    // one browser's localStorage, so a second device re-applied every old
    // answer over the host's manual changes. Synced with the event now; the
    // newest 2,000 are kept.
    rsvpApplied: Array.isArray(ev.rsvpApplied)
      ? ev.rsvpApplied.filter(x => typeof x === "string" && x).slice(-RSVP_APPLIED_MAX) : [],
    // Which rows this account has DELETED, as `{ collection: { rowId: when } }`.
    //
    // The merge unions id-keyed collections in both directions, which is what
    // stops a laptop edit wiping 37 guests added on a phone. The cost was that
    // it cannot tell "the other device added this" from "I deleted this", so a
    // deleted guest or table came back on the next pull — measured, in both
    // directions. A tombstone is the missing half of that sentence, and it
    // makes the union strictly better rather than trading one loss for another.
    deletedRows: normalizeDeletedRows(ev.deletedRows),
    // Save-the-Date + designed invitation. Both ride on the invite token,
    // so adding them needed no migration and no new public RPC.
    announcements: normalizeAnnouncements(ev.announcements, ev.type),
    // Floor plan — optional venue sketch uploaded by the user.
    // image: base64 data URL (JPEG, compressed client-side).
    // tablePositions: { [tableId]: { x, y } } — fractional positions (0-1) on the image.
    // elements: [{ id, kind, x, y, size }] — venue fixtures (chuppah, stage, bar…)
    //   that sit on the sketch but never hold guests, so they are not tables.
    //   Each part is checked for its SHAPE (audit 3.10, L4): a string or array
    //   in tablePositions passed straight through, and the merge's
    //   `tid in known` threw a TypeError on it when a cloud row carried one —
    //   at load, taking the whole account's hydration down. Positions must be
    //   an object of objects, fixtures objects, the image a string.
    floorPlan: (ev.floorPlan && typeof ev.floorPlan === "object" && !Array.isArray(ev.floorPlan))
      ? {
          image:          typeof ev.floorPlan.image === "string" && ev.floorPlan.image ? ev.floorPlan.image : null,
          tablePositions: tablePositionsOf(ev.floorPlan.tablePositions),
          elements:       rows(ev.floorPlan.elements),
          // Width ÷ height of the venue map (158) — what the hall is drawn in.
          // Without it a square room drawn into a wide box spreads every row
          // apart. Set on upload and by detection; null on plans from before.
          aspect:         aspectOf(ev.floorPlan.aspect),
        }
      : null,
    // Public-URL tokens — stable random UUIDs generated once, never changed.
    // Each token grants access to one public page. Built from TOKEN_KEYS so a
    // new page's token cannot be added here and forgotten in duplicateEvent.
    // When a token was last DELIBERATELY replaced. Without this, rotation is
    // not safe: the hydration merge lets the cloud's token win per key, so a
    // host who kills a leaked link and reloads before the debounced push lands
    // gets the dead link back — and a second device with an older copy pushes
    // it back too. Whichever side rotated more recently wins the whole set.
    tokensRotatedAt: Number.isFinite(ev.tokensRotatedAt) ? ev.tokensRotatedAt : null,
    // 195.7a — when the cloud copy was last put back to an earlier version
    // (restore_event_version stamps it, server-side ms). A device whose copy
    // carries an older stamp takes the restored copy whole instead of merging
    // it (mergeCloudWithLocal), so its next save cannot undo the restore.
    restoredAt: Number.isFinite(ev.restoredAt) ? ev.restoredAt : null,
    // …and per LINK since 29.9: one shared timestamp let a later rotation of
    // the door link, on a device holding an older copy, bring back a family-
    // table link revoked elsewhere (review 29.9). See mergeTokens.
    tokenRotations: normalizeRotations(ev.tokenRotations),
    tokens: Object.fromEntries(
      TOKEN_KEYS.map(k => [k, (ev.tokens && typeof ev.tokens === "object" && ev.tokens[k]) || uid()])
    ),
    // Event cost planning — stored per event, updated via CostScreen.
    costs: (ev.costs && typeof ev.costs === "object") ? ev.costs : {},
    // Digital gift transfer details — shown to guests on the public gift page.
    // bit has no permanent payment links for individuals, so we store the
    // recipient's phone number; PayBox supports shareable group links.
    // The shared guest table's on/off switch. Same link always — the host
    // decides when it answers. Absent means ON, so nothing changes for an event
    // that is already being filled in; only an explicit false closes it, and
    // the token RPCs enforce the same rule server-side.
    collabActive: ev.collabActive === false ? false : true,
    // The entrance link's write switch, same rule and same reason: the greeter
    // marks arrivals through it, the host closes it after the event without
    // invalidating the URL, and absent means open so an existing event is not
    // silently shut. `hostess_writes_active(e)` enforces the identical default
    // in SQL, so a token holder cannot get past a closed switch with curl.
    hostessWriteActive: ev.hostessWriteActive === false ? false : true,
    giftBitPhone:   ev.giftBitPhone   ?? "",
    giftPayboxLink: ev.giftPayboxLink ?? "",
    // Event site — the auto-built guest-facing site (hero, schedule, location,
    // gift, blessings, FAQ). Defaults are seeded per event type; host edits.
    eventSite: normalizeEventSite(ev.eventSite, ev.type),
    // No-show factor (%) for the meal-count forecast. Israeli weddings run
    // ~8–15% no-shows; couples get burned ordering meals for 100% of confirmers.
    noShowPct: Number.isFinite(ev.noShowPct) ? ev.noShowPct : 10,
    // 171 — how the printed cards look and their sizes (data/cardDesign.js).
    cardDesign: normalizeCardDesign(ev.cardDesign),
  };
}

/**
 * Ensure an eventSite object has all required fields, seeding per-type defaults
 * for a fresh event. Preserves existing host-entered content.
 */
export function normalizeEventSite(site, type) {
  const def = defaultEventSite(type);
  if (!site || typeof site !== "object") return def;
  return {
    enabled:      typeof site.enabled === "boolean" ? site.enabled : def.enabled,
    themeKey:     site.themeKey     ?? def.themeKey,
    // Host-owned domain for the public event site. The app stores and uses it;
    // pointing the DNS is the host's step, which the editor spells out.
    customDomain: str(site.customDomain).trim(),
    fontKey:      site.fontKey      ?? def.fontKey ?? "serif",
    heroEn:       site.heroEn       ?? def.heroEn,
    coverPhoto:   site.coverPhoto   ?? null,
    story:        site.story        ?? "",
    gallery:      Array.isArray(site.gallery) ? site.gallery.filter(x => typeof x === "string") : def.gallery,
    countdown:    typeof site.countdown === "boolean" ? site.countdown : def.countdown,
    dressCode:    site.dressCode    ?? "",
    schedule:     Array.isArray(site.schedule) ? rows(site.schedule) : def.schedule,
    address:      site.address      ?? "",
    wazeUrl:      site.wazeUrl      ?? "",
    parkingNote:  site.parkingNote  ?? "",
    shuttles:     Array.isArray(site.shuttles) ? rows(site.shuttles) : def.shuttles,
    faq:          Array.isArray(site.faq) ? rows(site.faq) : def.faq,
    contactPhone: site.contactPhone ?? "",
    rsvpMessage:  site.rsvpMessage  ?? "",
    sections: (site.sections && typeof site.sections === "object")
      ? { ...def.sections, ...site.sections }
      : def.sections,
    // Photo retention. This whitelist is the single migration gateway for every
    // localStorage round-trip AND every cloud pull, so a field missing here is
    // dropped on both — the host clicks "keep my photos", the toast confirms,
    // the next render has forgotten, and the server deletes on schedule. Same
    // silent-data-loss shape as the cloudSync mappers, which have lost a field
    // three times.
    //
    // Both are "YYYY-MM-DD" or null: photosKeepUntil is the host's
    // postponement, photosPurgedAt is the server's record of what it did.
    photosKeepUntil: site.photosKeepUntil ?? null,
    photosPurgedAt:  site.photosPurgedAt  ?? null,
  };
}

/**
 * Return a new copy of the event with updatedAt and version bumped.
 * Called by patchEventById on every mutation — callers never need to touch
 * these fields directly.
 *
 * TODO(cloud-sync): version is a monotonic counter per-device.
 * For multi-device conflict resolution, pair it with a server-assigned
 * lamport clock or vector clock instead.
 */
export function updateEventTimestamp(ev) {
  return Object.assign({}, ev, {
    updatedAt: Date.now(),
    version:   (ev.version ?? 1) + 1,
    // Counts THIS device's edits and nothing else: no merge sets it back, no
    // cloud row carries it. `version` and `updatedAt` both get rewritten by a
    // merge, so "the same version and timestamp as the copy sent" did not mean
    // "nothing edited since" — an edit was marked synced unsent (fifth review
    // 30.9). afterPush compares this.
    localEdits: (Number.isFinite(ev.localEdits) ? ev.localEdits : 0) + 1,
  });
}

/* Photos do NOT come along on a duplicate, and this is data safety, not tidiness.
 *
 * THE FAILURE: `duplicateEvent` deep-copied `eventSite` and `announcements`
 * including their photo URLs, and set `cloudId: null`. But a stored photo's path
 * is `${cloudId}/…` (see sitePhotos.js), so BOTH events then named the SAME
 * objects in the bucket — and every route that deletes reaches them:
 *
 *   • The RLS delete policy only requires the folder to be an event the caller
 *     owns, and the host owns the original. So replacing the cover photo on the
 *     copy silently broke the ORIGINAL's live guest site, and vice versa.
 *   • `photo_purge_due` collects URLs out of the payload and the purge function
 *     removes exactly those paths. Whichever of the two events came due first
 *     destroyed the other's photos, and the survivor's payload kept pointing at
 *     deleted objects with `photosPurgedAt` still null — so the app had no idea
 *     and rendered broken images at somebody's wedding.
 *
 * "Duplicate last year's event" is the workflow this whole function is written
 * around, so this was reachable by the ordinary path.
 *
 * Only STORED photos are dropped. A legacy `data:` URI carries its own bytes,
 * belongs to no folder, and copying it harms nothing.
 */
function stripSharedPhotos(node, kind) {
  if (!node) return node;
  if (kind === "eventSite") {
    if (isStoredPhoto(node.coverPhoto)) node.coverPhoto = null;
    if (Array.isArray(node.gallery)) node.gallery = node.gallery.filter(u => !isStoredPhoto(u));
    // A postponement the copy never earned, and a purge that never happened to
    // it. Both are the SERVER's bookkeeping about the original's objects.
    node.photosKeepUntil = null;
    node.photosPurgedAt  = null;
  } else {
    for (const k of Object.keys(node)) {
      if (node[k] && isStoredPhoto(node[k].photo)) node[k].photo = null;
      // 151 — the uploaded ready-made invitation is the original's object too.
      // The copy goes back to the designed page; its design came along.
      if (node[k] && isStoredPhoto(node[k].ready?.src)) { node[k].ready = null; node[k].mode = "design"; }
    }
  }
  return node;
}

/* 171 — the cards' logo lives in the same folder as the site's photos, so a
   copy must not keep pointing at the original's object (same reasoning as
   above). The rest of the design comes along: it is the point of copying. */
function copyCardDesign(d) {
  if (!d) return d;
  const out = JSON.parse(JSON.stringify(d));
  if (isStoredPhoto(out.logo)) out.logo = null;
  return out;
}

/**
 * Create a full copy of an event with new IDs for all entities.
 * Used by the "duplicate event" feature. The copy starts as a fresh
 * independent event (version 1, new createdAt).
 */
export function duplicateEvent(ev) {
  const tableIdMap = {};
  const tables = ev.tables.map(t => {
    const newId = uid();
    tableIdMap[t.id] = newId;
    return Object.assign({}, t, { id: newId });
  });

  const guestIdMap = {};
  const guests = ev.guests.map(g => {
    const newId = uid();
    guestIdMap[g.id] = newId;
    // Day-of state belongs to the event that actually happened. Copying it
    // meant duplicating last year's gala produced a copy where everyone was
    // already checked in and the gift total was already banked.
    // `arrivedSeats` is the per-person form of `arrived` and has to be stripped
    // with it. Stripping only the boolean left the copy with
    // `arrivedSeats: [0,1]` — nobody reads as arrived in the summary while the
    // entrance screen shows two of them already inside.
    // The personal link (138) too: it is that guest's address for THIS event.
    // The copy's guests have new ids and the copy has its own links; a copied
    // token would show "לא פתח" for a link that was never sent from it.
    const { arrived, arrivedSeats, arrivedAt, arrivedBy, giftAmount, invitedCount, linkToken, linkSentAt, linkReplacedAt, linkTokenAliases, formerIds, ...rest } = g;   // eslint-disable-line no-unused-vars
    // The answer to the invitation belongs to that event too (audit 192 SS-03,
    // CD-04). The copy came back with 57 rows already "declined" — left out
    // of auto-seating and of every seat count without the host knowing — and
    // 112 "confirmed" for an event nobody had been invited to yet. Every row
    // starts unanswered. An answer that brought MORE people than were invited
    // kept the invited size in `invitedCount` (RSVPResponsesScreen): the copy
    // goes back to the invitation, not to the answer.
    const answered = Number.isFinite(invitedCount) && invitedCount > 0
      ? { rsvp: "pending", count: invitedCount }
      : { rsvp: "pending" };
    // `companions` is the one field on a guest row that is an ARRAY, and the
    // rest-spread copies the reference. The comment further down lists six
    // nested collections deep-copied "so editing the duplicate never mutates
    // the original" and this was not among them — measured: pushing a name onto
    // the copy's array changed the original's. Nothing writes in place today
    // (every writer builds a new array), so this is a trap rather than a live
    // bug, and it is the one field here the host typed by hand and nothing can
    // reconstruct.
    return Object.assign({}, rest, answered, {
      id: newId,
      companions: Array.isArray(g.companions) ? [...g.companions] : g.companions,
    });
  });

  const constraints = ev.constraints.map(c => Object.assign({}, c, {
    id:     uid(),
    guestA: guestIdMap[c.guestA] || c.guestA,
    guestB: guestIdMap[c.guestB] || c.guestB,
  }));

  // Remap floor plan table positions to the new table IDs.
  const floorPlan = ev.floorPlan ? {
    image: ev.floorPlan.image,
    tablePositions: Object.fromEntries(
      Object.entries(ev.floorPlan.tablePositions ?? {})
        .filter(([oldId]) => tableIdMap[oldId])
        .map(([oldId, pos]) => [tableIdMap[oldId], pos])
    ),
    // Venue fixtures carry no table references, but each still needs a fresh id
    // so the copy never shares element identity with the original.
    elements: (ev.floorPlan.elements ?? []).map(el => ({ ...el, id: uid() })),
    aspect: ev.floorPlan.aspect ?? null,
  } : null;

  const now = Date.now();
  return Object.assign({}, ev, {
    id:          uid(),
    name:        "עותק של " + (ev.name || ""),
    tables,
    guests,
    constraints,
    seating:     {},
    floorPlan,
    // Locks reference IDs that don't exist in the duplicate — clear them.
    lockedGuests: [],
    dismissedDuplicates: [],
    lockedTables: [],
    costs:       {},
    // Tasks carry over — a second event usually needs the same checklist — but
    // reset to "todo" with fresh ids so the copy starts from a clean board.
    tasks: (ev.tasks ?? []).map(t => ({ ...t, id: uid(), status: "todo", doneAt: null })),
    // messagesSent is keyed by GUEST id, and the copy has new guest ids — a
    // carried-over map would match nobody and never be pruned. Start clean.
    messagesSent: {},
    // Response ids of the ORIGINAL event's RSVP link; the copy has its own.
    rsvpApplied: [],
    // Vendors carry over — the same DJ and the same photographer are usually
    // the point of duplicating an event — but their BOOKING state does not.
    // Copying them verbatim gave the new event a DJ already "booked" and
    // ₪9,000 already "paid", which is the same class of lie as copying
    // `arrived`: state that belongs to the event that actually happened.
    // They also shared the original's array AND object identity, so this was
    // the one place the comment below was untrue.
    // The agreed PRICE is kept — it is the reference the host duplicated the
    // event for. What is dropped is what was actually settled with them.
    vendors: (ev.vendors ?? []).map(v => ({
      ...v,
      id:      uid(),
      status:  "lead",     // VENDOR_STATUSES[0] — "בבירור"
      paid:    "",
      payment: "none",     // PAYMENT_STATUSES[0] — "לא שולם"
      // The files are the ORIGINAL event's, in its own folder (169): a copy
      // that pointed at them would lose them when that event is deleted, and
      // deleting one "in the copy" would delete it from the original.
      files:   [],
    })),
    // Deep-copy the remaining nested collections so editing the duplicate never
    // mutates the original (Object.assign only shallow-copies these).
    announcements:    stripSharedPhotos(ev.announcements ? JSON.parse(JSON.stringify(ev.announcements)) : (ev.announcements ?? null), "announcements"),
    messageTemplates: ev.messageTemplates ? JSON.parse(JSON.stringify(ev.messageTemplates)) : (ev.messageTemplates ?? null),
    customGroups:     Array.isArray(ev.customGroups) ? [...ev.customGroups] : [],
    customTableTypes: Array.isArray(ev.customTableTypes) ? [...ev.customTableTypes] : [],
    groupPrefs:       normalizeGroupPrefs(ev.groupPrefs),
    // The tasks carry over with their topics, so the topics must too — a
    // fresh copy, never the original's object.
    taskTopics:       normalizeTaskTopics(ev.taskTopics),
    sideLabels:       ev.sideLabels ? { ...ev.sideLabels } : (ev.sideLabels ?? null),
    cardDesign:       copyCardDesign(ev.cardDesign),
    eventSite:        stripSharedPhotos(ev.eventSite ? JSON.parse(JSON.stringify(ev.eventSite)) : (ev.eventSite ?? null), "eventSite"),
    // Each duplicated event gets its own fresh public-URL tokens so that
    // the copy's public links don't collide with the original. Every key in
    // TOKEN_KEYS must be minted here: a missing one is only re-filled if the
    // caller happens to pass the copy back through normalizeEvent, and a caller
    // that doesn't would ship an event with a dead public link.
    tokens:      Object.fromEntries(TOKEN_KEYS.map(k => [k, uid()])),
    // Fresh tokens were never rotated; the original's rotation times say
    // nothing about them.
    tokensRotatedAt: null,
    tokenRotations:  {},
    // A copy has no history of its own (195.7a).
    restoredAt:      null,
    cloudId:     null,
    // A copy is this account's own event, even of one shared with it (195.7c).
    ownerId:     null,
    // A copy has never been pushed, so it has no server version to compare
    // against. Carrying the original's meant the copy's FIRST push would send
    // `.eq("version", <the original's base>)` — which matches nothing, raises
    // CloudConflictError, and sends a brand-new event straight into the
    // conflict-recovery path on its very first save. Survives today only
    // because addEvent's create overwrites it; that is luck, not design.
    syncedVersion: null,
    syncBase: null,
    // Tombstones are this account's record of rows it DELETED, keyed by the
    // ids of those rows. Every id in the copy is freshly minted, so they can
    // never match anything here — dead weight until the day one id is
    // deliberately preserved, at which point they become a silent delete of a
    // row the host has just copied.
    deletedRows: {},
    createdAt:   now,
    updatedAt:   now,
    version:     1,
  });
}

// Default side-role wording for couples, by composition. Used when the host
// hasn't typed the partners' names. Same-sex couples get distinct "א׳/ב׳"
// suffixes so the two sides stay tellable apart without names.
const COUPLE_ROLE_WORDS = {
  "bride-groom": { bride: "צד כלה",    groom: "צד חתן"    },
  "groom-groom": { bride: "צד חתן א׳", groom: "צד חתן ב׳" },
  "bride-bride": { bride: "צד כלה א׳", groom: "צד כלה ב׳" },
};

// Couple-type options offered in the setup screen for wedding-like events.
export const COUPLE_TYPES = [
  { value: "bride-groom", label: "כלה וחתן",  brideLabel: "שם הכלה",  groomLabel: "שם החתן"  },
  { value: "groom-groom", label: "חתן וחתן",  brideLabel: "שם החתן",  groomLabel: "שם החתן השני" },
  { value: "bride-bride", label: "כלה וכלה",  brideLabel: "שם הכלה",  groomLabel: "שם הכלה השנייה" },
];

// The same problem one life-stage later. A bar mitzvah, a bat mitzvah and a
// brit all split the room into two extended families, and the wording for that
// split was hard-coded to "משפחת האם" / "משפחת האב" — which tells a family with
// two mothers, on the first screen they see, that the product did not expect
// them. The custom side-name fields could rename it, but only after the wrong
// words had already been shown, and only if the host went looking for an
// optional field. Weddings solved this with COUPLE_TYPES; this is that answer
// applied where it was missing.
const PARENT_ROLE_WORDS = {
  "mother-father": { bride: "משפחת האם",    groom: "משפחת האב"    },
  "mother-mother": { bride: "משפחת אמא א׳", groom: "משפחת אמא ב׳" },
  "father-father": { bride: "משפחת אבא א׳", groom: "משפחת אבא ב׳" },
  // A single parent has no second family to balance against, so the two sides
  // stop being two households and become the split that actually exists.
  "single":        { bride: "משפחה",        groom: "חברים"        },
};

export const PARENT_TYPES = [
  { value: "mother-father", label: "אמא ואבא"   },
  { value: "mother-mother", label: "שתי אמהות"  },
  { value: "father-father", label: "שני אבות"   },
  { value: "single",        label: "הורה יחיד"  },
];

// The event types whose two sides are the celebrant's parents.
export const PARENT_EVENT_TYPES = ["בר מצווה", "בת מצווה", "ברית", "בריתה"];

/**
 * Returns both side labels for a given event, keyed by "bride" and "groom"
 * (the internal storage values, preserved for backward compatibility).
 * Priority: custom per-event override → couple-type/name-aware wedding labels
 * → event-type defaults. Labels adapt so the UI feels personal and event-aware.
 */
export function getSideLabels(ev) {
  // A custom name wins for any event type — each side on its own (audit
  // SS-06, 11.12): a host who named only one side used to see that name
  // stored and then ignored everywhere, because both had to be filled.
  const custom = ev?.sideLabels;
  const base = defaultSideLabels(ev);
  return {
    bride: (custom && custom.bride) || base.bride,
    groom: (custom && custom.groom) || base.groom,
  };
}

function defaultSideLabels(ev) {
  const type = ev?.type || "חתונה";
  if (type === "חתונה" || type === "אירוס" || type === "חינה") {
    const roles = COUPLE_ROLE_WORDS[ev?.coupleType] || COUPLE_ROLE_WORDS["bride-groom"];
    return {
      bride: ev?.brideName ? "צד " + ev.brideName : roles.bride,
      groom: ev?.groomName ? "צד " + ev.groomName : roles.groom,
    };
  }
  if (PARENT_EVENT_TYPES.includes(type)) {
    return PARENT_ROLE_WORDS[ev?.parentsType] || PARENT_ROLE_WORDS["mother-father"];
  }
  if (type === "אירוע עסקי") {
    return { bride: "הנהלה", groom: "עובדים" };
  }
  if (type === "יום הולדת") {
    return { bride: "משפחה", groom: "חברים" };
  }
  if (type === "אירוע משפחתי") {
    return { bride: "צד האם", groom: "צד האב" };
  }
  return { bride: "צד א׳", groom: "צד ב׳" };
}

/**
 * Returns the display label for a single side ("bride" or "groom").
 * Falls back safely for unknown side values.
 */
export function getSideLabel(ev, side) {
  const labels = getSideLabels(ev);
  return labels[side] ?? (side === "bride" ? "צד א׳" : "צד ב׳");
}

/**
 * Expand a guest "group" row into one display name per physical seat.
 * A guest represents a party: `count` seats, an optional `companions` list of
 * the other people's names. Named companions render as "רונית (טל)" so it's
 * clear they belong to טל's table; any remaining unnamed seats render as
 * "טל +1", "טל +2" — a chair bound to טל that must not move alone.
 *
 * @returns {string[]} one label per seat, length === guest seat count.
 */
/**
 * Seat + record totals for the seating screens.
 *
 * Declined guests are excluded from BOTH the numerator and the denominator.
 * Counting them on only one side is what produced "19 / 17 מקומות שובצו": a
 * guest who declined but was still sitting at a table inflated the assigned
 * seats while the total only summed active guests.
 *
 * @param {Array}  guests  event guest rows
 * @param {Object} seating { [guestId]: tableId }
 * @returns {{assignedRecords:number,totalRecords:number,assignedSeats:number,totalSeats:number}}
 */
export function seatingTotals(guests, seating) {
  const list   = Array.isArray(guests) ? guests : [];
  const map    = seating || {};
  const active = list.filter(g => g && g.rsvp !== "declined");
  const seats  = g => Math.max(1, g.count || 1);
  const placed = active.filter(g => map[g.id]);
  return {
    assignedRecords: placed.length,
    totalRecords:    active.length,
    assignedSeats:   placed.reduce((s, g) => s + seats(g), 0),
    totalSeats:      active.reduce((s, g) => s + seats(g), 0),
  };
}

export function guestSeatNames(g) {
  if (!g) return [];
  const base  = (g.name || "").trim() || "אורח";
  const count = Math.max(1, g.count || 1);
  const comps = (Array.isArray(g.companions) ? g.companions : [])
    .map(c => (c || "").trim()).filter(Boolean);
  const names = [base];
  comps.forEach(c => { if (names.length < count) names.push(`${c} (${base})`); });
  let extra = 1;
  while (names.length < count) names.push(`${base} +${extra++}`);
  return names.slice(0, count);
}

/**
 * The companions of a row, by their own names — nothing else.
 *
 * guestSeatNames() suffixes every companion with the row's name ("רונית (טל
 * שוורץ)") and pads the unnamed seats with "טל שוורץ +1". That is right on a
 * PRINTED place card, which is read alone on a plate with no context. Inside a
 * table card the row already says "טל שוורץ" one line above, so the suffix is
 * the same name twice and the padding is the row's own name a third time —
 * which is exactly what the host asked about.
 *
 * So: only companions who HAVE a name, clamped to the seats the row actually
 * has (`count - 1`), exactly the way the shared table clamps them. An empty
 * array means there is nothing worth showing — the row's "· N מקומות" already
 * says how many chairs there are.
 *
 * @returns {string[]} 0..count-1 companion names, in the order they were entered.
 */
export function guestCompanionNames(g) {
  if (!g) return [];
  const count = Math.max(1, g.count || 1);
  return (Array.isArray(g.companions) ? g.companions : [])
    .map(c => (c || "").toString().trim())
    .filter(Boolean)
    .slice(0, count - 1);
}
//
// EventSetupScreen uses these to show the right personal fields for each
// event type without embedding business logic in the component.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Returns the personal-fields config for a given event type.
 * kind: "wedding" | "bar" | "bat" | "business" | "owner"
 */
// `divider` is a section heading a host reads while filling the form, not a
// database field name. Five of the seven branches said "פרטים אישיים", which
// tells a bat mitzvah mother nothing she did not already know. Each one now
// names who the section is actually about, in the same voice as the opening
// screen's EVENT_TYPE_HEADINGS.
export function getEventPersonalConfig(type) {
  if (type === "חתונה" || type === "אירוס" || type === "חינה") {
    return { kind: "wedding", divider: "שמות בעלי השמחה" };
  }
  if (type === "בר מצווה") {
    return { kind: "bar", divider: "מי חוגג בר מצווה", label: "שם הבר מצווה", placeholder: "לדוגמה: עידו" };
  }
  if (type === "בת מצווה") {
    return { kind: "bat", divider: "מי חוגגת בת מצווה", label: "שם הבת מצווה", placeholder: "לדוגמה: תמר" };
  }
  // "owner" is the single-name shape EventSetupScreen already renders, so a
  // brit needs no screen change — only the right word for the one name there
  // is. The parents are the two SIDES, not the celebrant.
  //
  // And the word cannot be the baby's name. A brit is planned in the days after
  // a birth and the name is not announced until the ceremony itself — asking
  // "איך קוראים לתינוק?" on the first screen is a question the host is not
  // allowed to answer yet. The family name is known, always, and doubles as the
  // event name. A host who does know the given name can still type it here.
  if (type === "ברית" || type === "בריתה") {
    return { kind: "owner", divider: "המשפחה שחוגגת", label: "שם המשפחה",
             placeholder: "לדוגמה: משפחת כהן" };
  }
  if (type === "אירוע עסקי") {
    return { kind: "business", divider: "הארגון שמארח" };
  }
  if (type === "יום הולדת") {
    return { kind: "owner", divider: "למי חוגגים", label: "שם המחוגג/ת", placeholder: "לדוגמה: דניאל" };
  }
  if (type === "אירוע משפחתי") {
    // The heading asks "איזו משפחה חוגגת?" and the divider says "המשפחה
    // שמתכנסת", so the field asks for the family (audit 192 SS-10). It asked
    // for "שם הגיבור/ה של האירוע" over a family-name example.
    return { kind: "owner", divider: "המשפחה שמתכנסת", label: "שם המשפחה", placeholder: "לדוגמה: משפחת כהן" };
  }
  return { kind: "owner", divider: "לכבוד מי האירוע", label: "שם הגיבור/ה", placeholder: "שם הגיבור/ה של האירוע" };
}

/**
 * Returns a helpful placeholder for the event name input, based on event type.
 * Guides users toward descriptive names like "בר המצווה של עידו".
 */
export function getEventNamePlaceholder(type) {
  const map = {
    "חתונה":          "לדוגמה: חתונת טל ונועה",
    "אירוס":          "לדוגמה: אירוסי ליה ואלון",
    "חינה":           "לדוגמה: חינה של נועה",
    "בר מצווה":       "לדוגמה: בר המצווה של עידו",
    "בת מצווה":       "לדוגמה: בת המצווה של תמר",
    "ברית":           "לדוגמה: הברית של איתי",
    "בריתה":          "לדוגמה: הבריתה של אלה",
    // No year: "2025" read as last year's example by December 2026 (CD-08).
    "אירוע עסקי":    "לדוגמה: כנס הלקוחות השנתי",
    "אירוע משפחתי":  "לדוגמה: חגיגת יובל למשפחת כהן",
    "יום הולדת":     "לדוגמה: יום הולדת 40 לדניאל",
  };
  return map[type] || "לדוגמה: מסיבת סיום השנה";
}

/**
 * Replace one public-page token, killing every link already shared for it.
 *
 * This is the only way to revoke a public link. The shared-table link in
 * particular is a FULL grant — whoever holds it can read every phone number,
 * edit, delete and export — so "I sent it to the wrong WhatsApp group" had no
 * remedy at all before this existed.
 *
 * `tokensRotatedAt` is stamped so the hydration merge knows this side is the
 * deliberate one. Returns a NEW event object; the caller decides how to store
 * it.
 *
 * @param {object} ev   the event
 * @param {string} key  one of TOKEN_KEYS
 * @param {number} now  timestamp, injected so the caller owns the clock
 */
export function rotateEventToken(ev, key, now = Date.now()) {
  if (!ev || !TOKEN_KEYS.includes(key)) return ev;
  return {
    ...ev,
    tokens: { ...(ev.tokens ?? {}), [key]: uid() },
    tokensRotatedAt: now,
    tokenRotations: { ...normalizeRotations(ev.tokenRotations), [key]: now },
  };
}

/** `{ [tokenKey]: ms }`, known keys and finite times only; `{}` otherwise. */
export function normalizeRotations(r) {
  if (!r || typeof r !== "object") return {};
  return Object.fromEntries(Object.entries(r)
    .filter(([k, v]) => TOKEN_KEYS.includes(k) && Number.isFinite(v)));
}
