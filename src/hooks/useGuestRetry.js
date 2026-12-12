import { useCallback, useEffect, useState } from "react";

/**
 * A guest page that could not reach the server tries again (192 G-12).
 *
 * "אין חיבור כרגע … נסו לרענן את הדף" had no control at all, and in
 * WhatsApp's in-app browser on a phone a reload is not obvious. While
 * `active` (the page is in its unreachable state) this retries by itself when
 * the browser says it is back online and every `everyMs`, and hands the page
 * a `retry` for its own "נסו שוב" button.
 *
 * The page puts `attempt` in its load effect's dependencies; a new attempt
 * re-runs the load.
 *
 * @param {boolean} active
 * @param {number}  [everyMs]
 * @returns {[number, () => void]}  [attempt, retry]
 */
export function useGuestRetry(active, everyMs = 15_000) {
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(a => a + 1), []);
  useEffect(() => {
    if (!active) return undefined;
    window.addEventListener("online", retry);
    const id = everyMs ? setInterval(retry, everyMs) : null;
    return () => {
      window.removeEventListener("online", retry);
      if (id) clearInterval(id);
    };
  }, [active, everyMs, retry]);
  return [attempt, retry];
}
