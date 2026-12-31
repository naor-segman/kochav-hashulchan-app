import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";
import { TOURS } from "./tours.js";
import { AREAS } from "./eventAreas.js";
import { SHARE_GROUPS } from "../components/share/shareLinks.js";

/**
 * The tour skips a step whose part is not on the page — which is right on a
 * first visit to an empty screen, and also exactly how a RENAMED or deleted
 * `data-tour` would hide: the step just stops appearing, nothing errors, and
 * every check that walks the tour still passes. So: every target named here
 * must be written as a literal `data-tour="…"` somewhere in src/.
 */

function sources(dir, out = []) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.jsx?$/.test(f) && !/\.test\./.test(f)) out.push(readFileSync(p, "utf8"));
  }
  return out;
}
const SRC = sources("src").join("\n");
const declared = new Set([
  ...[...SRC.matchAll(/data-tour="([^"]+)"/g)].map(m => m[1]),
  // A conditional target — data-tour={cond ? "key" : undefined} — names its
  // key as a string literal inside the expression.
  ...[...SRC.matchAll(/data-tour=\{[^}]*?"([a-z]+\.[A-Za-z]+)"/g)].map(m => m[1]),
  // A component that sets data-tour from a prop (AccountNeeded's `tour`).
  ...[...SRC.matchAll(/\btour="([a-z]+\.[A-Za-z]+)"/g)].map(m => m[1]),
]);
// The share screen keys its cards by group: data-tour={"share." + group.id}.
if (SRC.includes('data-tour={"share." + group.id}')) SHARE_GROUPS.forEach(g => declared.add("share." + g.id));

describe("tours — every step points at something that exists", () => {
  for (const [screen, steps] of Object.entries(TOURS)) {
    it(`${screen}: every target is a data-tour in the code`, () => {
      const missing = steps.filter(s => s.target && !declared.has(s.target)).map(s => s.target);
      expect(missing).toEqual([]);
    });
  }
});

describe("tours — the copy", () => {
  for (const [screen, steps] of Object.entries(TOURS)) {
    it(`${screen}: 3–7 steps, each with a title and a text, no "!"`, () => {
      // A step marked `instead` takes another's place in a different state of
      // the screen (signed out / signed in but not saved yet) — the two are
      // never on the page together, so it does not lengthen the tour.
      const shown = steps.filter(s => !s.instead);
      expect(shown.length).toBeGreaterThanOrEqual(3);
      expect(shown.length).toBeLessThanOrEqual(7);
      for (const s of steps.filter(x => x.instead)) {
        expect(steps.some(x => x.target === s.instead && !x.instead)).toBe(true);
      }
      for (const s of steps) {
        expect(s.title?.trim()).toBeTruthy();
        expect(s.text?.trim()).toBeTruthy();
        expect(s.text).not.toMatch(/!/);
      }
    });
  }
});

describe("tours — coverage", () => {
  it("every screen a host can open from the event's areas has a tour", () => {
    // The owner's spec (2.10 #13): "כל השלבים במשתמש, מההתחלה ועד הסוף".
    const screens = AREAS.flatMap(a => a.items.map(it => it.id));
    expect(screens.filter(id => !TOURS[id])).toEqual([]);
  });
  it("and the event list, the start form and the event's map", () => {
    expect(Object.keys(TOURS)).toEqual(expect.arrayContaining(["start", "dashboard", "hub"]));
  });
});

/**
 * Owner, 11.12: "לא עדכנת את כל ההסברים !!!". Four ways into the guest list
 * were on the screen while the tour still said three, and the reserve rule
 * and the hall map were in no explanation. A target that exists is not a text
 * that is true — these pin what the texts must say about what the screens do.
 */
