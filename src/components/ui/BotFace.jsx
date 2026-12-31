/* The bot's face — one drawing for the floating button, the app's chat and
 * the package chat (owner, 31.12: "דמות מצוירת, שהיא הבוט"). A small robot in
 * a bow tie: it works at an event. Drawn on whatever ground it is put on. */
export default function BotFace({ size = 44, className }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <defs><clipPath id="bot-face-clip"><circle cx="32" cy="32" r="32" /></clipPath></defs>
      <g clipPath="url(#bot-face-clip)">
        <circle cx="32" cy="32" r="32" fill="var(--cta)" />
        {/* body */}
        <path d="M11 66c0-12.5 8-19 21-19s21 6.5 21 19Z" fill="var(--surface)" />
        {/* antenna */}
        <path d="M32 15.5V9.5" stroke="var(--surface)" strokeWidth="2.6" strokeLinecap="round" />
        <circle cx="32" cy="8" r="3" fill="var(--blush)" />
        {/* ears */}
        <rect x="8.5" y="24" width="6" height="12" rx="3" fill="var(--blush)" />
        <rect x="49.5" y="24" width="6" height="12" rx="3" fill="var(--blush)" />
        {/* head */}
        <rect x="12.5" y="15" width="39" height="30" rx="13" fill="var(--surface)" />
        <rect x="17.5" y="20.5" width="29" height="19" rx="9.5" fill="var(--text)" />
        {/* eyes and smile */}
        <circle cx="26" cy="28" r="2.8" fill="var(--surface)" />
        <circle cx="38" cy="28" r="2.8" fill="var(--surface)" />
        <path d="M27 33.4c2.8 2.7 7.2 2.7 10 0" fill="none" stroke="var(--surface)" strokeWidth="2.2" strokeLinecap="round" />
        {/* bow tie */}
        <path d="M32 52.5l-8-4.2v8.4ZM32 52.5l8-4.2v8.4Z" fill="var(--cta-dark)" />
        <circle cx="32" cy="52.5" r="2.3" fill="var(--cta-dark)" />
      </g>
    </svg>
  );
}
