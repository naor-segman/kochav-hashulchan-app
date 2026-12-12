import styles from "./SectionLabel.module.css";

/* A section's title, so it is a heading (audit 192 AV-07). It was a <div>:
 * every host screen exposed its h1 and nothing under it, so on the 5,000px
 * site editor (12 of these) a screen-reader user had no way to jump between
 * sections. h2 under the screen's h1 by default; `level` for one that sits
 * under an h2 of its own. It looks exactly as it did. */
export default function SectionLabel({ children, level = 2 }) {
  const Tag = level === 3 ? "h3" : level === 4 ? "h4" : "h2";
  return <Tag className={styles.sectionLabel}>{children}</Tag>;
}
