/**
 * Venue-map detection, shared by the hall's "העלו את מפת האולם" (158) and the
 * sketch editor's "זיהוי שולחנות אוטומטי" — one request, one way to read its
 * failures, one way to turn the answer into tables.
 */
import { detectedTableNames } from "./tableNames.js";
import { aspectOf } from "./eventHelpers.js";
import { readFunctionFailure, functionFailureMessage } from "./functionError.js";
import { detectedGeometry } from "./detectedGeometry.js";
import { TABLE_SHAPES } from "../data/constants.js";
import { uid } from "./uid.js";

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * Ask the detect-floor-plan function to read a stored sketch.
 *
 * @param {object} supabase       the client
 * @param {string} image          the sketch as a data URL
 * @param {{width:number,height:number}|null} size  its pixel size
 * @returns {Promise<{ok: true, data: object} | {ok: false, level: "warn"|"err", message: string}>}
 */
export async function requestDetection(supabase, image, size) {
  const [head, base64] = String(image || "").split(",");
  if (!base64) return { ok: false, level: "err", message: "אין תמונה לזהות" };
  // The type the data URL says it is, and its pixel size: the model is asked
  // for positions in pixels of exactly this image (158).
  const mimeType = /^data:(image\/(?:jpeg|png|webp|gif));/.exec(head)?.[1] ?? "image/jpeg";
  try {
    const { data, error } = await supabase.functions.invoke("detect-floor-plan", {
      body: { imageBase64: base64, mimeType, ...(size ?? {}) },
    });
    // NOT `if (error) throw error` — the body is the only part that says what
    // happened (utils/functionError.js).
    const failure = await readFunctionFailure(error, data);
    // A ceiling, a hall too big for one answer, or a picture that is not a
    // hall: limits with a next step, not faults of the host's.
    if (failure?.code === "rate_limited") {
      return { ok: false, level: "warn", message: failure.note || "יותר מדי בקשות זיהוי. נסו שוב בעוד שעה." };
    }
    if (failure?.code === "too_many_tables") {
      return { ok: false, level: "warn", message: failure.note || "האולם גדול מכדי לזהות אותו בבת אחת. נסו לצלם אותו בחלקים." };
    }
    if (failure) return { ok: false, level: "err", message: "שגיאה בזיהוי: " + functionFailureMessage(failure) };
    if (!data?.tables?.length) {
      return { ok: false, level: "warn", message: data?.note || "לא זוהו שולחנות. נסו תמונה ברורה יותר." };
    }
    return { ok: true, data };
  } catch (err) {
    return { ok: false, level: "err", message: "שגיאה בזיהוי: " + (err?.message || String(err)) };
  }
}

/**
 * The detection's tables and fixtures written into an event.
 *
 *   replace: false — added next to the tables already there (the sketch
 *                    editor's behaviour since 156);
 *   replace: true  — the map IS the hall: the old tables, their positions and
 *                    the fixtures go; seats at the old tables return to the
 *                    waiting list and their locks are released, exactly as
 *                    deleting each table would (TableBuilderScreen.removeTable).
 *
 * Names follow the venue's numbering (detectedTableNames), never a duplicate.
 * Pure: ids are the detection's own when it carries them, else from `newId`.
 *
 * @param {object} e    the event
 * @param {object} det  the detection (function response)
 * @param {{replace?: boolean, newId?: () => string}} [opts]
 */
export function applyDetection(e, det, { replace = false, newId = uid } = {}) {
  const found = Array.isArray(det?.tables) ? det.tables : [];
  const kept  = replace ? [] : (e.tables || []);
  const names = detectedTableNames(kept, found.map(t => t.label ?? null));
  // An id the detection already carries is kept: the confirm screen gives
  // each detected table one, so its preview and the final write agree.
  const ids   = found.map(t => (typeof t.id === "string" && t.id) || newId());

  const added = found.map((t, i) => {
    const shape = TABLE_SHAPES.some(s => s.value === t.shape) ? t.shape : undefined;
    return {
      id: ids[i],
      name: names[i],
      capacity: Number.isFinite(t.seats) && t.seats > 0 ? Math.round(t.seats) : 8,
      // The same pairing HallBuilder's "שולחן אחר" uses: a long table is a knight's.
      type: shape === "rect" ? "knight" : "regular",
      ...(shape ? { shape } : {}),
    };
  });

  const keptIds = new Set(kept.map(t => t.id));
  const oldPositions = e.floorPlan?.tablePositions ?? {};
  const tablePositions = replace ? {} : { ...oldPositions };
  found.forEach((t, i) => {
    tablePositions[ids[i]] = {
      x: clamp(t.x / 100, 0.02, 0.98),
      y: clamp(t.y / 100, 0.02, 0.98),
      ...detectedGeometry(t),
    };
  });

  const fixtures = (Array.isArray(det?.elements) ? det.elements : []).map(el => ({
    id: (typeof el.id === "string" && el.id) || newId(), kind: el.kind,
    x: clamp(el.x / 100, 0.02, 0.98),
    y: clamp(el.y / 100, 0.02, 0.98),
    size: 1,
    ...(el.label ? { label: el.label } : {}),
    ...detectedGeometry(el),
  }));

  const aspect = aspectOf(det?.aspect);
  const next = {
    ...e,
    tables: [...kept, ...added],
    floorPlan: {
      image: null, ...(e.floorPlan || {}),
      tablePositions,
      elements: [...(replace ? [] : (e.floorPlan?.elements ?? [])), ...fixtures],
      ...(aspect ? { aspect } : {}),
    },
  };
  if (replace) {
    next.seating = Object.fromEntries(Object.entries(e.seating || {}).filter(([, tid]) => keptIds.has(tid)));
    next.lockedTables = (e.lockedTables || []).filter(tid => keptIds.has(tid));
  }
  return next;
}

/** "38 שולחנות · 514 מקומות" — what the confirm screen says it found. */
export function detectionSummary(det) {
  const tables = Array.isArray(det?.tables) ? det.tables : [];
  const seats = tables.reduce((s, t) => s + (Number.isFinite(t.seats) ? t.seats : 0), 0);
  return {
    tables: tables.length,
    seats,
    unsure: tables.filter(t => t.confidence === "low" || t.seatsEstimated).length,
  };
}
