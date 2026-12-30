import { useState, useEffect, useCallback, useRef } from "react";
import { loadState, persist, userStorageKey, cloudHoldsEventData } from "../utils/storage.js";
import { normalizeEvent, normalizeDeletedRows, normalizeRotations, updateEventTimestamp, TOKEN_KEYS, TOMBSTONED_COLLECTIONS, RSVP_APPLIED_MAX } from "../utils/eventHelpers.js";
import { isSupabaseConfigured } from "../lib/supabase.js";
import { mergeArrivals } from "../utils/arrival.js";
import { syncBaseOf, threeWayScalars, threeWayGuests, threeWaySeating, threeWaySet, canonical, arrivalBase, guestFingerprints } from "../utils/syncBase.js";
import { addPendingDelete, markDeleteLanded, readPendingDeletes, withoutPendingDeletes, forgetDelete } from "../utils/pendingEventDeletes.js";
import { isPaidDeleteRefusal, paidDeleteRefusalText } from "../utils/paidEventLock.js";
import { takeDraftCarry, readDeclinedDrafts, addDeclinedDrafts } from "../utils/draftCarry.js";
import { nextTableNames } from "../utils/tableNames.js";
import { isSharedWithMe, leaveEvent, listManagers } from "../utils/eventManagers.js";
import { subscribeSharedPings, pingIsNews, sameIds, updatedByText, claimedText } from "../utils/sharedLive.js";
import { recordsRefusal, dropNewestAdditions, withoutRows, keepUnsavedRows, unsavedRowsText } from "../utils/unsavedRows.js";
import {
  SYNC_STATUS,
  fetchCloudEvents,
  fetchCloudEvent,
  CLOUD_EVENTS_LIMIT,
  createCloudEvent,
  updateCloudEvent,
  deleteCloudEvent,
  CloudConflictError,
  cloudQuotaNote,
  cloudRefusalNote,
  storedSessionUserId,
} from "../utils/cloudSync.js";

// Tokens are merged PER KEY, never as a whole object.
//
// `album` has no column of its own — it lives only inside `payload`. A cloud row
// written before the album feature therefore comes back with `album: null`, and
// swapping the whole object let that null win. `normalizeEvent` then minted a
// fresh UUID, and every album QR already printed on an invitation 404'd. The
// mapper carries a guard for exactly this hazard; the merge used to re-open it.
//
// Rule: a token that exists on either side survives; the cloud wins only where
// it actually has a value. `fallback` is the already-normalized token set, used
// only where neither side has one — otherwise a key missing on both sides would
// come out null and, past the normalize gateway, stay null.
function mergeTokens(cloudTokens, localTokens, fallback, cloudRotatedAt, localRotatedAt,
                     cloudRotations, localRotations) {
  // Rotation flips the precedence, and only rotation does.
  //
  // Killing a leaked link means minting a new token. But this merge let the
  // CLOUD win per key, so a host who rotated and then reloaded before the
  // debounced push landed got the dead link back — and a second device holding
  // the old token would push it back over the new one. Revocation that can be
  // silently undone is not revocation.
  //
  // `tokensRotatedAt` says which side last did that deliberately. With neither
  // side rotated — every event today — this is exactly the old behaviour.
  //
  // PER LINK since 29.9 (review): with one timestamp for the whole set, the
  // host revoking the family-table link on the laptop and later rotating the
  // door link on a phone holding an older copy made the phone "the newer
  // rotation" for EVERY link — and the revoked family link came back and was
  // pushed. Each link now compares its own rotation time. A side with no
  // per-link record (data from before this) falls back to its one timestamp.
  const rot = (map, scalar, k) => {
    const m = map && typeof map === "object" && Object.keys(map).length ? map : null;
    const v = m ? m[k] : scalar;
    return Number.isFinite(v) ? v : 0;
  };
  return Object.fromEntries(TOKEN_KEYS.map(k => {
    const localWins = rot(localRotations, localRotatedAt, k) > rot(cloudRotations, cloudRotatedAt, k);
    const first  = localWins ? localTokens : cloudTokens;
    const second = localWins ? cloudTokens : localTokens;
    return [k, first?.[k] || second?.[k] || fallback?.[k] || null];
  }));
}

/** Per-link rotation times, the later of the two for each link. */
function mergeRotations(a, b) {
  const out = { ...(a || {}) };
  for (const [k, v] of Object.entries(b || {})) if (!(out[k] >= v)) out[k] = v;
  return out;
}

// mergeArrivals moved to utils/arrival.js (28.9) — the host's door screen
// uses the same rule to overlay the greeter's marks while it is open.

/**
 * Rows the OTHER device added, which whole-event last-write-wins throws away.
 *
 * THE FAILURE THIS EXISTS FOR — reproduced end to end:
 *   Both devices hold cloud v5. The phone adds 37 guests at 20:00 and pushes;
 *   the cloud is now v6. The laptop edits the venue name at 20:05 — its local
 *   version is also 6, its syncedVersion is still 5, so `eq(version, 5)` misses
 *   and the push raises CloudConflictError. That is the mechanism WORKING. But
 *   the recovery re-fetches and hands the row to this merge, which sees the
 *   laptop's 20:05 as newer than the phone's 20:00 and keeps the laptop's copy
 *   WHOLE. The 37 guests vanish from the laptop's screen and its localStorage,
 *   `syncedVersion` is set to 6, and the laptop's next edit writes 3 guests
 *   over the cloud unopposed. Nothing re-pushes, and hydration runs once per
 *   login, so nothing ever corrects it.
 *
 * So: whichever side's SCALARS win, a row that exists only on the other side is
 * kept. Local wins every id both sides have — this tab's edits are still newer,
 * which is the whole reason it won.
 *
 * THE TRADE, STATED PLAINLY. Without tombstones, a union cannot tell "the other
 * device added this" from "I deleted this and my delete has not landed yet", so
 * a guest deleted locally before the push lands can come back on the next pull.
 * That is the right way round: a resurrected row is visible and takes one click
 * to remove again, and 37 silently deleted guests are gone for good. If it ever
 * becomes a real complaint the answer is deletion tombstones, not reverting
 * this.
 */
function unionById(localRows, cloudRows, tombstones) {
  // The trade in the paragraph above, closed. A tombstone is this account
  // saying "I deleted this row", so a copy of it arriving from the other side
  // is not a row that device ADDED — it is a device that has not heard yet.
  // Without this, a guest deleted on the laptop came back from the phone's
  // copy, and a table with it; measured, in both merge directions.
  //
  // BOTH sides are filtered, not just the incoming extras. Whichever side won
  // on scalars becomes the base array here, and when that is the cloud copy it
  // still contains the row this device deleted — filtering only the extras let
  // it straight through, which is exactly how the first version of this passed
  // the local-wins case and failed the cloud-wins one.
  const drop = (rows) => tombstones && Object.keys(tombstones).length
    ? rows.filter(r => !r?.id || !tombstones[r.id])
    : rows;

  if (!Array.isArray(cloudRows) || !cloudRows.length) {
    return Array.isArray(localRows) ? drop(localRows) : localRows;
  }
  if (!Array.isArray(localRows)) return drop(cloudRows);

  const base     = drop(localRows);
  const localIds = new Set(localRows.map(r => r?.id).filter(Boolean));
  const extras   = cloudRows.filter(r =>
    r?.id && !localIds.has(r.id) && !tombstones?.[r.id]);
  return extras.length ? [...base, ...extras] : base;
}

/**
 * Union two tombstone maps for one collection, keeping the EARLIEST stamp.
 *
 * Earliest, because the stamp answers "when was this deleted", and the device
 * that did it holds the true answer; a later stamp is another device noticing.
 * It also has to be a union rather than last-write-wins for the same reason
 * every other collection here does: a tombstone the other device recorded is a
 * fact this one has not learned yet, and dropping it un-deletes the row.
 */
/**
 * Record a tombstone for every id-keyed row this patch REMOVED.
 *
 * Derived here rather than at each delete site on purpose. There are a dozen
 * places that remove a guest, a table, a constraint, a task or a vendor —
 * GuestManagerScreen, the import review, TableBuilder, the seating screen's
 * quick-remove, the collab reconciler, bulk delete — and asking each of them to
 * remember to also write a tombstone is a rule that gets followed until someone
 * adds the thirteenth. Every one of them goes through patchEventById, so the
 * diff is taken once, here, and a delete site added next year is covered
 * without knowing this exists.
 *
 * A row is tombstoned only when the collection was actually PRESENT before and
 * after: a patch that does not mention `guests` must not be read as deleting
 * all of them, and neither must one that sets it to something that is not an
 * array.
 */
function withTombstones(before, after, now = Date.now()) {
  let added = null;
  for (const key of TOMBSTONED_COLLECTIONS) {
    const was = before?.[key], is = after?.[key];
    if (!Array.isArray(was) || !Array.isArray(is)) continue;
    // No "same length, nothing removed" shortcut. It was wrong: the shared
    // table's dedupe RE-KEYS a guest (old id out, the family's row id in) at
    // the same length, so the old id got no tombstone and the other device's
    // copy brought it back as a second guest (second review, סב15). Building
    // the id set is a few hundred lookups per patch.
    if (is === was) continue;
    const stillThere = new Set(is.map(r => r?.id).filter(Boolean));
    for (const row of was) {
      if (!row?.id || stillThere.has(row.id)) continue;
      added ??= {};
      (added[key] ??= {})[row.id] = now;
    }
  }
  if (!added) return after;

  const prev = (after?.deletedRows && typeof after.deletedRows === "object") ? after.deletedRows : {};
  const next = { ...prev };
  for (const [key, rows] of Object.entries(added)) next[key] = { ...(prev[key] ?? {}), ...rows };
  return { ...after, deletedRows: next };
}

/* A guest who declines gives their chair back (29.9 second review, סב7).
   Nothing did: the seat stayed in `seating`, so the seating screen showed the
   guest at their table, printed them on the staff sheet and counted their chair
   as taken — "2/2, full" — beside its own line "1 סירבו (לא משובצים)". Every
   path that records a no (the guest list, a bulk mark, an applied RSVP) goes
   through patchEventById, so the rule lives here, once.
   Only on the CHANGE to declined: a decline that was already seated before
   this rule (an older event) is left as the host arranged it. */
export function freeDeclinedSeats(before, after) {
  const seating = after?.seating;
  if (!seating || !Array.isArray(after.guests)) return after;
  const was = new Map((before?.guests || []).map(g => [g?.id, g?.rsvp]));
  let next = null;
  const unlocked = new Set();
  for (const g of after.guests) {
    if (g?.rsvp !== "declined" || was.get(g.id) === "declined" || !was.has(g.id)) continue;
    if (!seating[g.id]) continue;
    next ??= { ...seating };
    delete next[g.id];
    unlocked.add(g.id);
  }
  if (!next) return after;
  // The lock goes with the seat (RG7). A lock pins a guest to the table the
  // host chose; left behind after the seat was freed, it outlived the seat —
  // a guest who later said yes again came back "locked" wherever they were
  // next put: "recompute" kept them there and the assistant never suggested
  // moving them, a pin the host never placed on that table.
  const locks = Array.isArray(after.lockedGuests) ? after.lockedGuests : null;
  const lockedGuests = locks && locks.some(id => unlocked.has(id))
    ? locks.filter(id => !unlocked.has(id)) : locks;
  return { ...after, seating: next, ...(lockedGuests !== locks ? { lockedGuests } : {}) };
}

function mergeTombstoneMaps(localTombs, cloudTombs) {
  const l = (localTombs && typeof localTombs === "object") ? localTombs : {};
  const c = (cloudTombs && typeof cloudTombs === "object") ? cloudTombs : {};
  const keys = new Set([...Object.keys(l), ...Object.keys(c)]);
  if (!keys.size) return localTombs ?? {};
  const out = {};
  for (const k of keys) {
    const lb = (l[k] && typeof l[k] === "object") ? l[k] : {};
    const cb = (c[k] && typeof c[k] === "object") ? c[k] : {};
    const merged = { ...cb, ...lb };
    for (const rowId of Object.keys(merged)) {
      const a = lb[rowId], b = cb[rowId];
      merged[rowId] = (Number.isFinite(a) && Number.isFinite(b)) ? Math.min(a, b) : (a ?? b);
    }
    out[k] = merged;
  }
  return out;
}

/**
 * The two-level record of who has already been messaged:
 * `{ [stageKey]: { [guestId]: timestamp } }`.
 *
 * Whole-object last-write-wins is wrong here in a way that costs real money and
 * real goodwill. A send is a fact about the world — the guest's phone buzzed —
 * so a stage the OTHER device sent is not something this device can undo by
 * having edited the venue afterwards. Losing it means the host re-sends the
 * invitation to everybody who already got it.
 *
 * Union at both levels, earliest stamp kept: if two devices both think they
 * sent to the same guest, the first one is the one that actually did.
 */
function mergeSentMaps(localSent, cloudSent) {
  const l = (localSent && typeof localSent === "object") ? localSent : {};
  const c = (cloudSent && typeof cloudSent === "object") ? cloudSent : {};
  const keys = new Set([...Object.keys(l), ...Object.keys(c)]);
  if (!keys.size) return localSent;
  const out = {};
  for (const k of keys) {
    const lg = (l[k] && typeof l[k] === "object") ? l[k] : {};
    const cg = (c[k] && typeof c[k] === "object") ? c[k] : {};
    const merged = { ...cg, ...lg };
    for (const gid of Object.keys(merged)) {
      const a = lg[gid], b = cg[gid];
      merged[gid] = (Number.isFinite(a) && Number.isFinite(b)) ? Math.min(a, b) : (a ?? b);
    }
    out[k] = merged;
  }
  return out;
}

