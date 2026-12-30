import { supabase, isSupabaseConfigured } from "../lib/supabase.js";
import { purgeEventFiles } from "./eventFiles.js";

// ── Sync status constants ─────────────────────────────────────────────────────
//
// Attached to local event objects (transiently — not persisted to localStorage)
// to communicate sync state to the UI.
// ─────────────────────────────────────────────────────────────────────────────

export const SYNC_STATUS = {
  LOCAL_ONLY: "local_only", // never pushed to cloud
  SYNCING:    "syncing",    // network request in flight
  SYNCED:     "synced",     // cloud row matches local state
  ERROR:      "error",      // last sync attempt failed
};

// ── Payload mappers ───────────────────────────────────────────────────────────

/**
 * Map a local event object to a Supabase INSERT/UPDATE payload.
 * Scalar columns are extracted for efficient admin queries; the full event
 * JSON goes into `payload` so nothing is lost.
 *
 * @param {object} localEvent  — event from localStorage (normalizeEvent shape)
 * @param {string} userId      — Supabase auth user UUID
 * @returns {object}           — row object suitable for supabase.from("events").insert/update
 */
export function mapLocalEventToCloudPayload(localEvent, userId) {
  const guestMap  = new Map((localEvent.guests ?? []).map(g => [g.id, g]));
  const seated    = Object.keys(localEvent.seating ?? {}).reduce((s, id) => s + ((guestMap.get(id)?.count) || 1), 0);
  const total     = (localEvent.guests ?? []).reduce((s, g) => s + (g.count || 1), 0);
  const seatedPct = total > 0 ? parseFloat(((seated / total) * 100).toFixed(2)) : 0;

  return {
    user_id:     userId,
    name:        localEvent.name        ?? "",
    type:        localEvent.type        ?? "חתונה",
    date:        localEvent.date        || null,
    venue:       localEvent.venue       || null,
    guest_count: total,
    table_count: (localEvent.tables ?? []).length,
    seated_pct:  seatedPct,
    version:     localEvent.version     ?? 1,
    rsvp_token:    localEvent.tokens?.rsvp    ?? null,
    invite_token:  localEvent.tokens?.invite  ?? null,
    gift_token:    localEvent.tokens?.gift    ?? null,
    hostess_token: localEvent.tokens?.hostess ?? null,
    collab_token:  localEvent.tokens?.collab  ?? null,
    updated_at:  new Date(localEvent.updatedAt ?? Date.now()).toISOString(),
    payload: {
      localId:          localEvent.id,
      tables:           localEvent.tables           ?? [],
      guests:           localEvent.guests           ?? [],
      seating:          localEvent.seating          ?? {},
      constraints:      localEvent.constraints      ?? [],
      brideName:        localEvent.brideName        ?? "",
      groomName:        localEvent.groomName        ?? "",
      coupleType:       localEvent.coupleType       ?? "bride-groom",
      parentsType:      localEvent.parentsType      ?? "mother-father",
      sideLabels:       localEvent.sideLabels       ?? null,
      celebrantName:    localEvent.celebrantName    ?? "",
      organizationName: localEvent.organizationName ?? "",
      contactName:      localEvent.contactName      ?? "",
      ownerName:        localEvent.ownerName        ?? "",
      // Read by public_event_by_token for the guest pages' Hebrew date (137).
      receptionTime:    localEvent.receptionTime    ?? "",
      // 138 — the personal link's greeting; read by personal_guest_by_token.
      // In BOTH mappers (bug class 3).
      personalGreeting: typeof localEvent.personalGreeting === "string" ? localEvent.personalGreeting : null,
      customGroups:     Array.isArray(localEvent.customGroups) ? localEvent.customGroups : [],
      customTableTypes: Array.isArray(localEvent.customTableTypes) ? localEvent.customTableTypes : [],
      // 160 — group pairs and near/far wishes. In BOTH mappers (bug class 3).
      groupPrefs:       localEvent.groupPrefs ?? null,
      // 195.6 — the tasks board's topics. In BOTH mappers (bug class 3).
      taskTopics:       localEvent.taskTopics ?? null,
      createdAt:        localEvent.createdAt        ?? Date.now(),
      updatedAt:        localEvent.updatedAt        ?? Date.now(),
      version:          localEvent.version          ?? 1,
      lockedGuests:     Array.isArray(localEvent.lockedGuests) ? localEvent.lockedGuests : [],
      dismissedDuplicates: Array.isArray(localEvent.dismissedDuplicates) ? localEvent.dismissedDuplicates : [],
      lockedTables:     Array.isArray(localEvent.lockedTables) ? localEvent.lockedTables : [],
      tokens: localEvent.tokens ?? null,
      tokensRotatedAt: Number.isFinite(localEvent.tokensRotatedAt) ? localEvent.tokensRotatedAt : null,
      tokenRotations: localEvent.tokenRotations ?? {},
      // 195.7a — stamped by the server's restore; in BOTH mappers (bug class 3).
      restoredAt: Number.isFinite(localEvent.restoredAt) ? localEvent.restoredAt : null,
      costs:  localEvent.costs  ?? {},
      collabActive:       localEvent.collabActive === false ? false : true,
      hostessWriteActive: localEvent.hostessWriteActive === false ? false : true,
      giftBitPhone:   localEvent.giftBitPhone   ?? "",
      giftPayboxLink: localEvent.giftPayboxLink ?? "",
      eventSite:      localEvent.eventSite      ?? null,
      // 171 — the printed cards' design and sizes; the logo is a URL in it.
      cardDesign:     localEvent.cardDesign     ?? null,
      noShowPct:      localEvent.noShowPct      ?? 10,
      // Floor plan: sync positions only — the image (base64) is too large for
      // Postgres JSONB and stays in localStorage on each device. If the user
      // opens the event on a new device they will need to re-upload the image,
      // but the table positions will already be in place.
      floorPlanPositions: localEvent.floorPlan?.tablePositions ?? null,
      floorPlanElements:  localEvent.floorPlan?.elements ?? null,
      floorPlanAspect:    localEvent.floorPlan?.aspect ?? null,
      tasks:              Array.isArray(localEvent.tasks) ? localEvent.tasks : [],
      announcements:      localEvent.announcements ?? null,
      vendors:            Array.isArray(localEvent.vendors) ? localEvent.vendors : [],
      // Surfaced as a top-level payload key because the album's insert policy
      // checks payload->>'albumToken' to authorise anonymous uploads.
      albumToken:         localEvent.tokens?.album ?? null,
      messagesSent:       localEvent.messagesSent ?? {},
      messageTemplates:   localEvent.messageTemplates ?? {},
      rsvpApplied:        Array.isArray(localEvent.rsvpApplied) ? localEvent.rsvpApplied : [],
      // Tombstones ride in the payload, and they MUST be in both mappers.
      // A field written locally and missing from either direction here is
      // silent data loss — it has happened three times in this file. For this
      // field specifically, dropping it on the way up means the other device
      // never learns about the delete and resurrects the row; dropping it on
      // the way down means this device forgets its own delete and does the
      // same. Covered by cloudRoundTrip.test.js.
      deletedRows:        localEvent.deletedRows ?? {},
    },
  };
}

