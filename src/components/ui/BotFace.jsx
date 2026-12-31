/* מיקה — the bot's face: one drawing for the floating button, the app's chat
 * and the package chat (owner, 31.12: "דמות מצוירת, שהיא הבוט", "תקרא לה
 * מיקה"). Plainly a drawing, and never a photograph: a real person's face on
 * a bot would say that a person is answering. */
export default function BotFace({ size = 44, className }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <defs><clipPath id="bot-face-clip"><circle cx="32" cy="32" r="32" /></clipPath></defs>
      <g clipPath="url(#bot-face-clip)">
        <circle cx="32" cy="32" r="32" fill="var(--blush)" />
        {/* the bun and the hair behind */}
        <circle cx="32" cy="8.5" r="7" fill="var(--mika-hair)" />
        <path d="M14 34c0-13 7.5-21 18-21s18 8 18 21c0 6-1 10-3 13H17c-2-3-3-7-3-13Z" fill="var(--mika-hair)" />
        {/* neck and shirt */}
        <path d="M27 42h10v9H27Z" fill="var(--mika-skin-shade)" />
        <path d="M9 67c0-11 8-17.5 17-18.5 1.5 3 3.5 4.5 6 4.5s4.5-1.5 6-4.5c9 1 17 7.5 17 18.5Z" fill="var(--cta)" />
        {/* face */}
        <path d="M19 30c0-8 5-13 13-13s13 5 13 13c0 9-5.5 16-13 16s-13-7-13-16Z" fill="var(--mika-skin)" />
        {/* fringe */}
        <path d="M18 31c0-10 5-16.5 14-16.5S46 21 46 31c-2-1.5-3.5-4-4.2-7-4.8 1-12.3.5-16.8-3-1 4-3.5 7.5-7 10Z" fill="var(--mika-hair)" />
        {/* eyes, cheeks, smile */}
        <path d="M24.5 32.5c.6-1.7 3.4-1.7 4 0M35.5 32.5c.6-1.7 3.4-1.7 4 0" fill="none" stroke="var(--mika-hair)" strokeWidth="2" strokeLinecap="round" />
        <circle cx="23.5" cy="36.5" r="2.2" fill="var(--blush-deep)" />
        <circle cx="40.5" cy="36.5" r="2.2" fill="var(--blush-deep)" />
        <path d="M27.5 38c2 3.2 7 3.2 9 0Z" fill="var(--surface)" stroke="var(--cta-dark)" strokeWidth="1.4" strokeLinejoin="round" />
        {/* headset */}
        <path d="M15.5 31c0-11 7-18.5 16.5-18.5S48.5 20 48.5 31" fill="none" stroke="var(--text)" strokeWidth="2.4" />
        <rect x="12.5" y="28.5" width="6" height="10" rx="3" fill="var(--text)" />
        <rect x="45.5" y="28.5" width="6" height="10" rx="3" fill="var(--text)" />
        <path d="M48.5 38c0 4-3.5 6-8 6" fill="none" stroke="var(--text)" strokeWidth="1.8" strokeLinecap="round" />
        <circle cx="39.8" cy="44" r="1.9" fill="var(--text)" />
      </g>
    </svg>
  );
}
