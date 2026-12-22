import { useEffect, useMemo, useRef, useState } from "react";
import { useRestoreFocus } from "../../hooks/useRestoreFocus.js";
import InfoTip from "../ui/InfoTip.jsx";
import {
  normalizeGroupPrefs, toggleFill, setPlace, canFill, placeOptions, placeText, wishOf, GROUP_PREFS_HELP,
} from "../../utils/groupPrefs.js";
import { tablesInOrder } from "../../utils/tableOrder.js";
import base from "../../styles/screenBase.module.css";
import sheet from "./TableSheet.module.css";
import styles from "./GroupPrefs.module.css";

/**
 * 160 — the host's wishes about GROUPS (owner, 7.12: "כמו משחק מחשב קליל";
 * "רק השלמות וחוסרים הכרחיים!"). Every group of the guest list is a chip; a
 * tap opens it: which table it sits at, which groups may fill its empty
 * seats, and whether it would rather sit near or far from the stage / dance
 * floor / bar. Chips, not a form — every tap applies at once.
 *
 * 195.4 (owner 22.12) — this is the "העדפות" part of "אילוצים והעדפות" now,
 * not a strip under the hall: "הם מחליטים עוגנים מרכזיים… המשפחה של אמא…
 * החברים בבר… וכל מי שהם לא הושיבו המערכת מסדרת לבד". The anchor — a group
 * at a table — is the table's own preference (`table.prefer`, 159 stage B),
 * so the seating engine already honours it; it is set from the group here
 * as well as from the table in the hall.
 */
