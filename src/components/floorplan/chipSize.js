/* A table's scale on the hall map (157; the sketch's, before 195.3): small enough for a sketch
   photographed from far away, never so small its number is unreadable, never
   so big it covers its neighbours. */
export const SIZE_MIN = 0.6;
export const SIZE_MAX = 2;
export const SIZE_STEP = 0.1;

export const clampSize = (v) =>
  Math.min(SIZE_MAX, Math.max(SIZE_MIN, Math.round(Number(v) * 100) / 100 || 1));