/** Flat `{ key: value }` — union the keys, the winning side's value on a clash. */
function unionByKey(localMap, cloudMap) {
  const l = (localMap && typeof localMap === "object") ? localMap : {};
  const c = (cloudMap && typeof cloudMap === "object") ? cloudMap : {};
  const extra = Object.keys(c).filter(k => !Object.hasOwn(l, k));
  return extra.length ? { ...c, ...l } : localMap;
}

/**
 * The budget is edited as a whole by CostScreen (`patchEvent({ costs: {
 * categories } })`), so merging it category by category would build a budget
 * neither device ever saw. The only failure worth preventing is the total one:
 * an empty side overwriting a filled one.
 */
/* The arrangement built AROUND the rows the union just rescued.
 *
 * THE FAILURE. In the cloud-wins branch the union keeps a table this device
 * created — and then `seating`, `lockedGuests`, `lockedTables`, `customGroups`
 * and the floor-plan positions were all taken whole from the cloud, which has
 * never heard of that table. The host was left with a table nobody sits at,
 * that has no place on the floor plan, and no way to tell that from "I forgot
 * to seat it". Measured: local held tables [t1, tLOCAL] and seating
 * {g1:t1, g2:tLOCAL}; after the merge, tables [t1, tLOCAL] and seating {}.
 *
 * Keeping a row and dropping everything that gave it meaning is worse than
 * either keeping both or dropping both.
 *
 * The rule: the CLOUD still wins every id it knows about — it won on scalars,
 * and that is not being re-litigated here. What is restored is only the part
 * the cloud CANNOT have an opinion about, because it has never seen the row.
 */
function mergeSeating(cloudSeating, localSeating, cloudKnowsGuest, tableExists) {
  const out = { ...(cloudSeating || {}) };
  for (const [guestId, tableId] of Object.entries(localSeating || {})) {
    // Not `!(guestId in out)`: a guest the cloud knows but left UNSEATED is a
    // deliberate state, and resurrecting the local seat would undo an
    // unseating done on the other device.
    if (cloudKnowsGuest(guestId)) continue;
    if (!tableExists(tableId)) continue;
    out[guestId] = tableId;
  }
  return out;
}

/**
 * The arrangement may only point at rows that exist (29.9 review). mergeSeating
 * checks the OTHER side's seats against the merged tables, but the winning
 * side's own seats were kept as they were — so a guest seated at a table the
 * other device deleted stayed "seated" at nothing: left out of every
 * unassigned list and counted as seated. Applied at both exits of the merge.
 */
/* Everything the cloud-wins branch unions with this device's copy. When the
 * result differs from the cloud row in any of them, the device holds something
 * the cloud does not — a guest only it has, a tombstone, an arrival — and the
 * event must be pushed (fourth review 30.9: a guest kept by the union came out
 * version === syncedVersion, was never sent, and the sign-out prune deleted it
 * everywhere). Not eventSite or tokens: normalizeEvent mints ids for those on
 * the cloud side, so they would read as different on every login. */
const UNION_KEYS = ["guests", "tables", "constraints", "tasks", "vendors", "deletedRows", "seating",
  "lockedGuests", "lockedTables", "customGroups", "customTableTypes", "messagesSent", "rsvpApplied",
  "messageTemplates", "costs", "dismissedDuplicates"];
function holdsMoreThanCloud(merged, cloudNormalized) {
  const c = pruneArrangement(cloudNormalized);
  if (UNION_KEYS.some(k => canonical(merged[k]) !== canonical(c[k]))) return true;
  // A rotation this device made and has not pushed: mergeTokens keeps the new
  // link, and the event came out "in step" — never sent, the cloud kept
  // serving the REVOKED link, and the sign-out prune then deleted the new one
  // (fifth review 30.9). Compared by the rotation record, which the cloud row
  // carries whole; the tokens themselves are minted per read when missing.
  // Both sides NORMALISED: a stamp for a link this version does not know (a
  // newer app added one), or a null stamp, is dropped by normalizeRotations on
  // one side and kept by mergeRotations on the other — never equal, so the
  // event was pushed on every load, forever (sixth review 30.9).
  if (canonical(normalizeRotations(merged.tokenRotations)) !== canonical(normalizeRotations(c.tokenRotations))) return true;
  if ((merged.tokensRotatedAt ?? null) !== (c.tokensRotatedAt ?? null)) return true;
  return canonical(merged.floorPlan?.tablePositions ?? {}) !== canonical(c.floorPlan?.tablePositions ?? {})
      || canonical(merged.floorPlan?.elements ?? []) !== canonical(c.floorPlan?.elements ?? []);
}

function pruneArrangement(ev) {
  const guestIds = new Set((ev.guests || []).map(g => g.id));
  const tableIds = new Set((ev.tables || []).map(t => t.id));
  const seating = Object.fromEntries(Object.entries(ev.seating || {})
    .filter(([gid, tid]) => guestIds.has(gid) && tableIds.has(tid)));
  const fp = ev.floorPlan;
  const positions = fp?.tablePositions
    ? Object.fromEntries(Object.entries(fp.tablePositions).filter(([tid]) => tableIds.has(tid)))
    : null;
  return {
    ...ev,
    seating,
    lockedGuests: (ev.lockedGuests || []).filter(id => guestIds.has(id)),
    lockedTables: (ev.lockedTables || []).filter(id => tableIds.has(id)),
    ...(fp && positions ? { floorPlan: { ...fp, tablePositions: positions } } : {}),
  };
}

/** A "שני אנשים שונים" pair key ("idA|idB") whose two guests both still exist. */
const pairExists = (guestIds) => (key) => String(key).split("|").every(id => guestIds.has(id));

/** Union two id lists, dropping ids that no longer exist after the merge. */
function unionIds(cloudIds, localIds, exists) {
  const out = [];
  for (const id of [...(cloudIds || []), ...(localIds || [])]) {
    if (!out.includes(id) && exists(id)) out.push(id);
  }
  return out;
}

/** Union two string lists, cloud order first. Used for customGroups. */
function unionStrings(cloudList, localList) {
  const out = [...(cloudList || [])];
  for (const v of localList || []) if (!out.includes(v)) out.push(v);
  return out;
}

/* Applied RSVP ids, both sides, in the order they were applied, capped (ב5).
 *
 * A plain union (cloud first, then this device's extras) went wrong two ways.
 * The cloud-wins branch never normalised it, so a merge of two full lists was
 * stored 4,000 long; and the cap keeps the LAST ids, so the next normalise kept
 * this device's old ids and dropped every id the cloud held — answers already
 * applied elsewhere, applied again over the host's changes.
 *
 * Each list is chronological. An id only this device holds is either newer
 * than the cloud's list (applied here, not pushed yet) or older than it (the
 * cloud's copy already trimmed it). Its position says which: before the first
 * id both share → older, after it → newer. With nothing shared, the cloud's
 * list goes last — the side every device agrees on is what the cap keeps. */
function mergeApplied(cloudList, localList) {
  const c = (Array.isArray(cloudList) ? cloudList : []).filter(x => typeof x === "string" && x);
  const l = (Array.isArray(localList) ? localList : []).filter(x => typeof x === "string" && x);
  const inCloud = new Set(c);
  let first = l.findIndex(id => inCloud.has(id));
  if (first < 0) first = l.length;
  const older = l.slice(0, first).filter(id => !inCloud.has(id));
  const newer = l.slice(first).filter(id => !inCloud.has(id));
  return [...new Set([...older, ...c, ...newer])].slice(-RSVP_APPLIED_MAX);
}

function keepFilledCosts(winner, loser) {
  const has = v => Array.isArray(v?.categories) && v.categories.length > 0;
  return (!has(winner) && has(loser)) ? loser : winner;
}


// Cloud events take precedence over local events with the same ID.
// Local-only events (no cloudId, not present in cloud) are kept as-is.
// Exported for tests: this function decides which copy of an event survives,
// so a silent regression here is unrecoverable customer data loss.
// `cloudIsAuthoritative` says the caller read the account's COMPLETE event list
// and the read succeeded — which is what makes an event's ABSENCE meaningful
// rather than merely unknown. It is opt-in, and off by default, because a
// caller that guesses wrong here deletes real events: a failed fetch, a
// truncated page, or a fetch for a different account must never reach this
// function claiming authority. See the loop at the bottom.
//
// `fetchedAt` is the moment that read was ISSUED, and it closes the race the
// authority flag alone leaves open: an event created on this device while the
// fetch was already in flight is missing from the response because the query
// ran before it existed, not because anyone deleted it. Without this, a create
// that lands mid-hydration is deleted locally while its cloud row survives —
// the orphan is invisible to the user until the next device syncs. Both
// timestamps come from this device's own clock, so server skew is irrelevant.
/* After a push is acknowledged at server version `v`: the event is in step
 * with the cloud only if it has not changed since the snapshot that was sent
 * (`sentVersion`). An edit made while the push was on the wire must stay
 * unpushed — one past the new base — or the next push writes a version equal
 * to the one it replaces and a stale device is accepted over it; the conflict
 * retry used to set `version: v2` outright, which is exactly that (third
 * review 30.9, סב46). The server now also refuses to let the version go down
 * (migration 20260930000300), so `v` can be above what was sent. */
/** Two syncBase fingerprints describe the same synced content. */
function sameSynced(a, b) {
  if (!a || !b) return false;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (canonical(a[k]) !== canonical(b[k])) return false;
  }
  return true;
}

export function afterPush(e, sentVersion, v, sentBase, sentUpdatedAt, sentEdits) {
  const syncBase = sentBase === undefined ? (e.syncBase ?? null) : sentBase;
  // The version counter alone is not proof: a merge while the push was on the
  // wire can reset it, and the next edit then lands on the SAME number as the
  // one sent — which read as "nothing changed since", marked the edit synced,
  // and nothing sent it (fourth review 30.9). The edit's timestamp settles it.
  const unchanged = e.version === sentVersion
    && (sentUpdatedAt === undefined || e.updatedAt === sentUpdatedAt)
    && (sentEdits === undefined || (e.localEdits ?? 0) === sentEdits)
    // And the CONTENT (71a, residual): counters and stamps can all be put
    // back by a merge that ran while the push was on the wire, and the device
    // then showed "synced" while holding a value the cloud did not (fuzz seed
    // 196: costs). `syncBase` is the fingerprint of exactly what was sent;
    // anything else held now is still owed.
    && (!sentBase || sameSynced(syncBaseOf(e), sentBase));
  if (unchanged) return { ...e, syncedVersion: v, version: v, syncBase };
  return { ...e, syncedVersion: v, version: Math.max(e.version ?? 0, v + 1), syncBase };
}

// A cloud delete that is remembered until it lands (see pendingEventDeletes.js).
// One the server REFUSES because the event has a live package (decisions
// 13b–13c, migration 20261230100100) is never sent again: the mark goes, so the
// next load shows the event, and `onRefused` may bring it back at once.
function sendCloudDelete(cloudId, userId, onRefused) {
  addPendingDelete(userId, cloudId);
  deleteCloudEvent(cloudId, userId)
    .then(() => markDeleteLanded(userId, cloudId))
    .catch((err) => {
      if (!isPaidDeleteRefusal(err)) return; // kept; the next load or "online" sends it again
      forgetDelete(userId, cloudId);
      onRefused?.(err);
    });
}

/* Two fix-ups after the merge, applied at both exits (audit 11.12).
 *
 * G1-04 — a decline on one device and an RSVP change on the other merged field
 * by field into a state nobody chose: the RSVP came from the phone ("maybe"),
 * the seat removal from the computer's decline (freeDeclinedSeats), and the
 * guest dropped out of the seating with no message. A seat that only the
 * DECLINING side took away is given back when the merged answer is no longer
 * a decline.
 *
 * G1-06 — tables added on both devices got the same automatic name, two
 * "שולחן 30", while the app refuses that name everywhere else (the WhatsApp
 * table message, the printed card and the violation list address a table by
 * name). The one only this device added is renumbered. */
function afterMergeFixups(ev, local, cloud) {
  if (!local || !cloud) return ev;
  let out = ev;
  const tableIds = new Set((ev.tables || []).map(t => t?.id));
  const rsvpOf = (side, id) => (side.guests || []).find(g => g?.id === id)?.rsvp;
  for (const g of ev.guests || []) {
    if (!g?.id || g.rsvp === "declined" || (out.seating || {})[g.id]) continue;
    const lSeat = local.seating?.[g.id], cSeat = cloud.seating?.[g.id];
    const seat = (!lSeat && rsvpOf(local, g.id) === "declined" && cSeat) ? cSeat
               : (!cSeat && rsvpOf(cloud, g.id) === "declined" && lSeat) ? lSeat : null;
    if (seat && tableIds.has(seat)) out = { ...out, seating: { ...(out.seating || {}), [g.id]: seat } };
  }
  // A locked guest sits where the device that LOCKED them put them (resync
  // check, 11.12): the computer seated and locked מאיה at table 4, the phone's
  // automatic seating moved her to 17, and the newer copy took the seat while
  // the lock survived — a lock that no longer held anything.
  for (const gid of out.lockedGuests || []) {
    const lLocked = (local.lockedGuests || []).includes(gid), cLocked = (cloud.lockedGuests || []).includes(gid);
    if (lLocked === cLocked) continue;
    const seat = lLocked ? local.seating?.[gid] : cloud.seating?.[gid];
    if (seat && tableIds.has(seat) && (out.seating || {})[gid] !== seat) {
      out = { ...out, seating: { ...(out.seating || {}), [gid]: seat } };
    }
  }
  const cloudTableIds = new Set((cloud.tables || []).map(t => t?.id));
  const seen = new Map();
  let tables = out.tables || [];
  for (const t of tables) {
    const name = String(t?.name ?? "").trim();
    if (!name || !t?.id) continue;
    if (!seen.has(name)) { seen.set(name, t.id); continue; }
    // Rename the copy the cloud has never seen; if both are new, the later one.
    const firstId = seen.get(name);
    const renameId = !cloudTableIds.has(t.id) ? t.id : (!cloudTableIds.has(firstId) ? firstId : null);
    if (!renameId) continue;
    const [fresh] = nextTableNames(tables, 1);
    tables = tables.map(x => (x?.id === renameId ? { ...x, name: fresh } : x));
    if (renameId === firstId) seen.set(name, t.id);
  }
  if (tables !== out.tables) out = { ...out, tables };
  return out;
}

