import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase.js";
import OtpInput from "./OtpInput.jsx";
import { listFactors, verifyCode, mfaErrorMessage, LOST_DEVICE } from "../lib/adminMfa.js";
import styles from "./MfaChallenge.module.css";


/**
 * "הקלידו את הקוד מאפליקציית האימות" (spec night2 §5.2). After the password
 * (the login screen) and wherever the guard meets an aal1 session on an
 * account with a verified factor. The caller draws the card around it.
 *
 *   onDone()      the session is aal2 — the guard re-runs its check
 *   onSignOut()   "יציאה" (this device only)
 *
 * "איבדתם את המכשיר?" repeats the two lines of the guide inline: the guard
 * blocks the panel, so a link into it would lead nowhere.
 */
export default function MfaChallenge({ onDone, onSignOut, client = supabase }) {
  const [factors, setFactors] = useState(null);
  const [factorId, setFactorId] = useState(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [lost, setLost] = useState(false);

  useEffect(() => {
    let live = true;
    listFactors(client).then(({ totp }) => {
      if (!live) return;
      setFactors(totp);
      setFactorId(totp[0]?.id ?? null);
    }).catch((e) => { if (live) { setFactors([]); setErr(mfaErrorMessage(e, { verb: "verify" })); } });
    return () => { live = false; };
  }, [client]);

  async function submit(v = code) {
    if (!factorId || v.length !== 6 || busy) return;
    setBusy(true); setErr(null);
    try {
      await verifyCode(client, factorId, v);
    } catch (e) {
      setBusy(false);
      setCode("");
      setErr(mfaErrorMessage(e, { verb: "verify" }));
      return;
    }
    setBusy(false);
    onDone?.();
  }

  return (
    <div className={styles.box} data-testid="mfa-challenge">
      <p className={styles.lead}>הקלידו את הקוד מאפליקציית האימות</p>
      {factors === null && <p className={styles.muted} role="status">רגע…</p>}
      {factors && factors.length > 1 && (
        <fieldset className={styles.choice}>
          <legend>מאיזה מכשיר</legend>
          {factors.map((f) => (
            <label key={f.id} className={styles.radio}>
              <input type="radio" name="mfa-factor" value={f.id} checked={factorId === f.id} onChange={() => { setFactorId(f.id); setErr(null); }} />
              {f.friendly_name || "מכשיר"}
            </label>
          ))}
        </fieldset>
      )}
      {factors && factors.length > 0 && (
        <form className={styles.form} onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <OtpInput id="mfa-code" value={code} onChange={(v) => { setCode(v); setErr(null); }} onComplete={submit} disabled={busy}
            invalid={!!err} describedBy={err ? "mfa-code-err" : undefined} />
          <button type="submit" className={styles.primary} disabled={busy || code.length !== 6}>{busy ? "בודקים…" : "כניסה"}</button>
        </form>
      )}
      {factors && factors.length === 0 && !err && <p className={styles.muted}>לא נמצא מכשיר אימות לחשבון הזה. התנתקו ונסו שוב.</p>}
      {err && <p id="mfa-code-err" className={styles.error} role="alert">{err}</p>}
      <div className={styles.actions}>
        <button type="button" className={styles.link} aria-expanded={lost} onClick={() => setLost((v) => !v)}>איבדתם את המכשיר?</button>
        <button type="button" className={styles.secondary} onClick={onSignOut}>יציאה</button>
      </div>
      {lost && (
        <div className={styles.lost}>
          {LOST_DEVICE.map((l) => <p key={l}>{l}</p>)}
        </div>
      )}
    </div>
  );
}
