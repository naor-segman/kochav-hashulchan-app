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
const VAV_NAMES = new Set([
  "ורד", "ורדה", "ורדית", "ורדינה", "ויקי", "ויוי", "ולרי", "ולריה", "ויקטור", "ויקטוריה", "ויולט", "ויולטה",
  "ויויאן", "ונסה", "ולנטינה", "ולנטין", "ואדים", "וסילי", "ויטלי", "ויטה", "ולדי", "ולדימיר", "ולד", "ולדיק",
  "ורה", "ויקה", "וובה", "וילי", "וויליאם", "וולטר", "וינסנט",
]);
// Arabic first names (195.1): "מוחמד וסים" is Mohammed Wasim, not "and סים".
// Second in a line they are the father's name as often as not — one person,
// and not flagged either (a full name in every Arab family's list).
const VAV_ARABIC = new Set(["וליד", "וואליד", "ואאל", "וסים", "ויסאם", "ופא", "ויאם", "וג'די", "ודיע", "וג'יה", "ואפי"]);
for (const n of VAV_ARABIC) VAV_NAMES.add(n);
// More surnames that open with ו (195.1) — and the endings that only a surname
// has: "יעקב ונטורה", "מירב ורדי", "דנה וקסמן" are one person each.
const VAV_SURNAME_MORE = /^ו(?:נטורה|רדי|לנסי|יטל|ידאל|אקנין|ידר|רבין)/u;
const VAV_SURNAME_END = /^ו\p{L}{2,}(?:מן|מאן|ברג|בורג|שטיין|שטין|סקי|סקה|וביץ|ביץ|פלד|בוים|זון)$/u;
// Owner, 29.12 (195 q1): "דניאל ונוס" is Daniel VENUS — one guest, not
// Daniel and "נוס". Whole words only: "ונוס" must not catch "ונוספים".
const VAV_SURNAME_WHOLE = /^ו(?:נוס|עקנין|אנונו|רסנו|יזנר|ינטר)$/u;

const collapse = (s) => s.replace(/\s+/g, " ").trim();
// A family or "the kids" says nothing about HOW MANY — never a single
// companion named "משפחה"; left in the name, and flagged.
// "ובנותיה", "והבנים" (195.1): how many daughters? — the same question.
const KIDS = "ה?ילדים|ילדיו|ילדיה|ילדיהם|ילדיהן|הילדות|ה?נכדים|ה?נכדות|נכדיו|נכדיה|נכדיהם|הבנים|הבנות|בניו|בניה|בניהם|בנותיו|בנותיה|בנותיהם";
const UNCOUNTED = new RegExp(`^ו?(?:ה?משפחה|משפחתו|משפחתה|משפחתם|${KIDS})$`, "u");
/**
 * The person a ו-word adds, or null when the ו is part of the word itself.
 * "ומיכל" → "מיכל". "וייס", "ורד", "ונטורה" → null (a surname / a first name
 * that starts with ו). "וורד" / "וויקי" — the ו of "and" before a name that
 * itself starts with ו — → "ורד" / "ויקי" (195.1: "רונית וורד" was one guest).
 */
