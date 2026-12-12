import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import SiteHeader from "../components/layout/SiteHeader.jsx";
import Footer from "../components/layout/Footer.jsx";
import { SAMPLE_TOKEN } from "../data/sampleEvent.js";
import styles from "./SampleInvitationScreen.module.css";

/* "צפו בהזמנה לדוגמה" — its own page, not a jump down the home page (owner,
 * 6.10: "אהבתי בדיגינט… עמוד נחיתה נפרד… ממש הראה לי איך ההזמנה נראית וממש
 * מאפשר לעבוד איתה").
 *
 * The phone holds the REAL guest page — /invitation/sample, the same screen a
 * guest opens from WhatsApp — answered from data/sampleEvent.js instead of the
 * database. It is for looking (owner, 8.10): the RSVP, gift and album forms
 * are shown frozen, and a link out of the sample does nothing
 * (components/guest/SampleDemo.jsx). Once the visitor has gone somewhere
 * inside the phone, a button beside it brings the invitation back.
 *
 * The page inside is laid out for a phone (390px). The phone on this page is
 * narrower, so the frame is drawn at 390 and scaled down to the screen — the
 * page is seen as a guest sees it, not squeezed into a column it was never
 * designed for. */
const GUEST_W = 390;

const TRY = [
  "ההזמנה עצמה, עם ספירה לאחור והוספה ליומן",
  "אתר האירוע: לו״ז, ניווט, הסעות ושאלות נפוצות",
  "אישור ההגעה ומסך המתנה והברכות",
];

/* The phone plays itself, like a video of somebody reading it (owner, 8.12 —
 * 146: he asked for a video of the event site scrolling; this is the live
 * page doing it, so it never goes stale and stays sharp). The loop: the
 * invitation for a moment → the event site, scrolled slowly to the end → back
 * to the invitation. Any touch, wheel or key inside the phone stops it for
 * good and hands the page to the visitor, wherever it is. Off under
 * prefers-reduced-motion. The invitation itself fits one screen; the event
 * site is the long page worth watching. */
const SCROLL_PX_PER_S = 90;
const SHOW_INVITATION_MS = 2800;
const SITE_SETTLE_MS = 900;
const SITE_END_PAUSE_MS = 2000;

