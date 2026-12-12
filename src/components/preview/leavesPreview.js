/**
 * True for a click that would move the preview away from the guest's page: a
 * link that opens in the same frame and leads to another path. Hash links
 * stay; a link that opens a new tab (Waze, WhatsApp) does not move the frame.
 */
export function leavesPreview(anchor, here) {
  if (!anchor) return false;
  const target = anchor.getAttribute("target");
  if (target && target !== "_self") return false;
  const href = anchor.getAttribute("href");
  if (!href || href.startsWith("#")) return false;
  let url;
  try { url = new URL(href, here); } catch { return false; }
  return url.origin !== here.origin || url.pathname !== here.pathname;
}

