import styles from "./SideDot.module.css";

/**
 * The bride / groom mark. Colour alone, so where the side matters to a
 * reader, pass `label` ("צד דנה"): it is said to a screen reader and shown on
 * hover (192 AV-11 — the two colours are ΔE 7 apart for a colour-blind host).
 */
export default function SideDot({ side, label }) {
  const bg = side === "bride" ? "var(--bride)" : "var(--groom)";
  return (
    <>
      <span className={styles.dot} style={{ background: bg }} title={label || undefined} />
      {label && <span className="sr-only">{label}</span>}
    </>
  );
}
