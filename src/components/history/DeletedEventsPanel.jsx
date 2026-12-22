import { useCallback, useEffect, useState } from "react";
import Icon from "../ui/Icon.jsx";
import { useConfirm } from "../ui/useConfirm.jsx";
import {
  listDeletedEvents, restoreDeletedEvent, forgetDeletedEvent, historyErrorNote, daysLeft, versionWhen,
} from "../../utils/eventHistory.js";
import styles from "./DeletedEventsPanel.module.css";

/* "אירועים שנמחקו" (195.7a) — the recycle bin, under the event list.
 *
 * A deleted event stays on the server for 30 days (migration
 * 20261222100100_event_history). Shown only to a signed-in host, and only
 * when the bin holds something: the server is asked once on arrival and again
 * after the list changes (an event deleted here lands a moment later).
 * `onRestored(cloudId)` takes the event back into this device's list
 * (useEvents' adoptRestored) — it is in the cloud again either way. */
// events.guest_count is seats — people, not rows of the list.
function peopleLine(people, tables) {
  const p = people === 1 ? "אורח אחד" : `${people || 0} אורחים`;
  const t = tables === 1 ? "שולחן אחד" : `${tables || 0} שולחנות`;
  return `${p} · ${t}`;
}

export default function DeletedEventsPanel({ signedIn, refreshKey = 0, onRestored, showToast }) {
  const { confirm, dialog } = useConfirm();
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState(null);

  const load = useCallback(async () => {
    if (!signedIn) { setItems([]); return; }
    try { setItems(await listDeletedEvents()); } catch { setItems([]); }
  }, [signedIn]);
  // Now, and again a moment later: a delete made on this screen reaches the
  // server after the debounce of the call that sends it.
  useEffect(() => {
    let live = true;
    const run = () => { if (live) load(); };
    Promise.resolve().then(run);
    const t = setTimeout(run, 2500);
    return () => { live = false; clearTimeout(t); };
  }, [load, refreshKey]);

  if (!signedIn || items.length === 0) return null;

  const say = (text, variant) => {
    if (!showToast) { setNote(text); return; }
    if (variant) showToast(text, variant); else showToast(text);
  };

  async function restore(item) {
    setBusy(item.id);
    try {
      await restoreDeletedEvent(item.id);
      try { await onRestored?.(item.id); } catch { /* the next read of the cloud brings it */ }
      setItems(list => list.filter(i => i.id !== item.id));
      say(`"${item.name || "ללא שם"}" חזר לרשימת האירועים`);
    } catch (err) {
      say(historyErrorNote(err), "err");
    } finally {
      setBusy(null);
    }
  }

  async function forget(item) {
    const ok = await confirm(
      `למחוק לצמיתות את "${item.name || "אירוע ללא שם"}"?\n\nהאירוע, האורחים, התמונות והקבצים שלו יימחקו בלילה הקרוב, ואי אפשר יהיה להחזיר אותם.`,
      { danger: true, confirmLabel: "מחקו לצמיתות" },
    );
    if (!ok) return;
    setBusy(item.id);
    try {
      await forgetDeletedEvent(item.id);
      setItems(list => list.filter(i => i.id !== item.id));
    } catch (err) {
      say(historyErrorNote(err), "err");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className={styles.panel} aria-labelledby="bin-title" data-testid="deleted-events">
      {dialog}
      <button type="button" className={styles.toggle} aria-expanded={open} aria-controls="bin-list"
        onClick={() => setOpen(o => !o)}>
        <Icon name="trash" size={16} />
        <span id="bin-title" className={styles.title}>אירועים שנמחקו ({items.length})</span>
        <Icon name={open ? "chevronUp" : "chevronDown"} size={16} />
      </button>
      {open && (
        <div id="bin-list">
          <p className={styles.hint}>אירוע שנמחק נשמר כאן 30 יום, עם האורחים, ההושבה והקישורים — ואפשר להחזיר אותו. אחרי זה הוא נמחק לצמיתות.</p>
          <ul className={styles.list}>
            {items.map(item => {
              const left = daysLeft(item.purge_at);
              return (
                <li key={item.id} className={styles.row}>
                  <span className={styles.info}>
                    <span className={styles.name}>{item.name || "אירוע ללא שם"}</span>
                    <span className={styles.meta}>
                      נמחק <bdi dir="ltr">{versionWhen(item.deleted_at)}</bdi> · {peopleLine(item.guest_count, item.table_count)}
                    </span>
                    <span className={styles.left}>
                      {left === 0 ? "יימחק לצמיתות היום" : left === 1 ? "יימחק לצמיתות מחר" : `יימחק לצמיתות בעוד ${left} ימים`}
                    </span>
                  </span>
                  <span className={styles.actions}>
                    <button type="button" className={styles.restore} disabled={busy !== null} onClick={() => restore(item)}
                      aria-label={`החזירו את האירוע: ${item.name || "ללא שם"}`}>
                      {busy === item.id ? "מחזירים…" : "החזירו"}
                    </button>
                    <button type="button" className={styles.forget} disabled={busy !== null} onClick={() => forget(item)}
                      aria-label={`מחקו לצמיתות: ${item.name || "ללא שם"}`}>
                      מחקו לצמיתות
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
          {note && <p className={styles.note} role="status">{note}</p>}
        </div>
      )}
    </section>
  );
}