/**
 * Map a Supabase events row back to a local event object.
 * The local `id` comes from `payload.localId` so the app's routing is stable.
 *
 * @param {object} cloudRow — row from the Supabase events table
 * @returns {object}        — event in normalizeEvent shape, with cloudId set
 */
export function mapCloudEventToLocalEvent(cloudRow) {
  const p = cloudRow.payload ?? {};
  return {
    id:               p.localId      ?? cloudRow.id,
    name:             cloudRow.name  ?? "",
    type:             cloudRow.type  ?? "חתונה",
    date:             cloudRow.date  ?? "",
    venue:            cloudRow.venue ?? "",
    brideName:        p.brideName        ?? "",
    groomName:        p.groomName        ?? "",
    coupleType:       p.coupleType       ?? "bride-groom",
    parentsType:      p.parentsType      ?? "mother-father",
    sideLabels:       p.sideLabels       ?? null,
    celebrantName:    p.celebrantName    ?? "",
    organizationName: p.organizationName ?? "",
    contactName:      p.contactName      ?? "",
    ownerName:        p.ownerName        ?? "",
    receptionTime:    p.receptionTime    ?? "",
    personalGreeting: typeof p.personalGreeting === "string" ? p.personalGreeting : null,
    customGroups:     Array.isArray(p.customGroups) ? p.customGroups : [],
    customTableTypes: Array.isArray(p.customTableTypes) ? p.customTableTypes : [],
    groupPrefs:       p.groupPrefs ?? null,
    taskTopics:       p.taskTopics ?? null,
    tables:           Array.isArray(p.tables)        ? p.tables       : [],
    guests:           Array.isArray(p.guests)        ? p.guests       : [],
    seating:          (p.seating && typeof p.seating === "object") ? p.seating : {},
    constraints:      Array.isArray(p.constraints)   ? p.constraints  : [],
    createdAt:        p.createdAt ?? new Date(cloudRow.created_at).getTime(),
    updatedAt:        p.updatedAt ?? new Date(cloudRow.updated_at).getTime(),
    version:          cloudRow.version ?? p.version ?? 1,
    // The version this client last SAW in the cloud. Client-side bookkeeping —
    // deliberately not a column and not in `payload`; it is the base for the
    // optimistic-concurrency predicate in updateCloudEvent.
    syncedVersion:    cloudRow.version ?? p.version ?? 1,
    cloudId:          cloudRow.id,
    // 195.7c — whose event this is (events.user_id). Client-side bookkeeping,
    // like syncedVersion: a column, not part of `payload`. Differs from the
    // signed-in account on an event SHARED with it (a second manager): the
    // save then names the owner, and "delete" means "leave".
    ownerId:          cloudRow.user_id ?? null,
    lockedGuests:     Array.isArray(p.lockedGuests) ? p.lockedGuests : [],
    dismissedDuplicates: Array.isArray(p.dismissedDuplicates) ? p.dismissedDuplicates : [],
    lockedTables:     Array.isArray(p.lockedTables) ? p.lockedTables : [],
    tasks:            Array.isArray(p.tasks) ? p.tasks : [],
    announcements:    p.announcements ?? null,
    vendors:          Array.isArray(p.vendors) ? p.vendors : [],
    messagesSent:     p.messagesSent ?? {},
    messageTemplates: p.messageTemplates ?? {},
    rsvpApplied:      Array.isArray(p.rsvpApplied) ? p.rsvpApplied : [],
    deletedRows:      p.deletedRows ?? {},
    // Prefer the scalar token column, but fall back per-token to the payload's
    // tokens object. A column that is NULL (e.g. added by a later migration)
    // must not clobber an already-shared token still held in payload.tokens —
    // otherwise normalizeEvent regenerates it and the distributed link breaks.
    tokensRotatedAt: Number.isFinite(p.tokensRotatedAt) ? p.tokensRotatedAt : null,
    tokenRotations:  p.tokenRotations ?? {},
    restoredAt:      Number.isFinite(p.restoredAt) ? p.restoredAt : null,
    tokens: (cloudRow.rsvp_token || p.tokens) ? {
      rsvp:    cloudRow.rsvp_token    ?? p.tokens?.rsvp    ?? null,
      invite:  cloudRow.invite_token  ?? p.tokens?.invite  ?? null,
      gift:    cloudRow.gift_token    ?? p.tokens?.gift    ?? null,
      hostess: cloudRow.hostess_token ?? p.tokens?.hostess ?? null,
      collab:  cloudRow.collab_token  ?? p.tokens?.collab  ?? null,
      // The album token has no dedicated column — it lives in the payload. Read
      // it back or normalizeEvent mints a fresh one on every cloud pull, which
      // would silently break an album link already printed on an invitation.
      album:   p.tokens?.album ?? p.albumToken ?? null,
    } : null,
    costs: (p.costs && typeof p.costs === "object") ? p.costs : {},
    collabActive:   p.collabActive === false ? false : true,
    hostessWriteActive: p.hostessWriteActive === false ? false : true,
    giftBitPhone:   p.giftBitPhone   ?? "",
    giftPayboxLink: p.giftPayboxLink ?? "",
    eventSite:      p.eventSite      ?? null,
    cardDesign:     p.cardDesign     ?? null,
    noShowPct:      Number.isFinite(p.noShowPct) ? p.noShowPct : 10,
    // Floor plan: positions are synced; image stays in localStorage (too large for cloud).
    // On a new device the user must re-upload the image, but positions are restored.
    floorPlan: (p.floorPlanPositions || p.floorPlanElements || p.floorPlanAspect)
      ? {
          image: null,
          tablePositions: p.floorPlanPositions ?? {},
          elements: Array.isArray(p.floorPlanElements) ? p.floorPlanElements : [],
          aspect: typeof p.floorPlanAspect === "number" ? p.floorPlanAspect : null,
        }
      : null,
  };
}

