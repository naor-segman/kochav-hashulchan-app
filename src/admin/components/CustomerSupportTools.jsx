import { useState } from "react";
import InlineConfirm from "./InlineConfirm.jsx";
import { ControlRow, DisabledRow } from "./ControlRows.jsx";
import { invokeAdminAction } from "../lib/adminFunctions.js";
import { useAdminSession } from "../lib/adminSession.js";
import { userActionError } from "../lib/userActionCopy.js";
import s from "../screens/adminScreen.module.css";
import c from "./ControlRows.module.css";

/* The customer screen's two account tools (WORKPLAN 195.7b). Both go through
   the admin-user-action function: the email lives in Supabase Auth, which
   only the service role can change. */

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** For a customer whose confirmation mail never arrived — no typing: one confirm. */
export function ConfirmEmailRow({ user, onChanged }) {
  const me = useAdminSession();
  const [step, setStep] = useState("closed");
  const [done, setDone] = useState("");
  if (user.email_confirmed_at && !done) return null;
  return (
    <ControlRow title="אישור המייל ידנית" open={step !== "closed"} testId="row-confirm-email">
      <p className={c.why}>ללקוח שלא קיבל את מייל האישור. אחרי האישור הוא נכנס עם הסיסמה שלו, בלי ללחוץ על קישור.</p>
      {done && step === "closed" && <p className={c.ok} role="status">{done}</p>}
      {step === "closed" && !done && (
        <button type="button" className={s.btn} onClick={() => setStep("confirm")}>אישור המייל</button>
      )}
      {step === "confirm" && (
        <InlineConfirm title={<>לאשר את המייל <bdi dir="ltr">{user.email}</bdi>?</>}
          before="לא מאושר" after="מאושר" confirmLabel="אישור" note noteLabel="למה (לא חובה, נשמר ביומן)"
          errorMessage={userActionError}
          onCancel={() => setStep("closed")}
          onConfirm={async (note) => {
            try {
              return await invokeAdminAction("confirm_email", { user_id: user.id, confirm_email: user.email, note });
            } catch (e) {
              if (e?.kind === "mfa") me.refresh?.();
              throw e;
            }
          }}
          onDone={() => { setStep("closed"); setDone("המייל אושר. הלקוח יכול להיכנס."); onChanged(); }} />
      )}
    </ControlRow>
  );
}

/**
 * Change the customer's address — ADMIN ONLY (owner 22.12: "רק אני"). The
 * owner types the CURRENT address too: the same strength as delete, because
 * the account's login moves with it.
 */
export function ChangeEmailRow({ user, onChanged }) {
  const me = useAdminSession();
  const refusal = me.userId && user.id === me.userId ? "את המייל של החשבון שלכם לא משנים מכאן."
    : user.role === "admin" ? "לא משנים מייל של מנהל — קודם מורידים אותו מניהול." : null;
  const [step, setStep] = useState("closed");
  const [next, setNext] = useState("");
  const [current, setCurrent] = useState("");
  const [done, setDone] = useState("");
  if (refusal) return <DisabledRow label="לא זמין" title="שינוי המייל של הלקוח" why={refusal} />;
  const to = next.trim().toLowerCase();
  const ready = EMAIL_RE.test(to) && to !== String(user.email).toLowerCase()
    && current.trim().toLowerCase() === String(user.email).toLowerCase();
  return (
    <ControlRow title="שינוי המייל של הלקוח" open={step !== "closed"} testId="row-change-email">
      <p className={c.why}>רק מכאן — ללקוח אין אפשרות לשנות מייל בעצמו. הכתובת החדשה היא גם שם המשתמש שלו, והיא מאושרת מיד. דברו איתו קודם.</p>
      {done && step === "closed" && <p className={c.ok} role="status">{done}</p>}
      {step === "closed" && (
        <button type="button" className={s.btn} onClick={() => { setDone(""); setStep("form"); }}>שינוי המייל…</button>
      )}
      {step === "form" && (
        <div className={c.form}>
          <label className={c.field}>
            <span>המייל החדש</span>
            <input className={c.input} type="email" dir="ltr" autoComplete="off" value={next} onChange={(e) => setNext(e.target.value)} />
          </label>
          <label className={c.field}>
            <span>לאישור — הקלידו את המייל הנוכחי: <bdi dir="ltr">{user.email}</bdi></span>
            <input className={c.input} type="email" dir="ltr" autoComplete="off" value={current} onChange={(e) => setCurrent(e.target.value)} />
          </label>
          <div className={c.row}>
            <button type="button" className={s.btn} disabled={!ready} onClick={() => setStep("confirm")}>המשך</button>
            <button type="button" className={c.textBtn} onClick={() => { setStep("closed"); setNext(""); setCurrent(""); }}>ביטול</button>
          </div>
        </div>
      )}
      {step === "confirm" && (
        <InlineConfirm title="לשנות את המייל של הלקוח?"
          before={<bdi dir="ltr">{user.email}</bdi>} after={<bdi dir="ltr">{to}</bdi>}
          confirmLabel="שינוי" note noteLabel="למה (לא חובה, נשמר ביומן)"
          errorMessage={userActionError}
          onCancel={() => setStep("form")}
          onConfirm={async (note) => {
            try {
              return await invokeAdminAction("change_email", { user_id: user.id, confirm_email: current.trim(), new_email: to, note });
            } catch (e) {
              if (e?.kind === "mfa") me.refresh?.();
              throw e;
            }
          }}
          onDone={() => {
            setStep("closed"); setNext(""); setCurrent("");
            setDone(`המייל שונה ל־${to}. מעכשיו הלקוח נכנס עם הכתובת הזאת.`);
            onChanged();
          }} />
      )}
    </ControlRow>
  );
}
