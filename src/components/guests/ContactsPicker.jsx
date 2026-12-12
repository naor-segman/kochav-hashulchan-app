import { useEffect, useMemo, useRef, useState } from "react";
import Icon from "../ui/Icon.jsx";
import { useConfirm } from "../ui/useConfirm.jsx";
import { loadContactsDraft, saveContactsDraft, clearContactsDraft } from "../../utils/contactsDraft.js";
import base from "../../styles/screenBase.module.css";
import styles from "./ContactsPicker.module.css";
import { parseVCards, fromPickerContacts, contactsToRows, canPickContacts, splitCompanions } from "../../utils/vcard.js";
import { normalizePhone } from "../../utils/parseGuestList.js";

/**
 * 152 — guests from the phone's contacts.
 *
 * Main path, on every device: the contacts EXPORT file (.vcf). Where the
 * browser has the Contact Picker (Chrome on Android) it is offered as well —
 * an extra, never the only way (owner 11.12).
 *
 * Two ways to choose, the host's pick: a list (search, tick, adjust) or one
 * contact at a time (swipe right = invite, left = skip). Both carry a count
 * stepper and optional companion names. Nothing is added here — the result
 * goes to the same review screen as a paste or a spreadsheet.
 *
 * The file is read in the browser and never sent anywhere; only the people
 * the host chooses become guests.
 *
 * @param {(rows: object[]) => void} onPicked  rows in the import-review shape
 * @param {() => void} onCancel
 * @param {object[]} [existingGuests]  to mark who is already on the list
 * @param {string} [continueLabel]
 * @param {string|null} [blocked]  a reason continuing is not possible yet
 *                                 (the shared table: "which side are you?")
 * @param {import("react").ReactNode} [footerExtra]  drawn inside the sticky
 *                             footer, beside the button — for a choice that
 *                             gates it (the shared table's "which side",
 *                             192 G-15: it sat ~800px above the button)
 * @param {string} [draftKey]  where the picks are kept on this device until
 *                             they are added or the person starts over (owner
 *                             11.12: "חשוב שזה ישמור את מה שהם עושים")
 */