/**
 * Thrown when an update's optimistic-concurrency predicate matched no row —
 * i.e. someone else wrote the event since this client last read it.
 */
export class CloudConflictError extends Error {
  constructor() {
    super("cloud row changed since last sync");
    this.name = "CloudConflictError";
  }
}

/* The server's ceilings on a host's events (migration 20261004000000_abuse_caps,
 * audit 3.10 S1): 500 events per account, 8 MB per event, 100 MB per account.
 * The trigger refuses with `event_quota:<count|size|total>`; retrying cannot
 * help, so the host is told which ceiling it is and that the event is on this
 * device only — not the generic "sync failed", which reads as a network blip. */
const CLOUD_QUOTA_NOTES = {
  count: "הגעתם למספר האירועים המרבי בחשבון. האירוע נשמר במכשיר הזה בלבד — מחקו אירוע שכבר לא צריך, או פנו אלינו.",
  size:  "האירוע גדול מכדי להישמר בענן. הוא נשמר במכשיר הזה בלבד — פנו אלינו ונעזור.",
  total: "נגמר מקום האחסון בענן בחשבון. האירוע נשמר במכשיר הזה בלבד — פנו אלינו ונעזור.",
  // 30.12 (WORKPLAN 195 decision 27, 20261230100400_records_block): a save
  // that ADDS records past the package. The screens block that first; this is
  // what is left — two devices adding at once near the cap, a list grown
  // offline. Deleting rows, or a bigger package, lets it through.
  records: "הגעתם למספר הרשומות בחבילה, והשינויים האחרונים נשמרו במכשיר הזה בלבד. כדי להוסיף עוד — מגדילים את החבילה, או מוחקים רשומות שלא צריך.",
};
/** The Hebrew sentence for a refused cloud write, or null when it was not a ceiling. */
export function cloudQuotaNote(err) {
  const m = /event_quota:(count|size|total|records)\b/.exec(String(err?.message ?? ""));
  return m ? CLOUD_QUOTA_NOTES[m[1]] : null;
}

