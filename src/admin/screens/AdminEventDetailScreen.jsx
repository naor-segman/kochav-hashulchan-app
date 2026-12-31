import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import TableGlyph from "../../components/ui/TableGlyph.jsx";
import AdminPageHeader from "../components/AdminPageHeader.jsx";
import InlineConfirm from "../components/InlineConfirm.jsx";
import NotMigrated from "../components/NotMigrated.jsx";
import { RotateLinkRow, TransferEventRow, ExportGuestsRow, DeleteEventRow, SyncStatusSection } from "../components/EventSupportTools.jsx";
import { EventVersionsSection } from "../components/EventHistory.jsx";
import { EventManagersSection } from "../components/EventManagers.jsx";
import EventRecordsControl from "../components/EventRecordsControl.jsx";
import { ControlRow, DisabledRow, NoteEditor } from "../components/ControlRows.jsx";
import { useAdminQuery } from "../lib/useAdminQuery.js";
import { rpc, rpcErrorMessage } from "../lib/adminRpc.js";
import { useUndo, UNDO_MS } from "../lib/undoContext.js";
import { getPlanLabel } from "../lib/planConfig.js";
import { auditLabel } from "../lib/auditLabels.js";
import { aiKindLabel } from "../lib/aiCost.js";
import { guestPageLinks, STAFF_LINKS } from "../lib/adminUrls.js";
import { daysPhrase, formatBytes, formatCount, formatDate, formatDateTime, maskPhone } from "../lib/adminFormat.js";
import { aiSummary, flagWords, sideWords } from "../lib/eventDetail.js";
import s from "./adminScreen.module.css";
import c from "../components/ControlRows.module.css";
import styles from "./AdminEventDetailScreen.module.css";

const HELP = {
  see: ["מצב האירוע במילים: אורחים, אישורי הגעה, הושבה וזיהויי AI", "השולחנות ודפי האורחים — בלי שמות", "את רשימת האורחים רואים רק בלחיצה, והצפייה נרשמת ביומן"],
  change: ["זיהויי AI נוספים לאירוע הזה (אפשר לבטל מיד)", "חבילה לאירוע הזה — דרך דף הלקוח", "מספר הרשומות לאירוע הזה (נרשם ביומן). כל רשומה נספרת, גם מי שלא מגיע; ב-100% הלקוח לא יכול להוסיף רשומות חדשות, רק לערוך", "הערה פנימית — רק מנהלים רואים אותה",
    "החלפת קישור שדלף, רשימת האורחים לקובץ, העברת האירוע לחשבון אחר",
    "שחזור האירוע לגרסה קודמת, 30 יום אחורה (המצב של עכשיו נשמר קודם)"],
  code: ["עריכת תוכן האירוע — אף פעם מכאן: האירוע שייך ללקוח", "מתנות באשראי וסגירת דפי האורחים — עוד לא נבנו"],
};
const SOURCE = { manual: "ניתן ידנית", manual_account: "ניתן ידנית לכל החשבון", paid: "תשלום" };
const GUEST_PAGE = 100;

/**
 * אירוע (spec §4.5) — admin_event_detail(id): no payload, no guest names. The
 * guest list is one deliberate, logged click away (admin_event_guests).
 */