/* 195.7a — the cloud copy was put back to an earlier version (the host's
 * "שחזור לגרסה הזו", or the admin's) after `local` was taken. The server
 * stamps payload.restoredAt; a copy holding an older stamp (or none) is not
 * merged with the restored one — every merge below keeps "this device's
 * work", which is exactly the work the restore was asked to undo, and the
 * tombstones would delete the guests it brought back. */
export function restoredSince(local, cloud) {
  const c = Number.isFinite(cloud?.restoredAt) ? cloud.restoredAt : null;
  if (c === null) return false;
  return c > (Number.isFinite(local?.restoredAt) ? local.restoredAt : 0);
}

/* The restored copy, whole — only what never reaches the cloud is kept from
 * this device: the floor plan's image (positions come with the copy). */
function takeRestored(normalized, local, cloudBase) {
  const image = local?.floorPlan?.image;
  return {
    ...normalized,
    syncBase: cloudBase,
    ...(image ? { floorPlan: { ...(normalized.floorPlan || { tablePositions: {}, elements: [], aspect: null }), image } } : {}),
  };
}

/* Said once, on the device whose copy was replaced by a restore. */
export function restoredNotice(localEvents, cloudEvents) {
  const hit = (cloudEvents || []).find(ce => {
    const le = (localEvents || []).find(e => e.id === ce.id || (e.cloudId && e.cloudId === ce.cloudId));
    return le && restoredSince(le, ce);
  });
  return hit ? `האירוע "${hit.name || "ללא שם"}" שוחזר לגרסה קודמת, וזה מה שמוצג עכשיו.` : null;
}