/* A write refused on permission grounds (WORKPLAN 192 leftover): Postgres
 * 42501 (row-level security, a missing grant — PostgREST answers 403), or a
 * bare 403 from anything in between. Sending the same request again cannot
 * pass, and it was sent again on every retry step and every two-minute
 * re-read, each time toasting "sync failed" anew. useEvents now says this
 * once and stops sending that event until the account is entered again.
 * A 401 is not here: that is the session, which useAuth handles. */
const CLOUD_REFUSED_NOTE =
  "השרת לא מאשר לשמור את האירוע הזה בחשבון. הוא שמור במכשיר הזה בלבד — צאו מהחשבון והיכנסו שוב, ואם זה חוזר פנו אלינו.";
/** The Hebrew sentence for a write refused on permission, or null. */
export function cloudRefusalNote(err) {
  if (!err) return null;
  return err.code === "42501" || err.status === 403 ? CLOUD_REFUSED_NOTE : null;
}
/* Whose session supabase-js will send with the next request — the id of the
 * user in the session it keeps in storage, or null when that cannot be told
 * (no client, nothing stored, storage blocked or garbled). supabase-js reads
 * the token from storage on EVERY request, so once another tab of this
 * browser signs a different account in, this tab's requests carry that
 * account's token while the screen here still shows the first one, until the
 * cross-tab message (or the tab being shown again) arrives (review 13.12).
 * useEvents asks before a write, and after a refusal or a read. */
export function storedSessionUserId() {
  try {
    const key = supabase?.auth?.storageKey;
    if (!key || typeof localStorage === "undefined") return null;
    const read = (k) => { const raw = localStorage.getItem(k); return raw ? JSON.parse(raw) : null; };
    const id = read(key)?.user?.id || read(key + "-user")?.user?.id;
    return typeof id === "string" && id ? id : null;
  } catch {
    return null;
  }
}
/* supabase-js puts the HTTP status beside the error, not on it. */
function withStatus(error, status) {
  if (error && typeof error === "object" && Number.isFinite(status) && error.status === undefined) {
    try { error.status = status; } catch { /* frozen — the code still says it */ }
  }
  return error;
}

