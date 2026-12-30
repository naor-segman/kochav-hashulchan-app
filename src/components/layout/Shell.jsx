import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { computeViolations } from "../../logic/seating.js";
import SessionLostBanner from "./SessionLostBanner.jsx";
import StorageFailBanner from "./StorageFailBanner.jsx";
import { useAuth } from "../../hooks/useAuth.js";
import { eventSaveState } from "../../utils/saveState.js";
import { AREAS, areaOfScreen, areaLanding } from "../../data/eventAreas.js";
import NavBadge from "../navigation/NavBadge.jsx";
import SectionMark from "../ui/SectionMark.jsx";
import styles from "./Shell.module.css";
import Logo from "../brand/Logo.jsx";
import Icon from "../ui/Icon.jsx";
import { makeOpenScreen } from "../../utils/eventNameGate.js";
import { COMPANY } from "../../data/company.js";
import { markDraftCarry } from "../../utils/draftCarry.js";
import HelpMenu from "./HelpMenu.jsx";
import SaveNudge from "./SaveNudge.jsx";
import GuidedTour from "../tour/GuidedTour.jsx";
import { TOURS } from "../../data/tours.js";
import { useScreenTour } from "../../hooks/useScreenTour.js";
import { setPageTitle } from "../../hooks/usePageMeta.js";

// ── Two tiers, because there are two questions ────────────────────────────────
//
// The rail used to carry all fourteen tools at once. That is not a menu, it is
// an inventory: nothing on it said which four things belong together, which are
// due this month and which are only opened at the door — and on a phone a host
// always saw the same first four whichever screen they were actually on.
//
// Tier 1 (on the dark chrome, because it is STRUCTURE) — the three areas.
// Tier 2 (the white rail, because it is CONTENT)      — only that area's screens.
//
// Nothing here hard-codes a route list any more; `data/eventAreas.js` is the
// single source of truth, so a screen that gets renamed or added is one edit.
// A screen id the model does not know about simply shows no active tab rather
// than throwing — other people are renaming routes in parallel.

/* The rail item's accessible name: what it says, which step, how many. */
const COUNT_WORDS = { tables: "שולחנות", guests: "רשומות", constraints: "אילוצים" };
const COUNT_ONE   = { tables: "שולחן אחד", guests: "רשומה אחת", constraints: "אילוץ אחד" };
function badgeCount(id, ev) {
  if (!ev || !COUNT_WORDS[id]) return 0;
  return (ev[id] || []).length;
}
function subnavName(n, { done, count, viol }) {
  const parts = [n.short || n.label];
  if (n.num) parts.push(`שלב ${n.num}${done ? ", בוצע" : ""}`);
  if (count > 0) parts.push(count === 1 ? COUNT_ONE[n.id] : `${count} ${COUNT_WORDS[n.id]}`);
  if (viol > 0) parts.push(viol === 1 ? "הפרה אחת" : `${viol} הפרות`);
  return parts.join(" — ");
}

const SAVE_ICON = { synced: "cloudCheck", saving: "refresh", pending: "cloud", device: "cloudOff", error: "alert" };
const SAVE_LOOK = { saving: "autoSaving", pending: "autoSaving", device: "autoSaveDevice", error: "autoSaveErr" };

/** An email for a narrow label: the domain whole, the name before it shortened. */
function accountName(email, max = 28) {
  const e = String(email || "");
  if (e.length <= max) return e;
  const at = e.lastIndexOf("@");
  if (at < 1) return e.slice(0, max - 1) + "…";
  const domain = e.slice(at);
  const keep = Math.max(3, max - domain.length - 1);
  return e.slice(0, keep) + "…" + domain;
}

