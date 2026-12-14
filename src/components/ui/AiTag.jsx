import styles from "./AiTag.module.css";

/**
 * "✦ AI" — the product's own tag (WORKPLAN 164, decided 8.12/10.12): where the
 * product does the work for the host with AI, the button says so. Where people
 * look for a human (the package bot, calls) it does NOT appear — that rule is
 * the caller's, not this component's.
 *
 * The same look the landing and service pages draw with their own `.aiTag`
 * class (--accent-text on --accent-bg, 12px, 800), as a component, so a button
 * inside the app can carry it without copying the rule a third time (174).
 * The star is decoration; a screen reader hears "AI".
 */
export default function AiTag({ className }) {
  return (
    <span className={[styles.tag, className].filter(Boolean).join(" ")} data-ai-tag="">
      <span aria-hidden="true">✦ </span>AI
    </span>
  );
}
