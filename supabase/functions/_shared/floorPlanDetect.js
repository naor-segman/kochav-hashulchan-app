// =============================================================================
// Floor-plan detection — the prompt, the output schema, and the normalizer
// (WORKPLAN 158, owner 9.12: "המערכת מזהה… בונה מפה מדויקת, אחד לאחד… לא רוצה
// שכל פעם יתמציא צורות חדשות").
//
// Pure JS with no imports, so the edge function (Deno) and the test suite
// (Node) load the same file. Everything the model says passes through
// `normalizeDetection` before it reaches the app: anything outside our
// vocabulary becomes one of OUR shapes or "other", never a new kind.
//
// Measured 9.12 on 13 real maps (WORKPLAN 158): with this prompt Opus 5.5 found
// every table on the clean plans with their printed numbers, 56 of ~56 on a
// dense one, and told a symbol sheet and an office plan apart from a hall. The
// one systematic error was orientation: asked for a w/h box AND a rotation, a
// vertical table came back as h>w AND 90° — rotated twice. So a table is now a
// long side, a short side and the angle of the long side, which has one reading.
// Coordinates are asked in PIXELS of an image whose size the prompt states:
// Claude places points far better in pixels than in normalized units.
// =============================================================================

export const DETECT_MODEL = "claude-opus-5-5";

export const TABLE_SHAPES = ["round", "square", "rect", "ellipse"];
// Our fixture vocabulary (src/data/constants.js VENUE_ELEMENTS) plus "other".
export const FIXTURE_KINDS = ["dancefloor", "stage", "dj", "bar", "buffet", "chuppah", "entrance", "giftbox", "other"];
export const PLAN_TYPES = ["event_hall", "theatre_rows", "classroom_office", "symbol_sheet", "not_a_plan"];

const nullableString = { anyOf: [{ type: "string" }, { type: "null" }] };
const box = {
  x: { type: "number" }, y: { type: "number" },
  length: { type: "number" }, width: { type: "number" }, angle: { type: "number" },
};

/** Structured-output schema (output_config.format). Every object closed, every
 *  field required — the API's rule, and it means the normalizer never meets a
 *  missing key from a well-formed answer. */
export const DETECTION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["plan_type", "tables", "fixtures", "note"],
  properties: {
    plan_type: { type: "string", enum: PLAN_TYPES },
    tables: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["shape", "seats", "seats_estimated", "label", "x", "y", "length", "width", "angle", "confidence"],
        properties: {
          shape: { type: "string", enum: TABLE_SHAPES },
          seats: { type: "integer" },
          seats_estimated: { type: "boolean" },
          label: nullableString,
          ...box,
          confidence: { type: "string", enum: ["high", "low"] },
        },
      },
    },
    fixtures: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "label", "x", "y", "length", "width", "angle"],
        properties: {
          kind: { type: "string", enum: FIXTURE_KINDS },
          label: nullableString,
          ...box,
        },
      },
    },
    note: nullableString,
  },
};

const validSize = (w, h) => Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && w <= 10000 && h <= 10000;

/** The instruction. `width`/`height` are the pixel size of the image sent; when
 *  an older client does not send them, positions are asked as percentages. */
