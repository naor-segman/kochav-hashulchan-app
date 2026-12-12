import { useEffect, useRef } from "react";
import { useRestoreFocus } from "../../hooks/useRestoreFocus.js";
import styles from "./PhotoLightbox.module.css";

/* A photo, full size, over the page — the album's, and since 192 G-22 the
 * event site's gallery too (its photos could not be opened at all).
 *
 * It said aria-modal and was not: no Escape, focus stayed on the thumbnail
 * behind it, and closing left focus nowhere (fourth review 30.9, AX7). Escape
 * closes, the close button takes focus, Tab stays on it, and focus goes back
 * to whatever opened it. */
export default function PhotoLightbox({ src, credit, label = "תמונה", onClose }) {
  const closeRef = useRef(null);
  useRestoreFocus();
  useEffect(() => { closeRef.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); }
      else if (e.key === "Tab") { e.preventDefault(); closeRef.current?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className={styles.lightbox} onClick={onClose} role="dialog" aria-modal="true" aria-label={label}>
      <button ref={closeRef} className={styles.close} aria-label="סגרו">✕</button>
      <img className={styles.full} src={src} alt="" onClick={e => e.stopPropagation()} />
      {credit && <p className={styles.credit}>{credit}</p>}
    </div>
  );
}
