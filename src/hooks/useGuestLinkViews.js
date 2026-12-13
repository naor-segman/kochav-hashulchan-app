import { useCallback, useEffect, useState } from "react";
import { fetchGuestLinkViews } from "../utils/publicTokens.js";

/**
 * Who opened their personal link (138), for the active event.
 *
 * `views` is a Map (guest id → view) once known, and null while loading, with
 * no cloud copy, before the migration, or after an error — every screen shows
 * null as NOTHING, never as "לא פתח" for the whole list.
 *
 * Read when the screen opens and on `reload()`; there is no polling — a host
 * who is waiting for someone to open a link presses "רעננו".
 */
export function useGuestLinkViews(cloudId) {
  // Tagged with the event it belongs to, so a switch of event never shows the
  // previous event's views while the new ones load.
  const [state, setState] = useState({ id: null, views: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fetchGuestLinkViews(cloudId).then(views => { if (!cancelled) setState({ id: cloudId, views }); });
    return () => { cancelled = true; };
  }, [cloudId, attempt]);
  const reload = useCallback(() => setAttempt(n => n + 1), []);
  return [cloudId && state.id === cloudId ? state.views : null, reload];
}