export default function Shell({ screen, tourKey = screen, activeEvent, go, children, syncStatus, saveRefused = false, showToast }) {
  const { user, loading: authLoading, sessionLost, dismissSessionLost, cloudPaused } = useAuth();
  const { pathname } = useLocation();
  const isHub   = screen === "hub";
  const inEvent = !!activeEvent && screen !== "dashboard";
  const area    = areaOfScreen(screen);

  const violationCount = useMemo(() => {
    if (!activeEvent) return 0;
    return computeViolations(
      activeEvent.guests, activeEvent.tables,
      activeEvent.constraints, activeEvent.seating
    ).length;
  }, [activeEvent]);

  const stepDone = (id) => {
    if (!activeEvent) return false;
    if (id === "setup")   return !!activeEvent.name;
    if (id === "site")    return !!activeEvent.eventSite?.enabled;
    if (id === "tables")  return activeEvent.tables.length > 0;
    if (id === "guests")  return activeEvent.guests.length > 0;
    if (id === "rsvps")   return activeEvent.guests.some(g => g.rsvp === "confirmed" || g.rsvp === "declined" || g.rsvp === "maybe");
    if (id === "seating") return Object.keys(activeEvent.seating).length > 0;
    return false;
  };

  // On every event screen — the map and the details form too, which were
  // left out, and which are where a host checks that the event is there. The
  // state is THIS event's (saveState.js), not the account's (audit 192 SY-05).
  const save = inEvent && !authLoading
    ? eventSaveState({ signedIn: !!user, cloudPaused, syncStatus, refused: saveRefused, event: activeEvent })
    : null;

  // ── The guided tour (124) ── see useScreenTour for when it opens.
  // `tourKey` is the screen's own unless the route says otherwise: /app with
  // no events is the start form, a different tour from the event list's.
  const tour = useScreenTour(tourKey);

  // ── The tool rail ──────────────────────────────────────────────────────
  // It never scrolled: scrollLeft was 0 on every screen, so at 1024 the active
  // tab sat at left −323 / right −232 (entirely off-screen) and at 390 it was
  // ~900px past the edge. With one area's items on it the rail now fits at most
  // widths, but the centring stays — it is what makes the seventh item on a
  // phone reachable.
  const subnavRef = useRef(null);

  // Written straight to the DOM rather than through state: this is a
  // scroll-position readout, not application state, and it fires on every
  // scroll frame. `none` when the rail fits, so a rail with nothing hidden is
  // never faded.
  const syncNavFade = useCallback(() => {
    const sc = subnavRef.current;
    if (!sc) return;
    const max = sc.scrollWidth - sc.clientWidth;
    if (max <= 1) { sc.dataset.fade = "none"; return; }
    // Chrome reports RTL scrollLeft as 0 → −max; other engines as 0 → max.
    const off = Math.abs(sc.scrollLeft);
    sc.dataset.fade = off <= 1 ? "end" : off >= max - 1 ? "start" : "both";
  }, []);

  useLayoutEffect(() => {
    const sc = subnavRef.current;
    const btn = sc?.querySelector(`[data-nav="${screen}"]`);
    if (!sc || !btn) return;
    const scBox = sc.getBoundingClientRect();
    const bBox  = btn.getBoundingClientRect();
    // Delta from measured boxes, so this is correct in RTL without caring how
    // the engine signs scrollLeft.
    const delta = (bBox.left - scBox.left) - (sc.clientWidth - bBox.width) / 2;
    // reset.css sets `html { scroll-behavior: smooth }`. That property is not
    // inherited, but state it anyway: putting the active tool on screen is not
    // a movement the host asked for, and it must not animate.
    sc.scrollBy({ left: delta, behavior: "auto" });
    syncNavFade();
  }, [screen, inEvent, syncNavFade]);

  useEffect(() => {
    const sc = subnavRef.current;
    if (!sc) return;
    sc.addEventListener("scroll", syncNavFade, { passive: true });
    window.addEventListener("resize", syncNavFade);
    return () => {
      sc.removeEventListener("scroll", syncNavFade);
      window.removeEventListener("resize", syncNavFade);
    };
  }, [area, inEvent, syncNavFade]);

  // ── Where you are, for the tab and for a screen reader (audit 192 AV-10) ──
  // Every host screen had the site's one title, so tabs, history and a
  // screen reader all said the same thing on all seventeen; and moving
  // between screens announced nothing. The screen and the event, in the tab;
  // the screen's name in a polite live region when it changes (not on the
  // first load — the page itself is read then). PageMeta (App.jsx) writes the
  // route default first; this, deeper in the tree, writes on top of it.
  const screenLabel = inEvent
    ? (isHub ? "מפת האירוע" : area?.items.find(i => i.id === screen)?.label || null)
    : null;
  const eventName = activeEvent?.name || "";
  useEffect(() => {
    if (!inEvent) {
      // The event list and the start form — the app's two front doors.
      if (pathname === "/app") setPageTitle("האירועים שלי");
      else if (pathname === "/start") setPageTitle("אירוע חדש");
      return;
    }
    if (isHub) setPageTitle(eventName || "אירוע חדש");
    // Every routed event screen has a rail label. One without is the event's
    // 404 (NotFoundScreen, a child — its effect ran first and titled the tab
    // "הדף לא נמצא"); writing the event's name over it titled a missing page
    // as the event (192 AV-10 follow-up).
    else if (screenLabel) setPageTitle(screenLabel, eventName);
  }, [inEvent, isHub, screenLabel, eventName, pathname]);
  const [announce, setAnnounce] = useState("");
  const firstScreen = useRef(true);
  useEffect(() => {
    if (firstScreen.current) { firstScreen.current = false; return; }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- an announcement is a reaction to navigation, not derived state
    if (screenLabel) setAnnounce(screenLabel);
  }, [screenLabel]);

  // A tool is only reachable once the event has a name — the whole product
  // keys off it. The start screen now collects it before the event exists, so
  // this is a backstop for older drafts, not the normal path. EventHubScreen
  // applies the same gate from the same module; it used to be a second copy of
  // these lines, and the two had already drifted apart once.
  const openScreen = makeOpenScreen(activeEvent, { go, showToast });

  // Skip link (AX9). On an event screen a keyboard user tabbed through the
  // topbar, the three area tabs and up to eleven sub-nav buttons on every
  // screen before reaching the first field. It focuses <main> directly rather
  // than following the #main hash, so the URL the router owns is not touched.
  const mainRef = useRef(null);
  const skipToMain = (e) => {
    e.preventDefault();
    mainRef.current?.focus();
  };

  return (
    <div className={styles.root}>
      <a href="#main" className={styles.skipLink} onClick={skipToMain}>דלגו לתוכן</a>
      {/* data-sticky-bar: a screen that scrolls a part of itself into view
          measures what is stuck at the top (guests/revealBelowBars.js). */}
      <header className={styles.topbar} data-sticky-bar>
        {/* Inside an event on a phone the logo gives its place to the event's
            name: it went to the same list as the back arrow beside it, and
            the two together left the name 56px (audit 192 SS-08, AV-15). */}
        <button className={[styles.logo, inEvent && styles.logoInEvent].filter(Boolean).join(" ")} onClick={() => go("dashboard")}>
          {/* The words only (owner, 12.12, WORKPLAN 133) — one logo, smaller
              on a phone, where the bar is full of tabs. */}
          <Logo tone="dark" className={styles.logoArt} title={COMPANY.name} />
        </button>

        {inEvent && (
          <div className={styles.breadcrumb}>
            {/* The label is a span so a phone can drop it. It was a bare text
                node holding this button at a flex-shrink:0 111px, which on every
                phone width left the event name beside it exactly 12px — its text
                overflowed the collapsed box, rendered underneath the header's
                own buttons, and was invisible. Measured at 360/390/430: name box
                12px, name text 125px, first legible at 768. The arrow alone
                still says "back", and which event you are in is the more useful
                of the two. */}
            <button className={styles.bcBack} onClick={() => go("dashboard")}
                    aria-label="כל האירועים">
              <Icon name="arrowRight" size={14} />
              <span className={styles.bcBackLabel}>כל האירועים</span>
            </button>
            {/* Decoration between two controls, faded on purpose: hidden from
                assistive tech, which otherwise read "slash" between "כל
                האירועים" and the event name (audit 3.10, V9). */}
            <span className={styles.bcSep} aria-hidden="true">/</span>
            {/* The event name is the way back to its own map. It used to be
                inert text, so the only way out of a screen was the browser. */}
            {/* On a phone the name may take two lines: "החתונה של…" was every
                wedding, cut at its first word (audit 192 SS-08, M-12, AV-15). */}
            {isHub ? (
              <span className={styles.bcCurrent} title={activeEvent.name || undefined}>{activeEvent.name || "אירוע חדש"}</span>
            ) : (
              <button className={styles.bcCurrentLink} onClick={() => go("hub")} title={activeEvent.name || undefined}>
                {/* The ellipsis lives on an INNER span. Putting overflow:hidden
                    on the button itself clipped its own 44px tap pseudo-element,
                    so the control measured 28px on every event screen — the
                    exact trap the .bcBack comment at the bottom of the
                    stylesheet already documents, re-entered from a new angle. */}
                <span className={styles.bcCurrentText}>{activeEvent.name || "אירוע חדש"}</span>
              </button>
            )}
          </div>
        )}

        {/* A button, so a phone — where only the icon fits — can still be
            told the words: a tap says the whole sentence (audit 192 M-01). */}
        {save && (
          <button
            type="button"
            className={[styles.autoSave, SAVE_LOOK[save.key] && styles[SAVE_LOOK[save.key]]].filter(Boolean).join(" ")}
            data-save={save.key}
            aria-label={save.label}
            title={save.label}
            onClick={() => showToast?.(save.label, save.key === "error" ? "err" : undefined)}
          >
            <Icon name={SAVE_ICON[save.key]} size={15} />
            <span className={styles.autoSaveText}>{save.text}</span>
          </button>
        )}

        <div className={styles.topRight}>
          {/* Signed in, the tour is the first line of the "?" menu below
              (195, 16) — two "?" side by side read as one control twice. */}
          {tour.available && !user && (
            <button
              className={styles.tourBtn}
              onClick={tour.start}
              aria-label="סיור במסך הזה"
              title="סיור במסך הזה — מה כל חלק עושה"
            >
              <Icon name="question" size={14} />
              <span className={styles.tourLabel}>סיור במסך</span>
            </button>
          )}

          {/* The wordmark goes to the event list, which is where a logged-in
              host wants to be nine times out of ten — but that left NO way back
              out to the public site short of typing the address, and "/" bounces
              a logged-in user straight back into the app. This is that way out. */}
          {/* A house, not an arrow: on a phone the arrow alone read as "back",
              and tapping it left the app for the marketing page (audit 192
              SS-08, M-19). The words stay wherever they fit. */}
          <Link to="/home" className={[styles.homeBtn, inEvent && (tour.available || user) ? styles.homeBtnInEvent : "", !user ? styles.homeBtnGuest : ""].filter(Boolean).join(" ")} title="לעמוד הבית של האתר" aria-label="עמוד הבית של האתר">
            <Icon name="home" size={15} />
            <span className={styles.homeLabel}>עמוד הבית</span>
          </Link>

          {/* "?" — the guide, the assistant and "פנייה לתמיכה" (195, 16/16c);
              it replaced the line at the foot of every screen. */}
          {!authLoading && user && <HelpMenu event={activeEvent} screenLabel={screenLabel || ""} tour={tour} />}

          {!authLoading && (
            user
              ? (
                /* Which account this is (192 ACC-04): the label was the part
                   before the @, so dana@gmail.com and dana@walla.co.il read
                   the same, and on a phone it was an icon whose email lived
                   only in a `title` no touch screen shows. The address now,
                   its domain kept whole; the link's name carries all of it. */
                <Link to="/account" className={styles.accountBtn} title={user.email} aria-label={`החשבון שלי — ${user.email}`}>
                  <span className={styles.accountIcon}><Icon name="users" size={15} /></span>
                  <span className={styles.accountLabel} dir="ltr">{accountName(user.email)}</span>
                </Link>
              ) : (<>
                {/* A way IN, not only a way to join (audit 192 SY-08): someone
                    with an account whose session ended — another browser, the
                    iPhone home-screen app with its own storage — saw only
                    "הצטרפו חינם" and kept working on one device without
                    knowing. Back to this page after signing in. */}
                <Link to="/login" state={{ from: pathname }} className={styles.loginBtn}>כניסה</Link>
                {/* Signing up from inside the logged-out app carries its
                    drafts into the new account (33d, draftCarry.js). Inside an
                    event on a phone it gives its room to the event's name; the
                    event map and the save nudge offer it there. */}
                <Link to="/signup" className={[styles.signupBtn, inEvent && styles.signupInEvent].filter(Boolean).join(" ")} onClick={() => markDraftCarry()}>
                  {/* Below 360px the long label left the event name beside it
                      47px of a 125px name (38b); the short one is shown there.
                      Only one is ever displayed, so the link's name is the
                      words on screen. */}
                  <span className={styles.signupLong}>הצטרפו חינם</span>
                  <span className={styles.signupShort}>הצטרפו</span>
                </Link>
              </>)
          )}
        </div>
      </header>

      {/* ── Tier 1: the three areas, on the chrome ── */}
      {inEvent && (
        <nav className={styles.areaBar} aria-label="אזורי האירוע" data-tour="shell.areas" data-sticky-bar>
          <div className={styles.areaInner}>
            <button
              className={[styles.areaTab, isHub && styles.areaTabActive].filter(Boolean).join(" ")}
              onClick={() => go("hub")}
              aria-current={isHub ? "page" : undefined}
            >
              <span className={styles.areaLabel}>מפת האירוע</span>
              <span className={styles.areaLabelShort}>המפה</span>
            </button>
            {AREAS.map(a => {
              const isActive = area?.id === a.id;
              return (
                <button
                  key={a.id}
                  className={[styles.areaTab, isActive && styles.areaTabActive].filter(Boolean).join(" ")}
                  onClick={() => openScreen(areaLanding(a))}
                  aria-current={isActive ? "page" : undefined}
                  title={a.sub}
                >
                  <span className={styles.areaLabel}>{a.label}</span>
                  <span className={styles.areaLabelShort}>{a.short || a.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {/* ── Tier 2: only the current area's screens ── */}
      {inEvent && area && (
        <nav className={styles.subnav} ref={subnavRef} data-fade="none" aria-label={area.label} data-tour="shell.steps">
          <div className={styles.subnavInner}>
            {area.items.map((n, i) => {
              const isActive = screen === n.id;
              const done     = stepDone(n.id);
              const showViol = n.id === "seating" && violationCount > 0;
              const firstTool = !n.num && !!area.items[i - 1]?.num;
              return (
                <button
                  key={n.id}
                  data-nav={n.id}
                  data-firsttool={firstTool ? "1" : undefined}
                  className={[styles.subnavBtn, isActive && styles.subnavActive].filter(Boolean).join(" ")}
                  onClick={() => openScreen(n.id)}
                  // The current screen says so, as the area tabs above do, and
                  // the step number and the count are words, not "2אורחים220"
                  // (audit 192 AV-09). The visible label leads the name.
                  // "step", not "page": the area tab above is the page, and two
                  // "current page" marks on one screen said it twice.
                  aria-current={isActive ? "step" : undefined}
                  aria-label={subnavName(n, { done, count: badgeCount(n.id, activeEvent), viol: showViol ? violationCount : 0 })}
                >
                  {n.num ? (
                    <span className={[
                      styles.stepDot,
                      done && !isActive && styles.stepDotDone,
                      isActive && styles.stepDotActive,
                    ].filter(Boolean).join(" ")}>
                      {done && !isActive ? <Icon name="check" size={11} /> : n.num}
                    </span>
                  ) : (
                    <SectionMark name={n.mark} size={17} className={styles.navMark} />
                  )}
                  <span className={styles.subnavLabel}>{n.short || n.label}</span>
                  {n.id === "tables"      && activeEvent.tables.length > 0      && <NavBadge n={activeEvent.tables.length} />}
                  {n.id === "guests"      && activeEvent.guests.length > 0      && <NavBadge n={activeEvent.guests.length} />}
                  {n.id === "constraints" && activeEvent.constraints.length > 0 && <NavBadge n={activeEvent.constraints.length} />}
                  {showViol && <NavBadge n={violationCount} tone="danger" />}
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {/* 178: after real work without an account, one line offering to keep it. */}
      {inEvent && !authLoading && !user && <SaveNudge event={activeEvent} />}

      <p className="sr-only" aria-live="polite">{announce}</p>

      <main id="main" tabIndex={-1} ref={mainRef} className={styles.main}>
        {sessionLost && <SessionLostBanner onDismiss={dismissSessionLost} />}
        {/* On a phone the header has room for the icon only — the event list
            says whose it is (192 ACC-04). */}
        {user && screen === "dashboard" && (
          <p className={styles.accountCaption}>מחוברים כ־<bdi dir="ltr">{user.email}</bdi></p>
        )}
        <StorageFailBanner signedIn={!!user} />
        {children}
      </main>

      {tour.open && <GuidedTour key={tourKey} steps={TOURS[tourKey]} onClose={tour.close} />}
    </div>
  );
}
