import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { fmtDate, daysUntil } from "../utils/dateFormat.js";
import { canCreateEvent } from "../utils/featureGates.js";
import { eventHealth, dashStats, summaryMessages } from "../utils/eventAnalytics.js";
import Chip from "../components/ui/Chip.jsx";
import Icon from "../components/ui/Icon.jsx";
import TableGlyph from "../components/ui/TableGlyph.jsx";
import StartScreen from "./StartScreen.jsx";
import DeletedEventsPanel from "../components/history/DeletedEventsPanel.jsx";
import ManagerInvitesBanner from "../components/managers/ManagerInvitesBanner.jsx";
import { isSharedWithMe } from "../utils/eventManagers.js";
import base from "../styles/screenBase.module.css";
import { useConfirm } from "../components/ui/useConfirm.jsx";
import styles from "./DashboardScreen.module.css";
import Logo from "../components/brand/Logo.jsx";
import { COMPANY, supportEmail, supportMailto } from "../data/company.js";
import { PAID_LOCK_TITLE, PAID_LOCK_BODY } from "../utils/paidEventLock.js";
import { markDraftCarry } from "../utils/draftCarry.js";

/* `unpaidCount`, not `plan`. This screen used to be the only place a plan was
   prop-drilled, and it used it for exactly one thing: the event allowance. There
   is no account-level plan any more — a host can hold three events on three
   different packages — and the allowance counts the events they have NOT paid
   for. Defaulting to 0 rather than events.length keeps the gate open when the
   prop is missing: a screen that hides the "new event" button because a prop
   did not arrive is worse than one that lets a free user try. */
