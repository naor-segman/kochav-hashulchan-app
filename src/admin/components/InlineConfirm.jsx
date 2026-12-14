import { useEffect, useId, useRef, useState } from "react";
import Icon from "../../components/ui/Icon.jsx";
import { rpcErrorMessage } from "../lib/adminRpc.js";
import styles from "./InlineConfirm.module.css";

/**
 * Tier 1 (spec §6.4): an inline "before → after", an optional note, then
 * "אישור". No optimistic UI — while the server works the box says "שומר…",
 * and only a success closes it (onDone gets the result). A failure keeps it
 * open with the server's reason, so nothing looks done that is not.
 * `errorMessage(e)` turns the failure into that sentence (rpcErrorMessage by
 * default; the customer screen's block/delete pass their own).
 *
 * before/after sit in separate flex boxes with an arrow between, never as one
 * "30 → 40" string: a line of numbers with no Hebrew letter reverses in an RTL
 * paragraph (CLAUDE.md bug class 7). In RTL the flex row puts "before" on the
 * right, where reading starts, and the arrow points at "after".
 */
export default function InlineConfirm({
  title, before, after, note = false, noteLabel = "הערה (לא חובה)",
  confirmLabel = "אישור", onConfirm, onDone, onCancel, errorMessage = rpcErrorMessage,
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const id = useId();
  const confirmRef = useRef(null);
  useEffect(() => { confirmRef.current?.focus(); }, []);

  async function go() {
    setBusy(true);
    setError(null);
    try {
      const res = await onConfirm(text.trim() || null);
      setBusy(false);
      onDone?.(res);
    } catch (e) {
      setBusy(false);
      setError(errorMessage(e));
    }
  }

  return (
    <div className={styles.box} role="group" aria-labelledby={`${id}-t`}>
      <p id={`${id}-t`} className={styles.title}>{title}</p>
      {(before !== undefined || after !== undefined) && (
        <div className={styles.change}>
          <span className={styles.side}><span className={styles.k}>עכשיו</span><span className={styles.v} data-testid="confirm-before">{before}</span></span>
          <span className={styles.arrow} aria-hidden="true"><Icon name="arrowLeft" size={16} /></span>
          <span className={styles.side}><span className={styles.k}>אחרי</span><span className={`${styles.v} ${styles.after}`} data-testid="confirm-after">{after}</span></span>
        </div>
      )}
      {note && (
        <label className={styles.noteLabel} htmlFor={`${id}-n`}>
          {noteLabel}
          <textarea id={`${id}-n`} className={styles.note} rows={2} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} disabled={busy} />
        </label>
      )}
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.actions}>
        <button ref={confirmRef} type="button" className={styles.ok} onClick={go} disabled={busy}>
          {busy ? "שומר…" : confirmLabel}
        </button>
        <button type="button" className={styles.cancel} onClick={onCancel} disabled={busy}>ביטול</button>
      </div>
    </div>
  );
}