export function detectionPrompt(width, height) {
  const px = validSize(width, height);
  const units = px
    ? `The image is ${width} x ${height} pixels. Give every position and size in PIXELS of this image, origin at the top-left.`
    : `Give every position and size as a PERCENTAGE of the image (x and length of its width, y of its height, 0-100), origin at the top-left.`;
  return `You are reading a venue floor plan so that an event-seating app can redraw it 1:1 with its own symbols. Report only what is drawn. Never invent a table or a fixture that is not in the image.

${units}

1. plan_type — event_hall (tables guests sit at for a meal or party), theatre_rows (chairs in rows, no tables), classroom_office (desks, classrooms, meeting rooms), symbol_sheet (a legend or catalogue of furniture symbols rather than one room), not_a_plan.

2. tables — every table guests sit at. Not office desks, bar counters, buffets or coffee tables in a lounge.
   - shape: round, square, rect or ellipse. A long banquet ("knight") table drawn as several joined segments is ONE rect table.
   - seats: the chairs drawn around it. If the plan prints a capacity (for example "12 כיסאות", or "15/12" meaning seated/capacity) use the capacity. If no chairs are drawn, estimate from the size and set seats_estimated to true.
   - label: the table's number or name exactly as printed on or beside it ("7", "(R)2", "רזרבה 2"), or null. Never the occupancy figure.
   - x, y: the centre. length: the long side (the diameter for a round table). width: the short side. angle: the direction of the long side in degrees clockwise from horizontal, 0 to 179 — 0 for round tables and for tables whose long side runs left-right, 90 when it runs top-bottom.
   - confidence: low when you are unsure the object is a guest table or about its seats.

3. fixtures — things that hold no guests: dancefloor, stage, dj, bar, buffet, chuppah, entrance, giftbox, or other (a lounge, a piano, a reception desk). label: the text written on it, or a two-to-four-word description in Hebrew. The same x, y, length, width, angle. Leave out walls, rooms, toilets, stairs, trees and the drawing's title block.

4. note — one short sentence in Hebrew about anything you could not read, or null.`;
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round1 = (v) => Math.round(v * 10) / 10;
const text = (v, max) => {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};
const DEFAULT_SEATS = { round: 10, square: 8, rect: 12, ellipse: 10 };

/**
 * The model's answer → what the app reads. Positions and sizes come back as
 * PERCENT (x and lengths of the width, y of the height) whatever units were
 * asked, so the response keeps the shape older clients parse
 * ({ index, seats, x, y }) and adds to it.
 *
 * @param {any} raw     the parsed JSON the model returned
 * @param {{width?: number, height?: number}} size  the image's pixel size, when known
 */
export function normalizeDetection(raw, { width, height } = {}) {
  const px = validSize(width, height);
  const sx = px ? 100 / width : 1;
  const sy = px ? 100 / height : 1;
  const r = raw && typeof raw === "object" ? raw : {};
  const planType = PLAN_TYPES.includes(r.plan_type) ? r.plan_type : "event_hall";

  const geometry = (o) => {
    const x = num(o.x), y = num(o.y);
    if (x === null || y === null) return null;
    let len = Math.abs(num(o.length) ?? 0) * sx;
    let wid = Math.abs(num(o.width) ?? 0) * sx;
    if (wid > len) [len, wid] = [wid, len];
    // 0..179: a table pointing at 190° is the same table as at 10°.
    // Rounded BEFORE the fold: folded first, 359.6 became 179.6 and rounded to 180.
    const angle = ((Math.round(num(o.angle) ?? 0) % 180) + 180) % 180;
    return {
      x: round1(clamp(x * sx, 0, 100)), y: round1(clamp(y * sy, 0, 100)),
      len: round1(clamp(len, 0, 100)), wid: round1(clamp(wid, 0, 100)), angle,
    };
  };

  const tables = [];
  for (const t of Array.isArray(r.tables) ? r.tables : []) {
    if (!t || typeof t !== "object") continue;
    const g = geometry(t);
    if (!g) continue;
    // Never a shape of the model's own: anything else is drawn as the nearest
    // of ours by its proportions.
    const shape = TABLE_SHAPES.includes(t.shape) ? t.shape
      : (g.wid > 0 && g.len / g.wid > 1.4 ? "rect" : "round");
    const seats = Number.isFinite(t.seats) && t.seats >= 1 ? clamp(Math.round(t.seats), 1, 60) : DEFAULT_SEATS[shape];
    tables.push({
      index: tables.length + 1,
      seats, shape,
      label: text(t.label, 24),
      seatsEstimated: t.seats_estimated === true || !(Number.isFinite(t.seats) && t.seats >= 1),
      confidence: t.confidence === "low" ? "low" : "high",
      ...g,
    });
    if (tables.length >= 300) break;
  }

  const elements = [];
  for (const f of Array.isArray(r.fixtures) ? r.fixtures : []) {
    if (!f || typeof f !== "object") continue;
    const g = geometry(f);
    if (!g) continue;
    elements.push({ kind: FIXTURE_KINDS.includes(f.kind) ? f.kind : "other", label: text(f.label, 40), ...g });
    if (elements.length >= 60) break;
  }

  // A sheet of symbols or a photo of something else is not a hall: the tables a
  // model reads off it are not the host's tables (the 9.12 run turned a symbol
  // sheet into 21 "tables" with the old prompt).
  const notAHall = planType === "symbol_sheet" || planType === "not_a_plan";
  return {
    planType,
    aspect: px ? Math.round((width / height) * 1000) / 1000 : null,
    tables: notAHall ? [] : tables,
    elements: notAHall ? [] : elements,
    note: notAHall
      ? "זו לא נראית כמו מפה של אולם. העלו את המפה שקיבלתם מהאולם, עם השולחנות."
      : text(r.note, 200),
  };
}
