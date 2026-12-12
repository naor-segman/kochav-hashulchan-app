import { useEffect, useMemo, useRef, useState } from "react";
import Icon from "../components/ui/Icon.jsx";
import { uid } from "../utils/uid.js";
import { fmtDate } from "../utils/dateFormat.js";
import { TASK_PRIORITIES, TASK_STATUSES, TASK_CATEGORIES, starterTasks, seedTaskDue, localISODate, taskCategory } from "../data/taskTemplates.js";
import { timelineGroups, categoryGroups, ownerNames, isLate } from "../utils/taskGroups.js";
import EmptyState from "../components/ui/EmptyState.jsx";
import Field from "../components/ui/Field.jsx";
import PageHeader from "../components/ui/PageHeader.jsx";
import SectionLabel from "../components/ui/SectionLabel.jsx";
import StatPill from "../components/ui/StatPill.jsx";
import { useConfirm } from "../components/ui/useConfirm.jsx";
import base from "../styles/screenBase.module.css";
import styles from "./TasksScreen.module.css";

const EMPTY = { title: "", note: "", due: "", priority: "normal", category: "general", owner: "" };

// 170 — three ways to look at the same tasks. The timeline is the default: it
// answers "what do I have to do now, and what is coming".
const VIEWS = [
  { value: "timeline", label: "ציר זמן" },
  { value: "category", label: "לפי נושא" },
  { value: "status",   label: "לפי סטטוס" },
];
const VIEW_KEY = "tasks_view";
const readView = () => {
  try { const v = localStorage.getItem(VIEW_KEY); return VIEWS.some(x => x.value === v) ? v : "timeline"; }
  catch { return "timeline"; }
};
// Quick deadlines under the date field, counted back from the event (170,
// owner 8.12) — so a task gets a place on the timeline without arithmetic.
const QUICK_DUE = [
  { days: 30, label: "חודש לפני" },
  { days: 14, label: "שבועיים לפני" },
  { days: 7,  label: "שבוע לפני" },
  { days: 1,  label: "יום לפני" },
];
// Calendar arithmetic from the local parts — never ms or toISOString (bug class 2).
const daysBefore = (iso, days) => {
  const [y, m, d] = iso.split("-").map(Number);
  return localISODate(new Date(y, m - 1, d - days));
};
const catLabel = t => TASK_CATEGORIES.find(c => c.value === taskCategory(t))?.label;
// toISOString() gives the UTC date, so between local midnight and 03:00 in
// Israel a task due yesterday was neither counted as overdue nor flagged.
const todayISO = () => localISODate();

