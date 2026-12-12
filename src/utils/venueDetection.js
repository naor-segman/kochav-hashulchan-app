/**
 * Venue-map detection, shared by the hall's "העלו את מפת האולם" (158) and the
 * sketch editor's "זיהוי שולחנות אוטומטי" — one request, one way to read its
 * failures, one way to turn the answer into tables.
 */
import { detectedTableNames } from "./tableNames.js";
import { aspectOf } from "./eventHelpers.js";
import { readFunctionFailure } from "./functionError.js";
import { detectedGeometry } from "./detectedGeometry.js";
import { TABLE_SHAPES } from "../data/constants.js";
import { uid } from "./uid.js";
import { isReserveLabel, tablesInOrder } from "./tableOrder.js";

const EVENT_NOT_SAVED = "האירוע עוד לא נשמר בחשבון. חכו רגע ונסו שוב.";

/* What a host is told when reading the map failed for a reason that is not
 * theirs to fix in the picture (192 T-11). The toast read "שגיאה בזיהוי:
 * Failed to send a request to the Edge Function", and "שגיאה בזיהוי: boom" —
 * the transport's English or whatever the server put in `error`. The function's
 * own Hebrew `note` is still shown when it sends one; anything else becomes one
 * of these, and the technical text goes to the console for whoever debugs. */
export const DETECT_OFFLINE = "אין חיבור לשרת — בדקו את החיבור לאינטרנט ונסו שוב.";
export const DETECT_FAILED  = "קריאת המפה לא הצליחה כרגע. נסו שוב בעוד כמה דקות.";
export const DETECT_SIGNED_OUT = "החיבור לחשבון פג. התחברו מחדש ונסו שוב.";
export const DETECT_TOO_LARGE = "התמונה גדולה מדי. נסו צילום קטן יותר של המפה.";
export const DETECT_BAD_TYPE = "סוג הקובץ לא נתמך. העלו תמונה בפורמט JPG או PNG.";

const offline = () => typeof navigator !== "undefined" && navigator.onLine === false;
/** A failure that never reached the function: no status, or the client's own
 *  fetch errors (supabase-js FunctionsFetchError / FunctionsRelayError, a
 *  browser TypeError "Failed to fetch"). */
const isTransport = (err) => {
  const name = String(err?.name || "");
  const msg = String(err?.message || err || "");
  return name === "FunctionsFetchError" || name === "FunctionsRelayError" || name === "TypeError"
    || /failed to (send|fetch)|network|load failed/i.test(msg);
};

/** The Hebrew sentence for a failure with no note of its own. */
export function detectFailureMessage(failure, err) {
  if (offline()) return DETECT_OFFLINE;
  const status = failure?.status ?? null;
  const code = String(failure?.code || "");
  if (status === 401 || /^unauthorized$/i.test(code)) return DETECT_SIGNED_OUT;
  if (status === 413 || /too large/i.test(code)) return DETECT_TOO_LARGE;
  if (/unsupported mime/i.test(code)) return DETECT_BAD_TYPE;
  if (err ? isTransport(err) : (status === null && isTransport({ message: code }))) return DETECT_OFFLINE;
  return DETECT_FAILED;
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * Ask the detect-floor-plan function to read a stored sketch.
 *
 * @param {object} supabase       the client
 * @param {string} image          the sketch as a data URL
 * @param {{width:number,height:number}|null} size  its pixel size
 * @param {string|null} eventId   the event's CLOUD id — AI use is capped per
 *                                event, for its whole life (WORKPLAN 164)
 * @returns {Promise<{ok: true, data: object} | {ok: false, level: "warn"|"err", message: string}>}
 */
export async function requestDetection(supabase, image, size, eventId) {
  const [head, base64] = String(image || "").split(",");
  if (!base64) return { ok: false, level: "err", message: "אין תמונה לזהות" };
  // Detection needs an account, and a signed-in host's event gets its cloud id
  // within seconds of being created. Until then there is nothing to count it
  // against, so nothing is sent.
  if (!eventId) return { ok: false, level: "warn", message: EVENT_NOT_SAVED };
  // The type the data URL says it is, and its pixel size: the model is asked
  // for positions in pixels of exactly this image (158).
  const mimeType = /^data:(image\/(?:jpeg|png|webp|gif));/.exec(head)?.[1] ?? "image/jpeg";
  try {
    const { data, error } = await supabase.functions.invoke("detect-floor-plan", {
      body: { imageBase64: base64, mimeType, ...(size ?? {}), eventId },
    });
    // NOT `if (error) throw error` — the body is the only part that says what
    // happened (utils/functionError.js).
    const failure = await readFunctionFailure(error, data);
    // A ceiling, a hall too big for one answer, or a picture that is not a
    // hall: limits with a next step, not faults of the host's.
    if (failure?.code === "rate_limited") {
      return { ok: false, level: "warn", message: failure.note || "יותר מדי בקשות זיהוי. נסו שוב בעוד שעה." };
    }
    // The event used its share (30, 164): stopped, never asked to pay.
    if (failure?.code === "event_limit") {
      return { ok: false, level: "warn", message: failure.note || "הגעתם למספר הזיהויים לאירוע הזה. כתבו לנו ונפתח לכם עוד." };
    }
    if (failure?.code === "event_not_found") {
      return { ok: false, level: "warn", message: failure.note || EVENT_NOT_SAVED };
    }
    if (failure?.code === "too_many_tables") {
      return { ok: false, level: "warn", message: failure.note || "האולם גדול מכדי לזהות אותו בבת אחת. נסו לצלם אותו בחלקים." };
    }
    if (failure) {
      if (failure.note) return { ok: false, level: "err", message: failure.note };
      console.warn("detect-floor-plan failed:", failure.status, failure.code);
      return { ok: false, level: "err", message: detectFailureMessage(failure, null) };
    }
    if (!data?.tables?.length) {
      return { ok: false, level: "warn", message: data?.note || "לא זוהו שולחנות. נסו תמונה ברורה יותר." };
    }
    return { ok: true, data };
  } catch (err) {
    console.warn("detect-floor-plan request threw:", err?.name, err?.message || err);
    return { ok: false, level: "err", message: detectFailureMessage(null, err) };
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
      // The venue's "(R)" (187a), or the host's own switch on the confirm screen.
      ...((t.reserve ?? isReserveLabel(t.label)) ? { reserve: true } : {}),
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
    // In number order, not the model's reading order (owner 11.12).
    tables: [...kept, ...tablesInOrder(added)],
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
