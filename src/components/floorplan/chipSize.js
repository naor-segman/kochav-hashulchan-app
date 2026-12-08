/* A table chip's scale on the sketch (157): small enough for a sketch
   photographed from far away, never so small its number is unreadable, never
   so big it covers its neighbours. */
export const SIZE_MIN = 0.6;
export const SIZE_MAX = 2;
export const SIZE_STEP = 0.1;

export const clampSize = (v) =>
  Math.min(SIZE_MAX, Math.max(SIZE_MIN, Math.round(Number(v) * 100) / 100 || 1));

/* How much every marker shrinks on a narrow sketch: full size from 720px of
   sketch up, never under 0.6 (the number has to stay readable). */
export const sketchFit = (width) => Math.min(1, Math.max(0.6, Number(width) / 720 || 1));