export default function TasksScreen({ activeEvent: ev, patchEvent, showToast }) {
  const { confirm, dialog } = useConfirm();
  const [form,   setForm]   = useState(EMPTY);
  /* A refused save says why under the field (136 stage D, as on the guests
     screen) — it was a toast at the bottom, gone in three seconds. */
  const [titleErr, setTitleErr] = useState(null);
  const titleRef = useRef(null);
  const resetForm = () => { setForm(EMPTY); setTitleErr(null); };
  const [editId, setEditId] = useState(null);
  const [adding, setAdding] = useState(false);
  const [view, setViewState] = useState(readView);
  const setView = v => { setViewState(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* private mode */ } };
  const [who, setWho] = useState(null);           // the "באחריות" filter; null = everyone
  const [showDone, setShowDone] = useState(false);
  const [newName, setNewName] = useState(null);   // the "+ שם חדש" box; null = closed

  const allTasks = useMemo(() => Array.isArray(ev.tasks) ? ev.tasks : [], [ev.tasks]);
  const names = useMemo(() => ownerNames(allTasks), [allTasks]);
  const anyOwner = allTasks.some(t => (t.owner || "").trim());
  // A filter on a name no task carries any more would hide everything.
  const whoLive = who && allTasks.some(t => (t.owner || "").trim() === who) ? who : null;
  const tasks = useMemo(
    () => whoLive ? allTasks.filter(t => (t.owner || "").trim() === whoLive) : allTasks,
    [allTasks, whoLive],
  );
  const today = todayISO();
  const groups = useMemo(
    () => view === "category" ? categoryGroups(tasks) : timelineGroups(tasks, ev.date, today),
    [view, tasks, ev.date, today],
  );

  const byStatus = useMemo(() => {
    const groups = { todo: [], doing: [], done: [] };
    for (const t of tasks) (groups[t.status] || groups.todo).push(t);
    // Undated tasks sink below dated ones instead of sorting as "very early".
    const rank = t => (t.due ? t.due : "9999-12-31");
    for (const k of Object.keys(groups)) groups[k].sort((a, b) => rank(a).localeCompare(rank(b)));
    return groups;
  }, [tasks]);

  const done      = byStatus.done.length;
  const open      = tasks.length - done;
  const overdue   = tasks.filter(t => isLate(t, today)).length;

  const write = (fn) => patchEvent(e => ({ ...e, tasks: fn(Array.isArray(e.tasks) ? e.tasks : []) }));

  const saveForm = () => {
    const title = form.title.trim();
    // A name typed in the open "שם חדש" box is the choice, even if "הוספה"
    // was never pressed — it was dropped without a word (review, 8.12).
    const owner = ((newName ?? "").trim() || form.owner || "").trim();
    if (!title) { setTitleErr("שם המשימה לא יכול להיות ריק"); titleRef.current?.focus(); return; }
    if (editId) {
      write(list => list.map(t => t.id === editId ? { ...t, ...form, title, owner } : t));
      showToast("המשימה עודכנה ✓");
    } else {
      write(list => [...list, { id: uid(), ...form, title, owner, status: "todo", doneAt: null }]);
      showToast("המשימה נוספה ✓");
    }
    resetForm(); setEditId(null); setAdding(false); setNewName(null);
  };

  /* ✎ on a task while the form is already open re-filled a form ~2,000px up
     the page on a phone: nothing visible happened, and the host could edit the
     wrong task later (192 DP-06). autoFocus brought it into view only on
     mount. Every ✎ now brings the form into view and puts the cursor in its
     first field. */
  const formRef = useRef(null);
  const [editTick, setEditTick] = useState(0);
  useEffect(() => {
    if (!editTick) return;
    formRef.current?.scrollIntoView?.({ block: "start" });
    titleRef.current?.focus({ preventScroll: true });
  }, [editTick]);

  const startEdit = (t) => {
    setTitleErr(null);
    setEditId(t.id);
    setForm({ title: t.title, note: t.note || "", due: t.due || "", priority: t.priority || "normal",
              category: taskCategory(t), owner: (t.owner || "").trim() });
    setNewName(null);
    setAdding(true);
    setEditTick(n => n + 1);
  };

  const move = (id, status) =>
    write(list => list.map(t => t.id === id
      ? { ...t, status, doneAt: status === "done" ? Date.now() : null }
      : t));

  const remove = async (id) => {
    const t = tasks.find(x => x.id === id);
    if (!await confirm(`למחוק את "${t?.title ?? "המשימה"}"?`, { danger: true, confirmLabel: "מחקו" })) return;
    write(list => list.filter(x => x.id !== id));
    // Same as vendors: clear the open editor, or "שמרו" writes nothing and
    // still reports success.
    if (editId === id) { setEditId(null); setAdding(false); resetForm(); }
    showToast("המשימה נמחקה");
  };

  const loadStarter = () => {
    const rows = starterTasks(ev.type).map(r => ({
      id: uid(),
      title: r.title,
      note: "",
      due: seedTaskDue(ev.date, r.offset),
      priority: r.priority,
      category: r.category || "general",
      owner: "",
      status: "todo",
      doneAt: null,
    }));
    write(list => [...list, ...rows]);
    showToast(rows.length + " משימות נוספו — ערכו או מחקו לפי הצורך ✓");
  };

  const card = (t, { showCat = false } = {}) => {
    const late = isLate(t, today);
    return (
      <div key={t.id} className={[styles.task, t.status === "done" ? styles.taskDone : ""].filter(Boolean).join(" ")}>
        <div className={styles.taskTop}>
          <span className={[styles.prio, styles["prio_" + (t.priority || "normal")]].join(" ")} />
          <span className={styles.taskTitle}>{t.title}</span>
        </div>

        {t.note && <p className={styles.taskNote}>{t.note}</p>}

        <div className={styles.taskMeta}>
          {t.due && (
            <span className={[styles.due, late ? styles.dueLate : ""].filter(Boolean).join(" ")}>
              {late ? "באיחור · " : ""}{fmtDate(t.due)}
            </span>
          )}
          {t.status === "doing" && <span className={styles.doing}>בתהליך</span>}
          {showCat && <span className={styles.catTag}>{catLabel(t)}</span>}
          {/* "באחריות אני" reads wrong; "עליי" is what people say. */}
          {(t.owner || "").trim() && <span className={styles.ownerTag}>{t.owner.trim() === "אני" ? "עליי" : `באחריות: ${t.owner.trim()}`}</span>}
        </div>

        <div className={styles.taskActions}>
          {TASK_STATUSES.filter(s => s.value !== t.status).map(s => (
            <button key={s.value} className={styles.moveBtn} onClick={() => move(t.id, s.value)}>
              {s.value === "done"
                ? <><Icon name="check" size={13} /> הושלם</>
                : <><Icon name="arrowLeft" size={13} /> {s.label}</>}
            </button>
          ))}
          {/* Their own element so the touch stylesheet can give them
              a line of their own — see .taskIcons. On a mouse this
              is a plain flex child and changes nothing. */}
          <div className={styles.taskIcons}>
            <button className={styles.iconBtn} onClick={() => startEdit(t)} aria-label={`עריכת ${t.title}`}><Icon name="edit" size={15} /></button>
            <button className={styles.iconBtn} onClick={() => remove(t.id)} aria-label={`מחיקת ${t.title}`}><Icon name="close" size={15} /></button>
          </div>
        </div>
      </div>
    );
  };

  const pickOwner = n => setForm(p => ({ ...p, owner: p.owner === n ? "" : n }));
  const addName = () => {
    const n = (newName || "").trim();
    if (n) setForm(p => ({ ...p, owner: n }));
    setNewName(null);
  };
  // The form's own pick is offered even before any task carries it.
  const formNames = form.owner && !names.includes(form.owner) ? [...names, form.owner] : names;

  return (
    <div className={base.page}>
      {dialog}
      <PageHeader
        title="לוח משימות"
        mark="tasks"
        sub="כל מה שצריך לסגור לפני האירוע, במקום אחד."
        aside={
          <div className={base.pills}>
            <StatPill n={open} label="פתוחות" primary />
            <StatPill n={done} label="הושלמו" color={done > 0 ? "var(--green)" : undefined} />
            {overdue > 0 && <StatPill n={overdue} label="באיחור" color="var(--red)" />}
          </div>
        }
      />

      <div className={base.card}>
        <div data-tour="tasks.toolbar" className={styles.toolbar}>
          <button className={base.btnPrimary} onClick={() => { setAdding(true); setEditId(null); resetForm(); }}>
            <Icon name="plus" size={15} /> משימה חדשה
          </button>
          {allTasks.length === 0 && (
            <button data-tour="tasks.starter" className={base.btnSm} onClick={loadStarter}>
              טענו רשימת התחלה ל{ev.type && ev.type !== "אחר" ? ev.type : "אירוע"}
            </button>
          )}
          {done > 0 && (
            <button
              className={[base.btnSm, base.btnGhost].join(" ")}
              onClick={async () => {
                if (!await confirm(`למחוק ${done} משימות שהושלמו?`, { danger: true, confirmLabel: "מחקו" })) return;
                write(list => list.filter(t => t.status !== "done"));
                showToast("המשימות שהושלמו נמחקו");
              }}
            >
              נקו הושלמו ({done})
            </button>
          )}
        </div>

        {adding && (
          <div className={styles.formCard} ref={formRef}>
            <SectionLabel>{editId ? "עריכת משימה" : "משימה חדשה"}</SectionLabel>
            <div className={base.grid2}>
              <Field label="מה צריך לעשות" required>
                <input
                  className={base.input}
                  value={form.title}
                  autoFocus
                  placeholder="למשל: לסגור מספר מנות מול האולם"
                  onChange={e => { setForm(p => ({ ...p, title: e.target.value })); setTitleErr(null); }}
                  ref={titleRef}
                  aria-invalid={titleErr ? true : undefined}
                  aria-describedby={titleErr ? "task-err-title" : undefined}
                  onKeyDown={e => { if (e.key === "Enter") saveForm(); if (e.key === "Escape") { setAdding(false); setEditId(null); } }}
                />
                {titleErr && <p id="task-err-title" role="alert" className={base.fieldError}>{titleErr}</p>}
              </Field>
              <Field label="תאריך יעד" hint="אופציונלי">
                <input className={base.input} type="date" value={form.due}
                  onChange={e => setForm(p => ({ ...p, due: e.target.value }))} />
                {/^\d{4}-\d{2}-\d{2}$/.test(ev.date || "") && (
                  <div className={[styles.chips, styles.quickDue].join(" ")} role="group" aria-label="תאריך מהיר לפי האירוע">
                    {QUICK_DUE.map(q => ({ ...q, iso: daysBefore(ev.date, q.days) }))
                      // A date already behind us is no deadline.
                      .filter(q => q.iso >= today)
                      .map(q => (
                        <button key={q.days} type="button" aria-pressed={form.due === q.iso}
                          className={[styles.chip, styles.chipSm, form.due === q.iso ? styles.chipOn : ""].filter(Boolean).join(" ")}
                          onClick={() => setForm(p => ({ ...p, due: q.iso }))}>{q.label}</button>
                      ))}
                  </div>
                )}
              </Field>
              <Field label="עדיפות">
                <select className={base.select} value={form.priority}
                  onChange={e => setForm(p => ({ ...p, priority: e.target.value }))}>
                  {TASK_PRIORITIES.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </Field>
              <Field label="נושא">
                <select className={base.select} value={form.category}
                  onChange={e => setForm(p => ({ ...p, category: e.target.value }))}>
                  {TASK_CATEGORIES.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </Field>
              <Field label="הערה" hint="אופציונלי">
                <input className={base.input} value={form.note} placeholder="פרטים, מספר טלפון, סכום…"
                  onChange={e => setForm(p => ({ ...p, note: e.target.value }))} />
              </Field>
            </div>
            {/* "באחריות" — the names already used in this event, one tap each
                (owner, 7.12: "שהשם הזה ישמר ויוכלו רק ללחוץ לבחור אותו"). */}
            <div className={styles.ownerField} role="group" aria-label="באחריות">
              <span className={styles.ownerLabel}>באחריות</span>
              <div className={styles.chips}>
                {formNames.map(n => (
                  <button key={n} type="button" aria-pressed={form.owner === n}
                    className={[styles.chip, form.owner === n ? styles.chipOn : ""].filter(Boolean).join(" ")}
                    onClick={() => pickOwner(n)}>{n}</button>
                ))}
                {newName === null ? (
                  <button type="button" className={[styles.chip, styles.chipAdd].join(" ")} onClick={() => setNewName("")}>
                    <Icon name="plus" size={12} /> שם חדש
                  </button>
                ) : (
                  <span className={styles.newName}>
                    <input className={[base.input, styles.newNameInput].join(" ")} value={newName} autoFocus
                      aria-label="שם חדש" placeholder="למשל: נועה" maxLength={30}
                      onChange={e => setNewName(e.target.value)}
                      onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addName(); } if (e.key === "Escape") setNewName(null); }} />
                    <button type="button" className={base.btnSm} onClick={addName}>הוספה</button>
                  </span>
                )}
              </div>
            </div>
            <div className={styles.formActions}>
              <button className={base.btnPrimary} onClick={saveForm}>{editId ? "שמרו" : "הוסיפו"}</button>
              <button className={[base.btnSm, base.btnGhost].join(" ")}
                onClick={() => { setAdding(false); setEditId(null); resetForm(); setNewName(null); }}>ביטול</button>
            </div>
          </div>
        )}

        {allTasks.length === 0 && !adding && (
          <EmptyState
            mark="tasks"
            illustration="tasks"
            title="מה צריך לסגור עד האירוע?"
            text="הוסיפו משימה ראשונה, או טענו רשימת התחלה מותאמת לסוג האירוע וערכו אותה — וכל מה שצריך לזכור יהיה במקום אחד."
          />
        )}

        {allTasks.length > 0 && (
          <div className={styles.viewBar}>
            <div className={[base.seg, styles.viewSeg].join(" ")} role="group" aria-label="תצוגה" data-tour="tasks.views">
              {VIEWS.map(v => (
                <button key={v.value} type="button" aria-pressed={view === v.value}
                  className={[base.segBtn, view === v.value ? base.segActive : ""].filter(Boolean).join(" ")}
                  onClick={() => setView(v.value)}>{v.label}</button>
              ))}
            </div>
            {anyOwner && (
              <div className={styles.chips} role="group" aria-label="סינון לפי אחראי" data-tour="tasks.owners">
                <button type="button" aria-pressed={!whoLive}
                  className={[styles.chip, !whoLive ? styles.chipOn : ""].filter(Boolean).join(" ")}
                  onClick={() => setWho(null)}>כולם</button>
                {names.filter(n => allTasks.some(t => (t.owner || "").trim() === n)).map(n => (
                  <button key={n} type="button" aria-pressed={whoLive === n}
                    className={[styles.chip, whoLive === n ? styles.chipOn : ""].filter(Boolean).join(" ")}
                    onClick={() => setWho(whoLive === n ? null : n)}>{n}</button>
                ))}
              </div>
            )}
          </div>
        )}

        {allTasks.length > 0 && view !== "status" && (
          <div data-tour="tasks.board" className={styles.groups}>
            {!ev.date && view === "timeline" && (
              <p className={base.fieldHint}>אין לאירוע תאריך, אז המשימות מסודרות לפי חודש. הוסיפו תאריך בפרטי האירוע — ונראה כמה זמן לפני האירוע כל משימה.</p>
            )}
            {groups.length === 0 && <p className={styles.colEmpty}>{done ? "כל המשימות הושלמו 🎉" : "אין משימות"}</p>}
            {groups.map(g => (
              <section key={g.key} className={styles.group} aria-label={g.label} data-late={g.key === "late" ? "1" : undefined}>
                <h3 className={styles.groupHead}>{g.label} <span className={styles.groupN}>{g.list.length}</span></h3>
                <div className={styles.groupList}>
                  {g.list.map(t => card(t, { showCat: view === "timeline" }))}
                </div>
              </section>
            ))}
            {done > 0 && (
              <div className={styles.doneFold}>
                <button type="button" className={styles.doneToggle} aria-expanded={showDone} onClick={() => setShowDone(x => !x)}>
                  <Icon name={showDone ? "chevronUp" : "chevronDown"} size={14} /> הושלמו ({done})
                </button>
                {showDone && <div className={styles.groupList}>{byStatus.done.map(t => card(t, { showCat: true }))}</div>}
              </div>
            )}
          </div>
        )}

        {allTasks.length > 0 && view === "status" && (
          <div data-tour="tasks.board" className={styles.board}>
            {TASK_STATUSES.map(col => (
              <div key={col.value} className={styles.column} data-state={col.value}>
                <div className={styles.colHead}>
                  {col.label}
                  <span
                    className={styles.colCount}
                    data-empty={byStatus[col.value].length === 0 ? "1" : undefined}
                  >
                    {byStatus[col.value].length}
                  </span>
                </div>

                {byStatus[col.value].length === 0 && (
                  <p className={styles.colEmpty}>אין משימות</p>
                )}

                {byStatus[col.value].map(t => card(t, { showCat: true }))}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
