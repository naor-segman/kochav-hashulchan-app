/**
 * 152 — what the host (or a relative on the shared table) has picked from
 * their contacts, kept ON THE DEVICE until they add it or start over.
 *
 * Owner, 11.12: "חשוב שזה ישמור את מה שהם עושים, כי למחוק את מה שעשו תמיד
 * יש להם אופציה". Going to another screen, closing the tab or the phone
 * locking must not throw away 200 swipes.
 *
 * Never sent anywhere: the contacts file is read on the device and this copy
 * stays in this browser's storage. It goes when the picks are added, when they
 * press "להתחיל מחדש", after 30 days, and — for a host draft — on sign-out
 * (a shared computer must not keep someone's address book).
 */
const PREFIX = "contactsDraft:";
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export const hostDraftKey = (eventId) => PREFIX + "event:" + eventId;
export const collabDraftKey = (token) => PREFIX + "collab:" + token;

/** @returns {{ contacts, picks, at, mode } | null} */
export function loadContactsDraft(key, storage = globalThis.localStorage, now = Date.now()) {
  if (!key) return null;
  try {
    const raw = storage?.getItem(key);
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (!d || d.v !== 1 || !Array.isArray(d.contacts) || !d.contacts.length) return null;
    if (!(now - (d.savedAt || 0) < MAX_AGE_MS)) { storage.removeItem(key); return null; }
    const ids = new Set(d.contacts.map(c => c?.id));
    const picks = {};
    for (const [id, p] of Object.entries(d.picks || {})) {
      if (!ids.has(id) || !p) continue;
      picks[id] = { count: Math.max(1, Math.min(30, Number(p.count) || 1)), text: typeof p.text === "string" ? p.text : "" };
    }
    const contacts = d.contacts
      .filter(c => c && typeof c.id === "string" && typeof c.name === "string")
      .map(c => ({ id: c.id, name: c.name, phones: Array.isArray(c.phones) ? c.phones.filter(x => typeof x === "string") : [] }));
    return {
      contacts,
      picks,
      at: Math.max(0, Math.min(contacts.length, Number(d.at) || 0)),
      mode: d.mode === "swipe" ? "swipe" : "list",
    };
  } catch {
    return null;
  }
}

export function saveContactsDraft(key, { contacts, picks, at, mode }, storage = globalThis.localStorage, now = Date.now()) {
  if (!key || !contacts?.length) return false;
  try {
    storage?.setItem(key, JSON.stringify({ v: 1, savedAt: now, contacts, picks, at, mode }));
    return true;
  } catch {
    return false;   // storage full or blocked — the picker still works, just unsaved
  }
}

export function clearContactsDraft(key, storage = globalThis.localStorage) {
  try { storage?.removeItem(key); } catch { /* blocked — nothing to clear */ }
}

/** Sign-out: every host draft on this device goes (shared-table drafts stay — they belong to no account). */
export function clearHostContactsDrafts(storage = globalThis.localStorage) {
  try {
    const keys = [];
    for (let i = 0; i < (storage?.length || 0); i++) {
      const k = storage.key(i);
      if (k && k.startsWith(PREFIX + "event:")) keys.push(k);
    }
    keys.forEach(k => storage.removeItem(k));
  } catch { /* blocked */ }
}
