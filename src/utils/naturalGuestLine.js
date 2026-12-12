/**
 * The ways people actually write "who comes with whom", in Hebrew, turned into
 * the one shape parseGuestList already reads — "name + companion + …", "+N",
 * "xN" — before it reads them (154, owner 8.12).
 *
 * Measured before this existed: "אריאל ישראל בא עם מיכאל ואודליה" became ONE
 * guest whose name was the whole sentence, one seat. So did "עם", "ואשתו",
 * "(זוג)", "ומשפחה 4" (the word stayed in the name), "ועוד 2" (the name was
 * "אריאל ישראל ועוד", two seats instead of three) and "אריאל ומיכל ישראל"
 * (one seat). The owner: "כל עוד זה לא תבני, כל דבר יכול לשבור את השם הראשי,
 * את מי שבא איתו ואת כמות המשתתפים — שזה הכי בעיה".
 *
 * Rules, not AI: free, instant, and each one pinned by a test. What they
 * cannot settle ("והילדים" — how many?) is LEFT in the name on purpose, so
 * looksUnsure() flags the row on the review screen instead of guessing.
 */

const NUM = {
  "אחד": 1, "אחת": 1, "שניים": 2, "שתיים": 2, "שני": 2, "שתי": 2,
  "שלושה": 3, "שלוש": 3, "ארבעה": 4, "ארבע": 4, "חמישה": 5, "חמש": 5,
  "שישה": 6, "שש": 6, "שבעה": 7, "שבע": 7, "שמונה": 8, "תשעה": 9, "תשע": 9,
  "עשרה": 10, "עשר": 10,
};
// "שני" / "שתי" are construct forms — a number only BEFORE a noun ("שני
// אנשים", "שתי בנות"). Alone they are names: "דוד לוי + שני" is David and
// Shani, and reading it as "+2" gave three seats and lost her (review, 8.12).
const CONSTRUCT = new Set(["שני", "שתי"]);
const COUNTED_NOUN = "(?:אנשים|איש|נפשות|מלווים|מלוות|נוספים|נוספות|ילדים|ילדות|בנים|בנות|חברים|חברות|אורחים|אורחות)";
const NUM_WORD = Object.keys(NUM).filter(w => !CONSTRUCT.has(w)).sort((a, b) => b.length - a.length).join("|");

// One companion each, named by the relation — a real answer for a place card
// (COMPANION_NAME_HINT: "בעל" / "חבר" is better than an empty chair).
const REL = [
  "בן זוגה", "בן זוגו", "בת זוגו", "בת זוגה", "בן הזוג", "בת הזוג",
  "אשתו", "אשתי", "בעלה", "בעלי", "זוגתו", "זוגתה",
  "החבר", "החברה", "חברו", "חברתו", "חברתה", "חברה", "חבר",
  "ארוסתו", "ארוסה", "ארוסו", "בנו", "בנה", "בתו", "בתה", "הבן", "הבת",
  "אמו", "אמה", "אביו", "אביה", "אמא", "אבא", "סבתא", "סבא",
  "אחיו", "אחיה", "אחותו", "אחותה", "האח", "האחות", "הילד", "הילדה",
  "מלווה", "מלווה/ת",
];
// Two people, names unknown.
const PARENTS = ["הוריו", "הוריה", "ההורים"];
const REL_RE = new RegExp(`(?:^|\\s)ו(${[...PARENTS, ...REL].map(r => r.replace("/", "\\/")).join("|")})\\s*$`, "u");

const SEATS_NOUN = "(?:אנשים|איש|נפשות|מלווים|מלוות|נוספים|נוספות)";
// Weiss, Wolf, Wolfson, Vaknin, Vanunu… — Israeli surnames that begin with ו.
// A ו starting one of these is the name, not "and": "רונית לוי וקנין" is one
// person, and splitting it made "קנין" a guest (review, 8.12).
const VAV_SURNAME = /^ו(?:יי|ול|ו|קנין|ענונו|נונו|אזנה|יסמן|יצמן|יזל|קסלר|גנר|רטהיים|ינר|ינשטיין|ייס|יס$|ולך|קנונו|זאנה)/u;
// …and first names that begin with ו: "רונית ורד כהן" is Ronit and VERED,
// not Ronit and "רד".
const VAV_NAMES = new Set(["ורד", "ורדה", "ורדית", "ויקי", "ויוי", "ולרי", "ויקטור", "ויולט", "ויויאן", "ונסה", "ולנטינה", "ואדים", "וסילי", "ויטלי", "ויטה", "ולדי"]);

