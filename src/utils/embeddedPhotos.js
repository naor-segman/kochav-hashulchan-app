/**
 * Photos still embedded in an event as data: URLs, and putting a stored URL in
 * their place (192 SI-07).
 *
 * A photo added without an account — or whose upload failed — is kept inside
 * the event as base64. Nothing ever moved it to Storage afterwards, so every
 * later sync carried all of it: a one-character edit to the story sent a
 * 700KB–2.2MB PATCH (eleven data: images in payload.eventSite), on mobile data,
 * against the sync's deadline. Once the event has a cloud row, each one is
 * uploaded once and the event keeps the URL.
 *
 * The places a host photo lives: the site's cover and gallery, each
 * announcement's background and its ready-made invitation image (151), the
 * name cards' logo.
 */

const isData = (v) => typeof v === "string" && v.startsWith("data:image/");

/** Every embedded photo in the event, each once. */
export function embeddedPhotos(ev) {
  const out = new Set();
  const site = ev?.eventSite;
  if (isData(site?.coverPhoto)) out.add(site.coverPhoto);
  for (const g of Array.isArray(site?.gallery) ? site.gallery : []) if (isData(g)) out.add(g);
  for (const a of Object.values(ev?.announcements || {})) {
    if (isData(a?.photo)) out.add(a.photo);
    // 151 — a ready-made invitation image picked before the event had a cloud
    // row. A PDF is never embedded (it needs the cloud), so only images.
    if (isData(a?.ready?.src)) out.add(a.ready.src);
  }
  if (isData(ev?.cardDesign?.logo)) out.add(ev.cardDesign.logo);
  return [...out];
}

/** The event with every occurrence of `dataUrl` replaced by `url` — only
 *  where it still is (the host may have removed or replaced it meanwhile). */
export function replacePhoto(ev, dataUrl, url) {
  const swap = (v) => (v === dataUrl ? url : v);
  let next = ev;
  const site = ev?.eventSite;
  if (site && (site.coverPhoto === dataUrl || (site.gallery || []).includes(dataUrl))) {
    next = { ...next, eventSite: { ...site, coverPhoto: swap(site.coverPhoto), gallery: (site.gallery || []).map(swap) } };
  }
  const anns = ev?.announcements;
  if (anns && Object.values(anns).some(a => a?.photo === dataUrl || a?.ready?.src === dataUrl)) {
    next = { ...next, announcements: Object.fromEntries(Object.entries(anns).map(([k, a]) => {
      if (!a) return [k, a];
      let b = a.photo === dataUrl ? { ...a, photo: url } : a;
      if (b.ready?.src === dataUrl) b = { ...b, ready: { ...b.ready, src: url } };
      return [k, b];
    })) };
  }
  if (ev?.cardDesign?.logo === dataUrl) next = { ...next, cardDesign: { ...ev.cardDesign, logo: url } };
  return next;
}

/** "data:image/webp;base64,…" → { blob, ext }, or null for anything else. */
export function dataUrlToBlob(dataUrl) {
  const m = /^data:(image\/([a-z0-9.+-]+));base64,(.*)$/i.exec(String(dataUrl || ""));
  if (!m) return null;
  let bin;
  try { bin = atob(m[3]); } catch { return null; }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const sub = m[2].toLowerCase();
  const ext = sub === "jpeg" ? "jpg" : sub === "svg+xml" ? "svg" : sub;
  return { blob: new Blob([bytes], { type: m[1].toLowerCase() }), ext };
}
