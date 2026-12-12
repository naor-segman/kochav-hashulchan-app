/* The pure half of a vendor's files (169): limits, kinds, paths and the shape
 * of a reference. No network here, so normalizeEvent can use it without
 * pulling the Supabase client into every module that loads an event.
 * The network half is vendorFiles.js. */

export const VENDOR_FILES_BUCKET = "vendor-files";

/** 10 MB — a scanned contract or a phone photo of a quote fits with room. Same
 *  number as the bucket's file_size_limit, so the server refuses what this does. */
export const VENDOR_FILE_MAX_BYTES = 10 * 1024 * 1024;

/** Per vendor, in the app. The server caps the event's folder separately. */
export const VENDOR_FILES_PER_VENDOR = 20;

/** Seconds a signed URL lives: long enough to open, short enough not to share. */
export const SIGNED_URL_SECONDS = 300;

// Extension → stored content type. HEIC is accepted because an iPhone photo may
// arrive as one (a Mac's file picker, or a phone that does not convert); the
// picker does not ASK for it, so iOS converts camera-roll photos to JPEG.
const TYPES = {
  pdf: "application/pdf",
  jpg: "image/jpeg", jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic", heif: "image/heif",
};
const EXT_OF = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  "image/heic": "heic", "image/heif": "heif" };

/** What the file input offers. HEIC deliberately absent — see TYPES. */
export const VENDOR_FILE_ACCEPT = "application/pdf,.pdf,image/jpeg,image/png,image/webp";

/** `{ ext, type }` for a file the app accepts, or null. A browser that reports
 *  no type (some do for HEIC, some for a PDF from a cloud drive) is judged by
 *  the name's extension. */
export function vendorFileKind(file) {
  if (!file) return null;
  const name = typeof file.name === "string" ? file.name : "";
  const dot = name.lastIndexOf(".");
  const nameExt = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  const reported = typeof file.type === "string" ? file.type.toLowerCase() : "";
  if (reported && EXT_OF[reported]) {
    // The name's own extension when it agrees with the type ("jpeg" stays jpeg).
    const ext = TYPES[nameExt] === reported ? nameExt : EXT_OF[reported];
    return { ext, type: reported };
  }
  if (reported && reported !== "application/octet-stream") return null;
  return TYPES[nameExt] ? { ext: nameExt, type: TYPES[nameExt] } : null;
}

/** "850 KB", "2.4 MB" — Latin units, as the phone's own file list shows them. */
export function formatBytes(n) {
  const b = Number(n);
  if (!Number.isFinite(b) || b <= 0) return "";
  if (b < 1024) return "1 KB";
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  const mb = b / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** null when the file can be attached, else the sentence to show. */
export function checkVendorFile(file) {
  if (!file || !(Number(file.size) > 0)) return "הקובץ ריק — בחרו קובץ אחר";
  if (!vendorFileKind(file)) return "אפשר לצרף רק PDF או תמונה (JPG, PNG, WEBP, HEIC)";
  if (file.size > VENDOR_FILE_MAX_BYTES) {
    return `הקובץ גדול מדי (${formatBytes(file.size)}). אפשר לצרף קובץ עד 10 MB.`;
  }
  return null;
}

// A vendor id from uid() is a uuid; anything older or odder is made safe for a
// storage key rather than refused.
const safeSegment = (s) => String(s ?? "").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64) || "v";

/**
 * The object path. The FIRST folder is the event's cloud id — the only thing the
 * policies check — and the original file name is NOT in it: storage keys refuse
 * some characters and a Hebrew name is percent-encoded noise in every URL. The
 * name is kept on the reference instead.
 */
export function vendorFilePath(cloudId, vendorId, ext, now = Date.now(), rand = Math.random().toString(36).slice(2, 8)) {
  if (!cloudId) throw new Error("event has no cloud id");
  return `${cloudId}/${safeSegment(vendorId)}/${now}-${rand}.${ext}`;
}

/** A reference the app can show and open: an object with a path and a name. */
export function isVendorFileRef(x) {
  return !!x && typeof x === "object" && !Array.isArray(x)
    && typeof x.path === "string" && x.path.length > 0
    && typeof x.name === "string";
}

/** The vendor's references, anything malformed dropped (normalizeEvent). Valid
 *  entries are kept AS THE SAME OBJECTS, so a fingerprint taken before and
 *  after agrees (syncBase.js). */
export function vendorFileRefs(list) {
  return Array.isArray(list) ? list.filter(isVendorFileRef) : [];
}