const collapse = (s) => s.replace(/\s+/g, " ").trim();
// A family or "the kids" says nothing about HOW MANY — never a single
// companion named "משפחה"; left in the name, and flagged.
const UNCOUNTED = /^ו?(?:ה?משפחה|משפחתו|משפחתה|ה?ילדים|ילדיו|ילדיה|הילדות)$/u;
const isAndWord = (w) => w.startsWith("ו") && w.length >= 3 && !VAV_SURNAME.test(w) && !VAV_NAMES.has(w) && !UNCOUNTED.test(w);

function numberWordsToDigits(s) {
  const lead = "((?:^|\\s)(?:ו?עוד|\\+|עם|ו?משפחה(?:\\s+של)?)\\s*)";
  return s
    .replace(new RegExp(`${lead}(${NUM_WORD})(?=\\s|$|[)])`, "gu"), (_, pre, w) => `${pre}${NUM[w]}`)
    .replace(new RegExp(`${lead}(שני|שתי)(?=\\s+${COUNTED_NOUN})`, "gu"), (_, pre, w) => `${pre}${NUM[w]}`);
}

/** Companions written after "עם", as "+ name" groups the parser reads. */
function companionsAfterWith(list) {
  const t = collapse(list.replace(/[.]+$/, ""));
  // "עם 2 ילדים" / "עם עוד 3" — a number, not names.
  const n = t.match(/^(?:עוד\s+)?(\d{1,2})(?:\s+\S+)?$/u);
  if (n) return { plus: parseInt(n[1], 10) };
  const items = t.split(/\s*[,،]\s*/).flatMap(part => {
    // "מיכאל ואודליה" → two; a ו-word starts the next person.
    const out = [];
    for (const w of part.split(" ")) {
      if (out.length && isAndWord(w)) out.push(w.slice(1));
      else if (out.length) out[out.length - 1] += " " + w;
      else out.push(w);
    }
    return out;
  }).map(collapse).filter(Boolean);
  if (!items.length) return null;
  const names = [];
  for (const it of items) {
    if (PARENTS.includes(it)) names.push("הורה", "הורה");
    else if (/^(?:ה?ילדים|ילדיו|ילדיה|הילדות)$/u.test(it)) return null;   // how many? leave it to be flagged
    else names.push(it);
  }
  return { names };
}