export default function AdminEventDetailScreen() {
  const { eventId } = useParams();
  const q = useAdminQuery("admin_event_detail", { p_id: eventId }, { pollMs: 0 });
  const ev = q.data;

  if (q.loading) return <p className={s.loading} role="status">טוענים…</p>;
  if (!ev) {
    return (
      <>
        <AdminPageHeader title="אירוע" modes="control" />
        {q.error?.kind === "notMigrated" ? <NotMigrated /> : (
          <div className={s.errorBox} role="alert">
            <p className={s.errorText}>{rpcErrorMessage(q.error)}</p>
            {q.error?.kind !== "notFound" && <button type="button" className={s.btn} onClick={q.reload}>נסו שוב</button>}
            <Link to="/admin/events" className={s.sectionMore}>לרשימת האירועים</Link>
          </div>
        )}
      </>
    );
  }

  const ai = aiSummary(ev.ai);
  const plan = ev.plan?.plan || "free";
  return (
    <>
      <AdminPageHeader title={ev.name || "אירוע בלי שם"} modes={["control", "view"]}
        explainer="מה קורה באירוע הזה, ומה אפשר לתת לו. את תוכן האירוע רק הלקוח עורך."
        updatedAt={q.updatedAt} onRefresh={q.reload} refreshing={q.refreshing} help={HELP} />
      <div className={styles.idLine}>
        <span>{ev.type || "סוג לא ידוע"}</span>
        <span>{ev.date ? <><bdi dir="ltr">{formatDate(ev.date)}</bdi> · {daysPhrase(ev.days)}</> : "בלי תאריך"}</span>
        {ev.venue && <span>{ev.venue}</span>}
        {ev.owner && (
          <Link to={`/admin/customers/${ev.owner.id}`} className={styles.owner}>
            <bdi dir="ltr">{ev.owner.email || ev.owner.full_name || "הלקוח"}</bdi>
          </Link>
        )}
        <span className={`${s.tag} ${plan !== "free" ? s.tagAdmin : ""}`}>
          {getPlanLabel(plan)}{ev.plan?.source ? ` · ${SOURCE[ev.plan.source] ?? ""}` : ""}
        </span>
      </div>
      {q.error && <p className={styles.stale} role="status">הרענון האחרון לא הצליח: {rpcErrorMessage(q.error)}</p>}

      <ul className={styles.strip} aria-label="מצב האירוע">
        <li>אורחים: {formatCount(ev.guest_count ?? 0)}</li>
        {/* "N מתוך M" never breaks between its numbers: on a phone the strip
            wrapped "312" onto its own line, under the 140 (measured, 390px). */}
        <li>אישרו הגעה: <span className={styles.nowrap}>{formatCount(ev.counts?.rsvp_yes_guests ?? 0)} מתוך {formatCount(ev.guest_count ?? 0)}</span></li>
        <li>הושבו: {formatCount(Math.round(Number(ev.seated_pct) || 0))}%</li>
        <li>זיהויי AI: <span className={styles.nowrap}>{formatCount(ai.used)} מתוך {formatCount(ai.cap)}</span></li>
      </ul>

      <div className={styles.columns}>
        <aside className={styles.side} aria-labelledby="switches-h">
          <section className={s.section}>
            <h2 id="switches-h" className={s.sectionTitle}>מתגים לאירוע</h2>
            <div className={c.actions}>
              <AiBonus ev={ev} ai={ai} onChanged={q.reload} />
              <EventRecordsControl eventId={ev.id} onChanged={q.reload} />
              <ControlRow title="חבילה">
                <p className={c.why}>
                  {getPlanLabel(plan)}{ev.plan?.source ? ` — ${SOURCE[ev.plan.source] ?? ""}` : plan === "free" ? " — לא נקנתה חבילה" : ""}
                </p>
                {ev.owner && <p className={c.why}>ללקוח ששילם לכם ישירות, או במתנה. לא גובה כסף.</p>}
                {ev.owner && (
                  <Link to={`/admin/customers/${ev.owner.id}?grant=${ev.id}`} className={styles.linkBtn}>פתיחת חבילה בתשלום</Link>
                )}
              </ControlRow>
              {(ev.flags ?? []).map((f) => <FlagControl key={f.key} eventId={ev.id} flag={f} onChanged={q.reload} />)}
              <RotateLinkRow ev={ev} onChanged={q.reload} />
              <ExportGuestsRow ev={ev} />
              <TransferEventRow ev={ev} onChanged={q.reload} />
              <DeleteEventRow ev={ev} paid={plan !== "free"} onChanged={q.reload} />
              <DisabledRow title="מתנות באשראי" why="עוד לא נבנה, תלוי בספק הסליקה (41) ובמודל (145)." />
              <DisabledRow title="סגירת דפי האורחים" why="נבנה כשנחליט (186)." />
              <NoteEditor type="event" id={ev.id} note={ev.note} onChanged={q.reload} label="הערה על האירוע" srLabel="הערה פנימית על האירוע" />
            </div>
          </section>
          <EventAudit audit={ev.audit} eventId={ev.id} />
        </aside>

        <div className={styles.main}>
          <TablesSection tables={ev.tables} count={ev.table_count} />
          <GuestPagesSection ev={ev} />
          <GuestsSection eventId={ev.id} />
          <SyncStatusSection eventId={ev.id} />
          <EventVersionsSection eventId={ev.id} onChanged={q.reload} />
          <EventManagersSection eventId={ev.id} />
          <details className={`${s.section} ${styles.tech}`}>
            <summary className={styles.techSummary}>פרטים טכניים</summary>
            <dl className={styles.kv}>
              <dt>מזהה בענן</dt><dd><code dir="ltr">{ev.id}</code></dd>
              <dt>מזהה במכשיר</dt><dd><code dir="ltr">{ev.local_id || "—"}</code></dd>
              <dt>גרסה</dt><dd>{formatCount(ev.version)}</dd>
              <dt>נוצר</dt><dd><bdi dir="ltr">{formatDateTime(ev.created_at)}</bdi></dd>
              <dt>עודכן</dt><dd><bdi dir="ltr">{formatDateTime(ev.updated_at)}</bdi></dd>
              <dt>גודל</dt><dd><bdi dir="ltr">{formatBytes(ev.payload_bytes)}</bdi> מתוך <bdi dir="ltr">{formatBytes(ev.payload_cap)}</bdi></dd>
            </dl>
          </details>
        </div>
      </div>
    </>
  );
}

