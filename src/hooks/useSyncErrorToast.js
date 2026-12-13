import { useEffect, useRef } from "react";
import { SYNC_STATUS } from "../utils/cloudSync.js";

/* The toast for a failed cloud write (moved out of App.jsx, 192 leftover).
 *
 * Shown when the account status turns ERROR. A server ceiling (syncNote — too
 * many events, too large) says which, because retrying it cannot help and
 * "failed" alone reads as a network blip. A ceiling the host was already told
 * about, on a retry that changed nothing (`said`, useEvents quotaSaidRef), is
 * not said again: the two-minute re-read and every return to the app retry it,
 * and each one toasted the same sentence. */
export function useSyncErrorToast(syncStatus, syncNote, said, showToast) {
  const prevSyncRef = useRef(null);
  useEffect(() => {
    if (syncStatus === SYNC_STATUS.ERROR && prevSyncRef.current !== SYNC_STATUS.ERROR && !said) {
      showToast(syncNote || "סנכרון ענן נכשל — הנתונים שמורים מקומית", "err");
    }
    prevSyncRef.current = syncStatus;
  }, [syncStatus, syncNote, said, showToast]);
}
