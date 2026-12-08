import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import styles from "./SupportButton.module.css";
import { isGuestRoute } from "../../utils/guestRoutes.js";
import { SUPPORT_PHONE, supportHref } from "./supportLink.js";
import { isAuthFormRoute } from "../../utils/authRoutes.js";

// Floating WhatsApp support button, for hosts. Number and greeting live in
// supportLink.js, shared with the help line on the sign-in forms.

export default function SupportButton() {
  const { pathname } = useLocation();
  /* Out of the way while reading (review 5.10). Even on the end side it sat
     on text on 67% of /terms' scroll positions at 390 — on a phone lines run
     the full width. It slides away while the page is scrolled DOWN and comes
     back on any scroll up, near the top, or at the end of the page. The
     competitor weakness we wrote down: bubbles that cover content. */
  const [away, setAway] = useState(false);
  const lastY = useRef(0);
  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      const dy = y - lastY.current;
      if (Math.abs(dy) < 6) return;
      lastY.current = y;
      const nearTop = y < 120;
      const atEnd = window.innerHeight + y >= document.documentElement.scrollHeight - 40;
      setAway(dy > 0 && !nearTop && !atEnd);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  // This number is the product's support line, for hosts. On a guest page it sat
  // over the RSVP form and the gift page, inviting a wedding guest to message
  // the software company instead of the couple (106, 28.9).
  // And not over a sign-in form (136 stage C) — SupportLine is inside the card.
  // Nor at the door (6.10): the host's own entrance screen is tapped row after
  // row with one hand, and the button sat over the rows and over "ביטול" in
  // the walk-in sheet. The greeter's token door is already a guest route.
  const atDoor = /^\/events\/[^/]+\/(entrance|checkin)\/?$/i.test(pathname);
  // Nor inside the host's draft preview (/events/:id/preview-…), which is the
  // whole app in a frame beside the editor (148): the button sat over the
  // guest page in the phone.
  const preview = /^\/events\/[^/]+\/preview-/i.test(pathname);
  if (!SUPPORT_PHONE || isGuestRoute(pathname) || isAuthFormRoute(pathname) || atDoor || preview) return null;
  const href = supportHref();
  return (
    <a
      className={away ? `${styles.fab} ${styles.away}` : styles.fab}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="תמיכה בוואטסאפ"
      title="דברו איתנו בוואטסאפ"
    >
      <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true" fill="currentColor">
        <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.372-.025-.521-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51l-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
      </svg>
    </a>
  );
}
