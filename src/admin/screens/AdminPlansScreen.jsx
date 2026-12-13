import AdminPageHeader from "../components/AdminPageHeader.jsx";
import { PLAN_GATES_ENFORCED } from "../../utils/featureGates.js";
import { PLAN_LIMITS, PLAN_META } from "../lib/planConfig.js";
import { COMPARE, FREE_PACKAGE, PACKAGES, GUESTS_MIN, GUESTS_MAX, priceFor, formatShekel } from "../../data/pricingCurve.js";
import { formatCount } from "../lib/adminFormat.js";
import s from "./adminScreen.module.css";
import styles from "./AdminPlansScreen.module.css";

const HELP = {
  see: ["שלוש החבילות, מה כל אחת כוללת, והמחיר לפי מספר הרשומות", "אם השערים בין החבילות פעילים או כבויים"],
  change: ["כלום מכאן — בכוונה"],
  code: ["מחירים, תוכן החבילות והפעלת השערים — קבועים בקוד ומוקפאים עד שתחליטו אחרת"],
};
const COLS = [
  { key: "free", name: FREE_PACKAGE.name },
  ...PACKAGES.map((p) => ({ key: p.key, name: p.name })),
];
const STEPS = Array.from({ length: (GUESTS_MAX - GUESTS_MIN) / 100 + 1 }, (_, i) => GUESTS_MIN + i * 100);
const cell = (v) => (v === true ? "כלול" : v === false ? "לא כלול" : v);
const limit = (v) => (v === Infinity ? "בלי הגבלה" : formatCount(v));

/**
 * חבילות ומחירים (spec §4.7) — static, imported from the modules the
 * customer site itself prices with (pricingCurve.js, planConfig.js); nothing
 * is copied, so this screen cannot disagree with the site. The split is
 * frozen (WORKPLAN 42 / 139): this screen changes nothing.
 */
export default function AdminPlansScreen() {
  return (
    <>
      <AdminPageHeader title="חבילות ומחירים" modes="code"
        explainer="מה כל חבילה כוללת וכמה היא עולה — בדיוק כמו באתר. קבוע בקוד, בכוונה." help={HELP} />
      <p className={styles.banner} role="note" data-testid="gates-banner">
        המחירים ותוכן החבילות קבועים בקוד — בכוונה (מוקפא).{" "}
        {PLAN_GATES_ENFORCED
          ? "השערים פעילים: כל לקוח מקבל רק את מה שבחבילה שלו."
          : "השערים כבויים כרגע: כל הלקוחות מקבלים הכל."}
      </p>

      <div className={styles.sections}>
      <section className={s.section} aria-labelledby="cmp-h">
        <h2 id="cmp-h" className={s.sectionTitle}>מה בכל חבילה</h2>
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead><tr><th scope="col">מה</th>{COLS.map((c) => <th key={c.key} scope="col">{c.name}</th>)}</tr></thead>
            <tbody>
              {COMPARE.map((r) => (
                <tr key={r.t}><th scope="row">{r.t}</th>{COLS.map((c) => <td key={c.key} className={r[c.key] === false ? styles.no : undefined}>{cell(r[c.key])}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className={s.section} aria-labelledby="price-h">
        <h2 id="price-h" className={s.sectionTitle}>מחיר לאירוע, לפי מספר הרשומות</h2>
        <p className={s.muted}>תשלום אחד לאירוע. רשומה היא שורה ברשימת האורחים (טלפון אחד). מעל {formatCount(GUESTS_MAX)} רשומות — הצעת מחיר. {FREE_PACKAGE.name}: {FREE_PACKAGE.price}.</p>
        <div className={styles.scroll}>
          <table className={styles.table} data-testid="price-table">
            <thead><tr><th scope="col">רשומות</th>{PACKAGES.map((p) => <th key={p.key} scope="col">{p.name}</th>)}</tr></thead>
            <tbody>
              {STEPS.map((g) => (
                <tr key={g}><th scope="row">{formatCount(g)} רשומות</th>{PACKAGES.map((p) => <td key={p.key} className={styles.price}><bdi dir="ltr">{formatShekel(priceFor(p.key, g))}</bdi></td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className={s.section} aria-labelledby="gate-h">
        <h2 id="gate-h" className={s.sectionTitle}>מה השערים בודקים (כשיופעלו)</h2>
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead><tr><th scope="col">חבילה</th><th scope="col">הושבה אוטומטית</th><th scope="col">זיהוי AI</th><th scope="col">ייצוא מתקדם</th></tr></thead>
            <tbody>
              {["free", "pro", "enterprise"].map((k) => (
                <tr key={k}>
                  <th scope="row">{PLAN_META[k].label}</th>
                  <td>{PLAN_LIMITS[k].maxSeatedSeats === Infinity ? "בלי תקרה" : `עד ${limit(PLAN_LIMITS[k].maxSeatedSeats)} מוזמנים`}</td>
                  <td className={PLAN_LIMITS[k].aiFeatures ? undefined : styles.no}>{cell(PLAN_LIMITS[k].aiFeatures)}</td>
                  <td className={PLAN_LIMITS[k].advancedExports ? undefined : styles.no}>{cell(PLAN_LIMITS[k].advancedExports)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      </div>
    </>
  );
}