export default function ContactsPicker({ onPicked, onCancel, existingGuests = [], continueLabel = "המשך לבדיקה", blocked = null, draftKey = null, footerExtra = null }) {
  const [restored] = useState(() => loadContactsDraft(draftKey));
  const [contacts, setContacts] = useState(restored?.contacts ?? null);
  const [mode, setMode] = useState(restored?.mode ?? "list");   // "list" | "swipe"
  const [picks, setPicks] = useState(restored?.picks ?? {});     // id → { count, text }
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(restored?.at ?? 0);               // the swipe card
  const [trail, setTrail] = useState([]);              // swipe undo: [{ id, prev }]
  const [draft, setDraft] = useState(() => {
    const c = restored?.contacts?.[restored.at];
    return c && restored.picks[c.id] ? { ...restored.picks[c.id] } : { count: 1, text: "" };
  });
  const [lean, setLean] = useState(0);                 // -1 skip · 0 · 1 invite — only while dragging
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState(null);
  // A skip that took back an earlier pick (192, G-10): said, with the way back.
  const [unpicked, setUnpicked] = useState(null);   // contact name
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const dragFrom = useRef(null);
  const dxRef = useRef(0);
  const leanRef = useRef(0);
  const frame = useRef(0);
  const cardRef = useRef(null);
  const pickerOK = canPickContacts();
  const { confirm, dialog } = useConfirm();

  // Kept on the device after every change (152). Writing storage is all this
  // does — no state is set here.
  useEffect(() => {
    if (draftKey && contacts) saveContactsDraft(draftKey, { contacts, picks, at, mode });
  }, [draftKey, contacts, picks, at, mode]);

  const startOver = async () => {
    if (Object.keys(picks).length && !await confirm(
      `למחוק את הבחירה (${Object.keys(picks).length}) ולהתחיל מחדש?`,
      { danger: true, confirmLabel: "למחוק ולהתחיל מחדש" },
    )) return;
    if (draftKey) clearContactsDraft(draftKey);
    setContacts(null); setPicks({}); setAt(0); setTrail([]); setMode("list");
    setDraft({ count: 1, text: "" }); setQuery(""); setError(null);
  };

  const known = useMemo(() => {
    // The contacts' numbers are normalised (vcard.js), so the list's are too:
    // a guest typed as "+972 54-765-4321" is the contact 0547654321 (G-08).
    const phones = new Set(existingGuests.map(g => normalizePhone(g?.phone)).filter(Boolean));
    const names = new Set(existingGuests.map(g => String(g?.name || "").trim()).filter(Boolean));
    // Digits on both sides: a foreign contact's number keeps its "+" (192 G-24).
    return (c) => names.has(c.name) || c.phones.some(p => phones.has(String(p).replace(/\D/g, "")));
  }, [existingGuests]);

  const load = (list) => {
    setContacts(list);
    setPicks({}); setAt(0); setTrail([]); setDraft({ count: 1, text: "" }); setQuery("");
  };

  const onFile = async (file) => {
    if (!file) return;
    setError(null);
    if (file.size > 20_000_000) { setError("הקובץ גדול מדי (עד 20MB)."); return; }
    setBusy(true);
    try {
      const list = parseVCards(await file.text());
      if (!list.length) { setError("לא מצאנו אנשי קשר בקובץ. ודאו שזה קובץ אנשי קשר (vcf)."); return; }
      load(list);
    } catch {
      setError("לא הצלחנו לקרוא את הקובץ.");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const fromPicker = async () => {
    setError(null);
    try {
      const raw = await navigator.contacts.select(["name", "tel"], { multiple: true });
      const list = fromPickerContacts(raw);
      if (!list.length) return;
      // The picker IS a choice: everyone it returns starts ticked.
      load(list);
      setPicks(Object.fromEntries(list.map(c => [c.id, { count: 1, text: "" }])));
      setMode("list");
    } catch {
      setError("הבחירה מאנשי הקשר לא נפתחה. אפשר להעלות קובץ במקום.");
    }
  };

  const picked = contacts ? contacts.filter(c => picks[c.id]) : [];
  const seats = picked.reduce((n, c) => n + (picks[c.id].count || 1), 0);

  const finish = () => {
    const norm = Object.fromEntries(Object.entries(picks).map(([id, p]) => [id, { count: p.count, companions: splitCompanions(p.text) }]));
    onPicked(contactsToRows(contacts, norm));
  };

  const togglePick = (id) => setPicks(p => {
    const next = { ...p };
    if (next[id]) delete next[id]; else next[id] = { count: 1, text: "" };
    return next;
  });
  const patchPick = (id, patch) => setPicks(p => ({ ...p, [id]: { ...p[id], ...patch } }));

  // ── one at a time ────────────────────────────────────────────────────────
  const current = contacts && at < contacts.length ? contacts[at] : null;
  const decide = (invite) => {
    if (!current) return;
    // Skipping a contact picked earlier (in the list, with seats and names)
    // takes the pick back — it did that silently.
    setUnpicked(!invite && picks[current.id] ? current.name : null);
    setTrail(t => [...t, { id: current.id, prev: picks[current.id] }]);
    setPicks(p => {
      const next = { ...p };
      if (invite) next[current.id] = { count: draft.count, text: draft.text };
      else delete next[current.id];
      return next;
    });
    const nextC = contacts[at + 1];
    setDraft(nextC && picks[nextC.id] ? { ...picks[nextC.id] } : { count: 1, text: "" });
    setAt(at + 1);
  };
  const undo = () => {
    const last = trail[trail.length - 1];
    if (!last) return;
    setUnpicked(null);
    setTrail(t => t.slice(0, -1));
    setPicks(p => {
      const next = { ...p };
      if (last.prev) next[last.id] = last.prev; else delete next[last.id];
      return next;
    });
    setDraft(last.prev ? { ...last.prev } : { count: 1, text: "" });
    setAt(Math.max(0, at - 1));
  };
  const switchMode = (m) => {
    if (m === "swipe") {
      const c = contacts?.[at];
      setDraft(c && picks[c.id] ? { ...picks[c.id] } : { count: 1, text: "" });
      // On a phone the card sits below the fold — bring it up, ready for the
      // arrow keys (measured at 390: it was off screen).
      setTimeout(() => {
        const el = cardRef.current;
        if (!el) return;
        const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        el.scrollIntoView?.({ behavior: reduce ? "auto" : "smooth", block: "center" });
        el.focus?.({ preventScroll: true });
      }, 60);
    }
    setMode(m);
  };
  // The drag moves the card straight through its style, once per frame — no
  // React render per pointer move, no transition chasing the finger (owner
  // 11.12: "די מקרטע"), and no rotation (it blurred the text). React renders
  // only when the colour has to change.
  const paint = () => {
    frame.current = 0;
    const el = cardRef.current;
    if (el) el.style.transform = dxRef.current ? `translate3d(${Math.round(dxRef.current)}px, 0, 0)` : "";
  };
  const onDown = (e) => {
    if (e.target.closest("button, input, textarea")) return;
    dragFrom.current = e.clientX;
    dxRef.current = 0;
    setDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e) => {
    if (dragFrom.current == null) return;
    dxRef.current = e.clientX - dragFrom.current;
    if (!frame.current) frame.current = requestAnimationFrame(paint);
    const l = dxRef.current > 24 ? 1 : dxRef.current < -24 ? -1 : 0;
    if (l !== leanRef.current) { leanRef.current = l; setLean(l); }
  };
  const onUp = () => {
    if (dragFrom.current == null) return;
    dragFrom.current = null;
    const d = dxRef.current;
    dxRef.current = 0;
    leanRef.current = 0;
    if (frame.current) { cancelAnimationFrame(frame.current); frame.current = 0; }
    setDragging(false);
    setLean(0);
    if (d > 80) decide(true);
    else if (d < -80) decide(false);
    else if (cardRef.current) cardRef.current.style.transform = "";   // glides back
  };

  const shown = useMemo(() => {
    if (!contacts) return [];
    const q = query.trim();
    if (!q) return contacts;
    // Searched the way the phone's own contacts app shows the number (G-11):
    // "+972 52…", "972…" or "00972…" is the stored 052…. A part of a number
    // keeps its digits as typed; the country code is swapped for the 0.
    const raw = q.replace(/\D/g, "").replace(/^00/, "");
    const withCode = raw.startsWith("972");
    const qd = withCode ? raw.replace(/^9720?/, "0") : raw;
    // With the country code the number is read from its start ("972" alone is
    // every Israeli number); a bare part of a number can sit anywhere in it.
    const phoneHit = (p) => (withCode ? p.startsWith(qd) : qd.length >= 3 && p.includes(qd));
    // Every word of the name, in any order: "כהן מיכל" finds מיכל כהן.
    const words = q.split(/\s+/).filter(w => /\p{L}/u.test(w));
    return contacts.filter(c => (words.length > 0 && words.every(w => c.name.includes(w)))
      || c.phones.some(phoneHit));
  }, [contacts, query]);

  // ── no contacts yet: how to get them ───────────────────────────────────────
  if (!contacts) {
    return (
      <div className={styles.wrap}>
        <p className={styles.lead}>
          מייצאים את אנשי הקשר מהטלפון לקובץ אחד, מעלים אותו כאן, ובוחרים מי מוזמן.
          הקובץ נקרא רק במכשיר שלכם ולא נשלח אלינו — רק מי שתבחרו ייכנס לרשימה.
        </p>
        <div className={styles.starts}>
          <button type="button" className={base.btnPrimary} onClick={() => fileRef.current?.click()} disabled={busy}>
            <Icon name="users" size={16} /> {busy ? "קוראים את הקובץ…" : "העלו קובץ אנשי קשר"}
          </button>
          {pickerOK && (
            <button type="button" className={base.btnSecondary} onClick={fromPicker}>
              <Icon name="phone" size={16} /> או בחרו ישר מאנשי הקשר
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            hidden
            accept=".vcf,.vcard,text/vcard,text/x-vcard"
            aria-label="קובץ אנשי קשר (vcf)"
            onChange={e => onFile(e.target.files?.[0])}
          />
        </div>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <details className={styles.how}>
          <summary>איך מוציאים את אנשי הקשר לקובץ?</summary>
          <dl>
            <dt>אייפון</dt>
            <dd>אפליקציית אנשי הקשר ← "רשימות" ← לחיצה ארוכה על "כל אנשי הקשר" ← "ייצוא" ← שמירה בקבצים. אחר כך מעלים כאן את הקובץ.</dd>
            <dt>אנדרואיד</dt>
            <dd>אפליקציית אנשי הקשר ← תפריט / הגדרות ← "ייצוא" (לפעמים תחת "ניהול אנשי קשר") ← קובץ vcf. אחר כך מעלים כאן את הקובץ.</dd>
          </dl>
        </details>
        <div className={styles.footer}>
          <button type="button" className={base.btnSecondary} onClick={onCancel}>ביטול</button>
        </div>
      </div>
    );
  }

  // "כמות מוזמנים" under the − / number / + (owner 11.12) — the number alone
  // did not say what it counts.
  const stepper = (count, set, label) => (
    <div className={styles.stepWrap}>
      <div className={styles.stepper} role="group" aria-label={"כמות מוזמנים — " + label}>
        <button type="button" className={styles.stepBtn} aria-label="פחות" onClick={() => set(Math.max(1, count - 1))} disabled={count <= 1}>−</button>
        <output className={styles.stepVal} aria-live="polite">{count}</output>
        <button type="button" className={styles.stepBtn} aria-label="יותר" onClick={() => set(Math.min(30, count + 1))} disabled={count >= 30}>+</button>
      </div>
      {/* One person: what the number is. More: the total, spelled out
          (owner 11.12: "סך הכל … אנשים"). */}
      <span className={styles.stepCaption} aria-hidden="true">{count > 1 ? `סך הכל ${count} אנשים` : "כמות מוזמנים"}</span>
    </div>
  );
  const companionsField = (count, text, set, label) => count > 1 && (
    <input
      className={[base.input, styles.companions].join(" ")}
      value={text}
      onChange={e => set(e.target.value)}
      placeholder={count - 1 === 1 ? "שם המצטרף, למשל: מיכל (לא חובה)" : "למשל: מיכל, אורי (לא חובה)"}
      aria-label={"שמות המצטרפים — " + label}
    />
  );

  return (
    <div className={styles.wrap}>
      {dialog}
      <div className={styles.top}>
        <span className={styles.total}>{contacts.length} אנשי קשר</span>
        <button type="button" className={styles.undo} onClick={startOver}>להתחיל מחדש</button>
      </div>
      <div className={[base.seg, styles.modes].join(" ")} role="group" aria-label="איך לבחור">
          {[["list", "לבחור מרשימה"], ["swipe", "לבחור בהחלקה"]].map(([m, l]) => (
            <button key={m} type="button" aria-pressed={mode === m}
              className={[base.segBtn, styles.modeBtn, mode === m ? base.segActive : ""].filter(Boolean).join(" ")}
              onClick={() => switchMode(m)}>{l}</button>
          ))}
      </div>

      {mode === "list" ? (
        <>
          <input
            className={base.input}
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="חיפוש לפי שם או טלפון"
            aria-label="חיפוש באנשי הקשר"
          />
          <ul className={styles.list}>
            {shown.map(c => {
              const p = picks[c.id];
              return (
                <li key={c.id} className={[styles.row, p ? styles.rowOn : ""].filter(Boolean).join(" ")}>
                  <label className={styles.rowMain}>
                    <input type="checkbox" checked={!!p} onChange={() => togglePick(c.id)} />
                    <span className={styles.name}>{c.name}</span>
                    {c.phones[0] && <bdi dir="ltr" className={styles.phone}>{c.phones[0]}</bdi>}
                    {known(c) && <span className={styles.known}>כבר ברשימה</span>}
                  </label>
                  {p && (
                    <div className={styles.rowMore}>
                      {stepper(p.count, v => patchPick(c.id, { count: v }), c.name)}
                      {companionsField(p.count, p.text, v => patchPick(c.id, { text: v }), c.name)}
                    </div>
                  )}
                </li>
              );
            })}
            {shown.length === 0 && <li className={styles.none}>לא נמצאו אנשי קשר</li>}
          </ul>
        </>
      ) : current ? (
        <div className={styles.swipe}>
          <p className={styles.progress}>{at + 1} מתוך {contacts.length}</p>
          <div
            key={current.id}
            ref={cardRef}
            className={[styles.card, dragging ? styles.dragging : "", lean > 0 ? styles.cardYes : lean < 0 ? styles.cardNo : ""].filter(Boolean).join(" ")}
            tabIndex={0}
            aria-label={`${current.name}. חץ ימינה — מוזמן, חץ שמאלה — לדלג`}
            onKeyDown={e => {
              if (e.target !== e.currentTarget) return;
              if (e.key === "ArrowRight") { e.preventDefault(); decide(true); }
              else if (e.key === "ArrowLeft") { e.preventDefault(); decide(false); }
            }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
          >
            {/* The owner (11.12): the green and red have to stand out ON the
                name — the whole card takes the colour, not a small tag. */}
            {lean > 0 && <span className={[styles.stamp, styles.stampYes].join(" ")}>✓ מוזמן</span>}
            {lean < 0 && <span className={[styles.stamp, styles.stampNo].join(" ")}>✕ דילוג</span>}
            <span className={styles.cardName}>{current.name}</span>
            {current.phones[0] && <bdi dir="ltr" className={styles.phone}>{current.phones[0]}</bdi>}
            {known(current) && <span className={styles.known}>כבר ברשימה</span>}
            {/* Picked already (in the list, or on an earlier pass). */}
            {picks[current.id] && (
              <span className={styles.picked}>
                {picks[current.id].count > 1 ? `נבחר כבר · ${picks[current.id].count} מקומות` : "נבחר כבר"}
              </span>
            )}
            {stepper(draft.count, v => setDraft(d => ({ ...d, count: v })), current.name)}
            {companionsField(draft.count, draft.text, v => setDraft(d => ({ ...d, text: v })), current.name)}
          </div>
          {/* "מוזמן" first in the DOM — the RIGHT side in this RTL row, where
              the swipe that invites goes (192, G-10: it sat on the left
              while "ימינה — מוזמן"). */}
          <div className={styles.decide}>
            <button type="button" className={base.btnPrimary} onClick={() => decide(true)}>
              <Icon name="check" size={16} /> מוזמן
            </button>
            <button type="button" className={[base.btnSecondary, styles.skip].join(" ")} onClick={() => decide(false)}>
              <Icon name="close" size={16} /> לדלג
            </button>
          </div>
          {unpicked && (
            <p className={styles.unpicked} role="status">
              {unpicked} הוסר/ה מהבחירה.{" "}
              <button type="button" className={styles.undo} onClick={undo}><Icon name="undo" size={14} /> להחזיר</button>
            </p>
          )}
          <p className={styles.hint}>
            אפשר גם להחליק: ימינה — מוזמן, שמאלה — לדלג.
            {trail.length > 0 && <> <button type="button" className={styles.undo} onClick={undo}><Icon name="undo" size={14} /> חזרה אחורה</button></>}
          </p>
        </div>
      ) : (
        <div className={styles.swipe}>
          <p className={styles.doneMsg}>עברתם על כל אנשי הקשר ✓</p>
          {trail.length > 0 && <button type="button" className={styles.undo} onClick={undo}><Icon name="undo" size={14} /> חזרה אחורה</button>}
        </div>
      )}

      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.footer}>
        {footerExtra && <div className={styles.footerExtra}>{footerExtra}</div>}
        {/* In the footer, beside the button it disables — not at the end of
            a long list, out of sight while the button sits greyed (192 G-15). */}
        {blocked && picked.length > 0 && <p className={[styles.error, styles.footerExtra].join(" ")}>{blocked}</p>}
        <span className={styles.count} aria-live="polite">
          נבחרו {picked.length}{seats > picked.length ? ` · ${seats} מקומות` : ""}
        </span>
        {draftKey && <span className={styles.saved}>הבחירה נשמרת במכשיר — אפשר לסגור ולחזור אליה.</span>}
        <button type="button" className={base.btnSecondary} onClick={onCancel}>סגירה</button>
        <button type="button" className={base.btnPrimary} onClick={finish} disabled={picked.length === 0 || !!blocked}>
          {continueLabel}
        </button>
      </div>
    </div>
  );
}
