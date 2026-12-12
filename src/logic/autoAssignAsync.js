import { autoAssign } from "./seating.js";

/* autoAssign without freezing the page (192 P-04). At 1,000 rows the run is
 * seconds of work on a mid-range phone; on the main thread it was one long
 * task — the button said "מחשב הושבה…" and then nothing on the page answered,
 * not even a scroll, until it finished (verifier: one 2,387ms task at 4x).
 * In a worker the page stays live and the result arrives as a message.
 *
 * Same arguments, same result: the worker runs the same pure function on a
 * structured clone. Where there is no Worker (tests, a very old browser) or it
 * fails to start or answer, it runs here, synchronously — slower to paint,
 * never a different seating. */

let worker = null;
let broken = false;
let seq = 0;
const pending = new Map();

function failAll() {
  broken = true;
  try { worker?.terminate(); } catch { /* already gone */ }
  worker = null;
  for (const [, p] of pending) {
    try { p.resolve(autoAssign(...p.args)); } catch (err) { p.reject(err); }
  }
  pending.clear();
}

function getWorker() {
  if (broken || typeof Worker === "undefined") return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./seatingWorker.js", import.meta.url), { type: "module" });
  } catch {
    broken = true;
    return null;
  }
  worker.onmessage = (e) => {
    const { id, result, error } = e.data || {};
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    if (error) {
      // The engine itself threw: say so the way the synchronous call would.
      try { p.resolve(autoAssign(...p.args)); } catch (err) { p.reject(err); }
    } else {
      p.resolve(result);
    }
  };
  worker.onerror = (e) => { e?.preventDefault?.(); failAll(); };
  worker.onmessageerror = () => failAll();
  return worker;
}

/** Same signature as autoAssign; resolves to the same seating. */
export function autoAssignAsync(...args) {
  const w = getWorker();
  if (!w) {
    try { return Promise.resolve(autoAssign(...args)); } catch (err) { return Promise.reject(err); }
  }
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject, args });
    try {
      w.postMessage({ id, args });
    } catch {
      // Not cloneable (should not happen — plain data): run it here.
      pending.delete(id);
      try { resolve(autoAssign(...args)); } catch (err) { reject(err); }
    }
  });
}
