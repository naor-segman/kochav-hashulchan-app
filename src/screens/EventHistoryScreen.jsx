import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../hooks/useAuth.js";
import { setPageTitle } from "../hooks/usePageMeta.js";
import PageHeader from "../components/ui/PageHeader.jsx";
import SectionLabel from "../components/ui/SectionLabel.jsx";
import Icon from "../components/ui/Icon.jsx";
import Banner from "../components/feedback/Banner.jsx";
import { useConfirm } from "../components/ui/useConfirm.jsx";
import {
  listEventVersions, restoreEventVersion, historyErrorNote, versionReason, versionWhen, countsLine,
} from "../utils/eventHistory.js";
import base from "../styles/screenBase.module.css";
import styles from "./EventHistoryScreen.module.css";

/* ── גרסאות קודמות (195.7a) ───────────────────────────────────────────────────
 *
 * The owner, 22.12: when something got deleted the customer should be able to
 * put it back alone, without calling. The server keeps a copy of the event
 * every few hours of work and before every big deletion, 30 days back; this
 * lists them and puts one back. The restore itself is the server's — it keeps
 * the current copy first, so a restore can be undone from this same list —
 * and `onRestored` takes the restored row in on this device (useEvents'
 * adoptRestored), so the next save here does not undo it.
 * ──────────────────────────────────────────────────────────────────────────── */

export default function EventHistoryScreen({ activeEvent: ev, showToast, onRestored }) {
  const { user } = useAuth();
  const { confirm, dialog } = useConfirm();
  const cloudId = ev?.cloudId || null;
  const [state, setState] = useState({ loading: true, list: [], error: null });
  const [busyId, setBusyId] = useState(null);

  useEffect(() => { setPageTitle("גרסאות קודמות", ev?.name || ""); }, [ev?.name]);

  const load = useCallback(async () => {
    if (!user || !cloudId) { setState({ loading: false, list: [], error: null }); return; }
    setState(s => ({ ...s, loading: true, error: null }));
    try {
      const list = await listEventVersions(cloudId);
      setState({ loading: false, list, error: null });
    } catch (err) {
      setState({ loading: false, list: [], error: historyErrorNote(err) });
    }
  }, [user, cloudId]);
  // After a microtask, so the first setState is not synchronous in the effect.
  useEffect(() => { Promise.resolve().then(load); }, [load]);

  async function restore(v) {
    const when = versionWhen(v.created_at);
    const ok = await confirm(
      `לשחזר את האירוע לגרסה מ-${when}?\n\n` +
      `האורחים, השולחנות, ההושבה והפרטים יחזרו למה שהיה אז (${countsLine(v.guest_rows, v.table_count)}). ` +
      "המצב של עכשיו נשמר, ואפשר לחזור אליו מהרשימה הזו.\n\n" +
      "הקישורים שנשלחו לאורחים לא משתנים.",
      { confirmLabel: "שחזור לגרסה הזו" },
    );
    if (!ok) return;
    setBusyId(v.id);
    try {
      await restoreEventVersion(v.id);
      try { await onRestored?.(cloudId); } catch { /* the next read of the cloud takes it in */ }
      showToast?.(`האירוע שוחזר לגרסה מ-${when}`);
      await load();
    } catch (err) {
      showToast?.(historyErrorNote(err), "err");
    } finally {
      setBusyId(null);
    }
  }

  const header = (
    <PageHeader title="גרסאות קודמות" mark="setup"
      sub="מחקתם משהו בטעות? אפשר להחזיר את האירוע למצב שהיה בו קודם." />
  );

  if (!user || !cloudId) {
    return (
      <div className={base.page}>
        {header}
        <div className={base.card}>
          <p className={styles.text}>
            {user
              ? "גרסאות קודמות נשמרות בענן. האירוע הזה עוד לא נשמר בענן — ברגע שיישמר, תתחיל להישמר כאן היסטוריה."
              : "גרסאות קודמות נשמרות בענן, רק לאירוע שבחשבון. פתחו חשבון — והאירוע יגובה, עם היסטוריה של 30 יום."}
          </p>
          {!user && <Link to="/signup" className={base.btnSecondary}>פתחו חשבון חינם</Link>}
        </div>
      </div>
    );
  }

  const nowLine = countsLine((ev.guests || []).length, (ev.tables || []).length);
  return (
    <div className={base.page}>
      {header}
      {dialog}

      <div className={base.card}>
        <SectionLabel>איך זה עובד</SectionLabel>
        <ul className={styles.howList}>
          <li>עותק של האירוע נשמר אוטומטית כל כמה שעות של עבודה, ולפני כל מחיקה גדולה.</li>
          <li>הגרסאות נשמרות 30 יום אחורה.</li>
          <li><strong>אורח שנמחק — אפשר להחזיר מגרסה קודמת.</strong> בחרו גרסה מלפני המחיקה.</li>
          <li>שחזור לא מוחק כלום: המצב של עכשיו נשמר קודם, ואפשר לחזור אליו.</li>
        </ul>
        <p className={styles.now}>עכשיו באירוע: {nowLine}</p>
      </div>

      <div className={base.card}>
        <SectionLabel>הגרסאות</SectionLabel>
        {state.loading && <p className={styles.text} role="status">טוענים את הגרסאות…</p>}
        {!state.loading && state.error && (
          <>
            <Banner variant="err">{state.error}</Banner>
            <button type="button" className={base.btnSecondary} onClick={load}>נסו שוב</button>
          </>
        )}
        {!state.loading && !state.error && state.list.length === 0 && (
          <p className={styles.text}>
            עוד אין גרסאות קודמות. הראשונה תישמר אחרי השינוי הבא באירוע.
          </p>
        )}
        {!state.loading && !state.error && state.list.length > 0 && (
          <ul className={styles.list} data-testid="version-list">
            {state.list.map(v => (
              <li key={v.id} className={styles.row}>
                <span className={styles.info}>
                  <span className={styles.when}><Icon name="clock" size={14} /> <bdi dir="ltr">{versionWhen(v.created_at)}</bdi></span>
                  <span className={styles.meta}>{versionReason(v)} · {countsLine(v.guest_rows, v.table_count)}</span>
                </span>
                <button type="button" className={[base.btnSecondary, styles.restoreBtn].join(" ")}
                  onClick={() => restore(v)} disabled={busyId !== null}>
                  {busyId === v.id ? "משחזרים…" : "שחזור לגרסה הזו"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