export default function SampleInvitationScreen({ user = null }) {
  const screenRef = useRef(null);
  const frameRef = useRef(null);
  const [away, setAway] = useState(false);
  // The visitor has touched the phone: the hint goes, the self-scroll stops.
  const [touched, setTouched] = useState(false);
  const touchedRef = useRef(false);
  const stopRef = useRef(() => {});
  /* On a touch screen the phone starts LOCKED (192 SI-06): a swipe on it
     scrolls this page, not the 4,000px site inside it. The device covered
     350 of 390px and was taller than the screen, so the only places that
     scrolled the page were 20px strips at the edges — a visitor had to scroll
     through the whole sample before reaching the text and the button below.
     A tap on the phone (or on the hint above it) unlocks it; "חזרה לגלילת
     העמוד" locks it again. With a mouse there is no trap, so no lock. */
  const coarse = typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
  const [locked, setLocked] = useState(coarse);
  const [scale, setScale] = useState(0.7);
  useEffect(() => {
    const el = screenRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(([e]) => setScale(e.contentRect.width / GUEST_W));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const src = `/invitation/${SAMPLE_TOKEN}`;

  // The pages inside move with the router (pushState), which fires no load
  // event — so the frame's path is read on a short interval instead.
  useEffect(() => {
    const id = setInterval(() => {
      try {
        const path = frameRef.current?.contentWindow?.location.pathname;
        if (path) setAway(path !== src);
      } catch { /* same origin; nothing to do if it is not loaded yet */ }
    }, 400);
    return () => clearInterval(id);
  }, [src]);
  // Watch for the visitor's own hand inside the phone (same origin, so each
  // document the frame loads can be listened to), and play the loop until then.
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return undefined;
    const site = `/invite/${SAMPLE_TOKEN}`;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let raf = 0, timer = 0, last = 0, doc = null;
    const EVENTS = ["pointerdown", "touchstart", "wheel", "keydown"];
    const halt = () => { cancelAnimationFrame(raf); clearTimeout(timer); };
    const stop = () => {
      if (touchedRef.current) return;
      touchedRef.current = true;
      setTouched(true);
      halt();
    };
    stopRef.current = stop;
    // replace(), never a push: the frame shares the tab's history, and a push
    // would make the parent page's Back button walk the loop backwards.
    const go = (path) => { try { frame.contentWindow.location.replace(path); } catch { /* gone */ } };
    const step = (now) => {
      if (touchedRef.current) return;
      const win = frame.contentWindow;
      const el = win?.document?.scrollingElement;
      if (!el) return;
      const max = el.scrollHeight - win.innerHeight;
      if (el.scrollTop >= max - 1) {
        timer = setTimeout(() => go(src), SITE_END_PAUSE_MS);
        return;
      }
      const dt = last ? Math.min(64, now - last) : 16;
      last = now;
      // scrollTop, not scrollTo(): reset.css makes the page smooth-scrolling,
      // and a smooth scroll restarted every frame barely moves.
      el.style.scrollBehavior = "auto";
      el.scrollTop = Math.min(max, el.scrollTop + SCROLL_PX_PER_S * dt / 1000);
      raf = requestAnimationFrame(step);
    };
    const onLoad = () => {
      try {
        doc = frame.contentDocument;
        EVENTS.forEach(ev => doc?.addEventListener(ev, stop, { passive: true }));
      } catch { /* not ours */ }
      if (reduce || touchedRef.current) return;
      halt();
      const path = frame.contentWindow?.location.pathname;
      if (path === src) timer = setTimeout(() => go(site), SHOW_INVITATION_MS);
      else if (path === site) timer = setTimeout(() => { last = 0; raf = requestAnimationFrame(step); }, SITE_SETTLE_MS);
    };
    frame.addEventListener("load", onLoad);
    if (frame.contentDocument?.readyState === "complete" && frame.contentWindow?.location.pathname === src) onLoad();
    return () => {
      frame.removeEventListener("load", onLoad);
      halt();
      try { EVENTS.forEach(ev => doc?.removeEventListener(ev, stop)); } catch { /* gone */ }
    };
  }, [src]);

  // The hint and the locked phone do what they say (192 SI-28): the visitor's
  // hand takes over — the self-scroll stops and the page inside is theirs.
  const takeOver = () => {
    stopRef.current();
    setLocked(false);
    frameRef.current?.focus();
  };

  const backToInvitation = () => {
    // replace(), not assign(): the parent page's Back button stays the parent's.
    frameRef.current?.contentWindow?.location.replace(src);
    setAway(false);
  };

  return (
    <div className={styles.root}>
      <SiteHeader user={user} active="sample" />
      <main id="main" tabIndex={-1} className={styles.main}>
        <section className={styles.hero}>
          <div className={styles.inner}>
            {/* Split in two so a phone can show title → phone → the rest:
                the invitation is the point of the page, and below 900px it
                sat under the fold (owner, 7.12–8.12 — 146). */}
            <div className={styles.head}>
              <p className={styles.eyebrow}>הזמנה לדוגמה</p>
              <h1 className={styles.title}>ככה האורחים שלכם יקבלו את ההזמנה</h1>
            </div>
            <div className={styles.text}>
              <p className={styles.lead}>
                זה בדיוק מה שהאורחים יפתחו מהוואטסאפ. אפשר לדפדף בתוך הטלפון ולראות:
              </p>
              <ul className={styles.tryList}>
                {TRY.map(t => <li key={t}><span aria-hidden="true">✓</span>{t}</li>)}
              </ul>
              <p className={styles.note}>זו דוגמה לצפייה — אישור ההגעה והמתנה מוצגים, אבל אי אפשר לשלוח אותם.</p>
              <div className={styles.actions}>
                {/* Owner, 8.12: "צרו הזמנה לאירוע שלכם" promised an invitation
                    and opened the whole event — "קצת מתעתע ומציק". */}
                <Link to="/app" className={styles.btnPrimary}>מוזמנים להתנסות בעצמכם ←</Link>
                <a href={src} className={styles.btnOutline} target="_blank" rel="noopener">פתחו במסך מלא</a>
              </div>
            </div>

            <div className={styles.deviceCol}>
              {/* Owner, 8.12: "עכשיו אני רואה שזה באמת עובד בתוך הטלפון! אבל
                  זה לא היה לי מספיק ברור". Gone at the first touch. */}
              {/* A real button now (192 SI-28): styled as one, it was a <p>
                  that did nothing when tapped. */}
              {!touched && (
                <button type="button" className={styles.hint} onClick={takeOver}>
                  לחצו על הסמארטפון <span aria-hidden="true">👆</span>
                </button>
              )}
              <div className={styles.device} aria-label="ההזמנה לדוגמה, בתוך טלפון">
                <span className={styles.island} aria-hidden="true" />
                <div className={styles.screen} ref={screenRef}>
                  {locked && (
                    <button type="button" className={styles.unlock} onClick={takeOver}
                      aria-label="לדפדף בתוך ההזמנה לדוגמה" />
                  )}
                  <iframe
                    ref={frameRef}
                    className={styles.frame}
                    src={src}
                    title="הזמנה לדוגמה — החתונה של נועה וטל"
                    style={{ width: GUEST_W, height: `${100 / scale}%`, transform: `scale(${scale})` }}
                  />
                </div>
              </div>
              {/* While the phone plays itself it is not "away" — the loop
                  brings itself back. Once the visitor took over, it is. */}
              {((away && touched) || (coarse && !locked)) && (
                <div className={styles.deviceActions}>
                  {away && touched && (
                    <button type="button" className={styles.backBtn} onClick={backToInvitation}>
                      חזרה להזמנה
                    </button>
                  )}
                  {coarse && !locked && (
                    <button type="button" className={styles.backBtn} onClick={() => setLocked(true)}>
                      חזרה לגלילת העמוד
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
