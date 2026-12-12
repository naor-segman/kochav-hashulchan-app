/* The seating engine off the main thread (192 P-04). The page posts the run's
 * arguments, this answers with the seating — nothing else lives here. The
 * engine is pure (src/logic/seating.js), so the result is the same object the
 * page would have computed itself; autoAssignAsync.js falls back to exactly
 * that when a worker cannot start. */
import { autoAssign } from "./seating.js";

self.onmessage = (e) => {
  const { id, args } = e.data || {};
  try {
    self.postMessage({ id, result: autoAssign(...args) });
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err) });
  }
};
