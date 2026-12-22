import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "../../lib/supabase.js";
import { useAuth } from "../../hooks/useAuth.js";
import { useConfirm } from "../ui/useConfirm.jsx";
import { clearState, userStorageKey } from "../../utils/storage.js";
import { clearAllEventSideKeys } from "../../utils/accountLeftovers.js";
import { supportEmail, supportMailto } from "../../data/company.js";
import { DELETE_WORD, deleteAccountMessage } from "./deleteAccountCopy.js";

/* מחיקת החשבון — by the customer, without writing to us (WORKPLAN 195.7b).
 *
 * Owner 22.12: "אם יש אפשרות לדברים שהוא יכול לעשות בעצמו… שיהיה לו". It
 * used to be a mailto (owner 2.10: a request, so we hear why). Now it is a
 * button with a STRONG confirmation — the word "מחיקה" typed — and the
 * account-delete function (service role: the client cannot delete an Auth
 * user). The server refuses an admin account and an active paid purchase,
 * and says why in Hebrew; we show its words.
 *
 * After it: this device forgets the account too (the local copy of every
 * event, the side keys), the session ends, and the person lands on the home
 * page. If the function is not deployed yet (404), or is deployed before its
 * migration (503 not_migrated), the old way is offered — an email to support
 * with the address filled in.
 */
async function errorOf(error) {
  const res = error?.context;
  const status = typeof res?.status === "number" ? res.status : 0;
  let body;
  try { body = await res?.clone?.().json(); } catch { body = null; }
  return { status, body: body ?? null };
}

export default function DeleteAccount({ className, showToast, client = supabase }) {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);   // null | { text, mail?: boolean }

  async function go() {
    if (busy || !user) return;
    setErr(null);
    const ok = await confirm(deleteAccountMessage(user.email), {
      danger: true, confirmLabel: "מחיקת החשבון לצמיתות", cancelLabel: "ביטול", requireText: DELETE_WORD,
    });
    if (!ok) return;
    setBusy(true);
    let res;
    try {
      res = await client.functions.invoke("account-delete", { body: { confirm: DELETE_WORD } });
    } catch {
      res = { error: { context: null } };
    }
    if (res?.error || !res?.data?.ok) {
      const { status, body } = await errorOf(res?.error);
      setBusy(false);
      if (status === 404) setErr({ text: "אי אפשר למחוק מכאן כרגע. כתבו לנו ונמחק את החשבון בשבילכם — ", mail: true });
      // Deployed before its migration (195 review #10): not a connection
      // problem, and trying again will not help — the mail route.
      else if (status === 503 && body?.code === "not_migrated") setErr({ text: "המחיקה מכאן עוד לא זמינה, והחשבון לא נמחק. כתבו לנו ונמחק אותו בשבילכם — ", mail: true });
      else if (status === 422 && typeof body?.message === "string" && body.message) setErr({ text: body.message, mail: /כתבו לנו/.test(body.message) });
      else if (status === 401) setErr({ text: "צריך להתחבר מחדש לפני המחיקה. צאו מהחשבון, היכנסו שוב ונסו שוב." });
      else setErr({ text: "המחיקה לא הושלמה, והחשבון לא נמחק. בדקו את החיבור ונסו שוב, ואם זה חוזר כתבו לנו — ", mail: true });
      return;
    }
    // Gone on the server. Now this device.
    clearState(userStorageKey(user.id));
    clearAllEventSideKeys();
    try { await signOut(); } catch { /* the account is gone; the session with it */ }
    showToast?.("החשבון נמחק. תודה שהייתם איתנו.");
    navigate("/", { replace: true });
  }

  return (
    <>
      <button type="button" className={className} onClick={go} aria-disabled={busy || undefined} data-testid="delete-account">
        {busy ? "מוחקים את החשבון…" : "מחיקת החשבון"}
      </button>
      {err && (
        <p role="alert" data-testid="delete-account-error">
          {err.text}
          {err.mail && (
            <a href={supportMailto("בקשה למחיקת החשבון", `שלום,\nאני מבקש/ת למחוק את החשבון ${user?.email ?? ""} ואת כל האירועים שבו.\n`)}>
              {supportEmail()}
            </a>
          )}
        </p>
      )}
      {dialog}
    </>
  );
}
