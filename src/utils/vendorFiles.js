import { supabase, isSupabaseConfigured } from "../lib/supabase.js";
import { uid } from "./uid.js";

/* ── A vendor's files (169, owner 12.12: "זה רק להעלות קובץ") ────────────────
 *
 * A quote, a contract, a menu — a PDF or a photo, attached to one vendor.
 *
 * PRIVATE, unlike every other file the app stores. The event-site and album
 * buckets are public-read because guests open them; a contract with a price on
 * it is the host's alone. So the bucket is private, every read is a short-lived
 * signed URL, and RLS lets only the event's owner write, list, read or delete —
 * supabase/migrations/20261212000169_vendor_files.sql.
 *
 * Layout, keyed by events.id like the other two buckets (the policies check
 * the FIRST folder against an event the caller owns):
 *
 *   vendor-files  <eventId>/<vendorId>/<time>-<random>.<ext>
 *
 * The event carries only the reference — path, name, size, type, addedAt — on
 * the vendor row (`vendor.files`), so it syncs and merges with the row and no
 * bytes ride in the payload or in localStorage.
 *
 * Deleting the event removes the whole `<eventId>/` folder (eventFiles.js).
 * The nightly photo purge does NOT touch this bucket: a contract is still
 * needed after the party, and it costs a few hundred KB, not a gallery.
 * ─────────────────────────────────────────────────────────────────────────── */

import {
  VENDOR_FILES_BUCKET, SIGNED_URL_SECONDS, checkVendorFile, vendorFileKind, vendorFilePath, vendorFileRefs,
} from "./vendorFileRefs.js";

export {
  VENDOR_FILES_BUCKET, VENDOR_FILE_MAX_BYTES, VENDOR_FILES_PER_VENDOR, VENDOR_FILE_ACCEPT,
  checkVendorFile, vendorFileKind, vendorFilePath, vendorFileRefs, isVendorFileRef, formatBytes,
} from "./vendorFileRefs.js";

const notConfigured = () => !isSupabaseConfigured || !supabase;

/**
 * Upload one file for one vendor; returns the reference to store on the row.
 * Throws with a Hebrew sentence on anything the host can act on.
 */
export async function uploadVendorFile(cloudId, vendorId, file) {
  if (notConfigured()) throw new Error("כדי לצרף קבצים צריך חשבון");
  if (!cloudId) throw new Error("האירוע עוד לא נשמר בחשבון — נסו שוב בעוד רגע");
  const bad = checkVendorFile(file);
  if (bad) throw new Error(bad);
  const kind = vendorFileKind(file);

  // As in sitePhotos.js: with no session the upload goes out as ANON and comes
  // back as "row-level security" — true and useless. Say what is wrong instead.
  let sessionKnownMissing = false;
  try {
    const { data } = await supabase.auth.getSession();
    sessionKnownMissing = !data?.session;
  } catch { /* unknown — let the upload decide */ }
  if (sessionKnownMissing) throw new Error("החיבור לחשבון פג — התחברו מחדש כדי לצרף קבצים");

  const path = vendorFilePath(cloudId, vendorId, kind.ext);
  const { error } = await supabase.storage.from(VENDOR_FILES_BUCKET)
    .upload(path, file, { cacheControl: "3600", upsert: false, contentType: kind.type });
  if (error) {
    // The policy refuses for two reasons the message cannot tell apart: not
    // the owner (a session that died between the check and the write) or a
    // full folder (VENDOR_FILES_PER_EVENT on the server). Both are named.
    const refused = /row-level security|policy|unauthorized|403/i.test(error.message || "");
    throw new Error(refused
      ? "השרת לא שמר את הקובץ. אם לאירוע כבר 200 קבצים — מחקו קובץ ישן; אחרת התחברו מחדש ונסו שוב."
      : "ההעלאה לא הצליחה — בדקו את החיבור ונסו שוב");
  }
  const name = (typeof file.name === "string" && file.name.trim()) ? file.name.trim().slice(0, 200) : `קובץ.${kind.ext}`;
  return { id: uid(), path, name, size: file.size, type: kind.type, addedAt: new Date().toISOString() };
}

/** A short-lived URL for one private file. Throws when there is none. */
export async function signedVendorFileUrl(path) {
  if (notConfigured()) throw new Error("כדי לפתוח קבצים צריך חשבון");
  const { data, error } = await supabase.storage.from(VENDOR_FILES_BUCKET).createSignedUrl(path, SIGNED_URL_SECONDS);
  if (error || !data?.signedUrl) throw new Error("הקובץ לא נפתח — בדקו את החיבור ונסו שוב");
  return data.signedUrl;
}

/**
 * Open a private file in a new tab.
 *
 * The tab is opened FIRST, inside the tap, and pointed at the URL once it
 * arrives: Safari on an iPhone blocks a window.open that comes after an
 * await, so opening only when the signed URL is back silently did nothing.
 * Where even the empty tab is refused, the page itself goes to the file.
 */
export async function openVendorFile(path, { open = (...a) => window.open(...a), assign = (u) => window.location.assign(u) } = {}) {
  const win = open("", "_blank");
  try {
    const url = await signedVendorFileUrl(path);
    if (win && !win.closed) {
      // The new tab must not be able to reach back into this one.
      try { win.opener = null; } catch { /* cross-origin already */ }
      win.location.href = url;
    } else {
      assign(url);
    }
    return url;
  } catch (e) {
    try { win?.close(); } catch { /* gone */ }
    throw e;
  }
}

/** Remove one file the host deleted. Throws when the server refused, so the
 *  reference stays and the host can try again — a document they asked to
 *  delete must not quietly stay on the server. */
export async function deleteVendorFile(path) {
  if (notConfigured()) throw new Error("כדי למחוק קבצים צריך חשבון");
  const { error } = await supabase.storage.from(VENDOR_FILES_BUCKET).remove([path]);
  if (error) throw new Error("המחיקה לא הצליחה — בדקו את החיבור ונסו שוב");
}

/** A deleted vendor's files. Best effort: the row is already gone, and the
 *  event's own delete sweeps the whole folder anyway. */
export async function deleteVendorFiles(refs) {
  const paths = vendorFileRefs(refs).map(r => r.path);
  if (!paths.length || notConfigured()) return false;
  try {
    const { error } = await supabase.storage.from(VENDOR_FILES_BUCKET).remove(paths);
    return !error;
  } catch { return false; }
}