export function mergeCloudWithLocal(
  localEvents,
  cloudEvents,
  { cloudIsAuthoritative = false, fetchedAt = Infinity, unpushedIds = null } = {},
) {
  /* ── `unpushedIds` — the fix for a data-loss path ──────────────────────────
   *
   * `version` is a per-device counter, `syncedVersion` is the server's.
   * `isCloudBacked` in storage.js is `syncedVersion === version`, and
   * `pruneCloudBackedEvents` runs on that AUTOMATICALLY on SIGNED_OUT.
   *
   * That predicate is right for every path but one. In the ORDINARY two-device
   * conflict — one edit on each side — both counters land on N+1, this merge
   * keeps the local content and takes `syncedVersion` from the cloud row, and
   * the two come out EQUAL while the merged content is held by NEITHER side.
   * The prune then deleted the event from the browser with the cloud still on
   * the pre-conflict copy: the venue, the whole seating map, the locks, the
   * floor-plan image (which never syncs at all), the custom groups. Gone, and
   * AccountScreen shows the host the same predicate as a promise — "כבר בענן
   * ויחזור בכניסה הבאה".
   *
   * The caller is the only one who knows. `pushUpdate` reaches this merge
   * BECAUSE the server rejected its write, so by definition it holds content
   * the cloud does not; hydration knows no such thing and passes nothing, so
   * its behaviour is untouched.
   *
   * Deciding it here instead, by comparing the merged event to the cloud row,
   * was tried and does not work: `normalizeEvent` mints a fresh uuid for every
   * event-site FAQ row and every token that arrives without one, so two copies
   * of identical content never serialise the same and EVERY event would have
   * been marked dirty and re-pushed on every single login.
   */
  const cloudLocalIds = new Set(cloudEvents.map(e => e.id));
  const cloudIds      = new Set(cloudEvents.map(e => e.cloudId).filter(Boolean));

  // One past the base the next push compares against. `updateCloudEvent` sends
  // `.eq("version", syncedVersion)` and writes `version` from the payload, so
  // any other value either skips numbers the server never issued or — when the
  // local counter is behind — writes a version lower than the row it overwrote.
  //
  // `force`: the local-wins branch below. There the local copy is NEWER than
  // the cloud's (its own updatedAt, stamped on this device, is later than the
  // one the cloud row carries — equal after any successful push), so by
  // definition the cloud does not hold it, whoever called. Left unmarked at
  // load, the counters could come out equal — the sign-out prune then deleted
  // an edit that existed only here (third review 30.9, סב46: add a guest, close
  // the tab inside the 1.5 s debounce, reopen, sign out — gone everywhere).
  const markUnpushed = (e, force = false) =>
    force || (unpushedIds && unpushedIds.has(e.id))
      ? { ...e, version: (Number.isFinite(e.syncedVersion) ? e.syncedVersion : 0) + 1 }
      : e;

  const merged = cloudEvents.map(ce => {
    const normalized = normalizeEvent(ce);
    // Floor plan image is never uploaded to cloud (base64 is too large).
    // Preserve whatever is in localStorage so the image survives hydration.
    const localMatch = localEvents.find(le =>
      le.id === ce.id || (le.cloudId && le.cloudId === ce.cloudId)
    );
    // A row OLDER than the one this device already synced with — a slow fetch
    // answering after a faster one (two conflict recoveries in flight). It says
    // nothing new, and read as "the cloud moved from the base" it put the
    // previous values back over the other device's edit (fourth review 30.9).
    //
    // Skipping it assumes the server version never goes DOWN, which is only
    // guaranteed once migration 20260930000300 (the monotone trigger) has run —
    // so that migration must be in place before this client is deployed. The
    // fifth review tried merging such rows instead (to un-freeze an event whose
    // version had gone down): the three-device fuzz lost single-editor edits in
    // two seeds that way, and zero with the skip.
    if (localMatch && Number.isFinite(localMatch.syncedVersion) && Number.isFinite(ce.syncedVersion)
        && ce.syncedVersion < localMatch.syncedVersion) {
      return normalizeEvent(localMatch);
    }
    // Put back to an earlier version since this copy was taken (195.7a): the
    // restored copy wins whole. Without this the next debounced save — or
    // simply the union below — undid the restore.
    if (localMatch && restoredSince(localMatch, ce)) {
      return takeRestored(normalized, localMatch, syncBaseOf(ce));
    }
    // Both sides' tombstones, before either branch decides who wins on scalars.
    // A deletion recorded on either device is a deletion, and the branch that
    // loses on scalars still has to have its deletes honoured — otherwise which
    // device happened to edit the venue last would decide whether a guest the
    // OTHER device removed stays removed.
    const tombs = mergeTombstoneMaps(localMatch?.deletedRows, ce.deletedRows);
    // What is STORED is aged exactly as normalizeEvent ages the cloud row:
    // with an expired entry kept, the merged map always "held more than the
    // cloud" and the event was pushed on every load, forever (fifth review
    // 30.9). The raw map above still filters rows — ageing changes nothing
    // about which deletes the merge honours.
    const storedTombs = normalizeDeletedRows(tombs);
    // The row just read is, by definition, what the cloud holds at the
    // syncedVersion every branch below takes — so it is the next merge's base.
    const cloudBase = syncBaseOf(ce);

    // The cloud row is NOT automatically the truth. A write can fail (venue
    // wifi) or simply not have fired yet — the push is debounced 1500ms, so
    // closing the tab right after an edit leaves the cloud a step behind.
    // Taking the cloud copy wholesale in that state deleted the newer local
    // work and then persisted the deletion, which is unrecoverable. Whichever
    // side was written last wins; the cloud id always comes from the cloud.
    if (localMatch && (localMatch.updatedAt ?? 0) > (ce.updatedAt ?? 0)) {
      // The mirror of item 76 (28.9, WORKPLAN 107). The union below rescues the
      // guests and tables the OTHER device added — and until now dropped the
      // arrangement it gave them: seats, locks, floor-plan positions.
      // Measured: phone adds g2 + table t2 and seats g2 there; laptop renames
      // the venue later; the merge kept g2 and t2 and returned seating {g1}.
      // The rule is 76's, the other way round: the winning side keeps every
      // decision about rows it KNOWS (an unseating here stays an unseating);
      // only rows it has never seen take the other side's arrangement.
      const localGuestIds = new Set((localMatch.guests || []).map(g => g.id));
      const localTableIds = new Set((localMatch.tables || []).map(t => t.id));
      // Table rows per field too (ב2): a capacity changed on the other device
      // is no longer reverted by this one winning on an unrelated edit.
      const mergedTables  = threeWayGuests(unionById(localMatch.tables, ce.tables, tombs.tables),
                                           localMatch.tables, ce.tables, localMatch.syncBase?.tables, true).rows;
      // Per guest FIELD against the last-synced base (fifth review): the rows
      // this side holds no longer win whole just because the event is newer.
      const mergedGuests  = threeWayGuests(mergeArrivals(unionById(localMatch.guests, ce.guests, tombs.guests), ce.guests,
                                                         arrivalBase(localMatch.syncBase)),
                                           localMatch.guests, ce.guests, localMatch.syncBase?.guests, true).rows;
      const tableIdsAll   = new Set(mergedTables.map(t => t.id));
      const guestIdsAll   = new Set(mergedGuests.map(g => g.id));
      const newFromCloud  = (ids, known, exists) =>
        (ids || []).filter(id => !known.has(id) && exists.has(id));
      const localPositions = localMatch.floorPlan?.tablePositions || {};
      const cloudPositions = ce.floorPlan?.tablePositions || {};
      const extraPositions = Object.fromEntries(Object.entries(cloudPositions)
        .filter(([tid]) => !localTableIds.has(tid) && !(tid in localPositions) && tableIdsAll.has(tid)));
      const localWon = {
        ...localMatch,
        // Per guest against the base (ב2): a seat only the other device moved
        // is its seat, whichever side won on updatedAt.
        seating: threeWaySeating(mergeSeating(localMatch.seating, ce.seating,
                                              (id) => localGuestIds.has(id), (id) => tableIdsAll.has(id)),
                                 localMatch.seating, ce.seating, localMatch.syncBase).seating,
        // Against the base where there is one (audit G1-01): a lock only the
        // other device set or removed is its decision, whichever copy is newer.
        lockedGuests: threeWaySet([...(localMatch.lockedGuests || []).filter(id => guestIdsAll.has(id)),
                                   ...newFromCloud(ce.lockedGuests, localGuestIds, guestIdsAll)],
                                  localMatch.lockedGuests, ce.lockedGuests, localMatch.syncBase, "lockedGuests",
                                  (id) => guestIdsAll.has(id)).list,
        lockedTables: threeWaySet([...(localMatch.lockedTables || []).filter(id => tableIdsAll.has(id)),
                                   ...newFromCloud(ce.lockedTables, localTableIds, tableIdsAll)],
                                  localMatch.lockedTables, ce.lockedTables, localMatch.syncBase, "lockedTables",
                                  (id) => tableIdsAll.has(id)).list,
        dismissedDuplicates: threeWaySet(unionStrings(localMatch.dismissedDuplicates, ce.dismissedDuplicates),
                                         localMatch.dismissedDuplicates, ce.dismissedDuplicates, localMatch.syncBase,
                                         "dismissedDuplicates", pairExists(guestIdsAll)).list,
        customGroups: unionStrings(localMatch.customGroups, ce.customGroups),
        customTableTypes: unionStrings(localMatch.customTableTypes, ce.customTableTypes),
        // A null floor plan here means this device never opened it — not a
        // deletion (nothing sets it to null). Winning on scalars must not throw
        // the other device's plan, positions and fixtures away and then push
        // the null (29.9 review).
        ...(localMatch.floorPlan
          ? (Object.keys(extraPositions).length ? {
              floorPlan: { ...localMatch.floorPlan, tablePositions: { ...localPositions, ...extraPositions } },
            } : {})
          : (ce.floorPlan ? { floorPlan: ce.floorPlan } : {})),
        // Arrivals are the one thing on this row written by SOMEONE ELSE, from a
        // device this tab never sees — the greeter, through the entrance token.
        // Whole-event last-write-wins therefore cannot be right for them: the
        // host edits the venue at 20:32, their copy is newer by definition, and
        // three people the greeter checked in at 20:31 are dropped and then
        // pushed back over the cloud. Measured: exactly that.
        // Two different merges, for two different failures. `unionById` keeps
        // ROWS the other device added; `mergeArrivals` keeps two FIELDS on rows
        // both sides already have. Neither subsumes the other.
        // The tombstone set both sides know about, computed once and applied to
        // every collection below. It has to be the UNION: a row the other
        // device deleted is deleted, whichever side won on scalars.
        deletedRows: storedTombs,
        guests: mergedGuests,
        // Tables too: a second device adding tables is the same shape of loss,
        // and an unseated guest is recoverable while a deleted table is not.
        // (Seating, locks and positions for those rows: see the top of this
        // branch. They used to stay local-only, which dropped the other
        // device's arrangement of rows this device had never seen.)
        tables: mergedTables,
        // The union was written for guests, then extended to tables, and stopped
        // there — while five other collections stayed whole-event
        // last-write-wins. Measured on the code before this line: the other
        // device adds the eleven "must sit together / must not sit together"
        // rules on the phone, this device renames the venue on the laptop, and
        // the merge returns constraints 0, tasks 0, vendors 0, costs {},
        // messagesSent {}. Nothing warns, and the next push writes the empty
        // versions to the cloud.
        //
        // Same argument as for guests: these are id-keyed rows, there are no
        // tombstones, so a delete that has not landed yet may come back — and
        // that is the recoverable failure of the two.
        constraints: unionById(localMatch.constraints, ce.constraints, tombs.constraints),
        // Per field against the base, like tables (audit G1-03).
        tasks:       threeWayGuests(unionById(localMatch.tasks, ce.tasks, tombs.tasks),
                                    localMatch.tasks, ce.tasks, localMatch.syncBase?.tasks, true).rows,
        vendors:     threeWayGuests(unionById(localMatch.vendors, ce.vendors, tombs.vendors),
                                    localMatch.vendors, ce.vendors, localMatch.syncBase?.vendors, true).rows,
        messagesSent:     mergeSentMaps(localMatch.messagesSent, ce.messagesSent),
        // Applied is a one-way fact: an id applied on EITHER device stays applied.
        rsvpApplied:      mergeApplied(ce.rsvpApplied, localMatch.rsvpApplied),
        messageTemplates: unionByKey(localMatch.messageTemplates, ce.messageTemplates),
        costs:            keepFilledCosts(localMatch.costs, ce.costs),
        cloudId: ce.cloudId ?? localMatch.cloudId ?? null,
        // Whose row it is, as the cloud says now (195.7c) — never this copy's.
        ownerId: ce.ownerId ?? localMatch.ownerId ?? null,
        // The concurrency base always comes from the row we just read, whichever
        // side's CONTENT wins — otherwise the next push compares against a
        // version the server has already moved past and conflicts forever.
        syncedVersion: ce.syncedVersion ?? localMatch.syncedVersion ?? null,
        // Tokens are minted server-side on first sync; never let a local copy
        // that predates that push resurrect a null token — and never let a
        // cloud row that predates a NEW token (album) erase the local one.
        tokensRotatedAt: Math.max(ce.tokensRotatedAt ?? 0, localMatch.tokensRotatedAt ?? 0) || null,
        tokenRotations: mergeRotations(ce.tokenRotations, localMatch.tokenRotations),
        tokens: mergeTokens(ce.tokens, localMatch.tokens, null,
                            ce.tokensRotatedAt, localMatch.tokensRotatedAt,
                            ce.tokenRotations, localMatch.tokenRotations),
      };
      // Newer is not the same as "changed everything": a field only the cloud
      // moved since the last sync takes the cloud's value (סב55, syncBase.js).
      const { event: scalarsMerged } = threeWayScalars(localWon, localMatch, ce, localMatch.syncBase);
      return markUnpushed(pruneArrangement(normalizeEvent({
        ...afterMergeFixups(scalarsMerged, localMatch, ce), syncBase: cloudBase,
      })), true);
    }

    let result = { ...normalized, syncBase: cloudBase };
    let localKept = false;

    // The cloud won on scalars — but a row it has never heard of is still this
    // tab's work, so the union runs in BOTH directions. Symmetry is not tidiness
    // here; the asymmetric version is a second, worse bug:
    //
    //   `useCollabSync` keeps `applied` in a ref, which survives a merge, and
    //   computes its delete list as `applied − activeEvent.guests`. So the
    //   moment hydration replaced `guests` with a cloud copy predating the
    //   family's rows, the app concluded the HOST had deleted them and issued a
    //   real `deleteCollabGuestsOwner`. Driven through a rendered hook:
    //   `[["r1","r2","r3"]]` — three relatives' rows deleted out of the shared
    //   table, from the one part of the product that cannot be reconstructed
    //   from anywhere else.
    //
    // Keeping the rows means there is nothing for that pass to conclude was
    // deleted. Same trade as the other direction and the same reasoning: no
    // tombstones, so a delete that has not landed yet can come back, and that
    // is the recoverable failure of the two.
    if (localMatch) {
      // Every collection the other branch unions, unioned here too. The
      // asymmetry was itself a bug: the same eleven constraints were lost
      // whenever the CLOUD copy happened to be the newer one, which is the more
      // common case of the two (the other device is usually the one that just
      // pushed).
      //
      // mergeArrivals belongs here for the same reason, and its absence was the
      // sharper half: the greeter's marks live only in `guests`, so taking the
      // cloud array whole discarded local check-ins that had not been pushed —
      // measured, 4 seats marked at the door became 0 — even though those rows
      // carried the NEWER arrivedAt and mergeArrivals would have kept them.
      // Arguments are (local, cloud) in the other branch; here `result` is the
      // cloud side, so they swap.
      // With a base, the seat sets merge three-way and the swap does not matter.
      const gw = threeWayGuests(mergeArrivals(unionById(result.guests, localMatch.guests, tombs.guests), localMatch.guests,
                                              arrivalBase(localMatch.syncBase)),
                                localMatch.guests, result.guests, localMatch.syncBase?.guests, false);
      const guests = gw.rows;
      const tw2 = threeWayGuests(unionById(result.tables, localMatch.tables, tombs.tables),
                                 localMatch.tables, result.tables, localMatch.syncBase?.tables, false);
      const tables = tw2.rows;

      // Who the CLOUD knows, computed before the union, so "the cloud has no
      // opinion about this guest" is answerable. After the union everything
      // looks known.
      const cloudGuestIds = new Set((result.guests || []).map(g => g.id));
      const cloudTableIds = new Set((result.tables || []).map(t => t.id));
      const tableIds      = new Set(tables.map(t => t.id));
      const guestIds      = new Set(guests.map(g => g.id));

      // Task and vendor rows per field against the base (audit G1-03).
      const taskW = threeWayGuests(unionById(result.tasks, localMatch.tasks, tombs.tasks),
                                   localMatch.tasks, result.tasks, localMatch.syncBase?.tasks, false);
      const vendorW = threeWayGuests(unionById(result.vendors, localMatch.vendors, tombs.vendors),
                                     localMatch.vendors, result.vendors, localMatch.syncBase?.vendors, false);
      // Per guest against the base (ב2), as in the other branch.
      const seatW = threeWaySeating(mergeSeating(result.seating, localMatch.seating,
                                                 (id) => cloudGuestIds.has(id), (id) => tableIds.has(id)),
                                    localMatch.seating, result.seating, localMatch.syncBase);

      const lockGW = threeWaySet(unionIds(result.lockedGuests,
                                          (localMatch.lockedGuests || []).filter(id => !cloudGuestIds.has(id)),
                                          (id) => guestIds.has(id)),
                                 localMatch.lockedGuests, result.lockedGuests, localMatch.syncBase, "lockedGuests",
                                 (id) => guestIds.has(id));
      const lockTW = threeWaySet(unionIds(result.lockedTables,
                                          (localMatch.lockedTables || []).filter(id => !cloudTableIds.has(id)),
                                          (id) => tableIds.has(id)),
                                 localMatch.lockedTables, result.lockedTables, localMatch.syncBase, "lockedTables",
                                 (id) => tableIds.has(id));
      const dupW = threeWaySet(unionStrings(result.dismissedDuplicates, localMatch.dismissedDuplicates),
                               localMatch.dismissedDuplicates, result.dismissedDuplicates, localMatch.syncBase,
                               "dismissedDuplicates", pairExists(guestIds));
      result = {
        ...result,
        deletedRows: storedTombs,
        guests,
        tables,
        constraints: unionById(result.constraints, localMatch.constraints, tombs.constraints),
        tasks:       taskW.rows,
        vendors:     vendorW.rows,
        messagesSent:     mergeSentMaps(result.messagesSent, localMatch.messagesSent),
        rsvpApplied:      mergeApplied(result.rsvpApplied, localMatch.rsvpApplied),
        messageTemplates: unionByKey(result.messageTemplates, localMatch.messageTemplates),
        costs:            keepFilledCosts(result.costs, localMatch.costs),
        // Everything below is the ARRANGEMENT around those rows. Keeping a
        // rescued table while dropping its seat, its lock and its position on
        // the floor plan leaves the host a table nobody sits at and no way to
        // tell that from having forgotten to seat it. See mergeSeating.
        seating: seatW.seating,
        // Locks: the cloud's, plus this tab's for rows the cloud has never seen.
        // A plain union brought back a lock the OTHER device had removed — the
        // host unlocks a table on the phone, and the laptop's stale copy locks
        // it again on its next load (107, 29.9). Same rule as seating.
        // …and, where there is a base, three-way (audit G1-01): a lock set
        // here since the last sync is kept even though the cloud copy is newer.
        lockedGuests: lockGW.list,
        lockedTables: lockTW.list,
        dismissedDuplicates: dupW.list,
        customGroups: unionStrings(result.customGroups, localMatch.customGroups),
        customTableTypes: unionStrings(result.customTableTypes, localMatch.customTableTypes),
        // This device's own edit count — never the cloud's (it has none).
        localEdits: localMatch.localEdits ?? 0,
      };
      // The mirror of the local-wins case: the cloud copy is newer, but a field
      // only THIS device moved since the last sync is this device's edit, not
      // something the cloud overruled (סב55). Kept, and marked for pushing.
      const tw = threeWayScalars(result, localMatch, ce, localMatch.syncBase);
      result = tw.event;
      localKept = tw.localKept || gw.localKept || tw2.localKept || seatW.localKept
        || taskW.localKept || vendorW.localKept || lockGW.localKept || lockTW.localKept || dupW.localKept;
    }

    // Positions for tables the cloud has never seen. The rescue below only fires
    // when this device happens to hold the floor-plan IMAGE, so a table added
    // here kept its seat and its lock and still had no place on the plan.
    if (localMatch?.floorPlan?.tablePositions && result.floorPlan) {
      const known = result.floorPlan.tablePositions || {};
      // Only tables the cloud has never SEEN. A table the cloud knows but has
      // no position for was taken off the plan on the other device — the same
      // rule as seats and locks (29.9 review; it came back before).
      const cloudKnows = new Set((normalized.tables || []).map(t => t.id));
      const extra = {};
      for (const [tid, pos] of Object.entries(localMatch.floorPlan.tablePositions)) {
        if (!(tid in known) && !cloudKnows.has(tid)) extra[tid] = pos;
      }
      if (Object.keys(extra).length) {
        result = { ...result, floorPlan: { ...result.floorPlan, tablePositions: { ...known, ...extra } } };
      }
    }

    if (localMatch?.floorPlan?.image && !result.floorPlan?.image) {
      // Cloud has no floor plan (positions never synced) but local does. Spread
      // guards against result.floorPlan being null, and tablePositions falls back
      // to the local ones so locally-placed tables aren't wiped on hydration.
      //
      // `elements` needs the same fallback for the same reason: when the cloud
      // copy has no floor plan at all, `result.floorPlan` is null, so the spread
      // contributed no `elements` key and the venue fixtures — chuppah, stage,
      // bar, dance floor — vanished, and that object was what got persisted.
      result = { ...result, floorPlan: {
        ...(result.floorPlan || {}),
        image: localMatch.floorPlan.image,
        tablePositions: result.floorPlan?.tablePositions ?? localMatch.floorPlan.tablePositions ?? {},
        elements:       result.floorPlan?.elements       ?? localMatch.floorPlan.elements       ?? [],
      } };
    }
    // normalizeEvent always produces a tokens object, so check the raw cloud
    // record (ce) instead of the normalized result — per key, so a cloud row
    // that predates one of the tokens cannot erase the local value.
    if (localMatch?.tokens) {
      result = { ...result,
        tokensRotatedAt: Math.max(ce.tokensRotatedAt ?? 0, localMatch.tokensRotatedAt ?? 0) || null,
        tokenRotations: mergeRotations(ce.tokenRotations, localMatch.tokenRotations),
        tokens: mergeTokens(ce.tokens, localMatch.tokens, result.tokens,
                            ce.tokensRotatedAt, localMatch.tokensRotatedAt,
                            ce.tokenRotations, localMatch.tokenRotations) };
    }
    // Applied at BOTH exits. The local-wins branch above returns early, and
    // putting this only here silently skipped the exact case it is for.
    if (!localMatch) return result;
    const pruned = pruneArrangement(afterMergeFixups(result, localMatch, ce));
    return markUnpushed(pruned, localKept || holdsMoreThanCloud(pruned, normalized));
  });

  for (const le of localEvents) {
    const inCloud = cloudLocalIds.has(le.id) || (le.cloudId && cloudIds.has(le.cloudId));
    if (inCloud) continue;

    // A local event carrying a cloudId HAS been in this account's cloud — that
    // id was minted by the server on its first push. So when a COMPLETE fetch
    // of the account comes back without it, there is only one explanation: it
    // was deleted, on another device, by this same person.
    //
    // Keeping it did two things, and the second is worse than the first: the
    // event reappeared on this device, AND the next debounced push recreated
    // the cloud row — so the delete was undone on the device that performed
    // it too. Deleting an event on the laptop and finding it back on the phone
    // is exactly what was reported.
    //
    // This is deliberately NOT the same trade as the row-level unions above.
    // There, resurrecting a guest or a table is the recoverable failure and
    // losing one is not. Here the choice is between honouring an explicit
    // delete and making delete not work at all, on either device.
    //
    // `cloudId` is the whole distinction: an event without one has never been
    // pushed (drafted offline, or before signing in), so its absence from the
    // cloud says nothing and it is kept and synced up.
    //
    // And the fetch can only speak for what existed when it ran: an event
    // touched after that moment is newer than the answer, so the answer says
    // nothing about it either.
    const olderThanTheFetch =
      Math.max(le.updatedAt ?? 0, le.createdAt ?? 0) < fetchedAt;
    if (cloudIsAuthoritative && le.cloudId && olderThanTheFetch) continue;

    merged.push(normalizeEvent(le));
  }

  return merged;
}

/* Why a write failed, as the sentence the host is shown — a server ceiling or
 * a permission refusal — or null for anything a retry may fix. A refused
 * event is noted in `refused`, and is not sent again until the account is
 * entered again (WORKPLAN 192 leftover: it went out every two minutes, and
 * toasted each time). */
