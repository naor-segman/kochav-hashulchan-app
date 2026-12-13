import { useCallback, useEffect, useRef, useState } from "react";
import { UndoContext, UNDO_MS } from "../lib/undoContext.js";
import { rpcErrorMessage } from "../lib/adminRpc.js";
import styles from "./UndoToast.module.css";

/**
 * One toast at a time, bottom of the screen: what was just done, and "ביטול"
 * for as long as it shows (8 s for tier 0, 10 s for tier 1 — spec §6.4).
 * Undo is a server call like any other: "מבטל…" while it runs, then either
 * "בוטל" or the server's reason ("הערכים השתנו בינתיים — טענו מחדש" when the
 * value moved on: admin_undo answers {conflict:true}).
 */
export function UndoProvider({ children }) {
  const [toast, setToast] = useState(null);   // {id, message, undo, onUndone, phase, error}
  const timer = useRef(null);
  const seq = useRef(0);

  const clear = useCallback(() => { clearTimeout(timer.current); timer.current = null; }, []);
  const close = useCallback(() => { clear(); setToast(null); }, [clear]);
  const arm = useCallback((ms) => { clear(); timer.current = setTimeout(() => setToast(null), ms); }, [clear]);

  const show = useCallback(({ message, undo, onUndone, ms = UNDO_MS.tier1 }) => {
    const id = ++seq.current;
    setToast({ id, message, undo, onUndone, phase: "shown", error: null });
    arm(ms);
  }, [arm]);

  useEffect(() => clear, [clear]);

  async function runUndo() {
    if (!toast?.undo || toast.phase !== "shown") return;
    const mine = toast.id;
    clear();
    setToast((t) => ({ ...t, phase: "undoing" }));
    try {
      await toast.undo();
      if (seq.current !== mine) return;
      setToast((t) => ({ ...t, phase: "undone", message: "הפעולה בוטלה" }));
      toast.onUndone?.();
      arm(UNDO_MS.tier0 / 2);
    } catch (e) {
      if (seq.current !== mine) return;
      setToast((t) => ({ ...t, phase: "failed", error: rpcErrorMessage(e) }));
      arm(UNDO_MS.tier1);
    }
  }

  return (
    <UndoContext.Provider value={show}>
      {children}
      <div className={styles.region} aria-live="polite" role="status">
        {toast && (
          <div className={styles.toast} data-phase={toast.phase}>
            <span className={styles.msg}>{toast.phase === "failed" ? `לא בוטל: ${toast.error}` : toast.message}</span>
            {toast.undo && (toast.phase === "shown" || toast.phase === "undoing") && (
              <button type="button" className={styles.undo} onClick={runUndo} disabled={toast.phase === "undoing"}>
                {toast.phase === "undoing" ? "מבטל…" : "ביטול"}
              </button>
            )}
            <button type="button" className={styles.close} onClick={close} aria-label="סגירת ההודעה">×</button>
          </div>
        )}
      </div>
    </UndoContext.Provider>
  );
}

export default UndoProvider;
