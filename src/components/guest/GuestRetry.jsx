import styles from "./GuestRetry.module.css";

/**
 * The "נסו שוב" on a guest page that could not reach the server (192 G-12).
 * The page also retries by itself (useGuestRetry); this is for the guest who
 * does not want to wait.
 */
export default function GuestRetry({ onRetry }) {
  return (
    <button type="button" className={styles.retry} onClick={onRetry}>
      נסו שוב עכשיו
    </button>
  );
}
