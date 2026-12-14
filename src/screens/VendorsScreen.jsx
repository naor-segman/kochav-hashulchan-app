import { useEffect, useMemo, useRef, useState } from "react";
import Icon from "../components/ui/Icon.jsx";
import { uid } from "../utils/uid.js";
import {
  VENDOR_STATUSES, VENDOR_CATEGORIES, PAYMENT_STATUSES,
  vendorStatus, vendorCategoryLabel, shownPayment, amountDue,
  parseAmount, vendorTotals,
} from "../data/vendorConstants.js";
import EmptyState from "../components/ui/EmptyState.jsx";
import Field from "../components/ui/Field.jsx";
import PageHeader from "../components/ui/PageHeader.jsx";
import SectionLabel from "../components/ui/SectionLabel.jsx";
import StatPill from "../components/ui/StatPill.jsx";
import { useConfirm } from "../components/ui/useConfirm.jsx";
import VendorFiles from "../components/vendors/VendorFiles.jsx";
import UnicaCard from "../components/unica/UnicaCard.jsx";
import { isSupabaseConfigured } from "../lib/supabase.js";
import { vendorFileRefs, deleteVendorFiles } from "../utils/vendorFiles.js";
import base from "../styles/screenBase.module.css";
import styles from "./VendorsScreen.module.css";

const EMPTY = {
  name: "", category: "venue", categoryText: "", status: "lead",
  contact: "", phone: "", price: "", paid: "", payment: "none", note: "",
};

const ils = n => "₪" + Math.round(n).toLocaleString("he-IL");

// The host's own word is kept only while "אחר" is the category.
const ownCategory = f => (f.category === "other" ? (f.categoryText || "").trim() : "");

const isOpen = v => v.status !== "booked" && v.status !== "declined";

// The photography group's heading — where the Unica suggestion is filed (175).
const PHOTO_LABEL = VENDOR_CATEGORIES.find(c => c.value === "photographer").label;

/**
 * Suppliers — two tabs over ONE list (167, owner 7.12: "במקום העמודה של
 * 'ספקים' לשנות ל'ספקים סגורים'… להוסיף עמודה של 'הצעות מחיר'").
 *
 *   view="quotes"  הצעות מחיר — the offers still open, grouped by category,
 *                  cheapest first; "סגרנו ✓" moves one to the closed list and
 *                  offers to drop the other offers in that category.
 *   view="booked"  ספקים סגורים — who is closed, what was paid, what is left.
 *                  Its totals count ONLY closed suppliers: an open quote is
 *                  not money you owe (it used to be summed in).
 *
 * A supplier is in one tab or the other by its status, so nothing is typed
 * twice, and "החזירו להצעות" undoes a close.
 */