/** An update with no version base that matched no row — see updateCloudEvent. */
export class CloudRowMissingError extends Error {
  constructor() {
    super("cloud row not found");
    this.name = "CloudRowMissingError";
  }
}

// ── Cloud CRUD ────────────────────────────────────────────────────────────────
//
// All functions are no-ops (return null / []) when Supabase is not configured.
// They throw on network / RLS errors so callers can surface them.
// They are NEVER called automatically — only on explicit user action.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Insert a new row in the cloud events table.
 * Returns the generated cloud UUID (use it to set localEvent.cloudId).
 *
 * @param {object} localEvent
 * @param {string} userId
 * @returns {string|null} cloudId, or null if Supabase not configured
 */
export async function createCloudEvent(localEvent, userId) {
  if (!isSupabaseConfigured || !supabase) return null;

  const row = mapLocalEventToCloudPayload(localEvent, userId);
  const { data, error, status } = await supabase
    .from("events")
    .insert(row)
    .select("id, version")
    .single();

  if (error) {
    // 23505, unique violation: the row is very likely already there — an
    // earlier create that LANDED but whose response never arrived (the
    // connection dropped on the way back). The retry carries the same tokens,
    // hits the unique token indexes, and failed this way on every retry,
    // forever: the event never got its cloudId, so it never synced again
    // (33c). Look the row up by this event's local id and adopt it — the
    // caller merges it with the local copy, as with any row read from the
    // cloud, rather than overwriting it.
    if (error.code === "23505") {
      const adopted = await findOwnRowByLocalId(localEvent.id, userId);
      if (adopted) return { cloudId: adopted.cloudId, version: adopted.syncedVersion, adopted };
    }
    throw withStatus(error, status);
  }
  return { cloudId: data.id, version: data.version ?? row.version };
}

/** This account's events row for a local event id, mapped — or null. */
async function findOwnRowByLocalId(localId, userId) {
  if (!localId) return null;
  const { data, error } = await supabase
    .from("events")
    .select("*")
    .eq("user_id", userId)
    .eq("payload->>localId", localId)
    .maybeSingle();
  if (error || !data) return null;
  return mapCloudEventToLocalEvent(data);
}

/**
 * Update an existing cloud events row.
 * Caller must ensure localEvent.cloudId is set before calling.
 *
 * @param {object} localEvent — must have cloudId
 * @param {string} userId
 * @returns {void}
 */
export async function updateCloudEvent(localEvent, userId) {
  if (!isSupabaseConfigured || !supabase) return null;
  if (!localEvent.cloudId) throw new Error("updateCloudEvent: missing cloudId");

  // 195.7c — an event shared with this account is still its owner's: the row
  // keeps the owner's user_id (the server refuses any other), and the filter
  // names the owner. RLS decides whether this account may write it at all.
  const owner = localEvent.ownerId || userId;
  const row = mapLocalEventToCloudPayload(localEvent, owner);
  // Optimistic concurrency. This used to be a full-row overwrite filtered only
  // on id + user_id, and the cloud is fetched ONCE per login and never re-read
  // — so a tab left open since morning pushed a payload built from a snapshot
  // hours old. Because updateEventTimestamp stamps `now`, that stale copy was
  // also the NEWEST, so it won the write and then won the next merge too.
  // Measured: partner adds 37 guests on their phone, host edits the venue on
  // the laptop, cloud goes 40 guests -> 3. Unrecoverable.
  //
  // `syncedVersion` is the version this client last read or wrote. If the row
  // has moved on, nothing matches and the caller re-reads instead of clobbering.
  // A legacy event that predates the field has no base to compare, so it keeps
  // the old unconditional behaviour rather than being unable to sync at all.
  const base = Number.isFinite(localEvent.syncedVersion) ? localEvent.syncedVersion : null;

  let q = supabase
    .from("events")
    .update(row)
    .eq("id", localEvent.cloudId)
    .eq("user_id", owner);
  if (base !== null) q = q.eq("version", base);

  const { data, error, status } = await q.select("version");

  if (error) throw withStatus(error, status);
  if (!data || data.length === 0) {
    if (base !== null) throw new CloudConflictError();
    // No base and nothing matched (C6): the row is gone (deleted on another
    // device) or this account cannot see it. This used to return the local
    // version as if it had been written — the event was then marked
    // cloud-backed, and the sign-out prune deleted the only copy. Not a
    // conflict either: the recovery re-reads, finds no row and drops the event.
    // An error leaves the event owed to the cloud and the host told it failed.
    throw new CloudRowMissingError();
  }
  return data[0]?.version ?? row.version;
}

