import { useMemo, useRef, useState } from "react";
import Icon from "../ui/Icon.jsx";
import base from "../../styles/screenBase.module.css";
import styles from "./ContactsPicker.module.css";
import { parseVCards, fromPickerContacts, contactsToRows, canPickContacts, splitCompanions } from "../../utils/vcard.js";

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
 */
export default function ContactsPicker({ onPicked, onCancel, existingGuests = [], continueLabel = "המשך לבדיקה", blocked = null }) {
  const [contacts, setContacts] = useState(null);
  const [mode, setMode] = useState("list");            // "list" | "swipe"
  const [picks, setPicks] = useState({});              // id → { count, text }
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);                     // the swipe card
  const [trail, setTrail] = useState([]);              // swipe undo: [{ id, prev }]
  const [draft, setDraft] = useState({ count: 1, text: "" });
  const [dx, setDx] = useState(0);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const dragFrom = useRef(null);
  const cardRef = useRef(null);
  const pickerOK = canPickContacts();

  const known = useMemo(() => {
    const phones = new Set(existingGuests.map(g => String(g?.phone || "").replace(/\D/g, "")).filter(Boolean));
    const names = new Set(existingGuests.map(g => String(g?.name || "").trim()).filter(Boolean));
    return (c) => names.has(c.name) || c.phones.some(p => phones.has(p));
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
    setDx(0);
  };
  const undo = () => {
    const last = trail[trail.length - 1];
    if (!last) return;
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
  const onDown = (e) => {
    if (e.target.closest("button, input, textarea")) return;
    dragFrom.current = e.clientX;
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e) => { if (dragFrom.current != null) setDx(e.clientX - dragFrom.current); };
  const onUp = () => {
    if (dragFrom.current == null) return;
    dragFrom.current = null;
    if (dx > 90) decide(true);
    else if (dx < -90) decide(false);
    else setDx(0);
  };

  const shown = useMemo(() => {
    if (!contacts) return [];
    const q = query.trim();
    if (!q) return contacts;
    const qd = q.replace(/\D/g, "");
    return contacts.filter(c => c.name.includes(q) || (qd.length >= 3 && c.phones.some(p => p.includes(qd))));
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

  const stepper = (count, set, label) => (
    <div className={styles.stepper} role="group" aria-label={"כמה אנשים — " + label}>
      <button type="button" className={styles.stepBtn} aria-label="פחות" onClick={() => set(Math.max(1, count - 1))} disabled={count <= 1}>−</button>
      <output className={styles.stepVal} aria-live="polite">{count}</output>
      <button type="button" className={styles.stepBtn} aria-label="יותר" onClick={() => set(Math.min(30, count + 1))} disabled={count >= 30}>+</button>
    </div>
  );
  const companionsField = (count, text, set, label) => count > 1 && (
    <input
      className={[base.input, styles.companions].join(" ")}
      value={text}
      onChange={e => set(e.target.value)}
      placeholder={`שמות ${count - 1 === 1 ? "המצטרף" : "המצטרפים"} (לא חובה) — מופרדים בפסיק`}
      aria-label={"שמות המצטרפים — " + label}
    />
  );

  return (
    <div className={styles.wrap}>
      <div className={styles.top}>
        <span className={styles.total}>{contacts.length} אנשי קשר</span>
        <div className={base.seg} role="group" aria-label="איך לבחור">
          {[["list", "רשימה"], ["swipe", "אחד-אחד"]].map(([m, l]) => (
            <button key={m} type="button" aria-pressed={mode === m}
              className={[base.segBtn, styles.modeBtn, mode === m ? base.segActive : ""].filter(Boolean).join(" ")}
              onClick={() => switchMode(m)}>{l}</button>
          ))}
        </div>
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
            className={[styles.card, dx > 30 ? styles.cardYes : dx < -30 ? styles.cardNo : ""].filter(Boolean).join(" ")}
            style={{ transform: dx ? `translateX(${dx}px) rotate(${dx / 24}deg)` : undefined }}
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
            {dx > 30 && <span className={[styles.stamp, styles.stampYes].join(" ")}>✓ מוזמן</span>}
            {dx < -30 && <span className={[styles.stamp, styles.stampNo].join(" ")}>✕ דילוג</span>}
            <span className={styles.cardName}>{current.name}</span>
            {current.phones[0] && <bdi dir="ltr" className={styles.phone}>{current.phones[0]}</bdi>}
            {known(current) && <span className={styles.known}>כבר ברשימה</span>}
            {stepper(draft.count, v => setDraft(d => ({ ...d, count: v })), current.name)}
            {companionsField(draft.count, draft.text, v => setDraft(d => ({ ...d, text: v })), current.name)}
          </div>
          <div className={styles.decide}>
            <button type="button" className={[base.btnSecondary, styles.skip].join(" ")} onClick={() => decide(false)}>
              <Icon name="close" size={16} /> לדלג
            </button>
            <button type="button" className={base.btnPrimary} onClick={() => decide(true)}>
              <Icon name="check" size={16} /> מוזמן
            </button>
          </div>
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
      {blocked && picked.length > 0 && <p className={styles.error}>{blocked}</p>}
      <div className={styles.footer}>
        <span className={styles.count} aria-live="polite">
          נבחרו {picked.length}{seats > picked.length ? ` · ${seats} מקומות` : ""}
        </span>
        <button type="button" className={base.btnSecondary} onClick={onCancel}>ביטול</button>
        <button type="button" className={base.btnPrimary} onClick={finish} disabled={picked.length === 0 || !!blocked}>
          {continueLabel}
        </button>
      </div>
    </div>
  );
}