describe("tours — the texts keep up with the screens", () => {
  const step = (screen, target) => TOURS[screen].find(s => s.target === target);
  const NUM = { 2: "שתי", 3: "שלוש", 4: "ארבע", 5: "חמש", 6: "שש" };

  it("guests: the title counts the way cards on the screen, and the text names each", () => {
    const gm = readFileSync("src/screens/GuestManagerScreen.jsx", "utf8");
    const ways = [...gm.matchAll(/<span className=\{styles\.wayTitle\}>([^<]+)</g)].map(m => m[1]);
    expect(ways.length).toBeGreaterThanOrEqual(4);
    const s = step("guests", "guests.ways");
    expect(s.title).toContain(NUM[ways.length]);
    for (const word of ["להקליד", "להדביק", "אקסל", "אנשי הקשר", "קישור"]) expect(s.text).toContain(word);
  });

  it("the help page counts the same ways", () => {
    const gm = readFileSync("src/screens/GuestManagerScreen.jsx", "utf8");
    const n = [...gm.matchAll(/<span className=\{styles\.wayTitle\}>/g)].length;
    const help = readFileSync("src/screens/HelpScreen.jsx", "utf8");
    expect(help).toContain(`יש ${NUM[n]} דרכים`);
  });

  // 195.5: the assistant left the bottom of the page for a floating button.
  it("seating points at the floating assistant, not at a card under the tables", () => {
    const a = step("seating", "seating.assistant");
    expect(a).toBeTruthy();
    for (const word of ["בפינה", "הציון", "שולחן עמוס", "אילוץ", "ממתינים", "בטלו"]) expect(a.text).toContain(word);
    expect(step("seating", "seating.tables").text).not.toMatch(/העוזר/);
    const help = readFileSync("src/screens/HelpScreen.jsx", "utf8");
    expect(help).toContain("העוזר החכם הוא הכפתור שבפינה השמאלית של המסך");
    expect(help).not.toContain("העוזר החכם ורשימת הודעות הווטסאפ נמצאים מתחת לשולחנות");
  });

  it("seating says a reserve table is filled only on the host's yes (188)", () => {
    expect(step("seating", "seating.run").text).toMatch(/רזרבה.*תישאלו/);
  });

  it("tables explains the hall map upload, reserve tables, fixtures and the whole-hall view", () => {
    expect(step("tables", "tables.map").text).toMatch(/AI/);
    const hall = step("tables", "tables.hall").text;
    for (const word of ["רזרבה", "רחבה", "במקום ריק"]) expect(hall).toContain(word);
  });

  // 192 T-12: the whole-hall window zooms and pans — the tour says how.
  it("tables says the whole hall zooms and pans, and how to get it all back", () => {
    const hall = step("tables", "tables.hall").text;
    for (const word of ["מגדילים", "בשתי אצבעות", "בגרירה", "התאמה למסך"]) expect(hall).toContain(word);
  });

  // 195.3: one hall tab — the steps, moving on the map, sizes and fixtures
  // are the tables tour's; the sketch editor's own tour is gone.
  it("tables walks the three steps, the spread, moving, sizes and fixtures — and there is no sketch tour (195.3)", () => {
    expect(TOURS.floorplan).toBeUndefined();
    expect(step("tables", "tables.steps").text).toMatch(/מפת האולם, השולחנות, ואז הסידור/);
    expect(step("tables", "tables.hall").text).toContain("פרסו את השולחנות על מפה");
    const fx = step("tables", "tables.fixtures").text;
    for (const word of ["גוררים שולחן", "בטלפון לוחצים עליו רגע", "גודל השולחנות", "חופה, במה, בר", "החזירו"]) expect(fx).toContain(word);
    // 195 decision 4: the tray of tables waiting for a place — drag, tap-tap, and back.
    for (const word of ["גוררים אותו אל המפה", "בטלפון לוחצים עליו, ואז על המקום שלו", "הורידו מהמפה"]) expect(fx).toContain(word);
    expect(JSON.stringify(TOURS.tables)).not.toMatch(/סקיצת אולם/);
  });

  // 195.4: the groups are the preferences part of "אילוצים והעדפות" now.
  it("constraints explains the groups: a table, together, fill-ins only from a group the host marked, near or far (160, 195.4)", () => {
    expect(TOURS.tables.some(x => x.target === "tables.groups")).toBe(false);
    const s = step("constraints", "constraints.prefs").text;
    expect(s).toContain("באיזה שולחן");
    for (const word of ["יושבת יחד", "להשלים", "רק כשחסרים שולחנות", "קרוב", "רחוק", "לבד"]) expect(s).toContain(word);
    expect(step("seating", "seating.run").text).toContain("כל קבוצה יחד");
    const help = readFileSync("src/screens/HelpScreen.jsx", "utf8");
    for (const word of ["אילוצים והעדפות", "רק כשחסרים שולחנות", "קרוב או רחוק", "כל קבוצה יושבת יחד"]) expect(help).toContain(word);
  });

  it("the duplicates card has its step", () => {
    expect(step("guests", "guests.dups")).toBeTruthy();
  });

  // 192: what the guests screen does since the phone round, said where the
  // tour and the help page explain it.
  it("guests: search by phone, the folded filters, bulk actions, edit under the row, people counted", () => {
    const filter = step("guests", "guests.filter").text;
    for (const word of ["טלפון", "סינון ומיון", "ממיינים", "מחיקה"]) expect(filter).toContain(word);
    expect(step("guests", "guests.list").text).toContain("מתחת לשורה");
    expect(step("guests", "guests.counts").text).toContain("כל מי שמצטרף נספר");
    expect(step("guests", "guests.form").text).toContain("Enter בכל שדה");
    expect(step("guests", "guests.ways").text).toContain("מי שכבר ברשימה לא נוסף שוב");
    const help = readFileSync("src/screens/HelpScreen.jsx", "utf8");
    expect(help).toContain("מי שכבר ברשימה לא נוסף שוב");
    expect(help).toContain("עם השולחן של כל אורח");
  });

  // 192 G-02 (second pass): on a phone a row has no delete button — it is in
  // the edit form — and the guest just added is shown above the form.
  it("guests: where deleting is, and what the row and the add form show", () => {
    const list = step("guests", "guests.list").text;
    expect(list).toContain("מתוך טופס העריכה");
    expect(list).toContain("והשולחן");
    expect(list).toContain("מוצגים 200 בכל פעם");
    expect(step("guests", "guests.form").text).toContain("מעל שדה השם רואים מה נשמר");
    expect(readFileSync("src/screens/HelpScreen.jsx", "utf8")).toContain("אורח מוחקים מתוך טופס העריכה שלו");
  });
});