function vavRest(w) {
  if (!w.startsWith("ו") || w.length < 3) return null;
  if (w.startsWith("וו") && VAV_NAMES.has(w.slice(1))) return w.slice(1);
  if (VAV_SURNAME.test(w) || VAV_SURNAME_MORE.test(w) || VAV_SURNAME_END.test(w) || VAV_SURNAME_WHOLE.test(w) || VAV_NAMES.has(w) || UNCOUNTED.test(w)) return null;
  return w.slice(1);
}
const isAndWord = (w) => vavRest(w) != null;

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
      if (out.length && isAndWord(w)) out.push(vavRest(w));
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
  // "דוד ושרה לוי +2", "אריאל ומיכל ישראל", "אריאל ישראל ומיכל" — the
  // people joined by ו are split by splitParty() in the parser, AFTER the
  // count notation is off the line (195.1). One rule for every shape of it.

  // "משפחת דהן - דוד, רינה, אור ושיר" — the family, then who is in it: the
  // bracket the parser already reads ("משפחת לוי (דוד, שרה)", 117).
  const famList = s.match(/^(משפחת\s+[^\d\-–—:()]+?)\s*[-–—:]\s*(\p{L}[^\d()+]*(?:,|\sו)[^\d()+]*)$/u);
  if (famList) s = `${famList[1]} (${famList[2]})`;

  // Already in the parser's own shape: leave the tested paths alone.
  if (/\(|\+\s*\d/.test(s)) return s;
  s = numberWordsToDigits(s);
  // "ו-3 ילדים", "ו 2" — "and 3 more" (195.1): the ו glued to a number.
  // "ושני הילדים", "ושלושה ילדים" — the same, in words.
  s = s.replace(new RegExp(`(^|\\s)ו(${NUM_WORD}|שני|שתי)\\s+(ה?${COUNTED_NOUN})\\s*$`, "u"), (_, pre, w, noun) => `${pre}ועוד ${NUM[w]} ${noun.replace(/^ה/, "")}`);
  s = s.replace(/(^|\s)ו\s*[-–־]?\s*(\d{1,2})(?=\s|$)/u, "$1ועוד $2");
  // "שירה ואלון 2 ילדים" — the children come on top of the people named
  // ("4 אנשים" is the total, and stays with the parser's count forms).
  s = s.replace(/(\p{L})(?<!עוד|עם)\s+(\d{1,2})\s+(?:ילדים|ילדות|בנים|בנות)\s*$/u, "$1 ועוד $2");

  // "ועוד 2", "+ עוד 2", "עוד 3 אנשים" — that many more.
  // "עם עוד 2 אנשים" too: the "עם" goes with it, or it was left in the name
  // as "דוד לוי +" (review, 8.12).
  s = s.replace(new RegExp(`(?:^|\\s)(?:\\+\\s*|עם\\s+)?ו?עוד\\s+(\\d{1,2})(?:\\s+${COUNTED_NOUN})?\\s*$`, "u"), (_, n) => ` +${n}`);

  // "ומשפחה 4", "+ משפחה של 5", "עם המשפחה (3)" — the family, N in all.
  s = s.replace(new RegExp(`(?:^|\\s)(?:\\+\\s*|עם\\s+)?(?:ו|ה)?(?:משפחה|משפחתו|משפחתה)(?:\\s+של)?\\s*[-–—:]?\\s*(\\d{1,2})(?:\\s+${SEATS_NOUN})?\\s*$`, "u"),
    (_, n) => ` x${n}`);

  // "(זוג)" / "- זוג" / "זוג" at the end, not "בן זוג" — two in all.
  s = s.replace(/(?:^|\s)(?<!בן\s|בת\s)[-–—]?\s*זוג\s*$/u, " x2");
  // "הזוג כהן" / "זוג לוי" — a couple, two seats (195.1).
  s = s.replace(/^(ה?זוג\s+\p{L}[^\d]*)$/u, "$1 x2");

  // "… בא עם מיכאל ואודליה" / "… עם אשתו" / "… בליווי דנה".
  const withM = s.match(/^(.*?\p{L}.*?)\s+(?:(?:בא|באה|באים|באות|מגיע|מגיעה|מגיעים|מגיעות|יחד|ביחד)\s+)?(?:עם|בליווי)\s+(.+)$/u);
  if (withM) {
    const c = companionsAfterWith(withM[2]);
    if (c?.plus) return collapse(`${withM[1]} +${c.plus}`);
    if (c?.names) return collapse(`${withM[1]} ${c.names.map(n => `+ ${n}`).join(" ")}`);
    return s;   // "עם הילדים" — left whole, and flagged
  }

  // "אבי ואשתו ורד", "דנה ובעלה דוד" — the partner, by name (195.1): the
  // name is the companion; "ורד" here is Vered, never "and רד".
  const relNamed = s.match(/^(.*\p{L}.*?)\s+ו(?:אשתו|בעלה|בן זוגה|בת זוגו|זוגתו|זוגתה|ארוסתו|ארוסה|ארוסו|חברתו|חברו)\s+(\p{L}[\p{L}'"״׳-]*)$/u);
  const relName = relNamed?.[2];
  if (relName && !UNCOUNTED.test(relName) && !/^מה\p{L}{2,}$/u.test(relName) && !isAndWord(relName)
      && ![...PARENTS, ...REL].includes(relName)) return `${relNamed[1]} + ${relNamed[2]}`;

  // "… ואשתו", "… ובעלה והוריו" — peeled from the right.
  const tail = [];
  for (let m = s.match(REL_RE); m; m = s.match(REL_RE)) {
    tail.unshift(...(PARENTS.includes(m[1]) ? ["הורה", "הורה"] : [m[1]]));
    s = s.slice(0, m.index);
  }
  if (tail.length && /\p{L}/u.test(s)) return collapse(`${s} ${tail.map(n => `+ ${n}`).join(" ")}`);
  if (tail.length) s = collapse(input);

  return s;
}

/* ── 195.1: one line, several people ──────────────────────────────────────
 * Owner, 22.12: "דניאל ואודליה" went in as ONE guest called "דניאל ואודליה",
 * one seat. Two first names joined by ו are two people: the first is the row,
 * the rest come with them. Same for "&", "and", "/", and "דני, מיכל ונועה".
 *
 * Called by the parser on the NAME part only — the phone, "+2", "(…)", "x3"
 * are already off the line — so every count notation works with every shape
 * of couple. Returns:
 *   { main, companions }  — split, with a shared surname carried to the
 *                           first names ("דני ומיכל כהן" → דני כהן + מיכל כהן)
 *   { unsure: true }      — could be either; left whole and flagged
 *   null                  — one person (or nothing these rules read)
 */
const SEP = "\u0001";
// A title before the first name — not a first name itself, so "מר ומרת כהן"
// and "ד"ר יוסי ורונית לוי" still carry the surname.
const TITLES = new Set(['ד"ר', "ד״ר", "מר", "מרת", "גב'", "גב׳", "גברת", "הרב", "הרבנית", 'עו"ד', "עו״ד", "פרופ'", "פרופ׳", "mr", "mrs", "ms", "dr"]);
const isTitle = (w) => TITLES.has(w.toLowerCase().replace(/\.$/, ""));
const NAME_WORD = /^\p{L}[\p{L}'"״׳.-]*$/u;
// Words that describe a person, a family, or a sentence — never split on.
const NOT_A_NAME = /^(?:של|שלו|שלה|שלי|שלנו|שלהם|שלהן|עם|בלי|גם|או|ו?משפחת|ה?חברים|ה?חברות)$/u;

export function splitParty(text) {
  let s = collapse(String(text ?? ""));
  if (!s) return null;
  s = s
    .replace(/(^|\s)ו[\u0591-\u05C7]+(?=\p{L})/gu, "$1ו")      // "וְשרה" — niqqud on the ו
    .replace(/(^|\s)ו\s*[-–־]\s*(?=\p{L})/gu, "$1ו")            // "ו-מיכל"
    .replace(/(\S)\s+ו\s+(?=\p{L})/gu, "$1 ו")                  // "רון ו מיכל"
    .replace(/\s*&\s*/g, SEP)
    .replace(/\s+and\s+/gi, SEP)
    // "דני/מיכל" — but not "בן/בת זוג" or "מלווה/ת", which are one seat.
    .replace(/(?<!(?:^|\s)(?:בן|בת))\s*\/\s*(?!(?:בן|בת|ת)(?:\s|$))/gu, SEP);

  let joined = s.includes(SEP);
  const chunks = s.split(/\s*,\s*/).map(c => c.trim()).filter(Boolean);
  const segs = [];
  for (const chunk of chunks) {
    for (const part of chunk.split(SEP).map(collapse).filter(Boolean)) {
      let cur = [];
      for (const w of part.split(" ")) {
        const rest = cur.length ? vavRest(w) : null;
        if (rest) { segs.push(cur); cur = [rest]; joined = true; } else cur.push(w);
      }
      if (cur.length) segs.push(cur);
    }
  }
  const words = segs.flat();
  // People joined to a family or to "the kids" — how many? Asked, not
  // guessed ("משפחת כהן ומשפחת לוי"). Alone, "משפחת כהן" is one row.
  if (joined && words.some(w => UNCOUNTED.test(w) || /^ו?משפחת$/u.test(w))) return { unsure: true };
  if (words.some(w => NOT_A_NAME.test(w) || !NAME_WORD.test(w))) return null;
  if (!joined) {
    // "כהן, דוד" (surname first) or "דניאל, אודליה" (a couple)? Ask.
    if (chunks.length >= 2) return { unsure: true };
    // "רונית ורד": Ronit Vered, or Ronit and Vered written with one ו? Ask.
    if (words.slice(1).some(w => VAV_NAMES.has(w) && !VAV_ARABIC.has(w))) return { unsure: true };
    return null;
  }
  if (segs.length < 2 || segs.length > 8 || segs.some(g => g.length > 4)) return null;

  // "דני ומיכל כהן": every person before the last is a first name alone, and
  // the last has a surname — it is theirs too.
  const bare = (g) => g.filter(w => !isTitle(w)).length <= 1;
  const last = segs[segs.length - 1];
  // "מרת כהן" — after a title, the one word left IS the surname.
  const core = isTitle(last[0]) ? last.slice(1) : last;
  let surname = core.length >= 2 ? core.slice(1) : (core !== last ? core : []);
  // "דנה ויוסי מהצבא" — where they are from, not a surname to hand out.
  if (surname.some(w => /^מה\p{L}{2,}$/u.test(w))) surname = [];
  const people = segs.map((g, i) => (i < segs.length - 1 && surname.length && segs.slice(0, -1).every(bare)
    ? [...g, ...surname] : g).join(" "));
  return { main: people[0], companions: people.slice(1) };
}

/**
 * A row the rules could not settle: words that only appear when a sentence
 * was read as a name, or a name too long to be one. The review screen marks it
 * (importReview.js "unsure"), so it is looked at, never silently wrong.
 */
// "וילדיהם", "ומשפחתם", "והנכדים" too (192, G-09): "אבי ואילנה כהן וילדיהם"
// went in as one seat with no flag at all.
const UNSURE_WORDS = /(?:^|\s)(?:עם|בליווי|ועוד|עוד|בא|באה|באים|באות|מגיע|מגיעה|מגיעים|מגיעות|ומשפחה|משפחה|המשפחה|ומשפחתו|ומשפחתה|ומשפחתם|משפחתם|ומשפחת|והילדים|הילדים|ילדים|ילדיו|ילדיה|וילדיו|וילדיה|ילדיהם|וילדיהם|ילדיהן|וילדיהן|והנכדים|ונכדיהם|אנשים|נפשות|מלווים)(?=\s|$)/u;
// …and every other "how many children" word, with or without its ו (195.1).
const UNSURE_KIDS = new RegExp(`(?:^|\\s)ו?(?:${KIDS})(?=\\s|$)`, "u");
export function looksUnsure(name) {
  const n = collapse(String(name ?? ""));
  if (!n) return false;
  const words = n.split(" ");
  // "דנה ויוסי" — maybe two people, maybe one (a surname with ו): asked, not guessed.
  // "רונית ורד" too: Vered, or "and רד"? (195.1)
  const twoFirstNames = words.length === 2 && VAV_NAMES.has(words[1]) && !VAV_ARABIC.has(words[1]);
  // A ו-word still in the name after the reader split what it could (195.1):
  // "דני ומיכל - חברים מהעבודה" — another person in there, most likely.
  const andLeft = words.slice(1).some(isAndWord);
  // A number glued into the name — "אורי לוי 05012345678", one digit too many
  // to be a phone, so the parser left it where the host can see it (G-09).
  const digitsInName = /\d{7,}/.test(n.replace(/[-\s]/g, ""));
  return UNSURE_WORDS.test(n) || UNSURE_KIDS.test(n) || n.includes("+") || words.length >= 5 || twoFirstNames || andLeft || digitsInName;
}
