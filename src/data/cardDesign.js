/* 171 — how the printed cards look and how big they are (owner, 7.12:
 * "להשאיר את התבנית המובנת אבל שהם יכולים לערוך אותה… תמונת רקע או לוגו
 * שלהם, ולהגדיר גודל כרטיסים לפי מידות… בכל הכרטיסים").
 *
 * One design for all four card kinds; a size per kind. Everything here is
 * data the host chose, stored on the event as `cardDesign`.
 *
 * Sizes are millimetres of the CUT card (for a table card: one face of the
 * folded tent — the sheet prints it twice as tall). The page is A4 portrait
 * with 10mm margins: 190 × 277mm of content (NameTagsScreen.module.css,
 * @page nametags). The defaults are the layout that printed before 171, so
 * an event that never opens the design panel prints exactly as it did.
 */
export const PAGE_W = 190;
export const PAGE_H = 277;

/* Ink, not screen colour: these are printed on white paper, so each is dark
   enough to read across a table. Data the host picks, like SITE_THEMES. */
export const CARD_INKS = [
  { key: "black",    label: "שחור",     hex: "#1a1a1a" },
  { key: "gold",     label: "זהב",      hex: "#8a6a2f" },
  { key: "navy",     label: "כחול",     hex: "#1f3a5f" },
  { key: "bordeaux", label: "בורדו",    hex: "#7a1f3d" },
  { key: "olive",    label: "זית",      hex: "#4a5a2a" },
  { key: "rose",     label: "ורוד עמוק", hex: "#a3305f" },
];

/* The faces the app already loads (global.css / index.html) — choosing one
   costs no extra request, and a printed page never waits on a font. */
export const CARD_FONTS = [
  { key: "serif",   label: "פרנק רוהל", stack: 'var(--font-family-serif)' },
  { key: "display", label: "אופן סאנס", stack: 'var(--font-family-display)' },
  { key: "heebo",   label: "היבו",      stack: '"Heebo", var(--font-family-base)' },
  { key: "rubik",   label: "רוביק",     stack: '"Rubik", var(--font-family-base)' },
];

/* A template is a frame plus the font and ink it starts with; the host can
   change the font and ink afterwards. "נקי" is the card as it was. */
export const CARD_TEMPLATES = [
  { key: "clean",    label: "נקי",    frame: "none",    font: "serif",   ink: "black" },
  { key: "classic",  label: "קלאסי",  frame: "double",  font: "serif",   ink: "gold" },
  { key: "modern",   label: "מודרני", frame: "bar",     font: "rubik",   ink: "navy" },
  { key: "romantic", label: "רומנטי", frame: "corners", font: "serif",   ink: "rose" },
];

/* The size a card is set against, and the typography that size carries, in
   mm. Other sizes scale it (cardScale). The table face is the one measured in
   print (tentNames.js, tableCardLabel.js); the others follow the screen sizes
   they printed at before. */
export const CARD_REF = {
  table: { w: 190, h: 69,   big: { xl: 28, lg: 22, md: 14, sm: 10 }, full: 4.5, names: 4.2, namesSm: 3.6, top: 4 },
  card:  { w: 95,  h: 69,   name: 7,   table: 3.6, top: 3.4 },
  tag:   { w: 63,  h: 69,   name: 5.6, table: 3.2, top: 3 },
  small: { w: 47.5, h: 34,  name: 4,   table: 2.8, top: 2.4 },
};

/* Sizes offered per kind: the default first, then common card formats, then
   "מידה אישית". Labels say "X על Y" — a Hebrew word between the numbers, so
   they cannot reverse in an RTL line (CLAUDE.md, bug class 7). */
export const SIZE_PRESETS = {
  table: [
    { key: "default", label: "רגיל", w: 190, h: 69 },
    { key: "a6",      label: "גלויה", w: 148, h: 105 },
    { key: "half",    label: "חצי רוחב", w: 95, h: 69 },
  ],
  card: [
    { key: "default",  label: "רגיל", w: 95, h: 69 },
    { key: "business", label: "כרטיס ביקור", w: 85, h: 55 },
    { key: "wide",     label: "רחב", w: 90, h: 50 },
  ],
  tag: [
    { key: "default", label: "רגיל", w: 63, h: 69 },
    { key: "badge",   label: "תג ענידה", w: 90, h: 54 },
    { key: "business",label: "כרטיס ביקור", w: 85, h: 55 },
  ],
  small: [
    { key: "default", label: "רגיל", w: 47.5, h: 34 },
    { key: "label",   label: "מדבקה", w: 63, h: 38 },
    { key: "long",    label: "מדבקה ארוכה", w: 95, h: 38 },
  ],
};

