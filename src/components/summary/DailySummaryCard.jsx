import { useEffect, useMemo, useState } from "react";
import Icon from "../ui/Icon.jsx";
import styles from "./DailySummaryCard.module.css";
import { fetchRSVPResponses } from "../../utils/publicTokens.js";
import { useGuestLinkViews } from "../../hooks/useGuestLinkViews.js";
import {
  computeDailySummary, hasSomething, jerusalemDay, summaryLines,
} from "../../../supabase/functions/_shared/dailySummary.js";

/* ── "מה קרה מאז אתמול" — the day's summary on the event's front page (166) ──
 * 💬 Owner 13.12: "…לטלפון של המשתמש או לאפליקציה, אני רוצה שהוא יקבל
 * סיכום יומי של מה שנעשה וכמה אישורי הגעה או כל מידע חשוב".
 *
 * The same computation as the evening notification
 * (supabase/functions/_shared/dailySummary.js), so the card and the phone
 * never disagree. From data the app already has: the answers and link views
 * of a cloud event, the tasks, vendors and seating of any event.
 *
 * Closed for the day with ✕ — until Israel's date changes, on this device
 * (a convenience, kept in localStorage; nothing is lost if it is not kept).
 * Nothing new and nothing due → no card at all.
 * ─────────────────────────────────────────────────────────────────────────── */

const SEEN_KEY = "unica_daily_summary_closed_v1";

function readClosed() {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

function writeClosed(eventId, day) {
  try {
    // Only today's entries are kept: the map never grows with old events.
    const all = readClosed();
    const next = Object.fromEntries(Object.entries(all).filter(([, d]) => d === day));
    next[eventId] = day;
    localStorage.setItem(SEEN_KEY, JSON.stringify(next));
  } catch { /* private mode: closed for this visit only */ }
}

export default function DailySummaryCard({ ev, signedIn, onOpen, now }) {
  const cloudId = signedIn ? ev.cloudId || null : null;
  const [loaded, setLoaded] = useState({ id: null, responses: [] });
  const [views] = useGuestLinkViews(cloudId);
  const today = jerusalemDay(now || new Date());
  const [closedDay, setClosedDay] = useState(() => readClosed()[ev.id] || null);

  useEffect(() => {
    if (!cloudId) return undefined;
    let cancelled = false;
    fetchRSVPResponses(cloudId)
      .then((rows) => { if (!cancelled) setLoaded({ id: cloudId, responses: rows }); })
      .catch(() => { if (!cancelled) setLoaded({ id: cloudId, responses: [] }); });
    return () => { cancelled = true; };
  }, [cloudId]);

  // A cloud event waits for its answers, so the card does not appear and then
  // jump when they arrive.
  const ready = !cloudId || loaded.id === cloudId;
  const summary = useMemo(() => (ready
    ? computeDailySummary({ event: ev, responses: cloudId ? loaded.responses : [], views, now: now || new Date() })
    : null), [ready, ev, cloudId, loaded, views, now]);

  if (!summary || !hasSomething(summary) || closedDay === today) return null;

  const { news, ahead } = summaryLines(summary);
  const close = () => { writeClosed(ev.id, today); setClosedDay(today); };
  const toRsvps = summary.rsvp.total > 0 || (summary.newViews ?? 0) > 0;
  const toTasks = summary.dueSoon.length > 0 || summary.overdue > 0 || summary.tasksDone > 0;

  return (
    <section className={styles.card} aria-labelledby="daily-summary-title" data-testid="daily-summary">
      <header className={styles.head}>
        <h2 id="daily-summary-title" className={styles.title}>מה קרה מאז אתמול</h2>
        <button type="button" className={styles.close} onClick={close} aria-label="סגרו את הסיכום עד מחר">
          <Icon name="close" size={18} />
        </button>
      </header>

      {news.length > 0 ? (
        <ul className={styles.news}>
          {news.map((l) => (
            <li key={l.key} className={styles.newsItem} data-key={l.key}>
              <span className={[styles.value, l.tone === "ok" && styles.valueOk].filter(Boolean).join(" ")}>{l.value}</span>
              <span className={styles.label}>{l.label}</span>
              {l.note && <span className={styles.note}>{l.note}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.quiet}>אין תשובות חדשות מאז אתמול.</p>
      )}

      {ahead.length > 0 && (
        <>
          <h3 className={styles.subTitle}>מה חשוב עכשיו</h3>
          <ul className={styles.ahead}>
            {ahead.map((l) => (
              <li key={l.key} className={[styles.aheadItem, l.tone === "warn" && styles.aheadWarn].filter(Boolean).join(" ")} data-key={l.key}>
                <span className={styles.aheadLabel}>{l.label}</span>
                {l.value != null && <span className={styles.aheadValue}>{l.value}</span>}
                {l.note && <span className={styles.note}>{l.note}</span>}
              </li>
            ))}
          </ul>
        </>
      )}

      {(toRsvps || toTasks) && onOpen && (
        <div className={styles.actions}>
          {toRsvps && <button type="button" className={styles.action} onClick={() => onOpen("rsvps")}>לאישורי ההגעה <Icon name="arrowLeft" size={14} /></button>}
          {toTasks && <button type="button" className={styles.action} onClick={() => onOpen("tasks")}>למשימות <Icon name="arrowLeft" size={14} /></button>}
        </div>
      )}
    </section>
  );
}
