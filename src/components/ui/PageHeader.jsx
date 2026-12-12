import { useEffect, useId, useRef, useState } from "react";
import SectionMark from "./SectionMark.jsx";
import styles from "./PageHeader.module.css";

/**
 * `mark` is a key from SectionMark — the section's own drawing, in a tile
 * beside the title. It is what makes a screen recognisable before the title is
 * read, and it is why fourteen screens no longer open identically.
 *
 * `icon` is the older generic-outline path and is still honoured, so a screen
 * that has not been given a mark yet keeps working.
 *
 * The title is the page's h1: every event screen opens with this header and
 * none has another heading above it (WORKPLAN 108 — until 29.9 it was an h2
 * and sixteen screens had no h1 at all).
 *
 * The explanation is held to two lines on a phone and to one beside the title
 * on a phone on its side (M-03, M-20). Cut that way, the rest of it could not
 * be read at all — "מי באמת הגיע נרשם ביום האירוע, בעמדת הכניסה." was lost
 * on the guests screen (192 r3). When it is cut, "עוד" opens it whole.
 */
export default function PageHeader({ title, mark, icon, sub, aside }) {
  const subId = useId();
  const subRef = useRef(null);
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const el = subRef.current;
    if (!el || open || typeof ResizeObserver === "undefined") return undefined;
    // The observer reports once on observe() and again on every resize — a
    // phone turned on its side cuts a line that fitted a moment ago.
    const ro = new ResizeObserver(() => {
      setCut(el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [sub, open]);
  return (
    // "page.head" — the guided tour's (124) opening step on any screen.
    <div className={styles.pageHead} data-tour="page.head">
      {mark && <SectionMark name={mark} size={26} tile className={styles.mark} />}
      <div className={styles.titleWrap}>
        <h1 className={styles.pageTitle}>
          {!mark && icon && <><span className={styles.icon}>{icon}</span>{" "}</>}
          {title}
        </h1>
        {sub && (
          <div className={styles.subWrap}>
            <p ref={subRef} id={subId} className={[styles.pageSub, open ? styles.pageSubOpen : ""].filter(Boolean).join(" ")}>{sub}</p>
            {(cut || open) && (
              <button type="button" className={styles.subMore} aria-expanded={open} aria-controls={subId}
                onClick={() => setOpen(o => !o)}>
                {open ? "פחות" : "עוד"}
              </button>
            )}
          </div>
        )}
      </div>
      {aside && <div className={styles.aside}>{aside}</div>}
    </div>
  );
}