/* Does the server keep deleted events in a bin (195.7a)? Asked by reading the
 * column the migration adds: a server without it answers 42703 ("column does
 * not exist"). Once yes, always yes — a migration is not taken back — so only
 * the yes is remembered; a no is asked again next time (the migration may
 * land while this tab is open). */
let serverHasBin = false;
async function serverKeepsBin(cloudId) {
  if (serverHasBin) return true;
  const { error } = await supabase.from("events").select("id, deleted_at").eq("id", cloudId).limit(1);
  if (!error) { serverHasBin = true; return true; }
  if (String(error.code ?? "") === "42703" || /deleted_at.*does not exist/.test(String(error.message ?? ""))) return false;
  throw error;
}
/** Tests only: forget what the last server said. */
export function _resetServerBinProbe() { serverHasBin = false; }

/**
 * Delete a cloud events row by cloudId.
 *
 * Since 195.7a the server turns this DELETE into a soft delete: the row goes
 * into "אירועים שנמחקו" for 30 days (migration 20261222100100_event_history),
 * and the nightly purge removes its files and then the row. So the files are
 * NOT removed here — an event taken back out of the bin would have come back
 * without its photos and supplier files.
 *
 * A server WITHOUT that migration (this build deployed first — 195 review #2)
 * still deletes the row for real, and then nobody but the service role can
 * remove the files: the storage policies check that the folder is a live
 * event the caller owns. So there the files go first, as they did before
 * (eventFiles.js), and a failure keeps the delete owed.
 *
 * @param {string} cloudId — UUID of the Supabase row
 * @param {string} userId
 * @returns {void}
 */
export async function deleteCloudEvent(cloudId, userId) {
  if (!isSupabaseConfigured || !supabase) return;
  if (!cloudId) return;

  if (!(await serverKeepsBin(cloudId))) await purgeEventFiles(cloudId);

  const { error } = await supabase
    .from("events")
    .delete()
    .eq("id", cloudId)
    .eq("user_id", userId);

  if (error) throw error;
}

/**
 * The ceiling on one fetch of an account's events.
 *
 * It exists so that "this row is not in the cloud" can be trusted. The merge
 * treats a synced event missing from a fetch as deleted on another device — a
 * TRUNCATED fetch would therefore delete real events. There was no explicit
 * limit here before, which meant PostgREST's server-side default silently
 * decided where the list stopped.
 *
 * A caller that needs to trust an absence must check
 * `rows.length < CLOUD_EVENTS_LIMIT` before doing so. No real account is near
 * this; the guard is for the case where one is.
 *
 * ONE MORE than the server's per-account ceiling (max_events_per_user = 500,
 * migration 20261004000000): at exactly 500 events a limit of 500 came back
 * "full" and showed the "older events not loaded" banner, which was false —
 * the account cannot hold a 501st. Reading 501 makes a full read mean what it
 * says. Pinned against the migration in cloudSyncWrite.test.js.
 */
export const CLOUD_EVENTS_LIMIT = 501;

/**
 * Fetch all cloud events for the given user.
 * Returns an empty array if Supabase is not configured.
 *
 * @param {string} userId
 * @param {{ signal?: AbortSignal }} [opts] — aborts the request
 * @returns {object[]} array of local-shaped event objects (mapCloudEventToLocalEvent applied)
 */
export async function fetchCloudEvents(userId, { signal } = {}) {
  if (!isSupabaseConfigured || !supabase) return [];

  let q = supabase
    .from("events")
    .select("*")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(CLOUD_EVENTS_LIMIT);
  // The caller's deadline (useEvents, WORKPLAN 192 leftover): a read it has
  // given up on is cancelled, not left open beside the retry that follows.
  if (signal) q = q.abortSignal(signal);
  const { data, error } = await q;

  if (error) throw error;
  const own = (data ?? []).map(mapCloudEventToLocalEvent);
  // Before the memberships are read: an invitation to this account's address
  // taken now is in the read below (195 decision 20 — no link, no click).
  const claim = await claimManagerInvites({ signal });
  const shared = await fetchSharedCloudEvents(userId, { signal });
  const out = shared.length ? own.concat(shared.filter(e => !own.some(o => o.cloudId === e.cloudId))) : own;
  // What CLOUD_EVENTS_LIMIT speaks about: the account's OWN rows. The shared
  // ones are read whole (at most SHARED_EVENTS_MAX, a server ceiling), so they
  // never make a complete read look cut off.
  out.ownCount = own.length;
  // The events with two managers — the server's answer when it gave one (it
  // also knows which of MY events have a second manager), else the ones
  // shared with me. useEvents listens live to these only.
  out.sharedIds = claim ? claim.shared : shared.map(e => e.cloudId).filter(Boolean);
  out.claimed = claim ? claim.claimed : [];
  return out;
}