function writeFailureNote(err, id, refused) {
  const refusal = cloudRefusalNote(err);
  if (refusal && id) refused.add(id);
  return cloudQuotaNote(err) || refusal;
}

/* The account's events, or a rejection when they have not come within `ms` —
 * and then the request is ABORTED (WORKPLAN 192 leftover). It used to be only
 * counted as failed: the read stayed open up to the client's own 60 s deadline
 * (lib/supabase.js) while the retry 5 s later opened another beside it. */
function fetchEventsWithin(userId, ms) {
  const ctrl = new AbortController();
  let t;
  const deadline = new Promise((_, rej) => {
    t = setTimeout(() => { ctrl.abort(); rej(new Error("timeout")); }, ms);
  });
  return Promise.race([fetchCloudEvents(userId, { signal: ctrl.signal }), deadline])
    .finally(() => clearTimeout(t));
}

/* A read from fetchCloudEvents came back whole: nothing was cut off the end.
 * CLOUD_EVENTS_LIMIT speaks about the account's OWN rows; the events shared
 * with it (195.7c) ride along in the same answer and are always read whole. */
function completeRead(rows) {
  return (Number.isFinite(rows?.ownCount) ? rows.ownCount : rows.length) < CLOUD_EVENTS_LIMIT;
}

/* Events this device holds that an authoritative read says were deleted on
 * another device (the same rule as the drop loop at the bottom of
 * mergeCloudWithLocal). Said to the host (audit SY-09, 11.12): the open event
 * used to vanish mid-edit and drop them on an empty start form with no word. */
export function droppedByCloud(localEvents, cloudEvents, { cloudIsAuthoritative = false, fetchedAt = Infinity } = {}) {
  if (!cloudIsAuthoritative) return [];
  const ids = new Set(cloudEvents.map(e => e.id));
  const cids = new Set(cloudEvents.map(e => e.cloudId).filter(Boolean));
  return localEvents.filter(le => le?.cloudId && !ids.has(le.id) && !cids.has(le.cloudId)
    && Math.max(le.updatedAt ?? 0, le.createdAt ?? 0) < fetchedAt);
}

/* Guests this device edited since the last sync that the merge removed —
 * deleted on the other device meanwhile (audit G1-08). Their edit is gone with
 * them; the host is told instead of finding out later. */
export function lostRowsNotice(sent, merged) {
  if (!sent || !merged) return null;
  const have = new Set((merged.guests || []).map(g => g?.id));
  const base = sent.syncBase?.guests;
  const now = guestFingerprints(sent.guests, sent.seating) || {};
  const lost = (sent.guests || []).filter(g => g?.id && !have.has(g.id)
    && base && typeof base[g.id] === "string" && base[g.id] !== now[g.id]);
  if (!lost.length) return null;
  return lost.length === 1
    ? `${lost[0].name || "אורח"} נמחק/ה מהרשימה במכשיר אחר, אחרי שעדכנתם אותו/ה כאן.`
    : `${lost.length} אורחים שעדכנתם כאן נמחקו מהרשימה במכשיר אחר.`;
}

/* Account A had edits not yet in the cloud when account B signed in on this
 * device — over A's lost session, or by an emailed link (WORKPLAN 192
 * leftover). A's edits stay in A's bucket here and go out when A signs in on
 * this device again; until now nobody was told. The account is NOT named: on
 * a shared or borrowed device (33d) that showed the next person A's email and
 * that A has unsent events here (review 13.12; the owner may decide
 * otherwise). Whoever owns both accounts knows which one came before. */
export function leftBehindNotice(count) {
  if (!count) return null;
  const what = count === 1 ? "אירוע אחד" : `${count} אירועים`;
  return `בחשבון הקודם שהיה מחובר במכשיר הזה יש ${what} עם שינויים שעוד לא נשמרו בענן. הם לא נמחקו — כדי לשמור אותם בענן, היכנסו שוב לחשבון ההוא במכשיר הזה.`;
}

/* Another tab of this browser signed a different account in while this tab
 * still shows this one (review 13.12). Said once; see otherTabAccount. */
export const OTHER_TAB_NOTE =
  "בלשונית אחרת בדפדפן הזה נכנסו לחשבון אחר. השינויים כאן שמורים במכשיר הזה ועוד לא נשלחו לענן — רעננו את הדף.";

export function droppedNotice(dropped, userId = null) {
  if (!dropped.length) return null;
  // An event shared with this account was not "deleted on another device":
  // its owner removed this account, or deleted it (195.7c).
  if (userId && dropped.every(e => isSharedWithMe(e, userId))) {
    return dropped.length === 1
      ? `האירוע "${dropped[0].name || "ללא שם"}" כבר לא משותף איתכם — מי שיצר אותו הסיר את השיתוף או מחק אותו.`
      : `${dropped.length} אירועים כבר לא משותפים איתכם.`;
  }
  const lostEdits = dropped.some(e => e.version !== e.syncedVersion);
  const what = dropped.length === 1 ? `האירוע "${dropped[0].name || "ללא שם"}" נמחק במכשיר אחר` : `${dropped.length} אירועים נמחקו במכשיר אחר`;
  return lostEdits ? `${what}. שינויים שעשיתם בו כאן ולא הספיקו להישמר בענן — לא נשמרו.` : `${what}.`;
}

/**
 * Another tab's saved list, merged into this one (33a). Per event: the copy
 * with the later `updatedAt` wins whole — with its own syncedVersion and
 * syncBase, which describe that copy — and an event only one side holds is
 * kept. Returns `mine` itself when nothing changes. A logged-out tab never
 * takes in a cloud-backed event (the guest view shows drafts only).
 */
export function mergeOtherTab(mine, theirs, loggedIn = true) {
  const byId = new Map(mine.map((e, i) => [e.id, i]));
  let out = null;
  for (const raw of theirs) {
    const t = normalizeEvent(raw);
    if (!t || (!loggedIn && t.cloudId)) continue;
    const i = byId.get(t.id);
    if (i === undefined) { (out ??= [...mine]).push(t); continue; }
    const m = (out ?? mine)[i];
    // A restore (195.7a) decides before the clock does, both ways: the tab
    // that holds the restored copy is not overwritten by an older copy edited
    // later in the other tab, and takes the restored one from it.
    if (restoredSince(t, m)) continue;
    if (restoredSince(m, t) || (t.updatedAt ?? 0) > (m.updatedAt ?? 0)
        || ((t.updatedAt ?? 0) === (m.updatedAt ?? 0) && !m.cloudId && t.cloudId)) {
      // A floor-plan image this tab holds and the other could not save
      // (33b) is not thrown away with the older copy.
      const keep = !t.floorPlan?.image && m.floorPlan?.image && t.floorPlan
        ? { ...t, floorPlan: { ...t.floorPlan, image: m.floorPlan.image } } : t;
      (out ??= [...mine])[i] = keep;
    }
  }
  return out ?? mine;
}

/**
 * Take these drafts out of the logged-out bucket (33d). Once a draft belongs to
 * an account it must not stay where the next person on this browser could be
 * offered it too. Returns the drafts removed, freshly read — a logged-out tab
 * may have edited one since sign-in.
 */
function takeGuestDrafts(ids, userId) {
  const want = new Set(ids);
  const guest = (loadState(userStorageKey(null)).events || []).map(normalizeEvent).filter(Boolean);
  const taken = guest.filter(e => !e.cloudId && want.has(e.id));
  if (!taken.length) return taken;
  /* Write first, then delete (audit 3.10, H1). The drafts used to leave the
     logged-out bucket HERE, while their copy in the account's bucket was only
     written later, by the persist effect after the next render. A tab closed,
     a crash or a full disk in between, and the draft existed nowhere. Now the
     account's bucket holds them before the logged-out one lets go — and if
     that write fails, the logged-out copy stays put. */
  const userKey = userStorageKey(userId);
  const mine    = loadState(userKey);
  const have    = new Set((mine.events || []).map(e => e?.id));
  const wrote   = persist({ ...mine, events: [...(mine.events || []), ...taken.filter(e => !have.has(e.id))] }, userKey);
  if (wrote) persist({ events: guest.filter(e => !taken.includes(e)) }, userStorageKey(null));
  return taken;
}

// ── useEvents ─────────────────────────────────────────────────────────────────
//
// Single source of truth for all event data at runtime.
//
// When user is null (guest):
//   Reads/writes localStorage only — identical to the pre-cloud behaviour.
//
// When user is logged in and Supabase is configured:
//   • HYDRATION: loads cloud events on first login, merges with localStorage.
//   • MUTATIONS: every write is applied locally first (optimistic) then synced
//     to the cloud. Failures leave local data intact.
//   • localStorage always stays in sync as the offline cache / fallback.
// ─────────────────────────────────────────────────────────────────────────────

