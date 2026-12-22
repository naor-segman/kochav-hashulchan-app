import styles from "./HallSteps.module.css";

/**
 * 195.3 — the hall tab, in the order it is done (owner 22.12: "הסדר הכרונולוגי
 * באתר מאוד מאוד מאוד חשוב לי… כשהוא פוגש משהו, הוא מבין שזה מה שהוא צריך
 * לעשות עכשיו"). Three steps on one tab, where there were two tabs doing
 * almost the same thing: the map, the tables read off it (or chosen), and
 * arranging them on the same map. The step the host is on is marked; the
 * ones behind them carry a ✓.
 */
const HALL_STEPS = [
  { n: 1, title: "מפת האולם",     sub: "מעלים צילום, או בונים בלי" },
  { n: 2, title: "השולחנות",      sub: "ה-AI מזהה, או בוחרים כמה" },
  { n: 3, title: "סידור על המפה", sub: "מזיזים שולחנות, במה ורחבה" },
];
// Explicit, not styles[state] — a computed class name is invisible to
// qa/cssmod.mjs.
const STATE_CLASS = { done: styles.done, now: styles.now, next: styles.next };

export default function HallSteps({ step }) {
  return (
    <ol className={styles.steps} aria-label="בניית האולם, שלב אחרי שלב" data-tour="tables.steps">
      {HALL_STEPS.map(st => {
        const state = st.n < step ? "done" : st.n === step ? "now" : "next";
        return (
          <li key={st.n} className={[styles.step, STATE_CLASS[state]].join(" ")} aria-current={state === "now" ? "step" : undefined}>
            <span className={styles.num} aria-hidden="true">{state === "done" ? "✓" : st.n}</span>
            <span className={styles.text}>
              <b>{st.title}</b>
              <small>{st.sub}</small>
              {state === "done" && <span className="sr-only"> — בוצע</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