/**
 * 195 follow-up (decision 20) — the open invitations to this account's
 * CONFIRMED address become memberships (claim_my_manager_invites, migration
 * 20261230100300). Never fails the read: a server without the function, or
 * any error, answers null and the account's events load as before.
 *
 * @returns {Promise<{claimed: {event_id: string, name: string}[], shared: string[], capped: number}|null>}
 */
async function claimManagerInvites({ signal } = {}) {
  if (typeof supabase.rpc !== "function") return null;
  try {
    let r = supabase.rpc("claim_my_manager_invites", {});
    if (signal && typeof r?.abortSignal === "function") r = r.abortSignal(signal);
    const { data, error } = await r;
    if (error || !data || typeof data !== "object") return null;
    return {
      claimed: Array.isArray(data.claimed) ? data.claimed.filter(c => c && typeof c.event_id === "string") : [],
      shared: Array.isArray(data.shared) ? data.shared.filter(id => typeof id === "string") : [],
      capped: Number.isFinite(data.capped) ? data.capped : 0,
    };
  } catch {
    return null;
  }
}

/** The server's ceiling on events shared with one account (accept_event_manager_invite). */
export const SHARED_EVENTS_MAX = 20;

/**
 * 195.7c — the events another account shared with this one (this account is
 * their second manager). The memberships first — this account's own rows of
 * event_managers — then those events by id, so the read is by key. A server
 * without the migration answers with an error for the table: no shared
 * events, the account's own read stands.
 */
async function fetchSharedCloudEvents(userId, { signal } = {}) {
  let mq = supabase.from("event_managers").select("event_id").eq("user_id", userId).limit(SHARED_EVENTS_MAX + 1);
  if (signal) mq = mq.abortSignal(signal);
  const { data: memberships, error: mErr } = await mq;
  if (mErr) {
    if (/^(PGRST205|42P01)$/.test(String(mErr.code ?? ""))) return [];
    throw mErr;
  }
  const ids = (memberships ?? []).map(m => m.event_id).filter(Boolean);
  if (!ids.length) return [];
  let q = supabase.from("events").select("*").in("id", ids);
  if (signal) q = q.abortSignal(signal);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map(mapCloudEventToLocalEvent);
}


/**
 * ONE event's row, for conflict recovery (audit G1-09, 11.12): every conflict
 * used to re-read every event of the account with its full payload, on the
 * phone's cellular connection. null when the row is gone (deleted elsewhere).
 *
 * @param {string} cloudId events.id
 * @returns {Promise<object|null>} the local-shaped event, or null
 */
export async function fetchCloudEvent(cloudId) {
  if (!isSupabaseConfigured || !supabase || !cloudId) return null;
  const { data, error } = await supabase
    .from("events")
    .select("*")
    .eq("id", cloudId)
    .maybeSingle();
  if (error) throw error;
  return data ? mapCloudEventToLocalEvent(data) : null;
}

/**
 * The guest rows of ONE event as the cloud holds them right now — for the
 * host's door screen, which overlays the greeter's marks while it is open
 * (WORKPLAN ב2). The owner reads their own row under RLS. Read-only: nothing
 * here writes, and nothing here touches the sync state.
 *
 * @param {string} cloudId events.id
 * @returns {Promise<object[]|null>} null when there is nothing to read
 */
export async function fetchCloudEventGuests(cloudId) {
  if (!isSupabaseConfigured || !supabase || !cloudId) return null;
  const { data, error } = await supabase
    .from("events")
    .select("payload")
    .eq("id", cloudId)
    .maybeSingle();
  if (error) throw error;
  return Array.isArray(data?.payload?.guests) ? data.payload.guests : null;
}
