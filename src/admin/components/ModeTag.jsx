import styles from "./ModeTag.module.css";

/* שליטה / צפייה / דורש קוד (WORKPLAN 176, spec D11) — the owner's own
   question, "מה בשליטתי ומה לצפייה… אלא אם כן זה דורש קוד", answered on
   every screen header and every control row. `label` overrides the word for
   the one variant the spec names separately ("דורש הפעלה בשרת"). */
const MODES = {
  control: { label: "שליטה",     cls: styles.control },
  view:    { label: "צפייה",     cls: styles.view },
  code:    { label: "דורש קוד",  cls: styles.code },
};

export default function ModeTag({ mode = "view", label, className = "" }) {
  const m = MODES[mode] ?? MODES.view;
  return <span className={`${styles.tag} ${m.cls} ${className}`} data-mode={mode}>{label ?? m.label}</span>;
}