describe("tours name what the screen shows (192 SI-13)", () => {
  it("no step points at a 'תצוגה מקדימה' button that does not exist", () => {
    for (const key of ["site", "announce"]) {
      for (const step of TOURS[key]) expect(step.text).not.toMatch(/תצוגה מקדימה|כאן גם התצוגה/);
    }
  });
  it("the site link step names the button on that card", () => {
    const step = TOURS.site.find(s => s.target === "site.link");
    expect(step.text).toContain("פתחו בלשונית");
  });
});

describe("tours name what the screen shows (192 SI-13)", () => {
  it("no step points at a 'תצוגה מקדימה' button that does not exist", () => {
    for (const key of ["site", "announce"]) {
      for (const step of TOURS[key]) expect(step.text).not.toMatch(/תצוגה מקדימה|כאן גם התצוגה/);
    }
  });
  it("the site link step names the button on that card", () => {
    const step = TOURS.site.find(s => s.target === "site.link");
    expect(step.text).toContain("פתחו בלשונית");
  });
});

// 151 (owner 7.12 / 12.12): the ready-made invitation is explained where the
// tour and the help page explain the screen — and says what the guest sees.
describe("151 — the ready-made invitation is in the explanations", () => {
  it("the announce tour has the choice, with both file kinds and 'only it'", () => {
    const s = TOURS.announce.find(x => x.target === "announce.source");
    expect(s).toBeTruthy();
    for (const w of ["קאנבה", "PDF", "JPG", "רק אותו", "הסירו"]) expect(s.text).toContain(w);
  });
  it("the help page answers it, naming the button on the screen", () => {
    const help = readFileSync("src/screens/HelpScreen.jsx", "utf8");
    const editor = readFileSync("src/screens/AnnouncementsEditorScreen.jsx", "utf8");
    for (const label of ["להעלות הזמנה מוכנה", "הסירו וחזרו לדף המעוצב"]) {
      expect(editor).toContain(label);
      expect(help).toContain(label);
    }
    expect(help).toContain("פתחו את ההזמנה");
    expect(readFileSync("src/screens/AnnouncementScreen.jsx", "utf8")).toContain("פתחו את ההזמנה");
  });
});

