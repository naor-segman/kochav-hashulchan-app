import { useEffect, useRef, useState } from "react";
import { useMediaQuery } from "../../hooks/useMediaQuery.js";
import styles from "./LivePreview.module.css";
import { leavesPreview } from "./leavesPreview.js";

/**
 * The guest's page, live, beside the editor (148, owner 7.12: "לשים אותה בצד,
 * כדי שיראו אותו משתנה בלייב כשגוללים… גם באתר האירוע").
 *
 *   wide screen  → a phone beside the form, sticky while the form scrolls
 *   phone/tablet → a floating "תצוגה" button that opens it in a sheet from
 *                  the bottom (closed with ✕, Escape, the backdrop or a swipe
 *                  down on the handle)
 *
 * The frame is the real page (/events/:id/preview-…), drawn at a phone's 390px
 * and scaled into the frame. It follows the edits by itself: the app inside
 * hears the editor's writes to localStorage the way a second tab does
 * (useEvents, 33a), so the frame is never remounted per keystroke.
 */
const GUEST_W = 390;
export const WIDE_QUERY = "(min-width: 1100px)";

/** Same-origin frame: its document can be listened to directly. */
const frameDoc = (frame) => { try { return frame?.contentDocument || null; } catch { return null; } };
const framePath = (frame) => { try { return frame?.contentWindow?.location.pathname || null; } catch { return null; } };

function Phone({ src, title }) {
  const screenRef = useRef(null);
  const frameRef = useRef(null);
  const [scale, setScale] = useState(0.8);
  // A link tapped inside the preview: said under the phone, for a moment.
  const [said, setSaid] = useState(false);
  // The frame left the guest's page anyway (a navigation that was not a
  // link): the way back.
  const [away, setAway] = useState(false);
  useEffect(() => {
    const el = screenRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(([e]) => setScale(e.contentRect.width / GUEST_W));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* Links inside the preview do not navigate it (192 SI-03). Tapping "אישור
     הגעה" took the frame to /rsvp/<token> — which, for an event not yet in
     the cloud, is "הקישור אינו פעיל" under a caption that says "ככה האורחים
     רואים": it told the host their link was broken. And nothing brought the
     site back short of reloading the editor. Buttons (the menu, the FAQ, the
     calendar) still work; only leaving the page is stopped. */
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return undefined;
    let doc = null, sayTimer = 0;
    const onClick = (e) => {
      const a = e.target instanceof frame.contentWindow.Element ? e.target.closest("a[href]") : null;
      if (!leavesPreview(a, frame.contentWindow.location)) return;
      // Capture phase: before React Router's own handler inside the frame.
      e.preventDefault();
      e.stopPropagation();
      setSaid(true);
      clearTimeout(sayTimer);
      sayTimer = setTimeout(() => setSaid(false), 3500);
    };
    const onLoad = () => {
      doc?.removeEventListener("click", onClick, true);
      doc = frameDoc(frame);
      doc?.addEventListener("click", onClick, true);
    };
    frame.addEventListener("load", onLoad);
    if (frameDoc(frame)?.readyState === "complete") onLoad();
    // The pages inside move with the router (pushState, no load event), so
    // the path is read on an interval — as the sample-invitation page does.
    const poll = setInterval(() => {
      const path = framePath(frame);
      if (path) setAway(path !== new URL(src, window.location.href).pathname);
    }, 500);
    return () => {
      frame.removeEventListener("load", onLoad);
      doc?.removeEventListener("click", onClick, true);
      clearInterval(poll);
      clearTimeout(sayTimer);
    };
  }, [src]);

  const back = () => {
    // replace(): the editor's Back button stays the editor's.
    try { frameRef.current?.contentWindow?.location.replace(src); } catch { /* gone */ }
    setAway(false);
  };

  return (
    <>
      <div className={styles.device}>
        <span className={styles.island} aria-hidden="true" />
        {/* The page starts under the island, as on a real phone where the
            status bar sits above it — drawn over the page, the island hid the
            start of the guest's "אישור הגעה" (192 SI-25, AV-19). */}
        <div className={styles.screen}>
          <div className={styles.viewport} ref={screenRef}>
            {/* tabIndex -1: the preview is for looking. Tabbing past the
                editor's last field walked every link of the guest's page
                inside the phone before returning (192 AV-20). */}
            <iframe ref={frameRef} className={styles.frame} src={src} title={title} tabIndex={-1}
                    style={{ width: GUEST_W, height: `${100 / scale}%`, transform: `scale(${scale})` }} />
          </div>
          {/* What a tapped link did, and the way back: on the phone's own
              screen, at its top like a notification. Under the phone it was
              drawn below the fold of the phone sheet (y 788 in a 664px
              window), so the tap looked like it did nothing (192 SI-03,
              verifier). The top of the screen is in view in the sheet and
              beside the form alike. */}
          <div className={styles.banner}>
            <p className={[styles.note, said ? styles.noteOn : ""].join(" ")} role="status">
              {said ? "זו תצוגה בלבד — הקישורים בה לא נפתחים" : ""}
            </p>
            {away && (
              <button type="button" className={styles.backBtn} onClick={back}>חזרה לתצוגה</button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

export default function LivePreview({ src, title }) {
  const wide = useMediaQuery(WIDE_QUERY);
  const dialogRef = useRef(null);
  const [open, setOpen] = useState(false);
  const drag = useRef(null);
  const [dy, setDy] = useState(0);

  const show = () => {
    setOpen(true);
    requestAnimationFrame(() => {
      const d = dialogRef.current;
      if (d && !d.open) { if (d.showModal) d.showModal(); else d.setAttribute("open", ""); }
    });
  };
  const close = () => { dialogRef.current?.close?.(); };

  if (wide) {
    return (
      <aside className={styles.side} aria-label="תצוגה חיה">
        <p className={styles.cap}>
          <span className={styles.live} aria-hidden="true" /> תצוגה חיה — ככה האורחים רואים
        </p>
        <Phone src={src} title={title} />
      </aside>
    );
  }

  // Swipe down on the handle to close — the gesture a bottom sheet promises.
  const onDown = (e) => { drag.current = e.clientY; e.currentTarget.setPointerCapture?.(e.pointerId); };
  const onMove = (e) => { if (drag.current != null) setDy(Math.max(0, e.clientY - drag.current)); };
  const onUp = () => {
    if (drag.current == null) return;
    const far = dy > 90;
    drag.current = null; setDy(0);
    if (far) close();
  };

  return (
    <>
      <button type="button" className={styles.fab} onClick={show} aria-haspopup="dialog">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2"
             strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" />
        </svg>
        תצוגה
      </button>
      <dialog ref={dialogRef} className={styles.sheet} aria-label={title}
              style={dy ? { transform: `translateY(${dy}px)` } : undefined}
              onClose={() => setOpen(false)}
              onClick={e => { if (e.target === dialogRef.current) close(); }}>
        <div className={styles.handleRow} onPointerDown={onDown} onPointerMove={onMove}
             onPointerUp={onUp} onPointerCancel={onUp}>
          <span className={styles.handle} aria-hidden="true" />
        </div>
        <div className={styles.sheetHead}>
          <p className={styles.sheetTitle}>תצוגה חיה — ככה האורחים רואים</p>
          <button type="button" className={styles.close} onClick={close} aria-label="סגירת התצוגה">✕</button>
        </div>
        {/* Mounted only while open: a closed sheet should not run a second
            copy of the app in the background. */}
        {open && <div className={styles.sheetBody}><Phone src={src} title={title} /></div>}
      </dialog>
    </>
  );
}
