import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../lib/supabase.js";
import { useConfirm } from "../../components/ui/useConfirm.jsx";
import InlineConfirm from "./InlineConfirm.jsx";
import OtpInput from "./OtpInput.jsx";
import { useAdminSession } from "../lib/adminSession.js";
import { listFactors, assurance, startEnrol, verifyCode, dropFactor, removeFactor, mfaErrorMessage, SECOND_DEVICE, MFA_MESSAGES } from "../lib/adminMfa.js";
import { formatDate } from "../lib/adminFormat.js";
import s from "../screens/adminScreen.module.css";
import c from "./ControlRows.module.css";
import styles from "./MfaSetup.module.css";

const MFA_NETWORK = MFA_MESSAGES.network;
const INTRO = "הגנה נוספת לפאנל: אחרי הסיסמה מקלידים קוד מתחלף מאפליקציה בטלפון (Google Authenticator, Microsoft Authenticator או 1Password).";

/**
 * Settings → "כניסה בשני שלבים" (spec night2 §5.1). TOTP only.
 *
 *   none verified   the intro and "הפעלה"
 *   enrolling       QR + the secret to type by hand + the 6-digit code
 *   verified        the devices, "הוספת מכשיר נוסף", and — only at aal2 —
 *                   "הסרה": tier 1 with two or more devices, a typed "הסרה"
 *                   for the last one
 *
 * After a verify or a removal the guard re-reads admin_whoami (session.refresh)
 * so the dashboard's MFA row and the guard agree with the server.
 */