// 138 — the personal guest link, said where the tour and the help page explain
// the screens that send it and show who opened it.
describe("tours — the personal guest link (138)", () => {
  const step = (screen, target) => TOURS[screen].find(s => s.target === target);
  it("guests, RSVP and messages name the personal link and both view states", () => {
    for (const [screen, target] of [["guests", "guests.list"], ["rsvps", "rsvps.unanswered"], ["messages", "messages.guests"]]) {
      const t = step(screen, target).text;
      expect(t).toContain("צפה בהזמנה");
      expect(t).toContain("לא פתח");
    }
    expect(step("guests", "guests.list").text).toContain("קישור אישי");
    expect(step("messages", "messages.link").text).toContain("הקישור אישי");
    expect(step("rsvps", "rsvps.list").text).toContain("בשם אחר");
  });
  // Review 13.12: "לא פתח" needs a recorded send; a copy is not one.
  it("says that a copied link is not counted as sent", () => {
    expect(TOURS.rsvps.find(s => s.target === "rsvps.unanswered").text).toContain("שרק הועתק");
    expect(readFileSync("src/screens/HelpScreen.jsx", "utf8")).toContain("שרק העתקתם לא נספר כנשלח");
  });
  it("the help page answers it", () => {
    const help = readFileSync("src/screens/HelpScreen.jsx", "utf8");
    for (const word of ["קישור אישי", "צפה בהזמנה", "לא פתח", "בשם אחר", "הקישור הכללי ממשיך לעבוד"]) expect(help).toContain(word);
  });
});

// Owner 13.12: one guest's link can be replaced — said where it is explained.
describe("tours — replacing one guest's personal link (138)", () => {
  it("the guest list step and the help page say it, and what the old link does after", () => {
    const t = TOURS.guests.find(s => s.target === "guests.list").text;
    expect(t).toContain("\"החליפו קישור\"");
    expect(t).toContain("בלי השם");
    const help = readFileSync("src/screens/HelpScreen.jsx", "utf8");
    expect(help).toContain("ב\\\"החליפו קישור\\\": הקודם נפתח מאז כמו ההזמנה הכללית, בלי השם");
  });
});

// Owner 13.12: the greeting line is the host's to change — said where it is edited.
describe("tours — the personal-link greeting (138)", () => {
  it("the invitation and site editors' steps name the field and {שם}; the help page says where", () => {
    for (const [screen, target] of [["announce", "announce.content"], ["site", "site.hero"]]) {
      expect(TOURS[screen].find(s => s.target === target).text).toContain("\"פנייה אישית לאורח\"");
    }
    expect(TOURS.announce.find(s => s.target === "announce.content").text).toContain("{שם}");
    const help = readFileSync("src/screens/HelpScreen.jsx", "utf8");
    expect(help).toContain("מחכים לכם! 🎉");
    expect(help).toContain("ב\\\"פנייה אישית לאורח\\\", בעורך ההזמנה או האתר");
  });
});