export function useEvents(user, { paused = false } = {}) {
  // Initial (pre-auth) view = guest bucket, drafts only. A cloudId-bearing event
  // in the shared bucket is stale data from a previous logged-in session (older
  // builds used one global key) and must never surface to a guest.
  const [events, setEvents] = useState(() =>
    (loadState().events || []).map(normalizeEvent).filter(Boolean).filter(e => !e.cloudId)
  );
  const [syncStatus, setSyncStatus] = useState(SYNC_STATUS.LOCAL_ONLY);
  // Which account `events` has actually been loaded FOR. `undefined` until the
  // hydration effect below has run once. See `eventsReady` at the bottom for
  // why a route guard needs this and cannot use syncStatus instead.
  //
  // State and not a ref, even though `ownerRef` below already holds this value:
  // reading a ref during render is a lint ERROR here (`react-hooks/refs`), not
  // a warning. Both writes sit beside `setEvents` calls that were already
  // there, so the `react-hooks/set-state-in-effect` count is unchanged at 20 —
  // measured, not assumed.
  //
  // `drafts` rides on the same state (33d): the logged-out drafts this account
  // is being OFFERED, which the banner shows. One setState where there was one,
  // so the set-state-in-effect count is unchanged.
  const [hydration, setHydration] = useState({ for: undefined, drafts: [] });
  const hydratedFor = hydration.for;
  // Bumped when a load from the cloud has merged — the cue to send what this
  // device holds and the cloud does not (see pushUnpushed).
  const [loadedTick, setLoadedTick] = useState(0);
  // The cloud read is capped at CLOUD_EVENTS_LIMIT, newest first. When it comes
  // back full, older events were not loaded and the host has to be told — the
  // merge already refuses to treat them as deleted (WORKPLAN 115).
  const [cloudCapped, setCloudCapped] = useState(false);
  // Why the last write failed, when the server said it was a ceiling (event
  // count, event size, account size — 20261004000000_abuse_caps). Set beside
  // every SYNC_STATUS.ERROR, null when the failure was anything else, so the
  // toast never shows an old ceiling for a new network error.
  const [syncNote, setSyncNote] = useState(null);
  // The account's events could not be read from the cloud (audit SY-07). On a
  // fresh device that left an empty list that looked like "no events yet", so
  // the host re-created the wedding as a duplicate. Retried below until it
  // works; the dashboard says so instead of offering the start form.
  const [loadFailed, setLoadFailed] = useState(false);
  // A sentence the app shows once (a toast) about something the merge did
  // that the host would not otherwise see: an event deleted on another device
  // (SY-09), a guest they had just edited removed there (G1-08).
  const [syncNotice, setSyncNotice] = useState(null);
  // `variant`: "err" unless said otherwise — the shared-event notes (195,
  // decision 20) are news, not trouble.
  const notify = useCallback((text, variant = "err") => { if (text) setSyncNotice({ text, variant, at: Date.now() }); }, []);
  // The cloud ids of this account's events that have two managers (195,
  // decision 20) — the only ones listened to live. Set by every read.
  // Kept with the account it was read for: a list read for one account is
  // never listened to under the next one.
  const [shared, setShared] = useState({ for: null, ids: [] });
  const takeSharedFrom = useCallback((fetched, forUid) => {
    if (Array.isArray(fetched?.sharedIds)) {
      setShared(prev => (prev.for === forUid && sameIds(prev.ids, fetched.sharedIds) ? prev : { for: forUid, ids: fetched.sharedIds }));
    }
    const said = claimedText(fetched?.claimed);
    if (said) notify(said, "ok");
  }, [notify]);
  const loadFailedRef = useRef(false);
  useEffect(() => { loadFailedRef.current = loadFailed; }, [loadFailed]);

  // Refs let callbacks read the latest values without stale-closure issues.
  const eventsRef    = useRef(events);
  const userRef      = useRef(user);
  // The session ended under the user and the account is kept on screen
  // (useAuth, audit ACC-01): nothing goes to or comes from the cloud — a read
  // without a session returns NOTHING under RLS, which an authoritative merge
  // would take as "every event was deleted". Edits stay on the device and
  // are sent once the same account signs back in.
  const pausedRef    = useRef(paused);
  useEffect(() => { pausedRef.current = paused; }, [paused]);
  const loadedForRef = useRef(null);
  // Which account the in-memory `events` belong to → the localStorage key to
  // persist under. null = guest. Prevents writing one user's events under
  // another's key (and vice-versa) as `user` changes.
  const ownerRef     = useRef(null);
  const syncTimers   = useRef({});  // debounce timers keyed by event id
  // Event ids removed before their initial cloud-create resolved, so the create
  // handler can delete the orphaned cloud row instead of letting it resurrect.
  const pendingDeletes = useRef(new Set());
  // Logged-out drafts carried into this account at sign-in (33d) — owed a
  // cloud create on the first push after the load.
  const carriedRef     = useRef(new Set());
  // Event ids whose cloud-create is in flight, so a second debounced edit
  // cannot fire a duplicate create for the same event.
  const creatingRef    = useRef(new Set());
  // Event ids with a cloud update on the wire, and those owed another one when
  // it lands (71b, see pushUpdate).
  const inFlightRef    = useRef(new Set());
  const lastFetchRef   = useRef(0);   // when the account's events were last read (refreshFromCloud)
  // A re-read on the wire. The return to the app, the two-minute read and the
  // retries each started one, and on wifi that hangs they piled up (WORKPLAN
  // 192 leftover) — the next waits until this one is back or has failed.
  const readingRef     = useRef(false);
  const owedRef        = useRef(new Set());
  // Events whose last write the server refused on permission (cloudRefusalNote):
  // not sent again — by the retries, the re-reads or an edit — until the
  // account is entered again or the page reloads. The edits stay on the device.
  const refusedRef     = useRef(new Set());
  // The same, for the header chip of THAT event (192 leftover): once another
  // event saved, the account status went SYNCED and the refused event's chip
  // said "ממתין לשמירה… יישמרו בעוד רגע" — it will not be. Written only beside
  // a failure (writeFailed), as a copy of refusedRef: an entry left over after
  // the account is entered again is harmless, since the chip asks the event
  // itself first (cloudHoldsEventData) and a retry that fails for any other
  // reason writes the cleared set back.
  const [refusedIds, setRefusedIds] = useState([]);
  // A server ceiling (event_quota) is still retried — a count limit clears
  // once an event is deleted — but said once (192 leftover: every two-minute
  // re-read and every return to the app toasted it again). Per event: the
  // ceiling, the event's version and how many events the device holds; a
  // failure with the same signature is a repeat, and `syncErrorSaid` tells
  // the toast so. An edit of that event or a deleted event says it again.
  const quotaSaidRef   = useRef(new Map());
  const [syncErrorSaid, setSyncErrorSaid] = useState(false);

  // Another tab of this browser signed a different account in (review 13.12).
  // supabase-js sends THAT account's token from the moment it is in storage,
  // while this tab shows this account until it hears — the cross-tab message,
  // or the tab being shown again. In that state a write went out under the
  // other account and was refused (row-level security), and the next account
  // was told the server refuses this event; a re-read came back empty and
  // looked like every event deleted on another device. Now nothing is sent,
  // nothing read is merged, and the true sentence is said once. The edits
  // stay on this device, in this account's own bucket.
  const saidOtherTabRef = useRef(false);
  const otherTabAccount = useCallback((uid) => {
    const holder = storedSessionUserId();
    if (!holder || holder === uid) return false;
    if (!saidOtherTabRef.current) { saidOtherTabRef.current = true; notify(OTHER_TAB_NOTE); }
    return true;
  }, [notify]);
  // A write that failed, said to the account it belongs to — and blamed on
  // the server only when it went out with that account's own session.
  const writeFailed = useCallback((err, id, uid, version) => {
    if (ownerRef.current !== uid) return;   // another account is on screen now: not theirs to hear
    if (otherTabAccount(uid)) { setSyncStatus(SYNC_STATUS.LOCAL_ONLY); return; }
    setSyncNote(writeFailureNote(err, id, refusedRef.current));
    setRefusedIds(prev => {
      const now = [...refusedRef.current];
      return now.length === prev.length && now.every(x => prev.includes(x)) ? prev : now;
    });
    const quota = cloudQuotaNote(err);
    let said = false;
    if (quota && id) {
      // The version SENT, and the ids with this one in: eventsRef catches up
      // only after a render, and a create can fail before that.
      const held = new Set([...eventsRef.current.map(e => e.id), id]).size;
      const sig = `${quota}|${version}|${held}`;
      said = quotaSaidRef.current.get(id) === sig;
      quotaSaidRef.current.set(id, sig);
    }
    setSyncErrorSaid(said);
    setSyncStatus(SYNC_STATUS.ERROR);
  }, [otherTabAccount]);

  useEffect(() => () => { Object.values(syncTimers.current).forEach(clearTimeout); }, []);

  // Whose events those are: set in the same render as the events themselves
  // (the hydration sets both at once). Between an account switch's commit and
  // the render that swaps the lists in — a later task in a browser — a push
  // read the PREVIOUS account's events with the new account signed in, and
  // created them in the new account (WORKPLAN 192 leftover; measured in
  // useEvents.switchOrder.test.jsx). pushNow sends nothing until they match.
  const eventsForRef = useRef(undefined);
  useEffect(() => { eventsRef.current = events; eventsForRef.current = hydratedFor; });
  useEffect(() => { userRef.current = user; }, [user]);
  const userId = user?.id ?? null;

  // ── PERSISTENCE ─────────────────────────────────────────────────────────────
  // Flush the full snapshot to localStorage under the CURRENT owner's key, so a
  // logged-in user's events are never written to the shared guest bucket (where
  // the next visitor could read them) and never leak into another account.
  useEffect(() => { persist({ events }, userStorageKey(ownerRef.current)); }, [events]);

  // ── ANOTHER TAB (33a) ────────────────────────────────────────────────────────
  // Every tab persists its WHOLE list, so two open tabs overwrote each other:
  // an event created in tab A vanished from storage the moment tab B saved
  // anything, and reloading lost it. The browser tells each tab when another
  // one writes the same key; merge that list in, per event — the copy edited
  // last wins, an event only one side has is kept. (Not a deletion record:
  // an event deleted in the other tab can come back here, the recoverable
  // side.) Nothing changed → the same state, so the tabs do not ping-pong.
  useEffect(() => {
    const onStorage = (e) => {
      if (e.storageArea && e.storageArea !== window.localStorage) return;
      if (e.key !== userStorageKey(ownerRef.current) || e.newValue == null) return;
      let theirs;
      try { theirs = JSON.parse(e.newValue)?.events; } catch { return; }
      if (!Array.isArray(theirs)) return;
      setEvents(prev => mergeOtherTab(prev, theirs, ownerRef.current !== null));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // ── CLOUD HYDRATION + PER-USER STORAGE ───────────────────────────────────────
  // Runs once per logged-in user per session.
  // On logout: reverts state to the shared guest bucket.
  // Keyed on the id, NOT the user object. `useAuth` calls setUser from both
  // getSession() and onAuthStateChange (INITIAL_SESSION, SIGNED_IN,
  // TOKEN_REFRESHED), each producing a NEW object identity for the same person.
  // With `[user]` as the dependency, a token refresh landing mid-hydration ran
  // the cleanup — cancelling the in-flight fetch — and the re-run then returned
  // early on `loadedForRef`, so no replacement fetch ever started. syncStatus
  // stayed SYNCING forever and the next edit pushed a full payload over remote
  // state that had never been read.
  useEffect(() => {
    const load = (key) => (loadState(key).events || []).map(normalizeEvent).filter(Boolean);

    if (!userId) {
      // LOGOUT → guest bucket, drafts only. The just-logged-out account's events
      // live under their own key and are never shown to a guest.
      if (loadedForRef.current !== null) {
        loadedForRef.current = null;
        ownerRef.current = null;
        setEvents(load(userStorageKey(null)).filter(e => !e.cloudId));
        setSyncStatus(SYNC_STATUS.LOCAL_ONLY);
        setHydration({ for: null, drafts: [] });
      }
      return;
    }

    if (loadedForRef.current === userId) return;
    // Another account straight over this one (no sign-out between): what the
    // previous one still owes the cloud stays in its own bucket, and the host
    // is told once; the next sign-in as that account sends it. Its debounces
    // are dropped as housekeeping (left running they hold off the new
    // account's re-reads, and find nothing of theirs when they fire). They
    // are NOT what keeps its events out of the new account — eventsForRef in
    // pushNow is (useEvents.switchOrder.test.jsx, second test).
    const before = ownerRef.current;
    if (before && before !== userId) {
      Object.values(syncTimers.current).forEach(clearTimeout);
      syncTimers.current = {};
      owedRef.current.clear();
      notify(leftBehindNotice(eventsRef.current.filter(e => !cloudHoldsEventData(e)).length));
    }
    loadedForRef.current = userId;
    ownerRef.current = userId;
    carriedRef.current.clear();
    refusedRef.current.clear();
    quotaSaidRef.current.clear();
    saidOtherTabRef.current = false;

    // Start from THIS user's own bucket. Drafts made logged out on this browser
    // (cloudId === null) are NOT pulled in by signing in (33d, owner 2.10): on
    // a shared computer that put a stranger's guest list into whichever account
    // signed in next. They stay in the logged-out bucket and are OFFERED — the
    // banner names them and the host accepts or declines. The one exception is
    // a signup/login started from inside the draft (see draftCarry.js), which
    // is that acceptance given a screen earlier. Another account's SYNCED
    // events are never taken either way.
    const userLocal   = load(userStorageKey(userId));
    const seenIds     = new Set(userLocal.map(e => e.id));
    const declined    = readDeclinedDrafts(userId);
    const offered     = load(userStorageKey(null))
      .filter(e => !e.cloudId && !seenIds.has(e.id) && !declined.has(e.id));
    const carry       = takeDraftCarry() && offered.length > 0;
    if (carry) {
      takeGuestDrafts(offered.map(e => e.id), userId);
      // Consent was given, so these upload with the first push after the load
      // instead of waiting for the banner (pushUnpushed).
      offered.forEach(e => carriedRef.current.add(e.id));
    }
    // Show THIS user's own data immediately (optimistic local-first) — never the
    // pre-login view.
    setEvents(carry ? [...userLocal, ...offered] : userLocal);
    setHydration({ for: userId, drafts: carry ? [] : offered });

    // No cloud configured → auth never yields a user, so this path is unreachable.
    // Paused (the account kept on screen without a session): the local view
    // only — the read would come back empty and look like a deletion.
    if (!isSupabaseConfigured || pausedRef.current) return;

    // Reconcile with the cloud in an async flow (keeps setState out of the
    // synchronous effect body). Merge base = the seeded per-user view.
    // Cancellation is not optional here. On a shared machine, A logging out
    // and B logging in inside the fetch window let A's response resolve into
    // B's state — mergeCloudWithLocal keeps every cloud event, so A's guest
    // lists and phone numbers landed in B's dashboard and were then persisted
    // under B's storage key.
    let cancelled = false;
    (async () => {
      setSyncStatus(SYNC_STATUS.SYNCING);
      try {
        // Stamped BEFORE the request goes out: anything created after this
        // moment is newer than the answer coming back.
        const fetchedAt = Date.now();
        lastFetchRef.current = fetchedAt;
        // A read that never answers (resync check: over 200 s of "loading" on
        // a phone with nothing local) counts as failed after 20 s — the
        // dashboard then says so and offers to try again.
        const fetched = await fetchEventsWithin(userId, 20000);
        if (cancelled || ownerRef.current !== userId) return;
        // The fetch resolved, so it did not error, and it came back short of
        // the page limit, so nothing was cut off the end. Both have to hold
        // before an event missing from this list can be read as deleted.
        const authoritative = completeRead(fetched);
        setCloudCapped(!authoritative);
        const cloudEvents = withoutPendingDeletes(userId, fetched,
          { authoritative, fetchedAt, retry: (id) => sendCloudDelete(id, userId) });
        notify(droppedNotice(droppedByCloud(eventsRef.current, cloudEvents, { cloudIsAuthoritative: authoritative, fetchedAt }), userId)
          || restoredNotice(eventsRef.current, cloudEvents));
        setEvents(prev => mergeCloudWithLocal(prev, cloudEvents, {
          cloudIsAuthoritative: authoritative,
          fetchedAt,
        }));
        takeSharedFrom(fetched, userId);
        setSyncStatus(SYNC_STATUS.SYNCED);
        setLoadFailed(false);
        // Then send what this device holds and the cloud does not — an edit
        // made before the tab closed, or offline. The load never pushed, so it
        // waited for the next edit (סב46). After the render that applies the
        // merge, so the push reads the merged events.
        setLoadedTick(t => t + 1);
      } catch {
        if (cancelled) return;
        setSyncNote(null);
        setSyncStatus(SYNC_STATUS.ERROR); // keep the seeded local view on failure
        setLoadFailed(true);
      }
    })();
    return () => { cancelled = true; };
  }, [userId, notify, takeSharedFrom]);

  // ── MUTATIONS ────────────────────────────────────────────────────────────────

  // Push one event to the cloud and keep the concurrency base in step.
  //
  // On CloudConflictError the row moved on since this client last read it —
  // someone edited the same event on another device. Re-read the account's rows
  // and let mergeCloudWithLocal decide per event (newest updatedAt wins),
  // instead of overwriting work this tab never loaded.
  /* A save refused for records (review of 30.12 #5 — two managers near
   * 100%: the merged list is one over, and every later save from this
   * device would be refused with it, stranding its other edits). Let go of
   * this device's own newest rows the cloud never had, as many as are over;
   * keep them on the device with a notice that names them; send the rest.
   * True when something was let go — the push is then owed again (pushUpdate
   * sends it from the new state). Nothing to let go: false, and the refusal
   * is said as before. */
  const letGoOverRecords = useCallback((ev, err, uid) => {
    const refusal = recordsRefusal(err);
    if (!refusal || ownerRef.current !== uid) return false;
    const { dropped } = dropNewestAdditions(ev, refusal.used - refusal.allowance);
    if (!dropped.length) return false;
    const ids = dropped.map(g => g.id);
    setEvents(prev => prev.map(e => (e.id === ev.id ? updateEventTimestamp(withoutRows(e, ids)) : e)));
    keepUnsavedRows(ev.id, dropped);
    notify(`${unsavedRowsText(dropped)} הם שמורים במכשיר הזה — ברשימת האורחים.`);
    owedRef.current.add(ev.id);
    return true;
  }, [notify]);

  const pushUpdateOnce = useCallback(async (ev, uid) => {
    try {
      const version = await updateCloudEvent(ev, uid);
      if (Number.isFinite(version)) {
        const base = syncBaseOf(ev);
        setEvents(prev => prev.map(e => e.id === ev.id ? afterPush(e, ev.version, version, base, ev.updatedAt, ev.localEdits ?? 0) : e));
      }
      setSyncStatus(SYNC_STATUS.SYNCED);
    } catch (err) {
      if (err instanceof CloudConflictError) {
        try {
          const fetchedAt = Date.now();
          // Just this event's row (audit G1-09). Only when it is gone — or the
          // single read fails — the whole account is read, which is also what
          // lets the merge treat a deletion on the other device as one.
          let row = null;
          try { row = ev.cloudId ? await fetchCloudEvent(ev.cloudId) : null; } catch { row = null; }
          const fetched = row ? [row] : await fetchCloudEvents(uid);
          const authoritative = row ? false : completeRead(fetched);
          if (ownerRef.current !== uid) return;
          const cloudEvents = withoutPendingDeletes(uid, fetched,
            { authoritative, fetchedAt, retry: (id) => sendCloudDelete(id, uid) });

          // Merged HERE rather than inside a `setEvents(prev => …)` updater,
          // because the retry below needs the result and React does not run an
          // updater synchronously — it runs it during the next render, so the
          // variable was still null when the retry read it and the second push
          // never fired. `eventsRef` is what the rest of this hook already uses
          // for the same purpose, and every render has flushed during the
          // awaited fetch above.
          const mergeOpts = {
            cloudIsAuthoritative: authoritative,
            fetchedAt,
            // We are here BECAUSE the server rejected this event's write, so
            // this device is holding content the cloud does not have. See the
            // long note on the option in mergeCloudWithLocal.
            unpushedIds: new Set([ev.id]),
          };
          const next = mergeCloudWithLocal(eventsRef.current, cloudEvents, mergeOpts);
          notify(droppedNotice(droppedByCloud(eventsRef.current, cloudEvents, mergeOpts), uid)
            || restoredNotice(eventsRef.current, cloudEvents)
            || lostRowsNotice(ev, next.find(e => e.id === ev.id)));
          // The STATE is merged against the latest state, not the snapshot
          // above: eventsRef only catches up after a render, so a second
          // recovery (or an edit) landing in the same tick was overwritten by
          // `setEvents(next)` (fourth review 30.9). `next` is only the copy
          // pushed below — and afterPush compares timestamps, so where the two
          // differ the event simply stays owed to the cloud.
          setEvents(prev => mergeCloudWithLocal(prev, cloudEvents, mergeOpts));
          const mergedThis = next.find(e => e.id === ev.id) ?? null;

          // AND THEN PUSH IT. Without this the merge was a dead end: it built a
          // state neither side held, set SYNCED and stopped — "resolving" a
          // conflict by leaving the resolution on one device. The cloud kept
          // the pre-conflict copy indefinitely, because it is read once per
          // login and nothing re-reads it.
          // Not when the row read back was a restore (195.7a): the merge took
          // it whole, so there is nothing of this device's left to send.
          const tookRestore = cloudEvents.some(ce =>
            (ce.id === ev.id || (ev.cloudId && ce.cloudId === ev.cloudId)) && restoredSince(ev, ce));
          if (mergedThis?.cloudId && !tookRestore) {
            try {
              const v2 = await updateCloudEvent(mergedThis, uid);
              if (ownerRef.current !== uid) return;
              if (Number.isFinite(v2)) {
                const base = syncBaseOf(mergedThis);
                setEvents(prev => prev.map(e =>
                  e.id === ev.id ? afterPush(e, mergedThis.version, v2, base, mergedThis.updatedAt, mergedThis.localEdits ?? 0) : e));
              }
              setSyncStatus(SYNC_STATUS.SYNCED);
            } catch (err2) {
              // A second conflict is NOT retried — two devices writing in a
              // tight loop would recurse. The event stays unpushed, which is
              // the honest state: the prune will leave it alone and the next
              // ordinary edit sends it.
              if (letGoOverRecords(mergedThis, err2, uid)) return;
              writeFailed(err2, ev.id, uid, ev.version);
            }
            return;
          }
          setSyncStatus(SYNC_STATUS.SYNCED);
        } catch {
          setSyncNote(null);
          setSyncStatus(SYNC_STATUS.ERROR);
        }
        return;
      }
      if (letGoOverRecords(ev, err, uid)) return;
      writeFailed(err, ev.id, uid, ev.version);
    }
  }, [notify, writeFailed, letGoOverRecords]);

  /* One push per event on the wire (71b). The debounce fires 1.5 s after the
   * last edit; a push that takes longer than that (venue wifi) was joined by a
   * second one carrying the SAME base version — which the server then rejected
   * as a conflict, sending a perfectly ordinary edit through the conflict
   * recovery (a re-read of every event, and a merge). Now a push asked for
   * while one is in flight is only noted, and sent — from the latest state,
   * against the base the first one moved — the moment the first one is done. */
  const pushUpdate = useCallback(async (ev, uid) => {
    if (inFlightRef.current.has(ev.id)) { owedRef.current.add(ev.id); return; }
    inFlightRef.current.add(ev.id);
    try {
      await pushUpdateOnce(ev, uid);
    } finally {
      inFlightRef.current.delete(ev.id);
      // As a (short) debounce: after the state the first push set has
      // rendered (pushNow reads eventsRef), and flushed like any other on
      // pagehide or a hidden tab.
      if (owedRef.current.delete(ev.id)) {
        clearTimeout(syncTimers.current[ev.id]);
        syncTimers.current[ev.id] = setTimeout(() => { delete syncTimers.current[ev.id]; pushNowRef.current?.(ev.id); }, 250);
      }
    }
  }, [pushUpdateOnce]);

  /* A create whose row turned out to exist already (33c — the first create
   * landed, its response was lost). The row is merged with the local copy
   * exactly as a row read at load would be — it may have been edited
   * elsewhere since — and what this device holds beyond it is then pushed
   * (loadedTick → pushUnpushed, after the merge has rendered). In place, so
   * the event keeps its position in the list. */
  const adoptRow = useCallback((id, adopted) => {
    setEvents(prev => prev.map(e => (e.id === id ? (mergeCloudWithLocal([e], [adopted])[0] ?? e) : e)));
    setLoadedTick(t => t + 1);
  }, []);

  const addEvent = useCallback((ev) => {
    const normalized = normalizeEvent(ev);
    // Apply locally first so the UI is instant.
    setEvents(prev => [normalized, ...prev]);

    const currentUser = userRef.current;
    // Paused: kept here, uploaded by pushUnpushed once the account is back.
    if (!currentUser || !isSupabaseConfigured || pausedRef.current) return;
    if (otherTabAccount(currentUser.id)) return;

    setSyncStatus(SYNC_STATUS.SYNCING);
    creatingRef.current.add(normalized.id);
    createCloudEvent(normalized, currentUser.id)
      .then(created => {
        creatingRef.current.delete(normalized.id);
        // If the event was deleted while this create was in flight, the local
        // copy is already gone — delete the just-created cloud row so it can't
        // reappear on the next hydration, instead of adding it back.
        const wasDeleted = pendingDeletes.current.delete(normalized.id);
        if (created) {
          const { cloudId, version } = created;
          if (wasDeleted) {
            sendCloudDelete(cloudId, currentUser.id);
          } else if (created.adopted) {
            adoptRow(normalized.id, created.adopted);
          } else {
            const base = syncBaseOf(normalized);
            setEvents(prev => prev.map(e =>
              e.id === normalized.id ? { ...e, cloudId, syncedVersion: version, syncBase: base } : e));
            // Push any edits that arrived during the round-trip so the cloud row stays current.
            const latest = eventsRef.current.find(e => e.id === normalized.id);
            if (latest) pushUpdate({ ...latest, cloudId, syncedVersion: version }, currentUser.id);
          }
        }
        setSyncStatus(SYNC_STATUS.SYNCED);
      })
      .catch((err) => {
        creatingRef.current.delete(normalized.id);
        pendingDeletes.current.delete(normalized.id); // create failed → no orphan to clean
        writeFailed(err, normalized.id, currentUser.id, normalized.version);
      });
  }, [pushUpdate, adoptRow, otherTabAccount, writeFailed]);

  // `localOnly` (195.7c): the server already let go — a shared event this
  // account just left — so nothing is sent, the copy here only goes.
  const removeEvent = useCallback((id, { localOnly = false } = {}) => {
    // Capture cloudId before removing from state.
    const ev = eventsRef.current.find(e => e.id === id);

    // Cancel any in-flight debounced update for this event.
    clearTimeout(syncTimers.current[id]);
    delete syncTimers.current[id];

    setEvents(prev => prev.filter(e => e.id !== id));

    const currentUser = userRef.current;
    if (!currentUser || !isSupabaseConfigured || localOnly) return;
    // 195.7c — an event shared with this account is its owner's: "delete" here
    // is leaving it. Only the owner deletes it (the server refuses anyone
    // else). If leaving fails — offline — it is still the owner's and still
    // shared, and the next read brings it back: the recoverable side.
    if (ev?.cloudId && isSharedWithMe(ev, currentUser.id)) {
      leaveEvent(ev.cloudId).catch(() => { /* comes back on the next read */ });
      return;
    }
    if (ev?.cloudId) {
      // The dashboard does not offer a paid event's delete; a device whose
      // purchases had not loaded yet can still send one. The server refuses
      // it, and the event comes straight back with the reason.
      sendCloudDelete(ev.cloudId, currentUser.id, (err) => {
        setEvents(prev => prev.some(e => e.id === ev.id) ? prev : [...prev, ev]);
        notify(paidDeleteRefusalText(err));
      });
    } else if (ev) {
      // No cloudId yet — its initial create may still be in flight. Flag it so
      // the create handler deletes the orphaned cloud row when it resolves.
      pendingDeletes.current.add(id);
    }
  }, [notify]);

  /* One event's cloud write, now. The debounce below calls it 1.5 s after the
   * last edit; so do the moments a phone is about to stop running this tab —
   * hidden, closed — and the moment the network comes back (third review
   * 30.9, סב46). Before, an edit made inside the debounce and then the tab
   * closed was never sent at all, and an offline edit waited for the NEXT edit
   * after the signal returned; the load did not push either. */
  const pushNow = useCallback((id) => {
    const ev          = eventsRef.current.find(e => e.id === id);
    const currentUser = userRef.current;
    if (!ev || !currentUser || !isSupabaseConfigured || pausedRef.current) return;
    if (eventsForRef.current !== currentUser.id) return;
    // Refused on permission already: the same request cannot pass (said once).
    if (refusedRef.current.has(id)) return;
    if (otherTabAccount(currentUser.id)) return;

    // No cloudId means the initial create failed — offline on the train, say.
    // Without a retry the event stayed local-only for good: every later edit
    // hit this early return, so an hour of guest entry existed on exactly one
    // browser and vanished with its cache. Retry the create on the next edit.
    if (!ev.cloudId) {
      // This retry is the same operation as addEvent's create and needs the
      // same two guards, which it did not have:
      //
      //   • in-flight: two edits 1500ms apart during a slow create fired a
      //     SECOND create for one event. The unique token indexes turn that
      //     into an error rather than a duplicate row, so it surfaced as a
      //     spurious "sync failed" AND the second snapshot was never pushed.
      //   • pendingDeletes: an event deleted while the retry was in flight
      //     left an orphaned cloud row that came back on the next hydration.
      if (creatingRef.current.has(id)) return;
      creatingRef.current.add(id);
      setSyncStatus(SYNC_STATUS.SYNCING);
      createCloudEvent(ev, currentUser.id)
        .then(created => {
          creatingRef.current.delete(id);
          const wasDeleted = pendingDeletes.current.delete(id);
          if (!created) { setSyncNote(null); setSyncStatus(SYNC_STATUS.ERROR); return; }
          const { cloudId, version } = created;
          if (wasDeleted) {
            sendCloudDelete(cloudId, currentUser.id);
            setSyncStatus(SYNC_STATUS.SYNCED);
            return;
          }
          if (created.adopted) {
            adoptRow(id, created.adopted);
            setSyncStatus(SYNC_STATUS.SYNCED);
            return;
          }
          const base = syncBaseOf(ev);
          setEvents(prev => prev.map(e =>
            e.id === id ? { ...e, cloudId, syncedVersion: version, syncBase: base } : e));
          // Push whatever arrived during the round-trip, exactly as addEvent
          // does — without this the edit that TRIGGERED the retry was the one
          // change the cloud never received.
          const latest = eventsRef.current.find(e => e.id === id);
          if (latest) pushUpdate({ ...latest, cloudId, syncedVersion: version }, currentUser.id);
          setSyncStatus(SYNC_STATUS.SYNCED);
        })
        .catch((err) => {
          creatingRef.current.delete(id);
          pendingDeletes.current.delete(id); // create failed → no orphan to clean
          writeFailed(err, id, currentUser.id, ev.version);
        });
      return;
    }

    // The cloud already holds this exact version — the same predicate the
    // sign-out prune trusts (isCloudBacked). A debounce that fired for a patch
    // which changed nothing has nothing to send (סב56).
    if (ev.version === ev.syncedVersion) return;
    setSyncStatus(SYNC_STATUS.SYNCING);
    pushUpdate(ev, currentUser.id);
  }, [pushUpdate, adoptRow, otherTabAccount, writeFailed]);
  const pushNowRef = useRef(pushNow);
  useEffect(() => { pushNowRef.current = pushNow; }, [pushNow]);

  // Send what is pending: every debounce still running, and every event this
  // device holds that the cloud does not (version ahead of the base).
  const flushPending = useCallback(() => {
    for (const id of Object.keys(syncTimers.current)) {
      clearTimeout(syncTimers.current[id]);
      delete syncTimers.current[id];
      pushNowRef.current(id);
    }
  }, []);
  // Events the cloud already has a row for, and every event of this account
  // that has none yet: a draft carried in by signing up from inside it (33d),
  // or a create that failed. A failed create used to wait for the next edit of
  // THAT event — an event the host only looked at stayed on one device for
  // good, and the other device showed a different list (owner 11.12). Events
  // offered from the logged-out bucket are not in this list until accepted.
  const pushUnpushed = useCallback(() => {
    for (const e of eventsRef.current) {
      if (syncTimers.current[e.id]) continue;
      if (!e.cloudId) { carriedRef.current.delete(e.id); pushNowRef.current(e.id); continue; }
      if (e.version !== e.syncedVersion) pushNowRef.current(e.id);
    }
  }, []);
  // After each load from the cloud (loadedTick), once the merge has rendered.
  useEffect(() => { if (loadedTick) pushUnpushed(); }, [loadedTick, pushUnpushed]);
  // Back in the foreground (the phone unlocked, the tab picked up again): read
  // the cloud again. The account's events were read once per sign-in or page
  // load, so a phone left open showed the event list as it was hours ago —
  // an event added on the computer never appeared (owner 11.12). Same merge
  // as the load (newest wins, this device's unpushed work kept); not more
  // than every 20 seconds, and not while this device's own pushes are out.
  const refreshFromCloud = useCallback(async (force = false) => {
    const uid = userRef.current?.id;
    if (!uid || !isSupabaseConfigured || loadedForRef.current !== uid || pausedRef.current) return false;
    if (!force && Date.now() - lastFetchRef.current < 20000) return false;
    if (inFlightRef.current.size || creatingRef.current.size || Object.keys(syncTimers.current).length) return false;
    if (readingRef.current) return false;
    lastFetchRef.current = Date.now();
    readingRef.current = true;
    try {
      const fetchedAt = Date.now();
      let fetched;
      try { fetched = await fetchCloudEvents(uid); } finally { readingRef.current = false; }
      if (ownerRef.current !== uid) return true;
      // Read with another tab's account: it sees none of these rows, and an
      // empty answer is not a deletion.
      if (otherTabAccount(uid)) return true;
      const authoritative = completeRead(fetched);
      setCloudCapped(!authoritative);
      const cloudEvents = withoutPendingDeletes(uid, fetched,
        { authoritative, fetchedAt, retry: (id) => sendCloudDelete(id, uid) });
      notify(droppedNotice(droppedByCloud(eventsRef.current, cloudEvents, { cloudIsAuthoritative: authoritative, fetchedAt }), uid)
        || restoredNotice(eventsRef.current, cloudEvents));
      setEvents(prev => mergeCloudWithLocal(prev, cloudEvents, { cloudIsAuthoritative: authoritative, fetchedAt }));
      takeSharedFrom(fetched, uid);
      if (loadFailedRef.current) { setLoadFailed(false); setSyncStatus(SYNC_STATUS.SYNCED); }
      setLoadedTick(t => t + 1);
    } catch { /* offline — the retry below, or the next return to the foreground, tries again */ }
    return true;
  }, [notify, otherTabAccount, takeSharedFrom]);
  useEffect(() => {
    // Back in front: read the cloud, and send what is owed. When the read is
    // throttled or skipped, still send (audit PWA-02: a push that failed on
    // broken wifi waited for the next edit; the phone showed nothing).
    const onShow = () => {
      if (document.visibilityState !== "visible") return;
      refreshFromCloud().then(read => { if (!read) pushUnpushed(); });
    };
    const onFocus = () => { refreshFromCloud().then(read => { if (!read) pushUnpushed(); }); };
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", onFocus);
    };
  }, [refreshFromCloud, pushUnpushed]);

  /* Failed writes and a failed load are retried on their own (audit PWA-02,
   * SY-03, SY-07): 5 s, 15 s, then every minute while it keeps failing. Before,
   * a failure waited for the next edit, the next reload or a real "online"
   * event — none of which comes while the phone sits on venue wifi that is up
   * but broken. A server ceiling (syncNote) is not retried: it cannot pass. */
  const failing = (syncStatus === SYNC_STATUS.ERROR && !syncNote) || loadFailed;
  const syncStatusRef = useRef(syncStatus);
  useEffect(() => { syncStatusRef.current = syncStatus; }, [syncStatus]);
  // The attempt count lives OUTSIDE the effect (resync check, 11.12): each
  // retry passes through SYNCING, which ends the effect, and a count kept
  // inside it restarted at the 5 s step every time — 720 requests an hour per
  // device against a server that kept refusing. Only a success resets it.
  const retryCountRef = useRef(0);
  useEffect(() => {
    if (syncStatus === SYNC_STATUS.SYNCED && !loadFailed) retryCountRef.current = 0;
  }, [syncStatus, loadFailed]);
  useEffect(() => {
    if (!failing || paused) return;
    const BACKOFF = [5000, 15000, 60000, 120000, 300000];
    let timer;
    const tick = () => {
      if (syncStatusRef.current !== SYNC_STATUS.ERROR && !loadFailedRef.current) return;
      retryCountRef.current += 1;
      if (loadFailedRef.current) refreshFromCloud(true);
      else pushUnpushed();
      timer = setTimeout(tick, BACKOFF[Math.min(retryCountRef.current, BACKOFF.length - 1)]);
    };
    timer = setTimeout(tick, BACKOFF[Math.min(retryCountRef.current, BACKOFF.length - 1)]);
    return () => clearTimeout(timer);
  }, [failing, paused, refreshFromCloud, pushUnpushed]);

  // Signed back in after the session was lost: read, and send what was done
  // meanwhile.
  const wasPaused = useRef(paused);
  useEffect(() => {
    if (wasPaused.current && !paused) {
      // A new session — what was refused under the old one may pass now.
      refusedRef.current.clear();
      refreshFromCloud(true).then(read => { if (!read) pushUnpushed(); });
    }
    wasPaused.current = paused;
  }, [paused, refreshFromCloud, pushUnpushed]);

  // While the app stays in front, read again every two minutes (resync check:
  // a computer left open on the guest list never saw the phone's change until
  // it was switched away and back). Same throttle and same skip-while-pushing
  // as the return to the foreground.
  useEffect(() => {
    if (!userId || !isSupabaseConfigured) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") refreshFromCloud();
    }, 120000);
    return () => clearInterval(id);
  }, [userId, refreshFromCloud]);

  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") flushPending(); };
    const onOnline = () => {
      flushPending(); pushUnpushed();
      if (loadFailedRef.current) refreshFromCloud(true);
      const uid = userRef.current?.id;
      if (uid && isSupabaseConfigured) readPendingDeletes(uid).forEach(id => sendCloudDelete(id, uid));
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flushPending);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flushPending);
      window.removeEventListener("online", onOnline);
    };
  }, [flushPending, pushUnpushed, refreshFromCloud]);

  /* Live sync of the events with two managers (195, decision 20). The other
   * manager saved: read that one row and merge it, as every read does —
   * unless this device has a save of the same event pending or on the wire:
   * that save then meets the version check, and the conflict path re-reads
   * and merges (nothing is lost either way). "X עדכנ/ה את האירוע" once a
   * minute per event at most — the other side saves every 1.5 s while typing. */
  const toldAtRef = useRef(new Map());   // cloudId → when the note was last said
  const whoRef    = useRef(new Map());   // cloudId → the other manager's email
  const onPing = useCallback(async (ping) => {
    const uid = userRef.current?.id;
    if (!uid || ownerRef.current !== uid || pausedRef.current) return;
    const local = eventsRef.current.find(e => e.cloudId === ping.event_id);
    if (!pingIsNews(ping, local)) return;
    if (local && (syncTimers.current[local.id] || inFlightRef.current.has(local.id))) return;
    let row;
    try { row = await fetchCloudEvent(ping.event_id); } catch { return; /* the next read brings it */ }
    if (!row || ownerRef.current !== uid) return;
    setEvents(prev => mergeCloudWithLocal(prev, [row], { fetchedAt: Date.now() }));
    setLoadedTick(t => t + 1);
    if (!ping.updated_by || ping.updated_by === uid) return;   // this account, on another device
    const now = Date.now();
    if (now - (toldAtRef.current.get(ping.event_id) || 0) < 60000) return;
    toldAtRef.current.set(ping.event_id, now);
    let who = whoRef.current.get(ping.event_id);
    if (who === undefined) {
      try {
        const info = await listManagers(ping.event_id);
        who = (info?.managers || []).find(m => !m.is_me)?.email || "";
      } catch { who = ""; }
      whoRef.current.set(ping.event_id, who);
    }
    notify(updatedByText(who), "ok");
  }, [notify]);
  const onPingRef = useRef(onPing);
  useEffect(() => { onPingRef.current = onPing; }, [onPing]);
  const sharedKey = userId && !paused && isSupabaseConfigured && shared.for === userId ? [...shared.ids].sort().join(",") : "";
  useEffect(() => {
    if (!sharedKey) return;
    whoRef.current.clear();
    return subscribeSharedPings(sharedKey.split(","), (p) => onPingRef.current(p));
  }, [sharedKey]);

  const patchEventById = useCallback((id, patch) => {
    // Internal cloudId-only patches must not bump updatedAt/version or trigger
    // a cloud write — the row was just created by addEvent.
    const isOnlyCloudId =
      patch !== null &&
      typeof patch === "object" &&
      !Array.isArray(patch) &&
      Object.keys(patch).length === 1 &&
      "cloudId" in patch;

    if (isOnlyCloudId) {
      setEvents(prev => prev.map(e => e.id === id ? { ...e, cloudId: patch.cloudId } : e));
      return;
    }

    setEvents(prev => prev.map(e => {
      if (e.id !== id) return e;
      const patched = typeof patch === "function"
        ? patch(e)
        : Object.assign({}, e, patch);
      // A function patch that hands the row back untouched changed nothing —
      // no new version, no updatedAt, nothing owed to the cloud (סב56).
      if (patched === e) return e;
      return updateEventTimestamp(withTombstones(e, freeDeclinedSeats(e, patched)));
    }));

    // Debounce cloud writes so rapid-fire patches (e.g. typing in a field)
    // don't generate one request per keystroke.
    clearTimeout(syncTimers.current[id]);
    syncTimers.current[id] = setTimeout(() => { delete syncTimers.current[id]; pushNowRef.current(id); }, 1500);
  }, []);

  /**
   * The banner's two answers to the offered drafts (33d). Accept moves them
   * into this account (the caller uploads them); decline leaves them in the
   * logged-out bucket, where they still open logged out, and never offers them
   * to this account again. Both are no-ops for a draft that has gone meanwhile.
   */
  const adoptGuestDrafts = useCallback(() => {
    const uid = ownerRef.current;
    if (!uid) return [];
    const have = new Set(eventsRef.current.map(e => e.id));
    const taken = takeGuestDrafts(hydration.drafts.map(e => e.id), uid).filter(e => !have.has(e.id));
    if (taken.length) setEvents(prev => [...prev, ...taken.filter(t => !prev.some(e => e.id === t.id))]);
    setHydration(h => ({ ...h, drafts: [] }));
    return taken;
  }, [hydration.drafts]);
  const declineGuestDrafts = useCallback(() => {
    const uid = ownerRef.current;
    if (uid) addDeclinedDrafts(uid, hydration.drafts.map(e => e.id));
    setHydration(h => ({ ...h, drafts: [] }));
  }, [hydration.drafts]);

  /**
   * Is `events` the list a route guard is allowed to draw conclusions from?
   *
   * A guard cannot use `syncStatus` alone. It starts LOCAL_ONLY, and between
   * "auth resolved a user" and "the hydration effect swapped in that user's
   * bucket" there is at least one render where a logged-in host's own events
   * are simply not in state yet — `events` still holds the pre-login guest
   * view. A guard that redirects in that window sends every bookmarked event
   * URL to the dashboard. Measured: /events/:id/seating, /share and 14 more did
   * exactly that on every full page load; /entrance and /checkin did not, and
   * the only difference was that those two were already given the auth flag.
   *
   * Logged out, this is simply true: there is nothing left to wait for, and the
   * guest bucket is already in state from the initial `useState`.
   */
  const eventsReady = userId ? hydratedFor === userId : true;

  const retryLoad = useCallback(() => { refreshFromCloud(true); }, [refreshFromCloud]);

  /**
   * After a restore on the server (195.7a) — a version put back, or an event
   * taken out of "אירועים שנמחקו": read that one row and take it in now,
   * rather than waiting for the next read. A save of this event still waiting
   * on the debounce then finds nothing owed — the restored copy is taken whole,
   * in step with the server — and sends nothing (useEvents.restore.test.jsx).
   * The mark of a delete sent from this device is dropped too, or the row of
   * an event just taken out of the bin stays hidden here for up to a day.
   * Resolves true when the row was taken in; throws when it could not be read.
   */
  const adoptRestored = useCallback(async (cloudId) => {
    const uid = userRef.current?.id;
    if (!uid || !cloudId || !isSupabaseConfigured) return false;
    forgetDelete(uid, cloudId);
    const row = await fetchCloudEvent(cloudId);
    if (!row || ownerRef.current !== uid) return false;
    setEvents(prev => mergeCloudWithLocal(prev, [row], { fetchedAt: Date.now() }));
    return true;
  }, []);

  return { events, addEvent, removeEvent, patchEventById, syncStatus, syncNote, syncErrorSaid, refusedIds, syncNotice, eventsReady, cloudCapped, loadFailed, retryLoad, adoptRestored,
           guestDrafts: hydration.drafts, adoptGuestDrafts, declineGuestDrafts };
}
