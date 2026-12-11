import { useState } from "react";
import styles from "./SeatStepper.module.css";

/**
 * How many sit at a table: − / the number / +. The number is a field too
 * (192 T-15): a 24-seat knights table from the default 10 was fourteen taps,
 * each one a write, on a phone. Typing it is one. What is typed is applied on
 * Enter or when the field is left, held to [min, max] — the same 1–100 the
 * list's form allows; anything that is not a number puts the old one back.
 *
 * @param {{ value: number, onChange: (n: number) => void, min?: number, max?: number,
 *           label?: string, size?: "md"|"sm", children?: any }} props
 */
export default function SeatStepper({ value, onChange, min = 1, max = 100, label = "מקומות", size = "md", children }) {
  const [draft, setDraft] = useState(null);   // what is being typed, until it is applied

  const commit = () => {
    if (draft === null) return;
    const n = Number(draft);
    setDraft(null);
    if (draft.trim() === "" || !Number.isFinite(n)) return;
    const v = Math.min(max, Math.max(min, Math.round(n)));
    if (v !== value) onChange(v);
  };

  return (
    <div className={[styles.stepper, size === "sm" ? styles.sm : ""].filter(Boolean).join(" ")}>
      <button type="button" aria-label="פחות מקומות" disabled={value <= min}
        onClick={() => { setDraft(null); onChange(Math.max(min, value - 1)); }}>−</button>
      <input className={styles.num} type="number" inputMode="numeric" min={min} max={max} step="1"
        aria-label={label}
        value={draft ?? String(value)}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); commit(); } if (e.key === "Escape" && draft !== null) { e.preventDefault(); e.stopPropagation(); setDraft(null); } }} />
      <button type="button" className={styles.plus} aria-label="יותר מקומות" disabled={value >= max}
        onClick={() => { setDraft(null); onChange(Math.min(max, value + 1)); }}>+</button>
      {children}
    </div>
  );
}
