import { useEffect, useMemo, useRef, useState } from "react";
import { useRestoreFocus } from "../../hooks/useRestoreFocus.js";
import InfoTip from "../ui/InfoTip.jsx";
import {
  normalizeGroupPrefs, toggleFill, setPlace, canFill, placeOptions, placeText, wishOf, GROUP_PREFS_HELP,
} from "../../utils/groupPrefs.js";
import base from "../../styles/screenBase.module.css";
import sheet from "./TableSheet.module.css";
import styles from "./GroupPrefs.module.css";

/**
 * 160 — the host's wishes about GROUPS, under the hall (owner, 7.12: "כמו
 * משחק מחשב קליל"; "רק השלמות וחוסרים הכרחיים!"). Every group of the guest
 * list is a chip; a tap opens it: which groups may fill its empty seats, and
 * whether it would rather sit near or far from the stage / dance floor / bar.
 * Chips, not a form — every tap applies at once, like the table sheet.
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

  return (
    <section className={styles.card} data-tour="tables.groups" aria-labelledby="group-prefs-title">
      <h2 id="group-prefs-title" className={styles.title}>
        הקבוצות שלכם <span className={styles.optional}>(רשות)</span>
        <InfoTip text={GROUP_PREFS_HELP} />
      </h2>
      <p className={styles.lead}>כל קבוצה יושבת יחד. לחצו על קבוצה כדי לבחור עם מי מותר להשלים לה מקומות, ואם לשבת קרוב או רחוק מהבמה או מהרחבה.</p>
      <ul className={styles.chips}>
        {groups.map(({ name, seats }) => {
          const partners = partnersOf(name);
          const wish = placeText(wishOf(prefs, name));
          return (
            <li key={name}>
              <button type="button" className={[styles.group, partners.length || wish ? styles.groupSet : ""].filter(Boolean).join(" ")}
                aria-haspopup="dialog" onClick={() => setOpen(name)}>
                <span className={styles.groupName}>{name} <small>{seats}</small></span>
                {partners.length > 0 && <span className={styles.tag}>משלימים עם {partners.join(", ")}</span>}
                {wish && <span className={styles.tag}>{wish}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {current && (
        <GroupSheet key={current.name} group={current} groups={groups} prefs={prefs} options={placeOptions(ev)}
          onFill={(other) => write(p => toggleFill(p, current.name, other))}
          onPlace={(wish) => write(p => setPlace(p, current.name, wish))}
          onClose={() => setOpen(null)} />
      )}
    </section>
  );
}

const NO_PLACE = {
  noPositions: "כדי לבחור קרוב או רחוק, האולם צריך לדעת איפה כל שולחן — העלו את מפת האולם למעלה, או מקמו את השולחנות בסקיצת האולם.",
  noFixtures: "באולם עוד אין במה, רחבה או בר. כשתוסיפו אותם במפה או בסקיצה, תוכלו לבחור כאן קרוב או רחוק.",
};

function GroupSheet({ group, groups, prefs, options, onFill, onPlace, onClose }) {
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