export function naturalize(input) {
  let s = collapse(String(input ?? ""));
  if (!s) return s;
  // "(זוג)" — two in all. Before the bracket check below, which would
  // otherwise leave it in the name.
  s = s.replace(/\(\s*זוג\s*\)\s*$/u, " x2").trim();
  // "דוד ושרה לוי +2" — the couple, and that many more (192, G-09). The "+2"
  // below would return the line as it is, and "דוד ושרה לוי" became one
  // person's name with three seats: the partner lost, and one seat short.
  const coupleN = s.match(/^(\p{L}[\p{L}'"״׳-]*)\s+(ו\p{L}[\p{L}'"״׳-]+)\s+(\p{L}[\p{L}'"״׳-]+)\s*\+\s*(\d{1,2})$/u);
  if (coupleN && isAndWord(coupleN[2]) && !UNCOUNTED.test(coupleN[3])) {
    const more = parseInt(coupleN[4], 10);
    return `${coupleN[1]} ${coupleN[3]} +${more + 1} (${coupleN[2].slice(1)} ${coupleN[3]})`;
  }
  // Already in the parser's own shape: leave the tested paths alone.
  if (/\(|\+\s*\d/.test(s)) return s;
  s = numberWordsToDigits(s);

  // "ועוד 2", "+ עוד 2", "עוד 3 אנשים" — that many more.
  // "עם עוד 2 אנשים" too: the "עם" goes with it, or it was left in the name
  // as "דוד לוי +" (review, 8.12).
  s = s.replace(new RegExp(`(?:^|\\s)(?:\\+\\s*|עם\\s+)?ו?עוד\\s+(\\d{1,2})(?:\\s+${COUNTED_NOUN})?\\s*$`, "u"), (_, n) => ` +${n}`);

  // "ומשפחה 4", "+ משפחה של 5", "עם המשפחה (3)" — the family, N in all.
  s = s.replace(new RegExp(`(?:^|\\s)(?:\\+\\s*|עם\\s+)?(?:ו|ה)?(?:משפחה|משפחתו|משפחתה)(?:\\s+של)?\\s*[-–—:]?\\s*(\\d{1,2})(?:\\s+${SEATS_NOUN})?\\s*$`, "u"),
    (_, n) => ` x${n}`);

  // "(זוג)" / "- זוג" / "זוג" at the end, not "בן זוג" — two in all.
  s = s.replace(/(?:^|\s)(?<!בן\s|בת\s)[-–—]?\s*זוג\s*$/u, " x2");

  // "… בא עם מיכאל ואודליה" / "… עם אשתו" / "… בליווי דנה".
  const withM = s.match(/^(.*?\p{L}.*?)\s+(?:(?:בא|באה|באים|באות|מגיע|מגיעה|מגיעים|מגיעות|יחד|ביחד)\s+)?(?:עם|בליווי)\s+(.+)$/u);
  if (withM) {
    const c = companionsAfterWith(withM[2]);
    if (c?.plus) return collapse(`${withM[1]} +${c.plus}`);
    if (c?.names) return collapse(`${withM[1]} ${c.names.map(n => `+ ${n}`).join(" ")}`);
    return s;   // "עם הילדים" — left whole, and flagged
  }

  // "… ואשתו", "… ובעלה והוריו" — peeled from the right.
  const tail = [];
  for (let m = s.match(REL_RE); m; m = s.match(REL_RE)) {
    tail.unshift(...(PARENTS.includes(m[1]) ? ["הורה", "הורה"] : [m[1]]));
    s = s.slice(0, m.index);
  }
  if (tail.length && /\p{L}/u.test(s)) return collapse(`${s} ${tail.map(n => `+ ${n}`).join(" ")}`);
  if (tail.length) s = collapse(input);

  // "אריאל ומיכל ישראל" — two first names, one surname.
  const couple = s.match(/^(\p{L}[\p{L}'"״׳-]*)\s+(ו\p{L}[\p{L}'"״׳-]+)\s+(\p{L}[\p{L}'"״׳-]+)$/u);
  if (couple && isAndWord(couple[2]) && !UNCOUNTED.test(couple[3])) {
    return `${couple[1]} ${couple[3]} + ${couple[2].slice(1)} ${couple[3]}`;
  }

  // "אריאל ישראל ומיכל" — a full name, and one more first name.
  const andOne = s.match(/^(\p{L}\S*\s+\p{L}\S*)\s+(ו\p{L}\S+)$/u);
  if (andOne && isAndWord(andOne[2])) return `${andOne[1]} + ${andOne[2].slice(1)}`;

  return s;
}

/**
 * A row the rules could not settle: words that only appear when a sentence
 * was read as a name, or a name too long to be one. The review screen marks it
 * (importReview.js "unsure"), so it is looked at, never silently wrong.
 */
// "וילדיהם", "ומשפחתם", "והנכדים" too (192, G-09): "אבי ואילנה כהן וילדיהם"
// went in as one seat with no flag at all.
const UNSURE_WORDS = /(?:^|\s)(?:עם|בליווי|ועוד|עוד|בא|באה|באים|באות|מגיע|מגיעה|מגיעים|מגיעות|ומשפחה|משפחה|המשפחה|ומשפחתו|ומשפחתה|ומשפחתם|משפחתם|והילדים|הילדים|ילדים|ילדיו|ילדיה|וילדיו|וילדיה|ילדיהם|וילדיהם|ילדיהן|וילדיהן|והנכדים|ונכדיהם|אנשים|נפשות|מלווים)(?=\s|$)/u;
export function looksUnsure(name) {
  const n = collapse(String(name ?? ""));
  if (!n) return false;
  const words = n.split(" ");
  // "דנה ויוסי" — maybe two people, maybe one (a surname with ו): asked, not guessed.
  const twoFirstNames = words.length === 2 && isAndWord(words[1]);
  // A number glued into the name — "אורי לוי 05012345678", one digit too many
  // to be a phone, so the parser left it where the host can see it (G-09).
  const digitsInName = /\d{7,}/.test(n.replace(/[-\s]/g, ""));
  return UNSURE_WORDS.test(n) || n.includes("+") || words.length >= 5 || twoFirstNames || digitsInName;
}
