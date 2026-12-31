import { loadState, isCloudBacked, pruneCloudBackedEvents } from "./storage.js";
import { clearAssistantHistory } from "./assistantHistory.js";

/* What else an event leaves in localStorage beside the account's bucket
 * (audit G1-07, 11.12): the shared family table's last agreed rows — names,
 * phones, notes of up to hundreds of guests — its unsent marks, and the RSVP
 * answers already applied. Keyed by the event's cloud id, outside the bucket,
 * so neither the sign-out prune nor "מחיקת נתונים מקומיים" reached them: the
 * previous account's guest list stayed readable on a shared device. */
const PREFIXES = ["kh_collab_synced:", "kh_collab_unsent:", "rsvp_applied_"];

/** Remove the side keys of these events (by cloud id). */
export function clearEventSideKeys(cloudIds) {
  for (const id of cloudIds) {
    if (!id) continue;
    for (const p of PREFIXES) { try { localStorage.removeItem(p + id); } catch { /* blocked */ } }
  }
}

/** Remove every event's side keys, and the conversation with the bot — the deliberate local wipe. */
export function clearAllEventSideKeys() {
  clearAssistantHistory();
  try {
    const doomed = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && PREFIXES.some(p => k.startsWith(p))) doomed.push(k);
    }
    doomed.forEach(k => localStorage.removeItem(k));
  } catch { /* blocked */ }
}

/**
 * The sign-out prune, plus the side keys of exactly the events it removed —
 * what the cloud provably holds, and nothing that exists only here.
 * Returns pruneCloudBackedEvents' result.
 */
export function pruneAccountFromDevice(key) {
  const gone = (loadState(key).events || []).filter(ev => isCloudBacked(ev)).map(ev => ev.cloudId);
  const r = pruneCloudBackedEvents(key);
  clearEventSideKeys(gone);
  clearAssistantHistory();   // what was asked is the account's, not the device's
  return r;
}
