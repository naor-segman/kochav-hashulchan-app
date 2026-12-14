import { useState } from "react";
import { parseNotice, isDismissible, NOTICE_SITE_PREFIX } from "../../utils/siteNotice.js";
import styles from "./SiteNoticeBar.module.css";

const KIND_CLASS = { info: styles.info, warning: styles.warning, maintenance: styles.maintenance };

/**
 * The owner's one-line notice above every customer screen (WORKPLAN 176, spec
 * night2 §6.3). Takes the notice as a prop so the admin panel's preview
 * renders this very component with a draft.
 *
 *   info / warning   can be closed ("סגירה"); the close is per version
 *   maintenance      cannot be closed, never blocks anything: one line with an
 *                    ellipsis that opens in full on a tap
 *
 * The message is a React text node — never HTML — with dir="auto", so a line
 * that starts in English still reads right. Grounds are tints (--accent-bg,
 * --warn-bg) with --text on them; contrast is measured on the tint, not on
 * white (CLAUDE.md bug classes 4 and 5). Not sticky: it scrolls away above
 * the top bar.
 *
 * `preview` shows a draft whatever its window says (the admin's "כך זה
 * ייראה"), and its close button does nothing but say so.
 */
export default function SiteNoticeBar({ notice, onDismiss, preview = false }) {
  const [open, setOpen] = useState(false);
  const n = parseNotice(notice, preview ? -Infinity : undefined);   // undefined → now
  if (!n) return null;
  const maint = n.kind === "maintenance";
  const https = !!n.link_url && n.link_url.startsWith(NOTICE_SITE_PREFIX);
  return (
    <div className={`${styles.bar} ${KIND_CLASS[n.kind]}`} role="status" data-notice-kind={n.kind} data-testid="site-notice">
      {maint ? (
        <button type="button" className={`${styles.msg} ${styles.expand} ${open ? styles.open : ""}`}
          aria-expanded={open} onClick={() => setOpen((v) => !v)} dir="auto">
          {n.message}
        </button>
      ) : (
        <p className={styles.msg} dir="auto">{n.message}</p>
      )}
      {n.link_url && (
        <a className={styles.link} href={n.link_url} rel="noopener noreferrer" {...(https ? { target: "_blank" } : {})}>
          {n.link_label}
        </a>
      )}
      {isDismissible(n) && (
        <button type="button" className={styles.close} aria-label="סגירת ההודעה" onClick={() => onDismiss?.(n)}>
          סגירה
        </button>
      )}
    </div>
  );
}
