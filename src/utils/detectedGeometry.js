/**
 * The size and angle a venue map gives a table or a fixture (158), as stored in
 * the event: `len` / `wid` are fractions of the MAP'S WIDTH (the long side and
 * the short side), `angle` is degrees clockwise of the long side, 0–179.
 *
 * The detection answer carries them in percent; anything missing, zero or not
 * a number is left out rather than stored as a guess — a position without
 * them is drawn at the table's ordinary size, as before 158.
 *
 * @param {{len?: number, wid?: number, angle?: number}} det
 * @returns {{len?: number, wid?: number, angle?: number}}
 */
export function detectedGeometry(det) {
  const out = {};
  const frac = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(Math.min(v, 100) * 10) / 1000 : null);
  const len = frac(det?.len), wid = frac(det?.wid);
  if (len !== null) out.len = len;
  if (wid !== null) out.wid = Math.min(wid, len ?? wid);
  const a = det?.angle;
  if (typeof a === "number" && Number.isFinite(a)) {
    const n = ((Math.round(a) % 180) + 180) % 180;
    if (n !== 0) out.angle = n;
  }
  return out;
}