// ── the switch column ───────────────────────────────────────────────────────

const STEPS = [5, 10, 20];

/** זיהויי AI נוספים (tier 1): +5 / +10 / +20 or a total, before → after, אישור, 10 s undo. */
function AiBonus({ ev, ai, onChanged }) {
  const showUndo = useUndo();
  const [next, setNext] = useState(null);       // the bonus to set, while confirming
  const [custom, setCustom] = useState("");
  const [err, setErr] = useState(null);
  const [done, setDone] = useState("");

  function propose(n) {
    setDone("");
    if (!Number.isInteger(n) || n < 0 || n > 1000) { setErr("התוספת צריכה להיות בין 0 ל־1000"); return; }
    if (n === ai.bonus) { setErr("זו כבר התוספת של האירוע."); return; }
    setErr(null);
    setNext(n);
  }
  const customN = custom.trim() === "" ? null : Number(custom);

  return (
    <ControlRow title="זיהויי AI נוספים" open={next !== null} testId="ai-bonus">
      <p className={c.why}>
        נוצלו {formatCount(ai.used)} מתוך {formatCount(ai.cap)} · תוספת: {formatCount(ai.bonus)}
      </p>
      {ai.kinds.length > 0 && (
        <ul className={styles.kinds}>
          {ai.kinds.map((k) => <li key={k.kind}>{aiKindLabel(k.kind)}: {formatCount(k.used)} מתוך {formatCount(ai.cap)}</li>)}
        </ul>
      )}
      {ev.ai?.bonus_note && <p className={c.why}>הערה: {ev.ai.bonus_note}</p>}
      {done && next === null && <p className={c.ok} role="status">{done}</p>}
      {next === null ? (
        <>
          <div className={c.segment} role="group" aria-label="הוספת זיהויים">
            {STEPS.map((n) => (
              <button key={n} type="button" className={c.segBtn} onClick={() => propose(Math.min(ai.bonus + n, 1000))}
                aria-label={`הוספת ${n} זיהויים`}>+{n}</button>
            ))}
          </div>
          <div className={c.row}>
            <label className={c.field}>
              <span>תוספת כוללת (0 עד 1000)</span>
              <input className={c.input} type="number" inputMode="numeric" min={0} max={1000} step={1} dir="ltr"
                value={custom} onChange={(e) => { setCustom(e.target.value); setErr(null); }} />
            </label>
            <button type="button" className={s.btn} onClick={() => propose(customN)} disabled={customN === null}>המשך</button>
          </div>
          {ai.bonus > 0 && <button type="button" className={c.textBtn} onClick={() => propose(0)}>החזרה לברירת המחדל (בלי תוספת)</button>}
          {err && <p className={c.bad} role="alert">{err}</p>}
        </>
      ) : (
        <InlineConfirm title="זיהויי AI לאירוע הזה, מכל סוג"
          before={`${formatCount(ai.cap)} זיהויים`} after={`${formatCount(ai.base + next)} זיהויים`}
          note noteLabel="למה (לא חובה, נשמר ביומן)"
          onCancel={() => setNext(null)}
          onConfirm={(note) => rpc("admin_set_ai_bonus", { p_event: ev.id, p_extra: next, p_note: note })}
          onDone={(res) => {
            setNext(null);
            setCustom("");
            setDone(next === 0 ? "התוספת הוסרה." : `נוספו זיהויים: עכשיו ${formatCount(res?.cap ?? ai.base + next)} לכל סוג.`);
            onChanged();
            if (res?.audit_id) {
              showUndo({ message: "הזיהויים עודכנו", ms: UNDO_MS.tier1, undo: () => rpc("admin_undo", { p_audit_id: res.audit_id }),
                onUndone: () => { setDone(""); onChanged(); } });
            }
          }} />
      )}
    </ControlRow>
  );
}

