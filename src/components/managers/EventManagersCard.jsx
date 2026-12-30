import { useCallback, useEffect, useState } from "react";
import SectionLabel from "../ui/SectionLabel.jsx";
import Field from "../ui/Field.jsx";
import { useConfirm } from "../ui/useConfirm.jsx";
import {
  listManagers, inviteManager, removeManager, leaveEvent, cleanEmail, maskEmail, managersErrorNote, isSharedWithMe,
  INVITE_DAYS, inviteLeft,
} from "../../utils/eventManagers.js";
import base from "../../styles/screenBase.module.css";
import styles from "./EventManagersCard.module.css";

/* "מי מנהל את האירוע" (195.7c) — on פרטי האירוע.
 *
 * The owner adds ONE more manager by email (the partner, usually) — and that
 * is all (owner's decision 20, 30.12): no link to send, no invitation to
 * accept. Whoever signs in with that CONFIRMED address finds the event in
 * their list by itself. Until then the card says "ממתין שיתחבר: d***@…", with
 * a way to cancel; the owner can remove the manager later, and the second
 * manager sees the same card and can leave.
 *
 * The addition is good for 14 days (round 3, owner 30.12). Past them the
 * card says "פג תוקף" and offers "חדשו" — the same call as adding, which
 * starts the 14 days again. The server stops the claim by itself
 * (20261230100600_round3).
 *
 * Shown to a signed-in host only, on an event already in the cloud. */

export default function EventManagersCard({ activeEvent: ev, userId = null, showToast, onLeft }) {
  const { confirm, dialog } = useConfirm();
  const cloudId = ev?.cloudId || null;
  const shared = isSharedWithMe(ev, userId);
  const [info, setInfo] = useState(null);
  const [loadErr, setLoadErr] = useState(null);
  const [email, setEmail] = useState("");
  const [emailErr, setEmailErr] = useState(null);
  const [busy, setBusy] = useState(false);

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
      await inviteManager(cloudId, clean);
      setEmail("");
      say("נוסף. ברגע שייכנסו עם המייל הזה, האירוע יופיע אצלם לבד.");
      await load();
    } catch (err) {
      const note = String(err?.code) === "P0002" ? "האירוע עוד לא נשמר בענן. נסו שוב בעוד רגע." : managersErrorNote(err);
      setEmailErr(note);
    } finally {
      setBusy(false);
    }
  }

  // Round 3: an expired addition is renewed — invite_event_manager cancels it
  // and writes a new one, so the 14 days start again. Nothing is emailed
  // (decision 20): the address itself is the invitation.
  async function renew() {
    if (!invite?.email) return;
    setBusy(true);
    try {
      await inviteManager(cloudId, invite.email);
      say(`חודש ל-${INVITE_DAYS} יום. ברגע שייכנסו עם המייל הזה, האירוע יופיע אצלם לבד.`);
      await load();
    } catch (err) {
      say(managersErrorNote(err), "err");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    const who = second?.email || invite?.email || "";
    const ok = await confirm(second
      ? `להסיר את ${who} מניהול האירוע?\n\nהאירוע ייעלם מהחשבון שלו/ה מיד. כל מה שנעשה באירוע נשאר.`
      : `לבטל את ההוספה של ${who}?\n\nגם אם ייכנסו עם המייל הזה, האירוע לא יופיע אצלם.`,
    { danger: true, confirmLabel: second ? "הסירו" : "בטלו" });
    if (!ok) return;
    setBusy(true);
    try {
      await removeManager(cloudId);
      say(second ? "הוסר/ה מניהול האירוע" : "בוטל");
      await load();
    } catch (err) {
      say(managersErrorNote(err), "err");
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    const ok = await confirm(
      `לצאת מניהול "${ev.name || "האירוע"}"?\n\nהאירוע יישאר אצל מי שיצר אותו, ולא יופיע יותר בחשבון שלכם. כדי לחזור, מי שיצר אותו יוסיף אתכם שוב.`,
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
            <li className={styles.row} data-testid="managers-invite" data-expired={invite.expired ? "true" : undefined}>
              <span className={styles.who}>
                <span className={styles.email}>{invite.expired ? "פג תוקף: " : "ממתין שיתחבר: "}<bdi dir="ltr">{maskEmail(invite.email)}</bdi></span>
                {invite.expired ? (
                  <span className={styles.expired}>עברו {INVITE_DAYS} יום, ולא נכנסו עם המייל הזה. חדשו, והאירוע יופיע אצלם כשייכנסו — {INVITE_DAYS} יום מהיום.</span>
                ) : (
                  <span className={styles.role}>האירוע יופיע אצלו/ה ברגע שייכנס/תיכנס עם המייל הזה{inviteLeft(invite.expires_at) ? ` · ${inviteLeft(invite.expires_at)}` : ""}</span>
                )}
              </span>
              <span className={styles.actions}>
                {invite.expired && (
                  <button type="button" className={styles.renew} disabled={busy} onClick={renew} data-testid="managers-renew"
                    aria-label={`חדשו את ההוספה של ${maskEmail(invite.email)} ל-${INVITE_DAYS} יום`}>חדשו</button>
                )}
                <button type="button" className={styles.remove} disabled={busy} onClick={remove}
                  aria-label={`בטלו את ההוספה של ${maskEmail(invite.email)}`}>בטלו</button>
              </span>
            </li>
          )}
        </ul>
      )}

      {owner && !second && (
        <form className={styles.form} onSubmit={submit} noValidate>
          <Field label={invite ? "להוסיף מישהו אחר במקום" : "הוסיפו מנהל/ת נוסף/ת לאירוע"}>
            <input className={[base.input, emailErr ? base.inputError : ""].filter(Boolean).join(" ")}
              type="email" inputMode="email" autoComplete="off" dir="ltr" placeholder="name@gmail.com"
              value={email} onChange={e => { setEmail(e.target.value); setEmailErr(null); }}
              aria-invalid={!!emailErr} aria-describedby="managers-hint" data-testid="managers-email" />
          </Field>
          {emailErr && <p className={base.fieldError} role="alert">{emailErr}</p>}
          <p id="managers-hint" className={base.fieldHint}>
            למשל בן/בת הזוג. כשייכנסו עם המייל הזה (חשבון קיים או חדש) בתוך {INVITE_DAYS} יום, האירוע יופיע אצלם לבד — בלי קישור ובלי אישור — ותנהלו אותו יחד: אורחים, הושבה, אישורי הגעה. עד 2 מנהלים לאירוע.
          </p>
          <button type="submit" className={base.btnSecondary} disabled={busy} data-testid="managers-invite-btn">
            {busy ? "מוסיפים…" : invite ? "הוסיפו במקום" : "הוסיפו"}
          </button>
        </form>
      )}

      {owner && second && (
        <p className={base.fieldHint}>לאירוע יש שני מנהלים — זה המקסימום. כדי להחליף, הסירו קודם את המנהל/ת הנוסף/ת.</p>
      )}

      {info && !owner && shared && (
        <>
          <p className={base.fieldHint}>האירוע שייך למי שיצר אותו. אתם מנהלים אותו יחד: כל שינוי שלכם מופיע גם אצלו/ה תוך כמה שניות.</p>
          <button type="button" className={styles.leave} disabled={busy} onClick={leave} data-testid="managers-leave">
            צאו מניהול האירוע
          </button>
        </>
      )}
    </div>
  );
}
