import { useCallback, useEffect, useState } from "react";
import Icon from "../ui/Icon.jsx";
import SectionLabel from "../ui/SectionLabel.jsx";
import Field from "../ui/Field.jsx";
import { useConfirm } from "../ui/useConfirm.jsx";
import {
  listManagers, inviteManager, removeManager, leaveEvent, inviteLink, cleanEmail, managersErrorNote, isSharedWithMe,
} from "../../utils/eventManagers.js";
import { versionWhen } from "../../utils/eventHistory.js";
import { COMPANY } from "../../data/company.js";
import base from "../../styles/screenBase.module.css";
import styles from "./EventManagersCard.module.css";

/* "מי מנהל את האירוע" (195.7c) — on פרטי האירוע.
 *
 * The owner adds ONE more manager by email (the partner, usually): the server
 * makes an invitation and hands back its link once — the owner sends it
 * (copy, WhatsApp). Whoever signs in with that confirmed address also finds
 * it waiting in the app. The owner can cancel it, or remove the manager
 * later; the second manager sees the same card and can leave.
 *
 * Shown to a signed-in host only, on an event already in the cloud. */

const dateOnly = (iso) => versionWhen(iso).split(" · ")[0];

export default function EventManagersCard({ activeEvent: ev, userId = null, showToast, onLeft }) {
  const { confirm, dialog } = useConfirm();
  const cloudId = ev?.cloudId || null;
  const shared = isSharedWithMe(ev, userId);
  const [info, setInfo] = useState(null);
  const [loadErr, setLoadErr] = useState(null);
  const [email, setEmail] = useState("");
  const [emailErr, setEmailErr] = useState(null);
  const [busy, setBusy] = useState(false);
  // { email, link } — the invitation just made: its link is shown this once.
  const [sent, setSent] = useState(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    if (!userId || !cloudId) return;
    try {
      setInfo(await listManagers(cloudId));
      setLoadErr(null);
    } catch (err) {
      setLoadErr(managersErrorNote(err));
    }
  }, [userId, cloudId]);
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => { if (live) load(); });
    return () => { live = false; };
  }, [load]);

  if (!userId) return null;

  const say = (text, variant) => { if (variant) showToast?.(text, variant); else showToast?.(text); };

  if (!cloudId) {
    return (
      <div className={base.card} data-testid="managers-card">
        <SectionLabel>מי מנהל את האירוע</SectionLabel>
        <p className={base.fieldHint}>אפשר להוסיף מנהל/ת נוסף/ת לאירוע אחרי שהוא נשמר בענן — זה קורה לבד תוך כמה שניות כשיש חיבור.</p>
      </div>
    );
  }

  const owner = info?.i_am_owner === true;
  const managers = Array.isArray(info?.managers) ? info.managers : [];
  const second = managers.find(m => m.role === "manager") || null;
  const invite = info?.invite || null;

  async function submit(e) {
    e.preventDefault();
    const clean = cleanEmail(email);
    if (!clean) { setEmailErr("כתבו כתובת מייל תקינה, למשל name@gmail.com"); return; }
    setEmailErr(null);
    setBusy(true);
    try {
      const r = await inviteManager(cloudId, clean);
      setSent({ email: r.email || clean, link: inviteLink(r.token) });
      setCopied(false);
      setEmail("");
      await load();
    } catch (err) {
      const note = String(err?.code) === "P0002" ? "האירוע עוד לא נשמר בענן. נסו שוב בעוד רגע." : managersErrorNote(err);
      setEmailErr(note);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(sent.link);
      setCopied(true);
      say("הקישור הועתק");
    } catch {
      say("לא הצלחנו להעתיק — סמנו את הקישור והעתיקו ידנית", "err");
    }
  }

  async function remove() {
    const who = second?.email || invite?.email || "";
    const ok = await confirm(second
      ? `להסיר את ${who} מניהול האירוע?\n\nהאירוע ייעלם מהחשבון שלו/ה מיד. כל מה שנעשה באירוע נשאר.`
      : `לבטל את ההזמנה ל-${who}?\n\nהקישור שנשלח יפסיק לעבוד.`,
    { danger: true, confirmLabel: second ? "הסירו" : "בטלו את ההזמנה" });
    if (!ok) return;
    setBusy(true);
    try {
      await removeManager(cloudId);
      setSent(null);
      say(second ? "הוסר/ה מניהול האירוע" : "ההזמנה בוטלה");
      await load();
    } catch (err) {
      say(managersErrorNote(err), "err");
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    const ok = await confirm(
      `לצאת מניהול "${ev.name || "האירוע"}"?\n\nהאירוע יישאר אצל מי שיצר אותו, ולא יופיע יותר בחשבון שלכם. כדי לחזור צריך הזמנה חדשה.`,
      { danger: true, confirmLabel: "צאו מניהול האירוע" });
    if (!ok) return;
    setBusy(true);
    try {
      await leaveEvent(cloudId);
      onLeft?.(ev.id);
    } catch (err) {
      say(managersErrorNote(err), "err");
      setBusy(false);
    }
  }

  const waText = sent ? encodeURIComponent(`הוזמנת לנהל איתי את האירוע "${ev.name || ""}" ב-${COMPANY.name}. להצטרפות: ${sent.link}`) : "";

  return (
    <div className={base.card} data-testid="managers-card">
      {dialog}
      <SectionLabel>מי מנהל את האירוע</SectionLabel>
      {loadErr && <p className={base.fieldHint} role="status">{loadErr}</p>}
      {!info && !loadErr && <p className={base.fieldHint}>טוענים…</p>}

      {info && (
        <ul className={styles.list} data-testid="managers-list">
          {managers.map(m => (
            <li key={m.role + m.email} className={styles.row}>
              <span className={styles.who}>
                <bdi className={styles.email} dir="ltr">{m.email}</bdi>
                <span className={styles.role}>
                  {m.role === "owner" ? "יצר/ה את האירוע" : "מנהל/ת נוסף/ת"}{m.is_me ? " · זה אתם" : ""}
                </span>
              </span>
              {owner && m.role === "manager" && (
                <button type="button" className={styles.remove} disabled={busy} onClick={remove}
                  aria-label={`הסירו את ${m.email} מניהול האירוע`}>הסירו</button>
              )}
            </li>
          ))}
          {owner && invite && !second && (
            <li className={styles.row} data-testid="managers-invite">
              <span className={styles.who}>
                <bdi className={styles.email} dir="ltr">{invite.email}</bdi>
                <span className={styles.role}>
                  {invite.expired ? "תוקף ההזמנה פג — שלחו הזמנה חדשה" : `הוזמן/ה · מחכה לאישור עד ${dateOnly(invite.expires_at)}`}
                </span>
              </span>
              <button type="button" className={styles.remove} disabled={busy} onClick={remove}
                aria-label={`בטלו את ההזמנה ל-${invite.email}`}>בטלו</button>
            </li>
          )}
        </ul>
      )}

      {owner && sent && (
        <div className={styles.sent} data-testid="managers-sent" role="status">
          <p className={styles.sentTitle}><Icon name="check" size={16} /> ההזמנה מוכנה — שלחו את הקישור ל-<bdi dir="ltr">{sent.email}</bdi></p>
          <input className={[base.input, styles.link].join(" ")} readOnly dir="ltr" value={sent.link}
            aria-label="קישור ההזמנה" onFocus={e => e.target.select()} data-testid="managers-link" />
          <div className={styles.sentActions}>
            <button type="button" className={base.btnPrimary} onClick={copy}>{copied ? "הועתק ✓" : "העתיקו את הקישור"}</button>
            <a className={base.btnSecondary} href={`https://wa.me/?text=${waText}`} target="_blank" rel="noopener noreferrer">שלחו בוואטסאפ</a>
          </div>
          <p className={base.fieldHint}>הקישור בתוקף 7 ימים ופועל פעם אחת. מי שייכנס עם הכתובת הזו יראה את ההזמנה גם במסך האירועים.</p>
        </div>
      )}

      {owner && !second && (
        <form className={styles.form} onSubmit={submit} noValidate>
          <Field label={invite ? "להזמין מישהו אחר במקום" : "הוסיפו מנהל/ת נוסף/ת לאירוע"}>
            <input className={[base.input, emailErr ? base.inputError : ""].filter(Boolean).join(" ")}
              type="email" inputMode="email" autoComplete="off" dir="ltr" placeholder="name@gmail.com"
              value={email} onChange={e => { setEmail(e.target.value); setEmailErr(null); }}
              aria-invalid={!!emailErr} aria-describedby="managers-hint" data-testid="managers-email" />
          </Field>
          {emailErr && <p className={base.fieldError} role="alert">{emailErr}</p>}
          <p id="managers-hint" className={base.fieldHint}>
            למשל בן/בת הזוג. הם נכנסים עם חשבון משלהם ומנהלים את האירוע יחד איתכם — אורחים, הושבה, אישורי הגעה. עד 2 מנהלים לאירוע.
          </p>
          <button type="submit" className={base.btnSecondary} disabled={busy} data-testid="managers-invite-btn">
            {busy ? "מכינים הזמנה…" : invite ? "שלחו הזמנה חדשה" : "הזמינו"}
          </button>
        </form>
      )}

      {owner && second && (
        <p className={base.fieldHint}>לאירוע יש שני מנהלים — זה המקסימום. כדי להחליף, הסירו קודם את המנהל/ת הנוסף/ת.</p>
      )}

      {info && !owner && shared && (
        <>
          <p className={base.fieldHint}>האירוע שייך למי שיצר אותו. אתם מנהלים אותו יחד: כל שינוי שלכם נשמר גם אצלו/ה.</p>
          <button type="button" className={styles.leave} disabled={busy} onClick={leave} data-testid="managers-leave">
            צאו מניהול האירוע
          </button>
        </>
      )}
    </div>
  );
}