/**
 * One switch from flag_catalog (spec §4.5, D2/D3): three positions —
 * "ברירת מחדל | פתוח | סגור" for a yes/no, "ברירת מחדל" or a number for a
 * number — and the effective state beside it. Rendered from the server's
 * `flags`, so a key added to the catalog appears here with no code change.
 */
function FlagControl({ eventId, flag, onChanged }) {
  const showUndo = useUndo();
  const [next, setNext] = useState(undefined);  // undefined = not confirming; null = back to default
  const [num, setNum] = useState("");
  const [err, setErr] = useState(null);
  const isDefault = flag.value === null || flag.value === undefined;
  const effective = `${flagWords(flag.kind, flag.effective)}${isDefault ? " (ברירת מחדל)" : ""}`;
  const afterWords = (v) => (v === null ? `${flagWords(flag.kind, flag.default)} (ברירת מחדל)` : flagWords(flag.kind, v));
  const choose = (v) => { setErr(null); if (v === flag.value || (v === null && isDefault)) return; setNext(v); };

  const positions = flag.kind === "bool"
    ? [{ v: null, label: "ברירת מחדל" }, { v: true, label: "פתוח" }, { v: false, label: "סגור" }]
    : [{ v: null, label: "ברירת מחדל" }];
  const pressed = (v) => (v === null ? isDefault : flag.value === v);

  return (
    <ControlRow title={flag.label_he || flag.key} open={next !== undefined} testId={`flag-${flag.key}`}>
      {flag.help_he && <p className={c.why}>{flag.help_he}</p>}
      <p className={styles.effective}>בפועל: <strong>{effective}</strong></p>
      {next === undefined ? (
        <>
          <div className={c.segment} role="group" aria-label={flag.label_he || flag.key}>
            {positions.map((p) => (
              <button key={String(p.v)} type="button" className={c.segBtn} aria-pressed={pressed(p.v)} onClick={() => choose(p.v)}>{p.label}</button>
            ))}
          </div>
          {flag.kind === "int" && (
            <div className={c.row}>
              <label className={c.field}>
                <span>{flag.min_int !== null && flag.max_int !== null ? `מספר (${flag.min_int} עד ${flag.max_int})` : "מספר"}</span>
                <input className={c.input} type="number" inputMode="numeric" step={1} dir="ltr" value={num}
                  min={flag.min_int ?? undefined} max={flag.max_int ?? undefined}
                  onChange={(e) => { setNum(e.target.value); setErr(null); }} />
              </label>
              <button type="button" className={s.btn} disabled={num.trim() === ""} onClick={() => {
                const n = Number(num);
                if (!Number.isInteger(n) || (flag.min_int !== null && n < flag.min_int) || (flag.max_int !== null && n > flag.max_int)) {
                  setErr(`הערך מחוץ לטווח (${flag.min_int ?? "…"} עד ${flag.max_int ?? "…"})`);
                  return;
                }
                choose(n);
              }}>המשך</button>
            </div>
          )}
          {err && <p className={c.bad} role="alert">{err}</p>}
          {flag.note && <p className={c.why}>הערה: {flag.note}</p>}
        </>
      ) : (
        <InlineConfirm title={flag.label_he || flag.key} before={effective} after={afterWords(next)}
          note noteLabel="למה (לא חובה, נשמר ביומן)"
          onCancel={() => setNext(undefined)}
          onConfirm={(note) => rpc("admin_set_event_flag", { p_event: eventId, p_key: flag.key, p_value: next, p_note: note })}
          onDone={(res) => {
            setNext(undefined);
            setNum("");
            onChanged();
            if (res?.audit_id) {
              showUndo({ message: "המתג עודכן", ms: UNDO_MS.tier1, undo: () => rpc("admin_undo", { p_audit_id: res.audit_id }), onUndone: onChanged });
            }
          }} />
      )}
    </ControlRow>
  );
}