export default function MfaSetup({ client = supabase }) {
  const session = useAdminSession();
  const { confirm, dialog } = useConfirm();
  const [state, setState] = useState({ phase: "loading" });   // loading | ready | error
  const [enrol, setEnrol] = useState(null);                    // { factorId, qr, secret }
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [justDone, setJustDone] = useState(false);
  const [removing, setRemoving] = useState(null);              // factor id in tier-1 confirm
  const [copied, setCopied] = useState(false);

  const read = useCallback(() => Promise.all([listFactors(client), assurance(client).catch(() => ({ currentLevel: null }))])
    .then(([{ totp }, a]) => ({ phase: "ready", devices: totp, aal: a.currentLevel }))
    .catch((e) => ({ phase: "error", message: mfaErrorMessage(e) === MFA_NETWORK ? MFA_NETWORK : "לא הצלחנו לבדוק את מצב הכניסה בשני שלבים." })), [client]);
  const load = useCallback(async () => setState(await read()), [read]);
  const hasMfa = !!client?.auth?.mfa;
  useEffect(() => {
    let live = true;
    if (!hasMfa) return undefined;
    read().then((st) => { if (live) setState(st); });
    return () => { live = false; };
  }, [read, hasMfa]);

  async function begin() {
    setErr(null); setJustDone(false); setBusy(true); setCode(""); setCopied(false);
    try {
      setEnrol(await startEnrol(client));
    } catch (e) {
      setErr(mfaErrorMessage(e));
    }
    setBusy(false);
  }

  async function submit(v = code) {
    if (!enrol || v.length !== 6 || busy) return;
    setBusy(true); setErr(null);
    try {
      await verifyCode(client, enrol.factorId, v);
    } catch (e) {
      setBusy(false);
      setErr(mfaErrorMessage(e, { verb: "verify" }));
      setCode("");
      return;
    }
    setBusy(false);
    setEnrol(null);
    setJustDone(true);
    await session.refresh?.();
    await load();
  }

  async function cancelEnrol() {
    const id = enrol?.factorId;
    setEnrol(null); setErr(null); setCode("");
    if (id) await dropFactor(client, id);
  }

  async function remove(f, last) {
    setErr(null);
    if (last) {
      const ok = await confirm(`להסיר את „${f.friendly_name || "המכשיר"}”?\nבלי מכשיר — הכניסה תהיה בסיסמה בלבד.`,
        { danger: true, confirmLabel: "הסרת המכשיר", requireText: "הסרה" });
      if (!ok) return;
    }
    setBusy(true);
    try {
      await removeFactor(client, f.id);
    } catch (e) {
      setBusy(false);
      throw e;
    }
    setBusy(false);
    setRemoving(null);
    setJustDone(false);
    await session.refresh?.();
    await load();
  }

  async function copySecret() {
    try { await navigator.clipboard.writeText(enrol.secret); setCopied(true); } catch { setCopied(false); }
  }

  if (!hasMfa) return <p className={s.muted}>לא זמין במערכת הזאת.</p>;
  if (state.phase === "loading") return <p className={s.muted} role="status">בודקים…</p>;
  if (state.phase === "error") {
    return (
      <div className={c.form}>
        <p className={c.bad} role="alert">{state.message}</p>
        <button type="button" className={s.btn} onClick={load}>נסו שוב</button>
      </div>
    );
  }

  const devices = state.devices;
  const aal2 = state.aal === "aal2";

  if (enrol) {
    return (
      <div className={styles.enrol} data-testid="mfa-enrol">
        <ol className={styles.steps}>
          <li>פותחים באפליקציית האימות „הוספת חשבון” וסורקים את הקוד.</li>
          <li>מקלידים כאן את 6 הספרות שהאפליקציה מראה.</li>
        </ol>
        {enrol.qr && <img className={styles.qr} src={enrol.qr} alt="קוד QR לסריקה באפליקציה" width={180} height={180} />}
        <div className={styles.secretBox}>
          <span className={c.why}>אי אפשר לסרוק? מקלידים את הקוד הזה באפליקציה:</span>
          <code className={styles.secret} dir="ltr" data-testid="mfa-secret">{enrol.secret}</code>
          <div className={c.row}>
            <button type="button" className={s.btn} onClick={copySecret}>העתקת הקוד</button>
            {copied && <span className={c.ok} role="status">הועתק</span>}
          </div>
        </div>
        <OtpInput id="mfa-enrol-code" value={code} onChange={(v) => { setCode(v); setErr(null); }} onComplete={submit} disabled={busy}
          invalid={!!err} describedBy={err ? "mfa-enrol-err" : undefined} />
        {err && <p id="mfa-enrol-err" className={c.bad} role="alert">{err}</p>}
        <div className={c.row}>
          <button type="button" className={s.btn} onClick={() => submit()} disabled={busy || code.length !== 6}>{busy ? "בודקים…" : "אישור"}</button>
          <button type="button" className={c.textBtn} onClick={cancelEnrol} disabled={busy}>ביטול</button>
        </div>
      </div>
    );
  }

  if (devices.length === 0) {
    return (
      <div className={c.form} data-testid="mfa-off">
        <p className={c.why}>{INTRO}</p>
        {err && <p className={c.bad} role="alert">{err}</p>}
        <div className={c.row}><button type="button" className={s.btn} onClick={begin} disabled={busy}>{busy ? "מכינים…" : "הפעלה"}</button></div>
      </div>
    );
  }

  return (
    <div className={c.form} data-testid="mfa-on">
      <p className={styles.on} role="status">מופעל ✓ — הכניסה לפאנל דורשת קוד מהאפליקציה.</p>
      {(justDone || devices.length === 1) && <p className={styles.push}>{SECOND_DEVICE}</p>}
      <ul className={styles.devices}>
        {devices.map((f) => (
          <li key={f.id} className={styles.device}>
            <span className={s.stack}>
              <span className={s.rowMain}>{f.friendly_name || "מכשיר"}</span>
              <span className={s.muted}>נוסף <bdi dir="ltr">{formatDate(f.created_at)}</bdi></span>
            </span>
            {aal2 && removing !== f.id && (
              <button type="button" className={c.textBtn} disabled={busy}
                onClick={() => (devices.length === 1 ? remove(f, true).catch((e) => setErr(mfaErrorMessage(e))) : setRemoving(f.id))}>הסרה</button>
            )}
            {removing === f.id && (
              <InlineConfirm title={`להסיר את „${f.friendly_name || "המכשיר"}”?`} confirmLabel="הסרה"
                errorMessage={(e) => mfaErrorMessage(e)}
                onCancel={() => setRemoving(null)} onConfirm={() => remove(f, false)} onDone={() => {}} />
            )}
          </li>
        ))}
      </ul>
      {!aal2 && <p className={c.why}>כדי להסיר מכשיר צריך להיכנס עם קוד — התנתקו והיכנסו שוב.</p>}
      {err && <p className={c.bad} role="alert">{err}</p>}
      <div className={c.row}><button type="button" className={s.btn} onClick={begin} disabled={busy}>{busy ? "מכינים…" : "הוספת מכשיר נוסף"}</button></div>
      {dialog}
    </div>
  );
}