export default function GroupPrefs({ ev, patchEvent }) {
  const [open, setOpen] = useState(null);
  const guests = useMemo(() => (ev.guests || []).filter(g => g.rsvp !== "declined"), [ev.guests]);
  // By NAME, both sides together — the way pairs and wishes are kept.
  const groups = useMemo(() => {
    const seats = new Map();
    for (const g of guests) {
      const k = (g.group || "").trim();
      if (k) seats.set(k, (seats.get(k) || 0) + (g.count || 1));
    }
    return [...seats].map(([name, n]) => ({ name, seats: n })).sort((a, b) => a.name.localeCompare(b.name, "he"));
  }, [guests]);
  if (!groups.length) return null;

  const prefs = normalizeGroupPrefs(ev.groupPrefs);
  const write = (fn) => patchEvent(e => ({ ...e, groupPrefs: fn(normalizeGroupPrefs(e.groupPrefs)) }));
  const partnersOf = (name) => prefs.fill.filter(p => p.includes(name)).map(p => (p[0] === name ? p[1] : p[0]));
  const current = groups.find(g => g.name === open);
  const tables = tablesInOrder(ev.tables || []);
  const tablesOf = (name) => tables.filter(t => t.prefer?.group === name);
  // A table for this group, or off it again. The table's wish is ONE group:
  // choosing it here replaces whatever group the table had (its sheet says so).
  const toggleTable = (name, tid) => patchEvent(e => ({
    ...e,
    tables: e.tables.map(t => {
      if (t.id !== tid) return t;
      const rest = { ...t };
      delete rest.prefer;
      return t.prefer?.group === name ? rest : { ...rest, prefer: { group: name, side: null } };
    }),
  }));

  return (
    <section className={styles.card} data-tour="constraints.prefs" aria-labelledby="group-prefs-title">
      <h2 id="group-prefs-title" className={styles.title}>
        העדפות — איפה כל קבוצה יושבת <span className={styles.optional}>(רשות)</span>
        <InfoTip text={GROUP_PREFS_HELP} />
      </h2>
      <p className={styles.lead}>בוחרים לקבוצה שולחן — המשפחה של אמא כאן, החברים ליד הבר — ועם מי מותר להשלים לה מקומות. מי שלא סימנתם, ההושבה האוטומטית מסדרת לבד, וכל קבוצה יושבת יחד.</p>
      <ul className={styles.chips}>
        {groups.map(({ name, seats }) => {
          const partners = partnersOf(name);
          const wish = placeText(wishOf(prefs, name));
          const at = tablesOf(name).map(t => t.name);
          return (
            <li key={name}>
              <button type="button" className={[styles.group, partners.length || wish || at.length ? styles.groupSet : ""].filter(Boolean).join(" ")}
                aria-haspopup="dialog" onClick={() => setOpen(name)}>
                <span className={styles.groupName}>{name} <small>{seats}</small></span>
                {at.length > 0 && <span className={styles.tag}>ב{at.join(", ")}</span>}
                {partners.length > 0 && <span className={styles.tag}>משלימים עם {partners.join(", ")}</span>}
                {wish && <span className={styles.tag}>{wish}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {current && (
        <GroupSheet key={current.name} group={current} groups={groups} prefs={prefs} options={placeOptions(ev)}
          tables={tables} onTable={(tid) => toggleTable(current.name, tid)}
          onFill={(other) => write(p => toggleFill(p, current.name, other))}
          onPlace={(wish) => write(p => setPlace(p, current.name, wish))}
          onClose={() => setOpen(null)} />
      )}
    </section>
  );
}

const NO_PLACE = {
  noPositions: "כדי לבחור קרוב או רחוק, האולם צריך לדעת איפה כל שולחן — במסך השולחנות מעלים את מפת האולם, או פורסים את השולחנות על מפה.",
  noFixtures: "באולם עוד אין במה, רחבה או בר. כשתוסיפו אותם למפה במסך השולחנות, תוכלו לבחור כאן קרוב או רחוק.",
};

function GroupSheet({ group, groups, prefs, options, tables, onTable, onFill, onPlace, onClose }) {
  const ref = useRef(null);
  useRestoreFocus();
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) { if (d.showModal) d.showModal(); else d.setAttribute("open", ""); }
  }, []);
  const others = groups.filter(g => g.name !== group.name);
  const wish = wishOf(prefs, group.name);
  const usable = !options.reason;
  const same = (w) => !!wish && !!w && wish.want === w.want && wish.kind === w.kind;
  const chip = (on) => [styles.chip, on ? styles.on : ""].filter(Boolean).join(" ");

  return (
    <dialog ref={ref} className={sheet.sheet} aria-label={group.name}
      onCancel={e => { e.preventDefault(); onClose(); }}
      onClick={e => { if (e.target === ref.current) onClose(); }}>
      <div className={sheet.head}>
        <div className={sheet.headText}>
          <h2 className={sheet.title}>{group.name}</h2>
          <p className={sheet.sub}>{group.seats === 1 ? "מקום אחד" : `${group.seats} מקומות`} · יושבים יחד, בכמה שפחות שולחנות</p>
        </div>
        <button type="button" className={sheet.close} onClick={onClose} aria-label="סגירה">✕</button>
      </div>

      <div className={sheet.body}>
        {/* 195.4 — the anchor first: the owner's "המשפחה של אמא בשולחן הזה". */}
        <p className={sheet.label} id="gp-table">באיזה שולחן? <span className={styles.optional}>(אפשר כמה)</span></p>
        {tables.length ? (
          <div className={styles.chips} role="group" aria-labelledby="gp-table">
            {tables.map(t => {
              const on = t.prefer?.group === group.name;
              const other = !on && t.prefer?.group ? t.prefer.group : null;
              return (
                <button key={t.id} type="button" aria-pressed={on} className={chip(on)} onClick={() => onTable(t.id)}>
                  {on && <span aria-hidden="true">✓ </span>}{t.name} <small>{other ? `· עכשיו ${other}` : `${t.capacity} מק׳`}</small>
                </button>
              );
            })}
          </div>
        ) : (
          <p className={styles.note}>עוד אין שולחנות. בונים את האולם במסך השולחנות, ואז בוחרים כאן לכל קבוצה את השולחן שלה.</p>
        )}
        <p className={styles.note}>זו העדפה: ההושבה תושיב אותם שם קודם, ואת שאר המקומות תשלים. מי שלא נכנס — יושב ליד הקבוצה שלו.</p>

        <p className={sheet.label} id="gp-fill">נשארו כיסאות פנויים? אפשר להשלים עם…</p>
        {others.length ? (
          <div className={styles.chips} role="group" aria-labelledby="gp-fill">
            {others.map(o => {
              const on = canFill(prefs, group.name, o.name);
              return (
                <button key={o.name} type="button" aria-pressed={on} className={chip(on)} onClick={() => onFill(o.name)}>
                  {on && <span aria-hidden="true">✓ </span>}{o.name} <small>{o.seats}</small>
                </button>
              );
            })}
          </div>
        ) : (
          <p className={styles.note}>ברשימה יש עוד רק את הקבוצה הזו.</p>
        )}
        <p className={styles.note}>רק עם מי שתסמנו. בלי סימון — הקבוצה מצטרפת לאחרת רק כשחסרים שולחנות.</p>

        <p className={sheet.label} id="gp-place">איפה באולם?</p>
        <div className={styles.chips} role="group" aria-labelledby="gp-place" aria-describedby={usable ? undefined : "gp-place-why"}>
          <button type="button" aria-pressed={!wish} className={chip(!wish)} onClick={() => onPlace(null)}>לא משנה</button>
          {usable
            ? options.kinds.flatMap(({ kind }) => ["near", "far"].map(want => {
                const w = { want, kind };
                return (
                  <button key={want + kind} type="button" aria-pressed={same(w)} className={chip(same(w))}
                    onClick={() => onPlace(same(w) ? null : w)}>{placeText(w)}</button>
                );
              }))
            : ["קרוב", "רחוק"].map(l => <button key={l} type="button" className={styles.chip} disabled>{l}</button>)}
        </div>
        {!usable && <p id="gp-place-why" className={styles.note}>{NO_PLACE[options.reason]}</p>}
        {usable && wish && !options.kinds.some(k => k.kind === wish.kind) && (
          <p className={styles.note}>{placeText(wish)} — אבל באולם כבר אין את זה, אז זה לא משפיע.</p>
        )}

        <div className={sheet.foot}>
          <button type="button" className={base.btnPrimary} onClick={onClose}>סיימתי</button>
        </div>
      </div>
    </dialog>
  );
}