/* Bounds of "מידה אישית", in mm: at least a readable card, at most the page
   (a tent prints twice its face height). */
export const SIZE_LIMITS = {
  minW: 30, maxW: PAGE_W, minH: 20,
  maxH: kind => (kind === "table" ? Math.floor(PAGE_H / 2) : PAGE_H),
};

export const LOGO_MODES = [
  { key: "top", label: "לוגו למעלה" },
  { key: "bg",  label: "תמונת רקע" },
];

export const DEFAULT_CARD_DESIGN = {
  template: "clean",
  font: "serif",
  ink: "black",
  topLine: "",
  sizes: {},            // kind → { w, h } in mm; missing = the default preset
  logo: null,           // a stored URL, or a data: URL for a local-only event
  logoMode: "top",
  logoOpacity: 0.25,    // background only: faint enough to print text over
};

const num = (v, lo, hi) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null;
};

/** Anything read back from storage or the cloud, made safe to render. */
export function normalizeCardDesign(d) {
  const src = d && typeof d === "object" ? d : {};
  const pick = (list, key, dflt) => (list.some(x => x.key === key) ? key : dflt);
  const sizes = {};
  for (const kind of Object.keys(SIZE_PRESETS)) {
    const s = src.sizes?.[kind];
    const w = num(s?.w, SIZE_LIMITS.minW, SIZE_LIMITS.maxW);
    const h = num(s?.h, SIZE_LIMITS.minH, SIZE_LIMITS.maxH(kind));
    if (w && h) sizes[kind] = { w, h };
  }
  return {
    template: pick(CARD_TEMPLATES, src.template, DEFAULT_CARD_DESIGN.template),
    font:     pick(CARD_FONTS, src.font, DEFAULT_CARD_DESIGN.font),
    ink:      pick(CARD_INKS, src.ink, DEFAULT_CARD_DESIGN.ink),
    topLine:  typeof src.topLine === "string" ? src.topLine.slice(0, 60) : "",
    sizes,
    logo:     typeof src.logo === "string" && src.logo ? src.logo : null,
    logoMode: pick(LOGO_MODES, src.logoMode, DEFAULT_CARD_DESIGN.logoMode),
    logoOpacity: num(src.logoOpacity, 0.1, 1) ?? DEFAULT_CARD_DESIGN.logoOpacity,
  };
}

/** The size a kind prints at: the host's, else the default preset. */
export function cardSize(design, kind) {
  return design?.sizes?.[kind] || { w: SIZE_PRESETS[kind][0].w, h: SIZE_PRESETS[kind][0].h };
}

/** Which preset a size is, or "custom". */
export function presetOf(kind, { w, h }) {
  return SIZE_PRESETS[kind].find(p => p.w === w && p.h === h)?.key || "custom";
}

/**
 * How many cards of this size fit on a page. A tent prints two faces, so
 * twice the face height. The same arithmetic the print stylesheet lays out.
 */
export function pageFit(kind, { w, h }) {
  const printedH = kind === "table" ? h * 2 : h;
  // A hair of tolerance: 2 × 95mm is exactly the 190mm line, and float maths
  // must not drop the second column.
  const cols = Math.max(1, Math.floor((PAGE_W + 0.01) / w));
  const rows = Math.max(1, Math.floor((PAGE_H + 0.01) / printedH));
  return { cols, rows, perPage: cols * rows, printedH };
}

/**
 * How much the typography scales for this size, against the kind's reference.
 * The smaller side decides, so nothing outgrows its card; it never goes below
 * 0.6, where text stops being readable at arm's length — past that the screen
 * shrinks a card's own text to fit (and says so on the preview).
 */
export function cardScale(kind, { w, h }) {
  const ref = CARD_REF[kind];
  return Math.min(2, Math.max(0.6, Math.min(w / ref.w, h / ref.h)));
}

/** "9.5 על 6.9 ס״מ" — centimetres, one decimal, never a trailing ".0". */
export const cmLabel = ({ w, h }) => {
  const cm = v => String(Math.round(v) / 10).replace(/\.0$/, "");
  return `${cm(w)} על ${cm(h)} ס״מ`;
};
