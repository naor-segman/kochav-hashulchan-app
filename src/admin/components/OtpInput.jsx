import { useEffect, useRef } from "react";
import styles from "./OtpInput.module.css";

/**
 * The 6-digit code from an authenticator app (spec night2 §5.1 step 4): LTR,
 * numeric keypad, the browser's one-time-code autofill, digits only, and it
 * submits by itself at the sixth digit.
 */
export default function OtpInput({ id, value, onChange, onComplete, disabled = false, label = "הקוד מהאפליקציה", autoFocus = true, invalid = false, describedBy }) {
  const ref = useRef(null);
  useEffect(() => { if (autoFocus) ref.current?.focus(); }, [autoFocus]);
  return (
    <label className={styles.field} htmlFor={id}>
      <span className={styles.label}>{label}</span>
      <input ref={ref} id={id} className={styles.input} value={value} disabled={disabled}
        inputMode="numeric" autoComplete="one-time-code" dir="ltr" maxLength={6} pattern="[0-9]*"
        aria-invalid={invalid || undefined} aria-describedby={describedBy}
        onChange={(e) => {
          const v = e.target.value.replace(/\D/g, "").slice(0, 6);
          onChange(v);
          if (v.length === 6) onComplete?.(v);
        }} />
    </label>
  );
}
