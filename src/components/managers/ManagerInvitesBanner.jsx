import { useCallback, useEffect, useState } from "react";
import { myPendingInvites, acceptInvite, declineInvite, managersErrorNote } from "../../utils/eventManagers.js";
import styles from "./ManagerInvitesBanner.module.css";

/* 195.7c — invitations to manage an event, waiting for this account.
 *
 * An owner invited this account's (confirmed) email address. No link is
 * needed: signing in shows it here, on the events screen, until it is taken
 * or declined. Accepting brings the event into this account's list —
 * `onAccepted(cloudId)` reads its row in now (useEvents' adoptRestored). */
export default function ManagerInvitesBanner({ signedIn, onAccepted, showToast }) {
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState(null);

  const load = useCallback(async () => {
    if (!signedIn) { setItems([]); return; }
    try { setItems(await myPendingInvites()); } catch { setItems([]); }
  }, [signedIn]);
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => { if (live) load(); });
    return () => { live = false; };
  }, [load]);

  if (!signedIn || items.length === 0) return null;

  const say = (text, variant) => {
    if (showToast) { if (variant) showToast(text, variant); else showToast(text); } else setNote(text);
  };

  async function accept(item) {
    setBusy(item.id);
    try {
      const r = await acceptInvite({ inviteId: item.id });
      try { await onAccepted?.(r?.event_id); } catch { /* the next read of the cloud brings it */ }
      setItems(list => list.filter(i => i.id !== item.id));
      say(`הצטרפתם לניהול "${item.event_name || "האירוע"}"`);
    } catch (err) {
      say(managersErrorNote(err), "err");
      load();
    } finally {
      setBusy(null);
    }
  }

  async function decline(item) {
    setBusy(item.id);
    try {
      await declineInvite(item.id);
      setItems(list => list.filter(i => i.id !== item.id));
    } catch (err) {
      say(managersErrorNote(err), "err");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className={styles.banner} aria-label="הזמנות לניהול אירוע" data-testid="manager-invites">
      {items.map(item => (
        <div key={item.id} className={styles.item}>
          <p className={styles.text}>
            <strong>הוזמנתם לנהל את &quot;{item.event_name || "אירוע ללא שם"}&quot;</strong>
            <span className={styles.from}>מאת <bdi dir="ltr">{item.owner_email}</bdi> · תנהלו את האירוע יחד, כל אחד מהחשבון שלו.</span>
          </p>
          <span className={styles.actions}>
            <button type="button" className={styles.accept} disabled={busy !== null} onClick={() => accept(item)}>
              {busy === item.id ? "מצטרפים…" : "הצטרפו לניהול"}
            </button>
            <button type="button" className={styles.decline} disabled={busy !== null} onClick={() => decline(item)}>
              לא תודה
            </button>
          </span>
        </div>
      ))}
      {note && <p className={styles.note} role="status">{note}</p>}
    </section>
  );
}
