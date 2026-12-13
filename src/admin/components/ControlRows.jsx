import { useState } from "react";
import ModeTag from "./ModeTag.jsx";
import { rpc, rpcErrorMessage } from "../lib/adminRpc.js";
import { useUndo, UNDO_MS } from "../lib/undoContext.js";
import s from "../screens/adminScreen.module.css";
import c from "./ControlRows.module.css";

/* The rows of a "מה אפשר לעשות" / "מתגים לאירוע" column (176, spec §4.3,
   §4.5), shared by the customer screen and the event screen so the two look
   and behave the same. */

/** One control: its title, its mode tag, and whatever it holds. */
export function ControlRow({ title, mode = "control", modeLabel, children, open, testId }) {
  return (
    <div className={`${c.control} ${open ? c.controlOpen : ""}`} data-testid={testId}>
      <div className={c.controlHead}>
        <span className={c.controlTitle}>{title}</span>
        <ModeTag mode={mode} label={modeLabel} />
      </div>
      {children}
    </div>
  );
}

/** A thing the owner cannot do from here yet, and one line of why. */
export function DisabledRow({ title, why, label = "דורש קוד" }) {
  return (
    <div className={`${c.control} ${c.disabled}`} aria-disabled="true">
      <div className={c.controlHead}>
        <span className={c.controlTitle}>{title}</span>
        <ModeTag mode="code" label={label} />
      </div>
      <p className={c.why}>{why}</p>
    </div>
  );
}

/**
 * An internal note on a customer or an event — admin_set_note(type, id, body).
 * Tier 0: it saves, then an 8 s undo toast (admin_undo). An empty note deletes.
 * A reload that brings a different note (another tab, an undo) is followed
 * unless the owner is mid-edit.
 */
export function NoteEditor({ type, id, note, onChanged, label = "הערה פנימית", srLabel }) {
  const showUndo = useUndo();
  const [text, setText] = useState(note ?? "");
  const [base, setBase] = useState(note ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  if ((note ?? "") !== base) {
    setBase(note ?? "");
    if (text === base) setText(note ?? "");
  }
  const dirty = text.trim() !== (note ?? "").trim();
  async function save() {
    setBusy(true); setMsg(null);
    try {
      const res = await rpc("admin_set_note", { p_type: type, p_id: id, p_body: text });
      setBusy(false);
      setMsg({ ok: true, text: res?.body ? "ההערה נשמרה." : "ההערה נמחקה." });
      onChanged?.();
      if (res?.audit_id) {
        showUndo({ message: "ההערה נשמרה", ms: UNDO_MS.tier0, undo: () => rpc("admin_undo", { p_audit_id: res.audit_id }), onUndone: onChanged });
      }
    } catch (e) {
      setBusy(false);
      setMsg({ ok: false, text: rpcErrorMessage(e) });
    }
  }
  return (
    <ControlRow title={label}>
      <label className={c.field}>
        <span className={c.srOnly}>{srLabel ?? label}</span>
        <textarea className={c.note} rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)}
          placeholder="רק מנהלים רואים את זה" disabled={busy} />
      </label>
      <div className={c.row}>
        <button type="button" className={s.btn} onClick={save} disabled={busy || !dirty}>{busy ? "שומר…" : "שמירת ההערה"}</button>
        {msg && <span className={msg.ok ? c.ok : c.bad} role="status">{msg.text}</span>}
      </div>
    </ControlRow>
  );
}
