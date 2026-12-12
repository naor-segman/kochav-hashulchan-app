/**
 * What every guest page says when it has no event to show. Plain data, in a
 * module of its own: publicTokens.js re-exports both, but the tab-title hook
 * reads them from here, so a test that replaces publicTokens.js wholesale
 * (several do) does not take the page's title down with it.
 */

/**
 * The link resolves to nothing. One copy.
 *
 * There were eight: "הלינק לא תקין או שפג תוקפו", "הקישור אינו תקין או שפג
 * תוקפו", "ההזמנה לא נמצאה", "האלבום לא נמצא", "הדף לא נמצא", "הקישור לקיר
 * הברכות אינו תקין.", "הקישור אינו תקין או שהאירוע הוסר", "הקישור אינו פעיל"
 * — across ten guest pages, two of them in slang ("לינק") (audit 3.10, P2-7).
 * A guest who opens two links from the same host should not meet two products.
 *
 * "אינו פעיל", not "אינו תקין": the token RPCs return nothing both for a
 * mistyped link AND for one the host has switched off or replaced, and from
 * the page the two cannot be told apart — the shared table worked this out
 * first, and its sentence is the one kept. Plural address, like the rest.
 */
export const INVALID_LINK_TEXT = {
  title: "הקישור אינו פעיל",
  body:  "ייתכן שהכתובת שגויה, או שבעלי האירוע סגרו את הקישור או החליפו אותו. בקשו מהם קישור מעודכן.",
};

/**
 * A save-the-date or invitation whose link works but the host has not
 * published the page yet. Its own state, with its own tab title (audit
 * 3.10, leftovers): the tab used to announce the page — "שמרו את התאריך ·
 * דנה ויוסי" — over a screen saying it does not exist yet.
 */
export const NOT_PUBLISHED_TEXT = {
  title: "הדף עדיין לא פורסם",
  body:  "בעלי האירוע עדיין עובדים עליו — נסו שוב מאוחר יותר",
};

/** The server cannot be reached. One copy. Every page that shows it tries
 *  again by itself (useGuestRetry, the wall's own timer) — "נסו לרענן את
 *  הדף" asked for a reload that WhatsApp's in-app browser hides (192 G-12). */
export const UNREACHABLE_TEXT = {
  title: "אין חיבור כרגע",
  body:  "לא הצלחנו להגיע לשרת — הקישור עצמו בסדר. ננסה שוב לבד בעוד רגע.",
};
