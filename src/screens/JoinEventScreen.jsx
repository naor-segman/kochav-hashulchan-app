import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../hooks/useAuth.js";
import { setPageTitle } from "../hooks/usePageMeta.js";
import PageHeader from "../components/ui/PageHeader.jsx";
import Loading from "../components/feedback/Loading.jsx";
import { COMPANY } from "../data/company.js";
import { peekInvite, acceptInvite, cleanToken, managersErrorNote } from "../utils/eventManagers.js";
import base from "../styles/screenBase.module.css";
import styles from "./JoinEventScreen.module.css";

/* /join/:code (195.7c) — an invitation to manage an event with its owner.
 *
 * The link is the owner's to send; the server holds only its hash. Signed
 * out: sign in (or open an account with the invited address) and come back
 * here. Signed in: what the event is, who invited, and "הצטרפו לניהול" —
 * which works only for the account whose CONFIRMED address was invited.
 * Since 30.12 (decision 20) no new links are made — the address alone brings
 * the event in (claim_my_manager_invites); this page stays for links sent
 * before, and a signed-in invitee usually lands on "אתם כבר מנהלים".
 * After accepting, the event's row is read in (`onAccepted`, useEvents'
 * adoptRestored) and the event opens once it is in the list. */

export default function JoinEventScreen({ events = [], onAccepted }) {
  // :code, not :token — a host page, not a guest one (guestRoutes.js).
  const { code: raw } = useParams();
  const token = cleanToken(raw);
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [peek, setPeek] = useState({ loading: true, data: null, error: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [joined, setJoined] = useState(null);   // { localId, name }

  useEffect(() => { setPageTitle("הזמנה לניהול אירוע"); }, []);

  useEffect(() => {
    if (authLoading || !user) return;
    let live = true;
    (async () => {
      if (!token) { if (live) setPeek({ loading: false, data: null, error: managersErrorNote({ message: "invite_not_found" }) }); return; }
      try {
        const data = await peekInvite(token);
        if (live) setPeek({ loading: false, data, error: null });
      } catch (err) {
        if (live) setPeek({ loading: false, data: null, error: managersErrorNote(err) });
      }
    })();
    return () => { live = false; };
  }, [authLoading, user, token]);

  // Open the event once its row is in this account's list.
  const arrived = joined && events.some(e => e.id === joined.localId);
  useEffect(() => {
    if (arrived) navigate(`/events/${joined.localId}`, { replace: true });
  }, [arrived, joined, navigate]);

  async function join() {
    setBusy(true);
    setError(null);
    try {
      const r = await acceptInvite({ token });
      try { await onAccepted?.(r?.event_id); } catch { /* the next read of the cloud brings it */ }
      setJoined({ localId: r?.local_id || r?.event_id, name: r?.name || "" });
    } catch (err) {
      setError(managersErrorNote(err));
      setBusy(false);
    }
  }

  const here = `/join/${raw || ""}`;
  let body;
  if (authLoading) {
    body = <Loading label="רגע…" />;
  } else if (!user) {
    body = (
      <div className={base.card} data-testid="join-signed-out">
        <p className={styles.lead}>הוזמנתם לנהל אירוע יחד ב-{COMPANY.name}.</p>
        <p className={styles.text}>
          כדי להצטרף, היכנסו לחשבון שלכם — או פתחו חשבון חדש עם כתובת המייל שאליה נשלחה ההזמנה.
          אחרי שתאשרו את המייל, האירוע יופיע אצלכם במסך האירועים לבד.
        </p>
        <div className={styles.actions}>
          <Link className={base.btnPrimary} to="/login" state={{ from: here }}>כניסה לחשבון</Link>
          <Link className={base.btnSecondary} to="/signup" state={{ from: here }}>פתיחת חשבון</Link>
        </div>
      </div>
    );
  } else if (peek.loading) {
    body = <Loading label="בודקים את ההזמנה…" />;
  } else if (peek.error || !peek.data) {
    body = (
      <div className={base.card} data-testid="join-error">
        <p className={styles.text} role="alert">{peek.error}</p>
        <Link className={base.btnSecondary} to="/app">לאירועים שלי</Link>
      </div>
    );
  } else {
    const d = peek.data;
    const name = d.event_name || "אירוע ללא שם";
    let state;
    if (joined) {
      state = <p className={styles.text} role="status">הצטרפתם לניהול האירוע. פותחים אותו…</p>;
    } else if (d.already_manager) {
      state = <p className={styles.text}>אתם כבר מנהלים את האירוע הזה.</p>;
    } else if (d.state === "expired") {
      state = <p className={styles.text} role="alert">תוקף ההזמנה פג. בקשו ממי שהזמין אתכם לשלוח הזמנה חדשה.</p>;
    } else if (d.state !== "open") {
      state = <p className={styles.text} role="alert">ההזמנה הזו כבר שומשה או בוטלה. בקשו הזמנה חדשה.</p>;
    } else if (!d.email_confirmed) {
      state = <p className={styles.text} role="alert">צריך קודם לאשר את כתובת המייל של החשבון — חפשו את מייל האישור שקיבלתם, ואז חזרו לקישור הזה.</p>;
    } else if (!d.email_matches) {
      state = (
        <p className={styles.text} role="alert">
          ההזמנה נשלחה לכתובת <bdi dir="ltr">{d.email_hint}</bdi>, ואתם מחוברים עם חשבון אחר.
          היכנסו עם החשבון של הכתובת שהוזמנה — או בקשו הזמנה לכתובת שלכם.
        </p>
      );
    } else {
      state = (
        <>
          <p className={styles.text}>
            תוכלו לנהל את האירוע יחד — אורחים, הושבה, אישורי הגעה וכל השאר — כל אחד מהחשבון שלו.
            האירוע נשאר של מי שיצר אותו, ואפשר לצאת מהניהול בכל רגע.
          </p>
          {error && <p className={base.fieldError} role="alert">{error}</p>}
          <div className={styles.actions}>
            <button type="button" className={base.btnPrimary} disabled={busy} onClick={join} data-testid="join-accept">
              {busy ? "מצטרפים…" : "הצטרפו לניהול"}
            </button>
            <Link className={base.btnSecondary} to="/app">לא עכשיו</Link>
          </div>
        </>
      );
    }
    body = (
      <div className={base.card} data-testid="join-card">
        <p className={styles.lead}>&quot;{name}&quot;{d.event_type ? ` · ${d.event_type}` : ""}</p>
        <p className={styles.meta}>הזמנה מ-<bdi dir="ltr">{d.owner_email}</bdi></p>
        {state}
        {(d.already_manager || joined) && !arrived && (
          <Link className={base.btnSecondary} to="/app">לאירועים שלי</Link>
        )}
      </div>
    );
  }

  return (
    <div className={base.page}>
      <PageHeader title="הזמנה לניהול אירוע" />
      {body}
    </div>
  );
}