function EventAudit({ audit, eventId }) {
  const list = audit ?? [];
  return (
    <section className={`${s.section} ${styles.auditBox}`} aria-labelledby="ev-audit-h">
      <div className={s.sectionHead}>
        <h2 id="ev-audit-h" className={s.sectionTitle}>פעולות מנהל על האירוע</h2>
        <Link to={`/admin/audit?target=event:${eventId}`} className={s.sectionMore}>לכל היומן</Link>
      </div>
      {list.length === 0 ? <p className={s.muted}>עוד לא נעשו פעולות מנהל על האירוע הזה.</p> : (
        <ul className={s.list}>
          {list.slice(0, 5).map((a) => (
            <li key={a.id} className={styles.plainRow}>
              <span className={s.stack}>
                <span className={s.rowMain}>{auditLabel(a.action)}</span>
                <span className={s.muted}><bdi dir="ltr">{formatDateTime(a.at)}</bdi> · <bdi dir="ltr" className={s.email}>{a.actor_email || "מנהל"}</bdi>{a.note ? ` · ${a.note}` : ""}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ── the main column ─────────────────────────────────────────────────────────

function TablesSection({ tables, count }) {
  const list = tables ?? [];
  return (
    <section className={s.section} aria-labelledby="tables-h">
      <h2 id="tables-h" className={s.sectionTitle}>השולחנות ({formatCount(count ?? list.length)})</h2>
      {list.length === 0 ? <p className={s.muted}>עוד אין שולחנות באירוע.</p> : (
        <ul className={styles.tables}>
          {list.map((t) => {
            const over = t.capacity > 0 && t.seated > t.capacity;
            return (
              <li key={t.id} className={styles.table}>
                <TableGlyph shape={t.shape || "round"} capacity={t.capacity || 1} taken={t.seated} size={36} />
                <span className={styles.tableName}>{t.name || "שולחן בלי שם"}</span>
                <span className={`${styles.tableCount} ${over ? styles.over : ""}`}>
                  {formatCount(t.seated)} מתוך {formatCount(t.capacity)}{over ? " · מעל המקומות" : ""}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function GuestPagesSection({ ev }) {
  const links = guestPageLinks(ev.guest_tokens ?? {});
  return (
    <section className={s.section} aria-labelledby="pages-h">
      <h2 id="pages-h" className={s.sectionTitle}>דפי האורחים</h2>
      <ul className={s.list}>
        {links.map((l) => (
          <li key={l.key} className={styles.pageRow}>
            <span className={s.stack}>
              <span className={s.rowMain}>{l.label}</span>
              <span className={s.muted}>
                {l.url ? "פעיל" : "לא נוצר"}
                {l.key === "site" && l.url && !ev.site_enabled ? " · האתר כבוי אצל הלקוח" : ""}
              </span>
            </span>
            {l.url && <a href={l.url} target="_blank" rel="noopener noreferrer" className={styles.linkBtn}>פתיחה כמו אורח</a>}
          </li>
        ))}
        {STAFF_LINKS.map((l) => (
          <li key={l.key} className={styles.pageRow}>
            <span className={s.stack}>
              <span className={s.rowMain}>{l.label}</span>
              <span className={s.muted}>{ev.tokens?.[l.tokenKey] ? "פעיל" : "לא נוצר"} · קישור לצוות, לא נפתח מכאן</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Hidden until asked; the reveal is logged (admin_event_guests → guests.view). */
function GuestsSection({ eventId }) {
  const [step, setStep] = useState("hidden");   // hidden | confirm | shown
  const [data, setData] = useState(null);
  const [shown, setShown] = useState(GUEST_PAGE);
  const [phones, setPhones] = useState(() => new Set());
  const guests = data?.guests ?? [];
  return (
    <section className={s.section} aria-labelledby="guests-h">
      <h2 id="guests-h" className={s.sectionTitle}>רשימת האורחים</h2>
      {step === "hidden" && (
        <>
          <p className={s.muted}>שמות וטלפונים של אורחים הם מידע של הלקוח. הם מוסתרים, וכל הצגה נרשמת ביומן הפעולות.</p>
          <button type="button" className={`${s.btn} ${styles.reveal}`} onClick={() => setStep("confirm")}>הצגת רשימת האורחים (נרשם ביומן)</button>
        </>
      )}
      {step === "confirm" && (
        <InlineConfirm title="להציג את רשימת האורחים? הצפייה תירשם ביומן." confirmLabel="הצגה"
          note noteLabel="סיבה (לא חובה, נשמרת ביומן)"
          onCancel={() => setStep("hidden")}
          onConfirm={(reason) => rpc("admin_event_guests", { p_id: eventId, p_reason: reason })}
          onDone={(res) => { setData(res); setStep("shown"); }} />
      )}
      {step === "shown" && (
        guests.length === 0 ? <p className={s.muted}>אין אורחים ברשימה.</p> : (
          <>
            <p className={s.muted}>{formatCount(guests.length)} שורות · הצפייה נרשמה ביומן.</p>
            <ul className={s.list} data-testid="guest-list">
              {guests.slice(0, shown).map((g, i) => (
                <li key={i} className={styles.guestRow}>
                  <span className={s.stack}>
                    <span className={s.rowMain}>{g.name || "בלי שם"}{g.count > 1 ? ` · ${formatCount(g.count)} מקומות` : ""}</span>
                    <span className={s.muted}>
                      {[sideWords(data.labels, g.side), g.group, g.table ? `שולחן: ${g.table}` : "לא הושב"].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  {g.phone && (
                    <span className={styles.phone}>
                      <bdi dir="ltr" data-testid="guest-phone">{phones.has(i) ? g.phone : maskPhone(g.phone)}</bdi>
                      {!phones.has(i) && (
                        <button type="button" className={c.textBtn} onClick={() => setPhones((p) => new Set(p).add(i))}>הצגת טלפון</button>
                      )}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {shown < guests.length && (
              <button type="button" className={s.btn} onClick={() => setShown((n) => n + GUEST_PAGE)}>הצגת עוד {formatCount(Math.min(GUEST_PAGE, guests.length - shown))}</button>
            )}
          </>
        )
      )}
    </section>
  );
}
