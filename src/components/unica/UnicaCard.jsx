import { useState } from "react";
import { UNICA, UNICA_MOMENTS, UNICA_LINK_LABEL, UNICA_WHO, unicaHref } from "../../data/unica.js";
import { unicaMomentFor, dismissedFor, dismissMoment } from "../../utils/unicaCards.js";
import { hasSeenTour } from "../../utils/tourState.js";
import { fmtDate } from "../../utils/dateFormat.js";
import { track, EVENTS } from "../../lib/analytics.js";
import styles from "./UnicaCard.module.css";

/**
 * One small Unica card (WORKPLAN 175) for a host screen — or nothing.
 *
 * The screen says which it is ("hub" | "quotes"); unicaMomentFor decides the
 * moment, and returns at most one, so a screen can never carry two. Everything
 * the card says is in src/data/unica.js.
 *
 * It renders only under /events/… — the host's own screens. A guest page that
 * ever imported it by mistake would still show nothing (and a test pins that
 * no guest screen imports it at all).
 *
 * Not a dialog, not sticky, nothing that covers a task: a quiet block in the
 * flow of the page, with "לא עכשיו" beside its links.
 */
export default function UnicaCard({ screen, ev, justCreated = false, level = 2, className }) {
  // Its title sits in the screen's outline: an h2 on the hub, an h4 inside the
  // quotes tab's "צילום" group (whose own heading is an h3).
  const H = `h${Math.min(6, Math.max(2, level))}`;
  // The real address bar, not the router's: the card must hold its rule
  // even where a screen is rendered without a router around it.
  const pathname = typeof window !== "undefined" ? window.location.pathname : "";
  const [dismissed, setDismissed] = useState(() => dismissedFor(ev?.id));
  // A different event on the same mounted screen reads its own memory.
  const [forId, setForId] = useState(ev?.id);
  if (forId !== ev?.id) { setForId(ev?.id); setDismissed(dismissedFor(ev?.id)); }

  if (!/^\/events\//.test(pathname || "")) return null;
  const moment = unicaMomentFor(screen, ev, {
    dismissed, justCreated, seenTour: hasSeenTour(screen),
  });
  if (!moment) return null;
  const m = UNICA_MOMENTS[moment];
  const photo = UNICA.photos[m.photo];
  const dateText = ev?.date ? fmtDate(ev.date) : "";
  const titleId = `unica-${moment}-title`;

  const dismiss = () => {
    dismissMoment(ev.id, moment);
    setDismissed(dismissedFor(ev.id));
    track(EVENTS.UNICA_CARD, { moment, action: "dismiss" });
  };

  return (
    <aside className={[styles.card, className].filter(Boolean).join(" ")} aria-labelledby={titleId}
      data-unica-card={moment}>
      {photo && (
        <img className={styles.photo} src={photo.src} alt={photo.alt}
          width="88" height="88" loading="lazy" decoding="async" />
      )}
      <div className={styles.body}>
        <p className={styles.eyebrow}>{m.eyebrow}</p>
        <H id={titleId} className={styles.title}>{m.title}</H>
        <p className={styles.text}>{m.text}</p>
        <p className={styles.who}>{UNICA_WHO}</p>
        <div className={styles.actions}>
          {m.links.map((kind, i) => (
            <a key={kind} href={unicaHref(kind, { dateText })} target="_blank" rel="noopener noreferrer"
              className={i === 0 ? styles.linkMain : styles.link}
              onClick={() => track(EVENTS.UNICA_CARD, { moment, action: kind })}>
              {UNICA_LINK_LABEL[kind]}
              <span className="sr-only"> של {UNICA.name} (נפתח בלשונית חדשה)</span>
            </a>
          ))}
          <button type="button" className={styles.later} onClick={dismiss}>לא עכשיו</button>
        </div>
      </div>
    </aside>
  );
}