export default function VendorsScreen({ activeEvent: ev, patchEvent, showToast, view = "booked", go }) {
  const quotesView = view === "quotes";
  const { confirm, dialog } = useConfirm();
  const blank = { ...EMPTY, status: quotesView ? "quoted" : "booked" };
  const [form, setForm]     = useState(blank);
  /* A refused save says why under the field (136 stage D, as on the guests
     screen) — it was a toast at the bottom, gone in three seconds. */
  const [nameErr, setNameErr] = useState(null);
  const nameRef = useRef(null);
  const resetForm = () => { setForm(blank); setNameErr(null); };
  const [editId, setEditId] = useState(null);
  // The status the row had when the editor opened — so saving writes the
  // form's status only if the host changed it there (see save()).
  const [editBaseStatus, setEditBaseStatus] = useState(null);
  const [adding, setAdding] = useState(false);
  const [showDeclined, setShowDeclined] = useState(false);
  // 169: the vendor whose files are open under its row (one at a time).
  const [filesFor, setFilesFor] = useState(null);

  const vendors  = useMemo(() => Array.isArray(ev.vendors) ? ev.vendors : [], [ev.vendors]);
  const booked   = useMemo(() => vendors.filter(v => v.status === "booked")
    .sort((a, b) => (a.name || "").localeCompare(b.name || "", "he")), [vendors]);
  const open     = useMemo(() => vendors.filter(isOpen), [vendors]);
  const declined = useMemo(() => vendors.filter(v => v.status === "declined"), [vendors]);
  const totals   = useMemo(() => vendorTotals(booked), [booked]);

  // Offers by category, each group cheapest first (no price last), the groups
  // with the most offers first — that is where the decision is.
  const groups = useMemo(() => {
    const by = new Map();
    for (const v of open) {
      const key = vendorCategoryLabel(v);
      if (!by.has(key)) by.set(key, []);
      by.get(key).push(v);
    }
    const price = v => parseAmount(v.price) || Infinity;
    return [...by.entries()]
      .map(([label, list]) => ({ label, list: list.sort((a, b) => price(a) - price(b)) }))
      .sort((a, b) => b.list.length - a.list.length || a.label.localeCompare(b.label, "he"));
  }, [open]);

  const write = fn => patchEvent(e => ({ ...e, vendors: fn(Array.isArray(e.vendors) ? e.vendors : []) }));

  const save = () => {
    const name = form.name.trim();
    if (!name) { setNameErr("שם הספק לא יכול להיות ריק"); nameRef.current?.focus(); return; }
    if (editId) {
      // Spreading the whole `form` wrote back the status it snapshotted when
      // the editor opened, so a "✓ סגור" pressed on the row while editing was
      // silently reverted on save. Dropping the status altogether (the first
      // fix) threw away a status the host chose IN the form, and nothing
      // could move a vendor to "לא ממשיכים" any more (3.10). The form's status
      // is written only when the host changed it there.
      const { category, contact, phone, price, paid, payment, note } = form;
      const categoryText = ownCategory(form);
      const statusChanged = form.status !== editBaseStatus;
      write(l => l.map(v => v.id === editId
        ? { ...v, name, category, categoryText, contact, phone, price, paid, payment, note,
            ...(statusChanged ? { status: form.status } : {}) }
        : v));
      showToast(quotesView ? "ההצעה עודכנה ✓" : "הספק עודכן ✓");
    } else {
      write(l => [...l, { id: uid(), ...form, name, categoryText: ownCategory(form) }]);
      showToast(quotesView ? "ההצעה נוספה ✓" : "הספק נוסף ✓");
    }
    resetForm(); setEditId(null); setAdding(false);
  };

  /* ✎ on another supplier while the form was open re-filled it off-screen —
     ~2,000px up on a phone, so nothing visible happened (192 DP-06). Every ✎
     now brings the form into view with the cursor in the name. */
  const formRef = useRef(null);
  const [editTick, setEditTick] = useState(0);
  useEffect(() => {
    if (!editTick) return;
    formRef.current?.scrollIntoView?.({ block: "start" });
    nameRef.current?.focus({ preventScroll: true });
  }, [editTick]);

  const startEdit = v => {
    setNameErr(null);
    setEditId(v.id);
    setEditBaseStatus(v.status);
    setForm({ ...EMPTY, ...v });
    setAdding(true);
    setEditTick(n => n + 1);
  };

  const remove = async id => {
    const v = vendors.find(x => x.id === id);
    const files = vendorFileRefs(v?.files);
    const also = files.length === 0 ? "" : files.length === 1 ? " גם הקובץ שצירפתם יימחק." : ` גם ${files.length} הקבצים שצירפתם יימחקו.`;
    if (!await confirm(`למחוק את "${v?.name ?? "הספק"}"?${also}`, { danger: true, confirmLabel: "מחקו" })) return;
    write(l => l.filter(x => x.id !== id));
    // Its files go with it (169). Best effort: the row is gone either way, and
    // deleting the event sweeps the whole folder.
    if (files.length) deleteVendorFiles(files);
    if (filesFor === id) setFilesFor(null);
    // Deleting the row that is open for editing left the form up; pressing
    // "שמרו" then matched nothing yet still toasted success.
    if (editId === id) { setEditId(null); setAdding(false); resetForm(); }
    showToast("נמחק");
  };

  const setStatus = (id, status) => write(l => l.map(v => v.id === id ? { ...v, status } : v));

  // "סגרנו ✓" — the offer becomes a closed supplier. The other open offers in
  // the same category are usually done with too; asked, never assumed.
  const closeDeal = async v => {
    const key = vendorCategoryLabel(v);
    const rivals = open.filter(x => x.id !== v.id && vendorCategoryLabel(x) === key);
    let dropRivals = false;
    if (rivals.length) {
      dropRivals = await confirm(
        `סגרתם עם "${v.name}". לסמן את ${rivals.length === 1 ? "ההצעה השנייה" : `${rivals.length} ההצעות האחרות`} ב${key} כ"לא ממשיכים"?`,
        { confirmLabel: "כן, סמנו", cancelLabel: "השאירו פתוחות" },
      );
    }
    const drop = new Set(dropRivals ? rivals.map(x => x.id) : []);
    write(l => l.map(x => x.id === v.id ? { ...x, status: "booked" } : drop.has(x.id) ? { ...x, status: "declined" } : x));
    showToast(`"${v.name}" עבר לספקים הסגורים ✓`);
  };

  const waLink = phone => {
    const d = (phone || "").replace(/\D/g, "");
    if (!d) return null;
    return "https://wa.me/" + (d.startsWith("0") ? "972" + d.slice(1) : d);
  };

  const contactLine = v => {
    const wa = waLink(v.phone);
    if (!v.contact && !v.phone) return null;
    return (
      <div className={styles.rowMeta}>
        {v.contact}
        {v.contact && v.phone ? " · " : ""}
        {wa
          ? <a href={wa} target="_blank" rel="noopener noreferrer" className={styles.phone}>{v.phone} <Icon name="chat" size={13} /></a>
          : v.phone}
      </div>
    );
  };

  /* 169 — files. The toggle sits with the row's actions; the panel opens on a
     line of its own under the row. Without Supabase there are no accounts and
     nothing to store into, so neither is shown. */
  const writeFiles = (vendorId) => fn => write(l => l.map(v => v.id === vendorId ? { ...v, files: fn(vendorFileRefs(v.files)) } : v));
  const firstRowId = quotesView ? groups[0]?.list[0]?.id : booked[0]?.id;
  const filesToggle = v => {
    if (!isSupabaseConfigured) return null;
    const n = vendorFileRefs(v.files).length;
    return (
      <button type="button" className={styles.textBtn} aria-expanded={filesFor === v.id}
        aria-controls={`vendor-files-${v.id}`}
        data-tour={v.id === firstRowId ? "vendors.files" : undefined}
        onClick={() => setFilesFor(f => (f === v.id ? null : v.id))}>
        <Icon name="paperclip" size={13} /> {n ? `קבצים (${n})` : "קבצים"}
      </button>
    );
  };
  const filesPanel = v => (isSupabaseConfigured && filesFor === v.id
    ? <VendorFiles id={`vendor-files-${v.id}`} ev={ev} vendor={v} onFiles={writeFiles(v.id)} showToast={showToast} confirm={confirm} />
    : null);

  const openForm = () => { setAdding(true); setEditId(null); resetForm(); };
  const otherTab = quotesView ? { id: "vendors", label: "לספקים הסגורים", n: booked.length } : { id: "quotes", label: "להצעות המחיר", n: open.length };

  return (
    <div className={base.page}>
      {dialog}
      <PageHeader
        title={quotesView ? "הצעות מחיר" : "ספקים סגורים"}
        mark={quotesView ? "quotes" : "vendors"}
        sub={quotesView
          ? "כל ההצעות שקיבלתם, לפי קטגוריה — הכי משתלמת למעלה. סגרתם? לחיצה אחת והספק עובר לסגורים."
          : "מי סגור, כמה שולם וכמה נשאר לשלם."}
        aside={
          <div className={base.pills}>
            {quotesView
              ? <><StatPill n={open.length} label="הצעות פתוחות" primary /><StatPill n={groups.length} label="קטגוריות" /></>
              : <StatPill n={booked.length} label="סגורים" color={booked.length > 0 ? "var(--green)" : undefined} primary />}
          </div>
        }
      />

      {!quotesView && booked.length > 0 && (
        <div data-tour="vendors.summary" className={base.card}>
          <SectionLabel>סיכום</SectionLabel>
          <div className={styles.totals}>
            <div className={styles.total}>
              <span className={styles.totalNum}>{ils(totals.committed)}</span>
              <span className={styles.totalLbl}>סה"כ סגור</span>
            </div>
            <div className={styles.total}>
              <span className={[styles.totalNum, styles.totalPaid].join(" ")}>{ils(totals.paid)}</span>
              <span className={styles.totalLbl}>שולם</span>
            </div>
            <div className={styles.total}>
              <span className={[styles.totalNum, styles.totalDue].join(" ")}>{ils(totals.remaining)}</span>
              <span className={styles.totalLbl}>נותר לשלם</span>
            </div>
          </div>
          <p className={base.fieldHint}>רק ספקים סגורים נספרים — הצעה פתוחה היא עוד לא התחייבות.</p>
        </div>
      )}

      <div className={base.card}>
        <div data-tour="vendors.toolbar" className={styles.toolbar}>
          <button className={base.btnPrimary} onClick={openForm}>
            <Icon name="plus" size={15} /> {quotesView ? "הצעה חדשה" : "ספק שסגרתם"}
          </button>
          {go && (
            <button type="button" className={[base.btnSm, base.btnGhost, styles.switchTab].join(" ")} onClick={() => go(otherTab.id)}>
              {otherTab.label}{otherTab.n ? ` (${otherTab.n})` : ""} ←
            </button>
          )}
        </div>

        {adding && (
          <div className={styles.formCard} ref={formRef}>
            <SectionLabel>{editId ? (quotesView ? "עריכת הצעה" : "עריכת ספק") : (quotesView ? "הצעה חדשה" : "ספק שסגרתם")}</SectionLabel>
            <div className={base.grid2}>
              <Field label="שם הספק" required>
                <input className={base.input} value={form.name} autoFocus
                  placeholder="למשל: אולמי הגן"
                  onChange={e => { setForm(p => ({ ...p, name: e.target.value })); setNameErr(null); }}
                  ref={nameRef}
                  aria-invalid={nameErr ? true : undefined}
                  aria-describedby={nameErr ? "vendor-err-name" : undefined}
                  onKeyDown={e => { if (e.key === "Enter") save(); if (e.key === "Escape") setAdding(false); }} />
                {nameErr && <p id="vendor-err-name" role="alert" className={base.fieldError}>{nameErr}</p>}
              </Field>
              {/* One grid cell for the category and, under "אחר", the host's own
                  word (168): a cell that comes and goes would reflow every pair
                  below it. The box sits OUTSIDE the Field so "קטגוריה" keeps
                  naming the select — a Field with two controls labels a group. */}
              <div>
                <Field label="קטגוריה">
                  <select className={base.select} value={form.category}
                    onChange={e => setForm(p => ({ ...p, category: e.target.value }))}>
                    {VENDOR_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </select>
                </Field>
                {form.category === "other" && (
                  <input className={[base.input, styles.otherInput].join(" ")} value={form.categoryText}
                    placeholder="מה הספק? למשל: קונדיטוריה"
                    aria-label="סוג הספק (אחר)"
                    onChange={e => setForm(p => ({ ...p, categoryText: e.target.value }))} />
                )}
              </div>
              <Field label="איש קשר" hint="אופציונלי">
                <input className={base.input} value={form.contact}
                  onChange={e => setForm(p => ({ ...p, contact: e.target.value }))} />
              </Field>
              <Field label="טלפון" hint="אופציונלי">
                {/* The dial pad, not the Hebrew keyboard (192 DP-15, M-18); LTR so
                    the digits read in order. */}
                <input className={base.input} value={form.phone} placeholder="052-1234567"
                  type="tel" inputMode="tel" autoComplete="tel" dir="ltr"
                  onChange={e => setForm(p => ({ ...p, phone: e.target.value }))} />
              </Field>
              {/* In the quotes tab the choice is only "asked" vs "got an offer";
                  closing and dropping are the row's own buttons. A closed
                  supplier has no status to pick. */}
              {quotesView && (
                <Field label="מה המצב">
                  <select className={base.select} value={form.status}
                    onChange={e => setForm(p => ({ ...p, status: e.target.value }))}>
                    {VENDOR_STATUSES.filter(s => isOpen({ status: s.value })).map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                  </select>
                </Field>
              )}
              <Field label={quotesView ? "המחיר בהצעה" : "מחיר מוסכם"} hint="₪ — אופציונלי">
                <input className={base.input} value={form.price} inputMode="numeric"
                  onChange={e => setForm(p => ({ ...p, price: e.target.value }))} />
              </Field>
              {/* Money paid belongs to a supplier you closed, not to an offer. */}
              {!quotesView && (
                <Field label="שולם עד כה" hint="₪ — אופציונלי">
                  <input className={base.input} value={form.paid} inputMode="numeric"
                    onChange={e => setForm(p => ({ ...p, paid: e.target.value }))} />
                </Field>
              )}
              {!quotesView && (
                <Field label="מצב תשלום">
                  <select className={base.select} value={form.payment}
                    onChange={e => setForm(p => ({ ...p, payment: e.target.value }))}>
                    {PAYMENT_STATUSES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                  </select>
                </Field>
              )}
            </div>
            <Field label="הערה" hint="אופציונלי">
              <input className={base.input} value={form.note} placeholder={quotesView ? "מה כולל, עד מתי ההצעה בתוקף…" : "מה סוכם, מה נשאר לברר…"}
                onChange={e => setForm(p => ({ ...p, note: e.target.value }))} />
            </Field>
            <div className={styles.formActions}>
              <button className={base.btnPrimary} onClick={save}>{editId ? "שמרו" : "הוסיפו"}</button>
              <button className={[base.btnSm, base.btnGhost].join(" ")}
                onClick={() => { setAdding(false); setEditId(null); resetForm(); }}>ביטול</button>
            </div>
          </div>
        )}

        {quotesView ? (
          <>
            {open.length === 0 && !adding && (
              <EmptyState
                mark="quotes"
                title="אוספים הצעות?"
                text="הוסיפו כל הצעה שקיבלתם — צלם, די-ג׳יי, אולם. ההצעות מסתדרות לפי קטגוריה, הכי משתלמת למעלה, וכשתסגרו — לחיצה אחת מעבירה לספקים הסגורים."
              />
            )}
            <div data-tour="vendors.list" className={styles.groups}>
              {groups.map(g => {
                const priced = g.list.filter(v => parseAmount(v.price) > 0);
                const cheapest = priced.length >= 2 ? priced[0].id : null;
                return (
                  <section key={g.label} className={styles.group} aria-label={g.label}>
                    <h3 className={styles.groupHead}>{g.label} <span className={styles.groupN}>· {g.list.length === 1 ? "הצעה אחת" : `${g.list.length} הצעות`}</span></h3>
                    <div className={styles.list}>
                      {g.list.map(v => {
                        const st = vendorStatus(v.status);
                        return (
                          <div key={v.id} className={[styles.row, v.id === cheapest ? styles.rowBest : ""].filter(Boolean).join(" ")}>
                            <div className={styles.rowMain}>
                              <div className={styles.rowTop}>
                                <span className={styles.name}>{v.name}</span>
                                <span className={[styles.tag, styles["tone_" + st.tone]].join(" ")}>{st.label}</span>
                                {v.id === cheapest && <span className={[styles.tag, styles.tone_ok].join(" ")}>הכי משתלמת</span>}
                              </div>
                              {contactLine(v)}
                              {v.note && <p className={styles.note}>{v.note}</p>}
                            </div>
                            <div className={styles.rowMoney}>
                              {parseAmount(v.price) > 0
                                ? <span className={styles.price}>{ils(parseAmount(v.price))}</span>
                                : <span className={styles.noPrice}>בלי מחיר עדיין</span>}
                            </div>
                            <div className={styles.rowActions}>
                              <button className={styles.actBtn} onClick={() => closeDeal(v)}><Icon name="check" size={13} /> סגרנו</button>
                              <button className={styles.textBtn} onClick={() => setStatus(v.id, "declined")}>לא ממשיכים</button>
                              {filesToggle(v)}
                              <button className={styles.iconBtn} onClick={() => startEdit(v)} aria-label={`עריכת ${v.name}`}><Icon name="edit" size={15} /></button>
                              <button className={styles.iconBtn} onClick={() => remove(v.id)} aria-label={`מחיקת ${v.name}`}><Icon name="close" size={15} /></button>
                            </div>
                            {filesPanel(v)}
                          </div>
                        );
                      })}
                    </div>
                    {/* 175 — a suggested supplier, filed with photography
                        when the host already collects offers there. */}
                    {g.label === PHOTO_LABEL && <UnicaCard screen="quotes" ev={ev} level={4} />}
                  </section>
                );
              })}
            </div>
            {!groups.some(g => g.label === PHOTO_LABEL) && <UnicaCard screen="quotes" ev={ev} />}

            {declined.length > 0 && (
              <div className={styles.declined}>
                <button type="button" className={styles.declinedToggle} aria-expanded={showDeclined} onClick={() => setShowDeclined(s => !s)}>
                  <Icon name={showDeclined ? "chevronUp" : "chevronDown"} size={14} /> לא ממשיכים ({declined.length})
                </button>
                {showDeclined && (
                  <div className={styles.list}>
                    {declined.map(v => (
                      <div key={v.id} className={[styles.row, styles.rowOff].join(" ")}>
                        <div className={styles.rowMain}>
                          <div className={styles.rowTop}>
                            <span className={styles.name}>{v.name}</span>
                            <span className={styles.cat}>{vendorCategoryLabel(v)}</span>
                          </div>
                        </div>
                        <div className={styles.rowMoney}>
                          {parseAmount(v.price) > 0 && <span className={styles.price}>{ils(parseAmount(v.price))}</span>}
                        </div>
                        <div className={styles.rowActions}>
                          <button className={styles.textBtn} onClick={() => setStatus(v.id, "quoted")}>החזירו להצעות</button>
                          <button className={styles.iconBtn} onClick={() => remove(v.id)} aria-label={`מחיקת ${v.name}`}><Icon name="close" size={15} /></button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <>
            {booked.length === 0 && !adding && (
              <EmptyState
                mark="vendors"
                title="עוד לא סגרתם עם אף ספק"
                text="סגרתם עם אולם, צלם או די-ג׳יי? הוסיפו אותו כאן ועקבו כמה שולם וכמה נשאר. הצעות שעוד פתוחות — בלשונית ״הצעות מחיר״."
              />
            )}
            {booked.length > 0 && (
              <div data-tour="vendors.list" className={styles.list}>
                {booked.map(v => {
                  const pay = shownPayment(v.payment, parseAmount(v.price), parseAmount(v.paid));
                  const due = amountDue(v.payment, parseAmount(v.price), parseAmount(v.paid));
                  const over = parseAmount(v.price) > 0 ? parseAmount(v.paid) - parseAmount(v.price) : 0;
                  return (
                    <div key={v.id} className={styles.row}>
                      <div className={styles.rowMain}>
                        <div className={styles.rowTop}>
                          <span className={styles.name}>{v.name}</span>
                          <span className={styles.cat}>{vendorCategoryLabel(v)}</span>
                        </div>
                        {contactLine(v)}
                        {v.note && <p className={styles.note}>{v.note}</p>}
                      </div>
                      <div className={styles.rowMoney}>
                        {parseAmount(v.price) > 0 && (
                          <>
                            <span className={styles.price}>{ils(parseAmount(v.price))}</span>
                            <span className={[styles.tag, styles["tone_" + pay.tone]].join(" ")}>{pay.label}</span>
                            {due > 0 && <span className={styles.due}>נותר {ils(due)}</span>}
                            {over > 0 && <span className={styles.due}>שולם {ils(over)} יותר מהמחיר</span>}
                          </>
                        )}
                      </div>
                      <div className={styles.rowActions}>
                        <button className={styles.textBtn} onClick={() => setStatus(v.id, "quoted")}>החזירו להצעות</button>
                        {filesToggle(v)}
                        <button className={styles.iconBtn} onClick={() => startEdit(v)} aria-label={`עריכת ${v.name}`}><Icon name="edit" size={15} /></button>
                        <button className={styles.iconBtn} onClick={() => remove(v.id)} aria-label={`מחיקת ${v.name}`}><Icon name="close" size={15} /></button>
                      </div>
                      {filesPanel(v)}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
