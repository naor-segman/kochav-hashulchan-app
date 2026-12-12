/** A QR download's file name: always exactly one ".png", whatever the caller
 *  passed. The announce editor passed "שמרו את התאריך.png" and the QR button
 *  appended its own — "שמרו את התאריך.png.png" (192 SI-22). */
export function pngName(name) {
  const base = String(name ?? "").trim().replace(/\.png$/i, "") || "qr";
  return base + ".png";
}
