import styles from "./LinkText.module.css";

/**
 * A share link shown whole (192 SI-26).
 *
 * It was a one-line read-only <input>: on a phone the share screen's nine boxes
 * each showed only the start of the address ("http://…/save-t" — and on the
 * production origin, the domain alone), and the site editor showed the end, a
 * bare fragment of the token. The part that tells one link from another was
 * the part cut off. As text it wraps, so the whole address is in view; a tap
 * selects all of it, for copying by hand.
 *
 * `onCopy` is the share gate's copyGuard: copying by hand in guest mode stops
 * the copy and explains, exactly as the "העתיקו" button does.
 *
 * Still a read-only text box to assistive tech and the keyboard: the <input>
 * it replaced was `textbox "קישור לאתר האירוע"` and a tab stop, and a bare <p>
 * dropped both (aria-label on a paragraph is not exposed) — the verifier's
 * ariaSnapshot read it as an unnamed paragraph, tabIndex -1. Focusing it
 * selects the whole address, so Ctrl/⌘+C copies it, as in the old field.
 */
const selectAll = (el) => {
  const sel = window.getSelection?.();
  if (!sel) return;
  const r = document.createRange();
  r.selectNodeContents(el);
  sel.removeAllRanges();
  sel.addRange(r);
};

export default function LinkText({ url, label, onCopy, className = "" }) {
  return (
    <p className={[styles.link, className].filter(Boolean).join(" ")} dir="ltr"
       role="textbox" aria-readonly="true" aria-multiline="true" aria-label={label} tabIndex={0}
       onFocus={e => selectAll(e.currentTarget)}
       onCopy={onCopy} data-link="">
      {url}
    </p>
  );
}
