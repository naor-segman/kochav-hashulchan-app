import { useLayoutEffect, useRef, useState } from "react";
import styles from "./InfoTip.module.css";

// Small contextual-help marker: an ⓘ button that toggles a short explanation.
// Use next to any label a first-time host might not understand.
export default function InfoTip({ text }) {
  const [open, setOpen] = useState(false);
  const bubble = useRef(null);
  // The bubble opens toward the inline END of its ⓘ, which is right for a
  // label at the start of a line — and put it off the screen for an ⓘ in the
  // left half of a phone (measured 8.12: the table-preference help, 30px of
  // every line cut off at 390px). Once open, it moves itself back inside.
  useLayoutEffect(() => {
    const b = bubble.current;
    if (!open || !b) return;
    b.style.translate = "";
    const r = b.getBoundingClientRect(), pad = 8, vw = document.documentElement.clientWidth;
    let dx = 0;
    if (r.right > vw - pad) dx = vw - pad - r.right;
    if (r.left + dx < pad) dx = pad - r.left;
    if (dx) b.style.translate = `${Math.round(dx)}px 0`;
  }, [open]);
  return (
    <span className={styles.wrap} data-infotip="">
      <button
        type="button"
        className={styles.btn}
        aria-label="הסבר"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"
             strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" /><path d="M12 16v-4M12 8h.01" />
        </svg>
      </button>
      {open && (
        <span ref={bubble} className={styles.bubble} role="tooltip">
          {text}
          <button className={styles.close} onClick={() => setOpen(false)} aria-label="סגרו">✕</button>
        </span>
      )}
    </span>
  );
}
