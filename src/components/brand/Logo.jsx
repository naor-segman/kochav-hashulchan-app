import { wordLogo } from "./logoGeometry.js";
import { COMPANY } from "../../data/company.js";

/* The Unica Plan logo — the words "unica" and "plan" only. The round table
   above them was taken out of every place in the app by the owner (12.12,
   WORKPLAN 133), and then from the favicon, home-screen icons and og-image,
   which are the same words (qa/brandAssets.mjs). `tone` picks the ink: "light" grounds get dark
   letters, "dark" grounds light ones. The ROLES in logoGeometry.js map to
   tokens here, so a palette change lands in the logo too. The SVG carries the
   name for screen readers; pass `decorative` where a visible name already sits
   beside it. */
const WORDS = wordLogo();

const INK = { light: "var(--text)", dark: "var(--nav-text)" };

export default function Logo({ tone = "light", className, decorative = false, title = COMPANY.name }) {
  const roles = { ink: INK[tone], accent: "var(--accent)", white: "var(--white)" };
  const paint = role => (role ? roles[role] : undefined);
  const a11y = decorative ? { "aria-hidden": true, focusable: "false" } : { role: "img", "aria-label": title };
  return (
    <svg className={className} viewBox={WORDS.viewBox} xmlns="http://www.w3.org/2000/svg" {...a11y}>
      {WORDS.groups.map((g, i) => (
        <g key={i} transform={g.transform || undefined}>
          {g.shapes.map((s, j) => (
            <path key={j} d={s.d} transform={s.x ? `translate(${s.x.toFixed(2)} 0)` : undefined}
              fill={paint(s.fill) || "none"} stroke={paint(s.stroke)}
              strokeWidth={s.stroke ? s.strokeWidth : undefined}
              strokeLinecap={s.stroke ? "round" : undefined}
              strokeLinejoin={s.stroke ? "round" : undefined} />
          ))}
        </g>
      ))}
    </svg>
  );
}
