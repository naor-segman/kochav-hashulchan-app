import { useEffect } from "react";
import { uploadSitePhoto } from "../../utils/sitePhotos.js";
import { embeddedPhotos, replacePhoto, dataUrlToBlob } from "../../utils/embeddedPhotos.js";

/* A photo that failed is not retried for this long in this tab — a bucket
   that refuses it will refuse it again a second later. */
const RETRY_MS = 10 * 60 * 1000;
const failedAt = new Map();
// Uploads under way, across renders: the same photo is never sent twice.
const inFlight = new Set();
const keyOf = (d) => `${d.length}:${d.slice(-48)}`;

/**
 * Moves photos embedded in the active event (data: URLs) to Storage once the
 * event has a cloud row, and puts the URL in their place (192 SI-07). Renders
 * nothing; mounted once around the event's screens, so it runs whichever
 * screen the host opens after signing up or after a failed upload.
 *
 * One at a time, and only what is still embedded when each upload returns.
 * A failure leaves the photo as it is — still shown, still in the event —
 * and is tried again later.
 */
export default function EmbeddedPhotoSweep({ ev, patchEvent, upload = uploadSitePhoto }) {
  const cloudId = ev?.cloudId || null;
  const pending = cloudId ? embeddedPhotos(ev) : [];
  const sig = pending.map(keyOf).join("|");

  useEffect(() => {
    if (!cloudId || !sig) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const now = Date.now();
    const todo = pending.filter(d => !inFlight.has(keyOf(d)) && !(now - (failedAt.get(keyOf(d)) || 0) < RETRY_MS));
    if (!todo.length) return;
    let live = true;
    (async () => {
      for (const d of todo) {
        // Each replacement re-renders with a new list and starts a fresh
        // pass; this one stops before its next upload.
        if (!live) break;
        const k = keyOf(d);
        if (inFlight.has(k)) continue;
        const parsed = dataUrlToBlob(d);
        if (!parsed) { failedAt.set(k, Date.now()); continue; }
        inFlight.add(k);
        try {
          const url = await upload(cloudId, parsed.blob, parsed.ext);
          if (typeof url === "string" && url) patchEvent(e => replacePhoto(e, d, url));
          else failedAt.set(k, Date.now());
        } catch {
          failedAt.set(k, Date.now());
        } finally {
          inFlight.delete(k);
        }
      }
    })();
    return () => { live = false; };
    // `pending` is described by `sig`; re-running on its identity would start
    // over on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudId, sig, patchEvent, upload]);

  return null;
}