export default function DashboardScreen({ events, signedIn = false, cloudCapped = false, loadFailed = false, onRetryLoad, unpaidCount = 0, deleteLocked = () => false, onStartEvent, onNewEvent, onOpenEvent, onDeleteEvent, onDuplicateEvent, onRestoreEvent, showToast, userId = null }) {
  const { confirm, dialog } = useConfirm();
  const location = useLocation();
  const navigate = useNavigate();
  // An event link this device does not know redirects here (App.jsx). The
  // note is taken once and the history entry's state is cleared at once:
  // history state survives a reload, so a refresh of /app said "not found"
  // again about a link the host had already left (192 SS-11 follow-up).
  const [missingFrom, setMissingFrom] = useState(() => location.state?.missingEvent || null);
  const [seenKey, setSeenKey] = useState(location.key);
  if (seenKey !== location.key) {
    setSeenKey(location.key);
    if (location.state?.missingEvent) setMissingFrom(location.state.missingEvent);
  }
  const carriesMissing = !!location.state?.missingEvent;
  useEffect(() => {
    if (carriesMissing) navigate(location.pathname + location.search, { replace: true, state: null });
  }, [carriesMissing, navigate, location.pathname, location.search]);
  const missingNote = missingFrom && (
    <MissingEventNote signedIn={signedIn} from={missingFrom} onClose={() => setMissingFrom(null)} />
  );

  const hasEvents     = events.length > 0;
  const stats         = useMemo(() => dashStats(events), [events]);
  const summaries     = useMemo(() => summaryMessages(stats), [stats]);

  // The event closest to happening is the one the host came here about, so it
  // is the one that gets the size. Past and undated events fall to the back —
  // an event with no date cannot be "soon".
  const featuredId = useMemo(() => {
    if (events.length === 0) return null;
    const ranked = events
      .map(e => ({ id: e.id, d: daysUntil(e.date) }))
      .sort((a, b) => {
        const av = a.d == null || a.d < 0 ? Infinity : a.d;
        const bv = b.d == null || b.d < 0 ? Infinity : b.d;
        return av - bv;
      });
    return ranked[0].id;
  }, [events]);

  // The featured card is `grid-column: 1 / -1`, so WHERE IT IS IN THE SOURCE is
  // where it lands on the page. `featuredId` picked the nearest upcoming event
  // correctly and then the list was mapped in storage order, so the "3 ימים
  // לאירוע" hero card rendered third and last — underneath an empty
  // placeholder card. It is the one thing on this page with any size to it; it
  // goes first.
  const orderedEvents = useMemo(() => {
    if (!featuredId) return events;
    const i = events.findIndex(e => e.id === featuredId);
    if (i <= 0) return events;
    return [events[i], ...events.slice(0, i), ...events.slice(i + 1)];
  }, [events, featuredId]);
  const eventGate     = canCreateEvent(unpaidCount);

  // No events yet → this IS the start screen, not a dashboard with an empty
  // state bolted on. Rendered inline rather than redirected to, because on a
  // logged-in first paint `events` is briefly [] while the cloud pull runs and
  // a redirect would fire against a list that is about to arrive.
  // …unless the account's events could not be read (audit SY-07). An empty
  // list there is not "no events yet": the start form made the host re-create
  // their wedding, and the cloud then held it twice.
  if (!hasEvents && signedIn && loadFailed) {
    return (
      <div className={base.pageWide}>
        <div className={styles.loadFailed} role="alert">
          <h1 className={styles.loadFailedTitle}>לא הצלחנו לטעון את האירועים שלכם</h1>
          <p>החיבור לאינטרנט חלש או לא זמין כרגע. מה ששמור בחשבון לא נמחק — ננסה שוב לבד בעוד רגע.</p>
          <button type="button" className={styles.heroCta} onClick={onRetryLoad}>נסו שוב עכשיו</button>
        </div>
      </div>
    );
  }
  // 195.7a — the bin, for a signed-in host. Renders nothing while it is empty.
  const bin = (
    <DeletedEventsPanel signedIn={signedIn} refreshKey={events.length} onRestored={onRestoreEvent} showToast={showToast} />
  );
  // 195.7c — an owner invited this account to manage their event.
  const invites = <ManagerInvitesBanner signedIn={signedIn} onAccepted={onRestoreEvent} showToast={showToast} />;

  if (!hasEvents) {
    // The host who deleted their only event lands here — the bin is above the
    // start form, or the way back would be one screen they never see.
    return <>
      {(missingNote || signedIn) && <div className={base.pageWide}>{missingNote}{invites}{bin}</div>}
      <StartScreen onStart={onStartEvent} signedIn={signedIn} />
    </>;
  }

  return (
    <div className={[base.pageWide, styles.dash].join(" ")}>
      {dialog}
      {/* The page's h1, for the heading outline (29.9 review: the dashboard had
          none). Not drawn: the
          visible heading is the list's own, below, and a second visible title
          would say the same thing twice. */}
      <h1 className="sr-only">האירועים שלי</h1>
      {missingNote}
      {invites}

      {/* ── Compact header ── */}
      <div className={styles.heroBar}>
        <div className={styles.heroBarBrand}>
          <Logo className={styles.logoArt} title={COMPANY.name} />
          <span className={styles.heroBarSub}>סידור הושבה לאירועים</span>
        </div>
        <div className={styles.heroBarActions}>
          <button data-tour="dashboard.new" className={styles.heroCta} onClick={onNewEvent}>
            + אירוע חדש
          </button>
        </div>
      </div>

      {/* Signed out, nothing on this page said where the events are (audit 192
          SY-08): an account holder whose session ended — another browser, the
          iPhone home-screen app with its own storage — kept working on one
          device. One line, with the way in and the way to join. */}
      {!signedIn && (
        <p className={styles.guestNote}>
          <Icon name="cloudOff" size={14} />{" "}
          <span>
            לא מחוברים — האירועים כאן שמורים רק בדפדפן הזה.{" "}
            <Link to="/login" className={styles.guestLink}>כניסה לחשבון</Link>
            {" · "}
            <Link to="/signup" className={styles.guestLink} onClick={() => markDraftCarry()}>פתחו חשבון חינם</Link>
          </span>
        </p>
      )}

      {/* Over the cloud read's cap, the oldest events were not loaded. Said
          here, where a host would look for them (WORKPLAN 115). */}
      {cloudCapped && (
        <p className={styles.upgradeTip}>
          <Icon name="alert" /> מוצגים {events.length} האירועים שעודכנו לאחרונה. אירועים ישנים יותר לא נטענו — פנו אלינו ונעזור.
        </p>
      )}

      {/* ── Event limit upgrade tip ── */}
      {!eventGate.allowed && (
        <p className={styles.upgradeTip}>
          {/* The reason now names the action ("רכשו את החבילה לאירוע הקיים"),
              and the purchase happens INSIDE an event — the checkout has to know
              which wedding is being bought — so this points at the event list
              above rather than at /account, where there is no event to buy. */}
          <Icon name="lock" /> {eventGate.reason}
        </p>
      )}

      {/* ── Account-wide overview ──
          On a phone it goes BELOW the event list (CSS order, .overview): four
          account-wide tiles and two pills filled the whole first screen, and
          the first event's name was at y=711 of a 664px iPhone (audit 192
          SS-04). Nothing in it is focusable, so moving it does not change the
          keyboard order. */}
      <div className={styles.overview}>
      <div data-tour="dashboard.stats" className={styles.statsBar}>
          <div className={styles.statTile}>
            <span className={styles.statValue}>{stats.totalEvents}</span>
            <span className={styles.statLabel}>אירועים</span>
          </div>
          <div className={styles.statTile}>
            <span className={styles.statValue}>{stats.totalGuests}</span>
            {/* People. "מקומות" is the chairs at the tables — the card chip
                below — and the two were one word for two numbers on one
                card (audit 192 SS-09). The people who need a seat, without
                those who declined: the event map's "אורחים הוזמנו" counts them
                too, and the same word for 345 here and 476 there read as a
                contradiction. "לשבץ" says which, beside "שובצו". */}
            <span className={styles.statLabel}>{stats.totalGuests === 1 ? "אורח לשבץ" : "אורחים לשבץ"}</span>
          </div>
          {/* The seating figure is the number a host opens this screen for —
              it carries the blush ground so the eye has somewhere to land. */}
          <div className={[styles.statTile, styles.statPrimary].join(" ")}>
            <span className={[styles.statValue, stats.seatedPct === 100 ? styles.statValueGreen : ""].filter(Boolean).join(" ")}>
              {stats.seatedPct}%
            </span>
            <span className={styles.statLabel}>שובצו</span>
          </div>
          <div className={styles.statTile}>
            <span className={[styles.statValue, stats.totalViols > 0 ? styles.statValueViol : ""].filter(Boolean).join(" ")}>
              {stats.totalViols}
            </span>
            <span className={styles.statLabel}>{stats.totalViols === 1 ? "הפרה" : "הפרות"}</span>
          </div>
      </div>

      {/* ── Smart summary banners ── */}
      {summaries.length > 0 && (
        <div className={styles.summaryBar}>
          {summaries.map((m, i) => (
            <span
              key={i}
              className={[
                styles.summaryPill,
                m.severity === "ok" ? styles.summaryPillOk : styles.summaryPillWarn,
              ].join(" ")}
            >
              {m.severity === "ok" ? <Icon name="check" size={12} /> : <Icon name="dot" size={9} />} {m.text}
            </span>
          ))}
        </div>
      )}
      </div>

      {/* ── Event list ── */}
      <section>
          <h2 className={styles.sectionHead}>האירועים שלי ({events.length})</h2>
          <div className={styles.eventGrid}>
            {orderedEvents.map(ev => {
              const h    = eventHealth(ev);
              const cap  = ev.tables.reduce((s, t) => s + t.capacity, 0);
              const feat = ev.id === featuredId && events.length > 0;
              const days = daysUntil(ev.date);
              return (
                <div data-tour="dashboard.event"
                  key={ev.id}
                  className={[
                    styles.eventCard,
                    feat ? styles.eventCardFeatured : "",
                    h.needsAttention ? styles.eventCardAttention : "",
                  ].filter(Boolean).join(" ")}
                >
                {/* The featured card is the one thing on this page with any
                    size to it. Everything else on a dashboard is a list; this
                    is the event, drawn — a number that means something and the
                    tables underneath it, on the blush ground the system uses
                    when something has to be looked at without spending the
                    accent. */}
                {feat && (
                  <div className={styles.featPanel} aria-hidden="true">
                    {days != null && days >= 0 ? (
                      <>
                        <span className={styles.featBig}>{days}</span>
                        <span className={styles.featCaption}>
                          {days === 0 ? "האירוע היום" : days === 1 ? "יום לאירוע" : "ימים לאירוע"}
                        </span>
                      </>
                    ) : (
                      <>
                        <span className={styles.featBig}>{Math.round(h.pct * 100)}<span className={styles.featPct}>%</span></span>
                        <span className={styles.featCaption}>מהאורחים שובצו</span>
                      </>
                    )}
                    {ev.tables.length > 0 && (
                      <div className={styles.featGlyphs}>
                        {ev.tables.slice(0, 8).map(t => (
                          <TableGlyph
                            key={t.id}
                            shape={t.shape}
                            capacity={t.capacity}
                            taken={ev.guests.reduce(
                              (n, g) => n + (ev.seating?.[g.id] === t.id ? (g.count || 1) : 0), 0)}
                            size={38}
                          />
                        ))}
                        {/* Eight drawn; the rest counted, not dropped (WORKPLAN 114). */}
                        {ev.tables.length > 8 && (
                          <span className={styles.featMore}>+{ev.tables.length - 8}</span>
                        )}
                      </div>
                    )}
                  </div>
                )}
                <div className={styles.eventCardBody}>

                  <div className={styles.eventCardTop}>
                    <span className={styles.eventType}>
                      {ev.type}
                      {/* Signed in, and this event never reached the account's
                          cloud (its create failed, or it is still on its way):
                          another device will not show it. Said on the card,
                          because the list is where a host looks for an event
                          they cannot find elsewhere (audit 192 SY-05). */}
                      {signedIn && !ev.cloudId && (
                        <span className={styles.notInCloud}><Icon name="cloudOff" size={12} /> עוד לא בענן</span>
                      )}
                      {/* 195.7c — another account's event, managed together. */}
                      {isSharedWithMe(ev, userId) && (
                        <span className={styles.sharedBadge} data-testid="shared-badge"><Icon name="users" size={12} /> משותף איתכם</span>
                      )}
                    </span>
                    <div className={styles.eventCardTopRight}>
                      {h.needsAttention && (
                        <span className={styles.attentionDot} title="דורש טיפול" />
                      )}
                      {/* Decisions 13b–13c (owner 29–30.12): a paid event is
                          not deleted by the customer, only edited — the
                          delete is replaced by the reason, and the way to
                          cancel the purchase. The server refuses it too. */}
                      {deleteLocked(ev) && !isSharedWithMe(ev, userId) ? (
                        <button data-tour="dashboard.delete" data-testid="paid-lock"
                          className={`${styles.deleteBtn} ${styles.lockBtn}`}
                          title="למה אי אפשר למחוק?"
                          aria-label={`אי אפשר למחוק את ${ev.name || "האירוע"} — נרכשה לו חבילה. למה?`}
                          onClick={() => confirm(PAID_LOCK_TITLE + "\n" + PAID_LOCK_BODY, {
                            confirmLabel: "הבנתי",
                            cancelLabel: null,
                            children: (
                              <p data-testid="paid-lock-cancel">
                                רוצים לבטל את העסקה? כתבו לנו ל־<a href={supportMailto("ביטול עסקה", `שלום,\nאני רוצה לבטל את העסקה של האירוע "${ev.name || "ללא שם"}".\n`)}><bdi dir="ltr">{supportEmail()}</bdi></a>,
                                {" "}ונטפל בזה לפי <Link to="/refunds">מדיניות הביטול</Link>.
                              </p>
                            ),
                          })}
                        ><Icon name="lock" size={14} /></button>
                      ) : (
                      <button data-tour="dashboard.delete"
                        className={styles.deleteBtn}
                        title={isSharedWithMe(ev, userId) ? "צאו מניהול האירוע" : "מחקו אירוע"}
                        aria-label={isSharedWithMe(ev, userId) ? `צאו מניהול האירוע: ${ev.name || "ללא שם"}` : `מחקו אירוע: ${ev.name || "ללא שם"}`}
                        onClick={async () => {
                          // 195.7c — a shared event is its owner's: this account
                          // can only leave it. Nothing in it is deleted.
                          if (isSharedWithMe(ev, userId)) {
                            if (!await confirm(
                              "לצאת מניהול \"" + (ev.name || "אירוע ללא שם") + "\"?\n\nהאירוע יישאר אצל מי שיצר אותו, עם כל מה שבו, ולא יופיע יותר בחשבון שלכם. כדי לחזור צריך הזמנה חדשה.",
                              { danger: true, confirmLabel: "צאו מניהול האירוע" })) return;
                            onDeleteEvent(ev.id);
                            return;
                          }
                          const details = [];
                          if (ev.tables.length > 0) details.push(ev.tables.length + " שולחנות");
                          if (ev.guests.length > 0) details.push(ev.guests.length + " רשומות");
                          const dataNote = details.length > 0
                            ? "\n\nיימחקו: " + details.join(" ו-") + " וכל ההושבה."
                            : "";
                          // 195.7a — an event in the cloud goes to the bin for
                          // 30 days; one that never reached the cloud is still
                          // gone at once. Only a FREE event gets here — a paid
                          // one shows the lock above (13b), so the package
                          // lines this dialog carried are gone (13).
                          const toBin = signedIn && !!ev.cloudId;
                          if (!await confirm(toBin
                            ? "למחוק את \"" + (ev.name || "אירוע ללא שם") + "\"?" + dataNote +
                              "\n\nהאירוע יעבור ל\"אירועים שנמחקו\" שבתחתית המסך. אפשר להחזיר אותו משם בתוך 30 יום; אחרי זה הוא יימחק לצמיתות."
                            : "למחוק לצמיתות את \"" + (ev.name || "אירוע ללא שם") + "\"?" +
                              dataNote + "\n\nפעולה זו אינה ניתנת לביטול.",
                            { danger: true, confirmLabel: toBin ? "מחקו" : "מחקו לצמיתות" }
                          )) return;
                          onDeleteEvent(ev.id);
                        }}
                      ><Icon name="close" size={14} /></button>
                      )}
                    </div>
                  </div>

                  {/* The name opens the event, and its ::after covers the whole
                      card, so a tap anywhere on it does (audit 192 SS-04: a tap
                      on the name did nothing — only "פתחו לניהול", at the foot
                      of a tall card, opened it). Delete, duplicate and open sit
                      above that layer and keep their own actions. */}
                  <h3 className={styles.eventName}>
                    <button type="button" className={styles.eventNameBtn} onClick={() => onOpenEvent(ev.id)}>
                      {ev.name || <span className={styles.eventNameEmpty}>ללא שם</span>}
                    </button>
                  </h3>

                  {(ev.date || ev.venue) && (
                    <div className={styles.eventMeta}>
                      {ev.date && <span><Icon name="calendar" size={13} /> {fmtDate(ev.date)}</span>}
                      {ev.date && ev.venue && <span className={styles.metaSep}>·</span>}
                      {ev.venue && <span><Icon name="pin" size={13} /> {ev.venue}</span>}
                    </div>
                  )}

                  {(ev.tables.length > 0 || cap > 0 || h.activeRecords > 0) && (
                    <div className={styles.eventChips}>
                      {ev.tables.length > 0 && <Chip icon={<Icon name="hexagon" size={13} />} label={ev.tables.length + " שולחנות"} />}
                      {cap > 0 && <Chip icon={<Icon name="chair" size={13} />} label={cap + " מקומות"} />}
                      {/* Rows that are coming — declined excluded — the count the
                          event's own map, the seating screen and the health line
                          above all use. It was ev.guests.length, so the same
                          event read 150 here and 138 one click later (audit
                          3.10, V10). The delete dialog keeps the full count: it
                          deletes every row. */}
                      {h.activeRecords > 0 && <Chip icon={<Icon name="users" size={13} />} label={h.activeRecords + " רשומות"} />}
                    </div>
                  )}

                  {/* The event as a picture. A row of numbers tells you the
                      totals; this tells you the SHAPE of the problem — which
                      tables are full, which are still empty, which overflowed —
                      in the half second before anyone reads a label. */}
                  {ev.tables.length > 0 && (
                    <div className={styles.tableStrip} aria-hidden="true">
                      {ev.tables.slice(0, 14).map(t => (
                        <TableGlyph
                          key={t.id}
                          shape={t.shape}
                          capacity={t.capacity}
                          taken={ev.guests.reduce(
                            (n, g) => n + (ev.seating?.[g.id] === t.id ? (g.count || 1) : 0), 0)}
                          size={26}
                        />
                      ))}
                      {ev.tables.length > 14 && (
                        <span className={styles.tableStripMore}>+{ev.tables.length - 14}</span>
                      )}
                    </div>
                  )}

                  {/* Progress bar with fraction label */}
                  {h.totalSeats > 0 && (
                    <div className={styles.progressSection}>
                      <div className={styles.progressLabel}>
                        <span>{h.totalSeats === 1
                          ? (h.seatedSeats ? "האורח היחיד שובץ" : "האורח היחיד עוד לא שובץ")
                          : `${h.seatedSeats} מתוך ${h.totalSeats} אורחים שובצו`}</span>
                        <span className={styles.progressPct}>{Math.round(h.pct * 100)}%</span>
                      </div>
                      <div className={styles.eventProgress}>
                        <div
                          className={styles.eventProgressFill}
                          style={{
                            width: (h.pct * 100) + "%",
                            background: h.pct === 1 && h.viols === 0
                              ? "var(--green)"
                              : h.pct === 1
                              ? "var(--warn)"
                              : "var(--accent)",
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Health indicator pills */}
                  <div className={styles.healthPills}>
                    {h.indicators.map(ind => (
                      <span
                        key={ind.key}
                        className={[
                          styles.healthPill,
                          ind.severity === "ok"   ? styles.healthPillOk   :
                          ind.severity === "warn" ? styles.healthPillWarn :
                          styles.healthPillMuted,
                        ].join(" ")}
                      >
                        {ind.label}
                      </span>
                    ))}
                  </div>

                  <div data-tour="dashboard.actions" className={styles.eventActions}>
                    {/* Each carries the event's name, as the guest rows do
                        ("מחקו: מאיה עמר"): three "שכפלו אירוע" in a row told a
                        screen reader nothing about which one (audit 192 G4-04).
                        The visible words come first, so voice control still
                        finds the button by what it says. */}
                    <button className={styles.eventOpenBtn} onClick={() => onOpenEvent(ev.id)}
                            aria-label={`פתחו לניהול: ${ev.name || "ללא שם"}`}>
                      פתחו לניהול <Icon name="arrowLeft" size={14} />
                    </button>
                    <button className={styles.duplicateBtn} onClick={() => onDuplicateEvent(ev.id)}
                            aria-label={`שכפלו אירוע: ${ev.name || "ללא שם"}`}>
                      שכפלו אירוע
                    </button>
                  </div>
                </div>

                </div>
              );
            })}
          </div>
      </section>

      {bin}
    </div>
  );
}

/* A link to an event this device does not hold (audit 192 SS-11). It used to
 * land here in silence, and "deleted", "someone else's" and "not synced yet"
 * all looked like nothing happened. Says which of them it can be, and — signed
 * out — offers the sign-in that brings an account's events to this device,
 * returning to the same link. */
function MissingEventNote({ signedIn, from, onClose }) {
  return (
    <div className={styles.missingNote} role="status">
      <p className={styles.missingText}>
        {signedIn
          ? "האירוע שבקישור לא נמצא בחשבון הזה. אולי הוא נמחק, או שהוא שייך לחשבון אחר."
          : "האירוע שבקישור לא נמצא בדפדפן הזה. אם הוא נוצר במכשיר אחר, היכנסו לאותו חשבון — והוא יופיע כאן."}
        {!signedIn && <>{" "}<Link to="/login" state={{ from }} className={styles.missingLink}>כניסה לחשבון</Link></>}
      </p>
      <button type="button" className={styles.missingClose} onClick={onClose} aria-label="סגרו את ההודעה">
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
