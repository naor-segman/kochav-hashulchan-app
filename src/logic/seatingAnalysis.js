// Rule-based smart seating suggestion engine — V2.
// Pure functions — no side effects, no API calls, no seating mutations.
//
// Suggestion shape (V2):
//   id                string
//   type              string            — category identifier
//   severity          "critical"|"warning"|"info"
//   section           "critical"|"fixes"|"opportunities"
//   explanation       string            — headline: what the issue is
//   whyMatters        string            — why this affects guest experience
//   impact            string            — specific scope / consequence
//   recommendedAction string            — what to do about it
//   canApply          boolean           — true when a safe one-step fix exists
//   applyAction       object|null       — action descriptor for SeatingScreen
//   score             number            — estimated quality-score improvement (0 = unknown)
//   confidence        "high"|"medium"|"low"
//   violationDelta    number            — estimated violation count change (negative = fewer)
//
// applyAction shapes:
//   { type: "unassignGuest", guestId, guestName, tableName }
//   { type: "moveGuest",     guestId, toTableId, guestName, fromTableName, toTableName }
//   { type: "swapGuests",    guestAId, guestAName, tableAId, tableAName,
//                            guestBId, guestBName, tableBId, tableBName }

// ── Quality score ─────────────────────────────────────────────────────────────

/**
 * Compute a 0–100 seating quality score from current event data.
 * Returns null when there is no meaningful data yet.
 *
 * Penalty model:
 *   "together" violation:              -15 per pair
 *   "apart"    violation:              -15 per pair
 *   "capacity" violation:              -10 per table
 *   unassigned guests (partial event): -3  per guest, capped at -20
 *   underused tables (<40%, cap ≥ 4):  -2  per table,  capped at -8
 */
export function computeQualityScore(guests, tables, constraints, seating, violations) {
  if (!guests.length || !tables.length) return null;

  const assigned = guests.filter(g => seating[g.id]);
  if (assigned.length === 0) return null;

  let score = 100;

  violations.forEach(v => {
    if (v.type === "together") score -= 15;
    else if (v.type === "apart") score -= 15;
    else if (v.type === "capacity") score -= 10;
  });

  // Declined guests don't need a seat — leaving them unseated is not a defect,
  // so they must not dock the quality score (matches generateSuggestions).
  const unassigned = guests.filter(g => !seating[g.id] && g.rsvp !== "declined");
  if (unassigned.length > 0) {
    score -= Math.min(20, unassigned.reduce((s, g) => s + (g.count || 1), 0) * 3);
  }

  // Chairs per table in one pass over the guests, not one pass per table
  // (192 M-09: this runs on every seat change; 150 tables × 1,000 rows).
  const usedAt = new Map();
  for (const g of guests) {
    const tid = seating[g.id];
    if (tid && g.rsvp !== "declined") usedAt.set(tid, (usedAt.get(tid) || 0) + (g.count || 1));
  }
  let underPenalty = 0;
  tables.forEach(t => {
    const used = usedAt.get(t.id) || 0;
    const pct = t.capacity > 0 ? used / t.capacity : 0;
    if (used > 0 && pct < 0.4 && t.capacity >= 4) underPenalty += 2;
  });
  score -= Math.min(8, underPenalty);

  return Math.max(0, Math.round(score));
}

// ── Private helpers ───────────────────────────────────────────────────────────

function buildApartPairs(constraints) {
  return new Set(
    constraints
      .filter(c => c.type === "apart")
      .map(c => [c.guestA, c.guestB].sort().join("___"))
  );
}

function buildTogetherPairs(constraints) {
  return new Set(
    constraints
      .filter(c => c.type === "together")
      .map(c => [c.guestA, c.guestB].sort().join("___"))
  );
}

/**
 * Would moving `guestId` to `toTableId` separate them from a "together"
 * partner they are currently sitting with?
 *
 * The move and swap suggestions all validated `apart` and none of them
 * validated `together`, so applying a suggestion advertised as violation-free
 * turned a clean arrangement into a critical violation.
 */
function moveBreaksTogether(guestId, toTableId, seating, togetherPairs) {
  const from = seating[guestId];
  if (!from || from === toTableId) return false;
  for (const key of togetherPairs) {
    const [a, b] = key.split("___");
    if (a !== guestId && b !== guestId) continue;
    const other = a === guestId ? b : a;
    // Only a partner they are WITH right now can be separated by this move.
    if (seating[other] === from) return true;
  }
  return false;
}

/**
 * Would SEATING a currently-unassigned guest at `toTableId` separate them from
 * a "together" partner who is already sitting somewhere else?
 *
 * `moveBreaksTogether` cannot answer this and never could: it returns false on
 * its first line for a guest with no current table, which is every guest this
 * question is about. So the `together_pending` one-click fix — whose entire
 * purpose is to satisfy a "together" constraint — could satisfy one and break
 * another while advertising violationDelta: 0. Measured, with
 * together(אמא,סבתא) + together(אמא,אבא) seated apart: 0 violations before,
 * 1 critical violation after, quality 93 → 81.
 */
function seatingBreaksTogether(guestId, toTableId, seating, togetherPairs) {
  for (const key of togetherPairs) {
    const [a, b] = key.split("___");
    if (a !== guestId && b !== guestId) continue;
    const other = a === guestId ? b : a;
    const otherTid = seating[other];
    if (otherTid && otherTid !== toTableId) return true;
  }
  return false;
}

function swapBreaksTogether(gA, tidA, gB, tidB, seating, togetherPairs) {
  return moveBreaksTogether(gA.id, tidB, seating, togetherPairs)
      || moveBreaksTogether(gB.id, tidA, seating, togetherPairs);
}

function swapViolatesApart(gA, tableAId, gB, tableBId, tableGuestsFn, apartPairs) {
  const tableBRest = tableGuestsFn(tableBId).filter(g => g.id !== gB.id);
  const tableARest = tableGuestsFn(tableAId).filter(g => g.id !== gA.id);
  for (const g of tableBRest) {
    if (apartPairs.has([gA.id, g.id].sort().join("___"))) return true;
  }
  for (const g of tableARest) {
    if (apartPairs.has([gB.id, g.id].sort().join("___"))) return true;
  }
  return false;
}

function moveViolatesApart(guestId, toTableId, tableGuestsFn, apartPairs) {
  const destGuests = tableGuestsFn(toTableId).filter(g => g.id !== guestId);
  for (const g of destGuests) {
    if (apartPairs.has([guestId, g.id].sort().join("___"))) return true;
  }
  return false;
}

// ── Suggestion generator ──────────────────────────────────────────────────────

/**
 * Generate smart seating suggestions from current event data.
 *
 * @param {object[]} guests
 * @param {object[]} tables
 * @param {object[]} constraints
 * @param {object}   seating          { [guestId]: tableId }
 * @param {number|null} qualityScore  output of computeQualityScore()
 * @param {object}   options
 * @param {string[]} options.lockedGuestIds  — IDs of guests that must not be moved by suggestions
 * @param {string[]} options.lockedTableIds  — IDs of tables that must not be moved into/out of by suggestions
 * @returns {object[]}  sorted by section (critical → fixes → opportunities), then severity
 */
export function generateSuggestions(
  guests, tables, constraints, seating, qualityScore = null,
  { lockedGuestIds = [], lockedTableIds = [], sideLabels = null } = {}
) {
  if (!guests.length || !tables.length) return [];

  const lockedGuests = new Set(lockedGuestIds);
  const lockedTables = new Set(lockedTableIds);

  const isGuestLocked = id => lockedGuests.has(id);
  const isTableLocked = id => lockedTables.has(id);

  const brideLabel = sideLabels?.bride ?? "צד כלה";
  const groomLabel = sideLabels?.groom ?? "צד חתן";

  const suggestions = [];
  const guestMap    = Object.fromEntries(guests.map(g => [g.id, g]));
  const tableMap    = Object.fromEntries(tables.map(t => [t.id, t]));

  // Chairs actually taken: a declined guest still listed at a table holds
  // none — the export and seatingTotals already agree on that (סב7, RG10c).
  //
  // Both read from maps built in ONE pass over the guests (192 M-09). They
  // were a filter over every guest per call, called per table and per
  // candidate: on a 1,000-row, 150-table event that was ~160ms of every seat
  // change at a mid-phone's speed, inside the render. Row order within a
  // table is unchanged (guests order), and seating is not changed in here.
  // tableGuests hands out a copy: a caller may sort or splice it.
  const guestsAt = new Map();
  const seatsAt  = new Map();
  for (const g of guests) {
    const tid = seating[g.id];
    if (!tid) continue;
    let list = guestsAt.get(tid);
    if (!list) guestsAt.set(tid, list = []);
    list.push(g);
    if (g.rsvp !== "declined") seatsAt.set(tid, (seatsAt.get(tid) || 0) + (g.count || 1));
  }
  const tableSeats  = tid => seatsAt.get(tid) || 0;
  const tableGuests = tid => (guestsAt.get(tid) || []).slice();

  const tableSpace  = tid => {
    const t = tableMap[tid];
    return t ? t.capacity - tableSeats(tid) : 0;
  };

  const assigned   = guests.filter(g =>  seating[g.id]);
  // Declined guests don't need a table, so they must not count as "unassigned"
  // — otherwise the suggestion/confirm count wouldn't match what the
  // seatUnassigned action (active guests only) actually seats.
  const activeForSeating = guests.filter(g => g.rsvp !== "declined");
  const unassigned = activeForSeating.filter(g => !seating[g.id]);

  const apartPairs    = buildApartPairs(constraints);
  const togetherPairs = buildTogetherPairs(constraints);

  // ── 1. Unassigned guests ──────────────────────────────────────────────────
  if (unassigned.length > 0 && assigned.length > 0) {
    const pct   = unassigned.length / activeForSeating.length;
    const seats = unassigned.reduce((s, g) => s + (g.count || 1), 0);
    suggestions.push({
      id:                "unassigned",
      type:              "unassigned",
      severity:          pct > 0.2 ? "critical" : "warning",
      section:           pct > 0.2 ? "critical" : "fixes",
      explanation:       `${unassigned.length} מתוך ${activeForSeating.length} רשומות עדיין לא קיבלו שולחן`,
      whyMatters:        "אורחים ללא מקום ישיבה עלולים להגיע לאירוע ולמצוא עצמם עומדים",
      impact:            `${seats} מקומות לא משובצים`,
      recommendedAction: 'שבצו אוטומטית את מי שנותר (השיבוצים הקיימים יישמרו), או שבצו כל אחד ידנית מהרשימה',
      canApply:          true,
      applyAction:       { type: "seatUnassigned", count: unassigned.length },
      score:             Math.min(20, unassigned.length * 3),
      confidence:        "high",
      violationDelta:    0,
    });
  }

  // ── 2. Together constraints violated ─────────────────────────────────────
  const togetherViol = [];
  constraints.forEach(c => {
    if (c.type !== "together") return;
    const ga = guestMap[c.guestA];
    const gb = guestMap[c.guestB];
    if (!ga || !gb) return;
    if (ga.rsvp === "declined" || gb.rsvp === "declined") return; // as computeViolations
    const ta = seating[c.guestA];
    const tb = seating[c.guestB];
    if (ta && tb && ta !== tb) togetherViol.push({ ga, gb, ta, tb });
  });

  if (togetherViol.length === 1) {
    const { ga, gb, ta, tb } = togetherViol[0];
    const remaining = tableSpace(ta);
    // Also check apart: fixing one constraint by breaking another is not a fix.
    // Fixing one constraint by breaking another is not a fix. `apart` was
    // checked here; `together` was not — so with together(A,B), together(B,C)
    // and together(B,D), moving B to A's table separated it from C and D and
    // the panel still printed "הפרה אחת פחות" beside the button. Sections 5, 9
    // and 10 already check both; this one was missed.
    // Both tables, not just the destination. The lock tooltip says "לא יוצעו
    // שינויים לשולחן זה" without qualification, and a host who locks a table is
    // saying "this one is settled" — pulling somebody OUT of it breaks that
    // promise exactly as much as putting somebody in.
    const canMove   = remaining >= (gb.count || 1) && !isGuestLocked(gb.id)
                      && !isTableLocked(ta) && !isTableLocked(tb)
                      && !moveViolatesApart(gb.id, ta, tableGuests, apartPairs)
                      && !moveBreaksTogether(gb.id, ta, seating, togetherPairs);
    suggestions.push({
      id:                `together_${ga.id}_${gb.id}`,
      type:              "together_violated",
      severity:          "critical",
      section:           "critical",
      explanation:       `${ga.name} ו${gb.name} שובצו לשולחנות שונים בניגוד לאילוץ "יחד"`,
      whyMatters:        "ייתכן שמדובר בבני זוג, הורה וילד, או אורחים שחשוב להם לשבת יחד — כדאי לכבד בקשה זו",
      impact:            `${tableMap[ta]?.name || "?"} ו${tableMap[tb]?.name || "?"} — שני שולחנות נפרדים`,
      recommendedAction: canMove
        ? `העבירו את ${gb.name} ל${tableMap[ta]?.name || "שולחן של " + ga.name}`
        : 'העבירו אחד מהם לשולחן השני, או הפעילו "חשבו מחדש"',
      canApply:    canMove,
      applyAction: canMove ? {
        type:          "moveGuest",
        guestId:       gb.id,
        toTableId:     ta,
        guestName:     gb.name,
        fromTableName: tableMap[tb]?.name || "?",
        toTableName:   tableMap[ta]?.name || "?",
      } : null,
      score:          15,
      confidence:     "high",
      violationDelta: -1,
    });
  } else if (togetherViol.length > 1) {
    suggestions.push({
      id:                "together_multi",
      type:              "together_violated",
      severity:          "critical",
      section:           "critical",
      explanation:       `${togetherViol.length} זוגות אורחים שובצו בנפרד בניגוד לאילוצי "יחד"`,
      whyMatters:        "לכל אחד מהזוגות הוגדר ידנית שחשוב לו לשבת עם מישהו מסוים — בקשות אלו חשוב לכבד",
      impact:            `${togetherViol.length} אילוצים מופרים בסידור הנוכחי`,
      recommendedAction: 'הפעילו "חשבו מחדש" לתיקון אוטומטי של כל האילוצים',
      canApply:          false,
      applyAction:       null,
      score:             togetherViol.length * 15,
      confidence:        "high",
      violationDelta:    -togetherViol.length,
    });
  }

  // ── 2b. Together pairs waiting on a seat ─────────────────────────────────
  // One member seated, the other not. This is not a conflict — computeViolations
  // deliberately no longer counts it — but it used to dock 15 points off the
  // quality score while producing NO suggestion at all, so the host saw a low
  // number with nothing to act on. 655 of 4,000 fuzzed events were in this
  // state. Now it says which pair, and where the seated one already sits.
  const togetherPending = [];
  constraints.forEach(c => {
    if (c.type !== "together") return;
    const ga = guestMap[c.guestA];
    const gb = guestMap[c.guestB];
    if (!ga || !gb) return;
    // A guest who declined is not waiting for a seat. With them in, the panel
    // said "X עדיין ללא שולחן" and offered one click to seat someone who is
    // not coming — in ~1 of 10 fuzzed events (29.9 second review, סב8) — and
    // re-offered it after every recompute, since the engine never seats a no.
    if (ga.rsvp === "declined" || gb.rsvp === "declined") return;
    const ta = seating[c.guestA];
    const tb = seating[c.guestB];
    if (ta && !tb) togetherPending.push({ seated: ga, waiting: gb, tid: ta });
    if (!ta && tb) togetherPending.push({ seated: gb, waiting: ga, tid: tb });
  });

  if (togetherPending.length > 0) {
    const first  = togetherPending[0];
    const room   = tableSpace(first.tid) >= (first.waiting.count || 1);
    const canSit = room
      && !isGuestLocked(first.waiting.id)
      && !isTableLocked(first.tid)
      && !moveViolatesApart(first.waiting.id, first.tid, tableGuests, apartPairs)
      && !seatingBreaksTogether(first.waiting.id, first.tid, seating, togetherPairs);
    const many = togetherPending.length > 1;
    suggestions.push({
      id:                "together_pending",
      type:              "together_pending",
      severity:          "warning",
      // "warnings" is not a section SuggestionsPanel renders — it builds its
      // groups from ["critical","fixes","opportunities"] only. So this entire
      // suggestion was generated, COUNTED in the header badge, and never shown:
      // the badge promised two recommendations and the panel listed one. Worse,
      // severity "warning" puts it in `problemSig`, so the panel kept re-opening
      // itself for an item nobody could see. ~20% of events emit it.
      // The sort hid the typo too — `sectionOrder[a.section] ?? 1` maps the
      // unknown string onto the "fixes" rank, so the ORDER always looked right.
      section:           "fixes",
      explanation:       many
        ? `${togetherPending.length} אילוצי "יחד" ממתינים — בכל אחד מהם צד אחד כבר משובץ והשני עדיין לא`
        : `${first.seated.name} כבר ב${tableMap[first.tid]?.name || "שולחן"}, ו${first.waiting.name} עדיין ללא שולחן`,
      whyMatters:        "האילוץ לא יתקיים עד ששניהם ישבו — וכל עוד אחד מהם ממתין, השולחן עלול להתמלא במישהו אחר",
      impact:            many
        ? `${togetherPending.length} זוגות ממתינים להשלמה`
        : `${first.waiting.name} — ללא שולחן`,
      recommendedAction: canSit
        ? `שבצו את ${first.waiting.name} ל${tableMap[first.tid]?.name || "אותו שולחן"}`
        : 'שבצו את מי שממתין לשולחן של בן הזוג שלו, או הפעילו "חשבו מחדש"',
      canApply:    canSit,
      applyAction: canSit ? {
        type:          "moveGuest",
        guestId:       first.waiting.id,
        toTableId:     first.tid,
        guestName:     first.waiting.name,
        fromTableName: "רשימת הממתינים",
        toTableName:   tableMap[first.tid]?.name || "?",
      } : null,
      score:          Math.min(12, togetherPending.length * 4),
      confidence:     "high",
      violationDelta: 0,
    });
  }

  // ── 3. Apart constraints violated ────────────────────────────────────────
  const apartViol = [];
  constraints.forEach(c => {
    if (c.type !== "apart") return;
    const ga = guestMap[c.guestA];
    const gb = guestMap[c.guestB];
    if (!ga || !gb) return;
    if (ga.rsvp === "declined" || gb.rsvp === "declined") return; // as computeViolations
    const ta = seating[c.guestA];
    const tb = seating[c.guestB];
    if (ta && tb && ta === tb) apartViol.push({ ga, gb, ta });
  });

  if (apartViol.length === 1) {
    const { ga, gb, ta } = apartViol[0];
    // Unassigning is a move to "nowhere", so it separates gb from every
    // together partner currently at their table. This checked only the lock,
    // which meant the one-click fix regularly traded one violation for two.
    // `ta` is the table they are being pulled OUT of — a locked table is a
    // source as well as a destination.
    const canUnassign = !isGuestLocked(gb.id) && !isTableLocked(ta)
                        && !moveBreaksTogether(gb.id, null, seating, togetherPairs);
    suggestions.push({
      id:                `apart_${ga.id}_${gb.id}`,
      type:              "apart_violated",
      severity:          "critical",
      section:           "critical",
      explanation:       `${ga.name} ו${gb.name} יושבים יחד בניגוד לאילוץ "בנפרד"`,
      whyMatters:        "הוגדר שהם לא יכולים לשבת יחד — ישיבה משותפת עלולה לגרום לאי-נוחות או מתח",
      impact:            `שניהם שובצו ל${tableMap[ta]?.name || "אותו שולחן"}`,
      recommendedAction: canUnassign
        ? `החזירו את ${gb.name} לרשימת הממתינים ושבצו לשולחן אחר`
        : 'העבירו אחד מהם ידנית לשולחן אחר',
      canApply:    canUnassign,
      applyAction: canUnassign ? {
        type:      "unassignGuest",
        guestId:   gb.id,
        guestName: gb.name,
        tableName: tableMap[ta]?.name || "?",
      } : null,
      score:          15,
      confidence:     "high",
      violationDelta: -1,
    });
  } else if (apartViol.length > 1) {
    suggestions.push({
      id:                "apart_multi",
      type:              "apart_violated",
      severity:          "critical",
      section:           "critical",
      explanation:       `${apartViol.length} זוגות עם אילוץ "בנפרד" שובצו לאותו שולחן`,
      whyMatters:        "כל אחד מהזוגות הוגדר ידנית כ'לא יכולים לשבת יחד' — ישיבה משותפת עלולה לגרום לאי-נוחות",
      impact:            `${apartViol.length} אילוצים מופרים בסידור הנוכחי`,
      recommendedAction: 'הפעילו "חשבו מחדש" לתיקון אוטומטי',
      canApply:          false,
      applyAction:       null,
      score:             apartViol.length * 15,
      confidence:        "high",
      violationDelta:    -apartViol.length,
    });
  }

  // ── 4. Overloaded tables ──────────────────────────────────────────────────
  tables.forEach(t => {
    const used = tableSeats(t.id);
    if (used <= t.capacity) return;

    const tg     = tableGuests(t.id);
    const excess = used - t.capacity;

    const anchoredIds = new Set();
    constraints.forEach(c => {
      if (c.type !== "together") return;
      if (seating[c.guestA] === t.id && seating[c.guestB] === t.id) {
        anchoredIds.add(c.guestA);
        anchoredIds.add(c.guestB);
      }
    });

    // Whoever is evicted has to cover the excess, and must not be dragged away
    // from a together partner still at the table. `tg.find(...)` took the first
    // eligible row regardless of its seat count: a 2-seat table holding a
    // 1-seat guest and a 5-seat group evicted the guest worth ONE seat, left
    // the table over by three, and still reported violationDelta: -1.
    // Prefer the smallest row that clears it, so the fix is minimal as well as
    // real.
    const evictable = tg
      .filter(g => !anchoredIds.has(g.id) && !isGuestLocked(g.id)
                   && !moveBreaksTogether(g.id, null, seating, togetherPairs))
      .sort((a, b) => (a.count || 1) - (b.count || 1));
    // A locked table is a source too: evicting from it is still "a change to
    // this table", which is precisely what the lock promises not to suggest.
    // The overloaded table can be locked and over capacity at the same time —
    // the host may have locked it BECAUSE they intend to sort it out by hand.
    const safeGuest = isTableLocked(t.id)
      ? undefined
      : evictable.find(g => (g.count || 1) >= excess);

    suggestions.push({
      id:                `overloaded_${t.id}`,
      type:              "overloaded",
      severity:          "critical",
      section:           "critical",
      explanation:       `${t.name} חורג מהקיבולת — ${used} מקומות מתוך ${t.capacity}`,
      whyMatters:        "שולחן עמוס מדי פוגע בנוחות האורחים ועלול לגרום לבעיות עם סדרני האולם",
      impact:            `חריגה של ${excess} ${excess === 1 ? "מושב" : "מושבים"}`,
      recommendedAction: safeGuest
        ? `החזירו את ${safeGuest.name} לרשימת הממתינים ושבצו לשולחן עם מקום פנוי`
        : "העבירו אורחים ידנית לשולחן עם מקום פנוי",
      canApply:    !!safeGuest,
      applyAction: safeGuest ? {
        type:      "unassignGuest",
        guestId:   safeGuest.id,
        guestName: safeGuest.name,
        tableName: t.name,
      } : null,
      score:          10,
      confidence:     "high",
      violationDelta: -1,
    });
  });

  // ── 5. Isolated guests ────────────────────────────────────────────────────
  // A guest is "isolated" when they are the only member of their group at their
  // table, while other group members sit elsewhere.
  if (assigned.length > 0) {
    const groupAtTable = {}; // group → { tableId: [guestIds] }
    assigned.forEach(g => {
      if (!g.group) return;
      const tid = seating[g.id];
      if (!groupAtTable[g.group]) groupAtTable[g.group] = {};
      if (!groupAtTable[g.group][tid]) groupAtTable[g.group][tid] = [];
      groupAtTable[g.group][tid].push(g.id);
    });

    let isolatedCount   = 0;
    const coveredGuests = new Set();

    assigned.forEach(g => {
      if (isolatedCount >= 3) return;
      if (!g.group || isGuestLocked(g.id) || coveredGuests.has(g.id)) return;

      const myTid          = seating[g.id];
      const groupTables    = groupAtTable[g.group] || {};
      const myGroupHere    = (groupTables[myTid] || []).length;
      if (myGroupHere > 1) return; // not isolated

      const totalGroupSize = Object.values(groupTables).reduce((s, ids) => s + ids.length, 0);
      if (totalGroupSize < 2) return; // sole member of their group, not meaningful

      // Best destination: table with the most group members
      const bestEntry = Object.entries(groupTables)
        .filter(([tid]) => tid !== myTid)
        .sort(([, a], [, b]) => b.length - a.length)[0];
      if (!bestEntry) return;

      const [bestTid, bestMembers] = bestEntry;
      const canMove = tableSpace(bestTid) >= (g.count || 1)
        && !isTableLocked(bestTid)
        && !isTableLocked(myTid)          // the table they are being taken OUT of
        && !moveViolatesApart(g.id, bestTid, tableGuests, apartPairs)
        && !moveBreaksTogether(g.id, bestTid, seating, togetherPairs);

      isolatedCount++;
      coveredGuests.add(g.id);
      suggestions.push({
        id:                `isolated_${g.id}`,
        type:              "isolated_guest",
        severity:          "warning",
        section:           "fixes",
        explanation:       `ב${tableMap[myTid]?.name || "שולחן"} יש רק את ${g.name} מ${g.group}`,
        whyMatters:        `שאר קבוצת "${g.group}" יושבת בשולחן אחר — עדיף לשבת עם אנשים מוכרים`,
        impact:            `${bestMembers.length} מ${g.group} יושבים ב${tableMap[bestTid]?.name || "שולחן אחר"}`,
        recommendedAction: canMove
          ? `העבירו את ${g.name} ל${tableMap[bestTid]?.name || "שולחן"} עם שאר ${g.group}`
          : `שקלו לפנות מקום ב${tableMap[bestTid]?.name || "שולחן"} עבור ${g.name}`,
        canApply:    canMove,
        applyAction: canMove ? {
          type:          "moveGuest",
          guestId:       g.id,
          toTableId:     bestTid,
          guestName:     g.name,
          fromTableName: tableMap[myTid]?.name || "?",
          toTableName:   tableMap[bestTid]?.name || "?",
        } : null,
        score:          3,
        confidence:     canMove ? "medium" : "low",
        violationDelta: 0,
      });
    });
  }

  // ── 6. Underused tables ───────────────────────────────────────────────────
  const totalAssignedSeats = assigned.reduce((s, g) => s + (g.count || 1), 0);
  const totalGuestSeats    = guests.reduce((s, g) => s + (g.count || 1), 0);
  const assignedFraction   = totalGuestSeats > 0 ? totalAssignedSeats / totalGuestSeats : 0;

  if (assignedFraction >= 0.6 && assigned.length > 0) {
    let underusedCount = 0;
    tables.forEach(t => {
      if (underusedCount >= 3) return;
      const used = tableSeats(t.id);
      const pct  = t.capacity > 0 ? used / t.capacity : 0;
      if (used > 0 && pct < 0.4 && t.capacity >= 4) {
        underusedCount++;
        suggestions.push({
          id:                `underused_${t.id}`,
          type:              "underused",
          severity:          "info",
          section:           "opportunities",
          explanation:       `${t.name} מאוכלס בחלקו — ${used} מתוך ${t.capacity} מקומות (${Math.round(pct * 100)}%)`,
          whyMatters:        "ניתן לנצל את המקומות הפנויים לאורחים הממתינים לשיבוץ",
          impact:            `${t.capacity - used} ${t.capacity - used === 1 ? "מקום פנוי" : "מקומות פנויים"} בשולחן`,
          recommendedAction: "העבירו אורחים מהממתינים לשולחן זה, או פזרו חלק ממנו לשולחנות אחרים",
          canApply:          false,
          applyAction:       null,
          score:             2,
          confidence:        "medium",
          violationDelta:    0,
        });
      }
    });
  }

  // ── 7. Merge underfilled tables ───────────────────────────────────────────
  // Two tables that are both < 50% full and whose guests could fit together.
  if (assignedFraction >= 0.5 && assigned.length > 0) {
    const underfilled = tables.filter(t => {
      const used = tableSeats(t.id);
      const pct  = t.capacity > 0 ? used / t.capacity : 1;
      return used > 0 && pct < 0.5 && t.capacity >= 4;
    });

    let mergeCount = 0;
    for (let i = 0; i < underfilled.length && mergeCount < 2; i++) {
      for (let j = i + 1; j < underfilled.length && mergeCount < 2; j++) {
        const tA   = underfilled[i];
        const tB   = underfilled[j];
        const sA   = tableSeats(tA.id);
        const sB   = tableSeats(tB.id);
        const cap  = Math.max(tA.capacity, tB.capacity);
        if (sA + sB > cap) continue;

        // Quick "apart" conflict check between the two sets of guests
        const idsA = tableGuests(tA.id).map(g => g.id);
        const idsB = tableGuests(tB.id).map(g => g.id);
        const conflict = idsA.some(a => idsB.some(b => apartPairs.has([a, b].sort().join("___"))));
        if (conflict) continue;

        const larger = tA.capacity >= tB.capacity ? tA : tB;
        const smaller = tA.capacity < tB.capacity ? tA : tB;
        mergeCount++;
        suggestions.push({
          id:                `merge_${tA.id}_${tB.id}`,
          type:              "merge_tables",
          severity:          "info",
          section:           "opportunities",
          explanation:       `ניתן לאחד את ${tA.name} (${sA}/${tA.capacity}) ו${tB.name} (${sB}/${tB.capacity})`,
          whyMatters:        "שני שולחנות חצי ריקים יוצרים תחושה של אירוע דליל — איחוד משפר את האווירה",
          impact:            `${sA + sB} מקומות יתאחדו ב${larger.name} (${larger.capacity} מקומות)`,
          recommendedAction: `פנו את ${smaller.name} והעבירו את ${sB < sA ? sB : sA} אורחיו ל${larger.name}`,
          canApply:          false,
          applyAction:       null,
          score:             3,
          confidence:        "medium",
          violationDelta:    0,
        });
      }
    }
  }

  // ── 8. Split guest groups ─────────────────────────────────────────────────
  if (assigned.length > 0) {
    const groupTables = {};
    const groupCount  = {};
    assigned.forEach(g => {
      const key = g.group;
      if (!key) return;
      if (!groupTables[key]) groupTables[key] = new Set();
      groupTables[key].add(seating[g.id]);
      groupCount[key] = (groupCount[key] || 0) + 1;
    });

    let splitCount = 0;
    Object.entries(groupTables).forEach(([group, tableSet]) => {
      if (splitCount >= 3) return;
      const count = groupCount[group];
      if (tableSet.size >= 3 && count >= 4) {
        splitCount++;
        suggestions.push({
          id:                `split_${group}`,
          type:              "split_group",
          severity:          "warning",
          section:           "opportunities",
          explanation:       `קבוצת "${group}" מפוזרת על ${tableSet.size} שולחנות שונים`,
          whyMatters:        "אנשים מאותה קבוצה בדרך כלל מכירים זה את זה ויהנו מישיבה משותפת",
          impact:            `${count} רשומות מאותה קבוצה מפוצלות`,
          recommendedAction: "שקלו לאחד חלק מהקבוצה לשולחן גדול יותר",
          canApply:          false,
          applyAction:       null,
          score:             3,
          confidence:        "medium",
          violationDelta:    0,
        });
      }
    });
  }

  // ── 9. Group cohesion swap ────────────────────────────────────────────────
  // Swap two guests so each ends up at the table where their group is bigger.
  if (assigned.length >= 6) {
    const groupAtTable = {}; // group → { tableId: count }
    assigned.forEach(g => {
      if (!g.group) return;
      const tid = seating[g.id];
      if (!groupAtTable[g.group]) groupAtTable[g.group] = {};
      groupAtTable[g.group][tid] = (groupAtTable[g.group][tid] || 0) + 1;
    });

    // Each group's tables, most-first, sorted ONCE (192 M-09): it was sorted
    // afresh for every seated guest and every candidate partner — the other
    // half of the analysis' cost on a 1,000-row event. "Best table other than
    // X" is the first entry that is not X: the sort is stable and filtering
    // keeps order, so it is the same entry the per-guest sort picked.
    const ranked = new Map();
    const bestExcept = (group, tid) => {
      let list = ranked.get(group);
      if (!list) ranked.set(group, list = Object.entries(groupAtTable[group] || {}).sort(([, a], [, b]) => b - a));
      return list.find(([t]) => t !== tid);
    };

    let swapCount   = 0;
    const usedPairs = new Set();

    for (const gA of assigned) {
      if (swapCount >= 2) break;
      if (!gA.group || isGuestLocked(gA.id)) continue;
      const tidA       = seating[gA.id];
      // A swap changes BOTH tables. tidB was checked below and tidA was not, so
      // a locked table could still lose a guest to a swap.
      if (isTableLocked(tidA)) continue;
      const aAtA       = groupAtTable[gA.group]?.[tidA] || 0;

      // Find where most of gA's group sits (not at tidA)
      const bestForA = bestExcept(gA.group, tidA);
      if (!bestForA || bestForA[1] <= aAtA) continue;

      const tidB = bestForA[0];
      if (isTableLocked(tidB)) continue;

      for (const gB of tableGuests(tidB)) {
        if (swapCount >= 2) break;
        if (!gB.group || gB.group === gA.group || isGuestLocked(gB.id)) continue;
        const pairKey = [gA.id, gB.id].sort().join("___");
        if (usedPairs.has(pairKey)) continue;

        const bAtB    = groupAtTable[gB.group]?.[tidB] || 0;
        const bestForB = bestExcept(gB.group, tidB);
        if (!bestForB || bestForB[0] !== tidA || bestForB[1] <= bAtB) continue;

        // Capacity check (if counts differ)
        const cntA   = gA.count || 1;
        const cntB   = gB.count || 1;
        const spaceA = tableSpace(tidA) + cntA; // space after gA leaves
        const spaceB = tableSpace(tidB) + cntB; // space after gB leaves
        if (spaceA < cntB || spaceB < cntA) continue;

        if (swapViolatesApart(gA, tidA, gB, tidB, tableGuests, apartPairs)) continue;
        if (swapBreaksTogether(gA, tidA, gB, tidB, seating, togetherPairs)) continue;

        usedPairs.add(pairKey);
        swapCount++;
        suggestions.push({
          id:                `swap_group_${gA.id}_${gB.id}`,
          type:              "swap_guests",
          severity:          "info",
          section:           "fixes",
          explanation:       `החליפו בין ${gA.name} (${tableMap[tidA]?.name}) ל${gB.name} (${tableMap[tidB]?.name}) לשיפור לכידות קבוצתית`,
          // Plural, so it reads right whoever the two are (192 SEAT-15: it
          // said "מיכל … יהיה קרוב יותר לחבריו").
          whyMatters:        `כך גם ${gA.name} מ${gA.group} וגם ${gB.name} מ${gB.group} יישבו ליד יותר מכרים`,
          impact:            `שני האורחים יעברו לשולחן שבו יש יותר מחבריהם`,
          recommendedAction: `החליפו בין ${gA.name} ל${gB.name}`,
          canApply:          true,
          applyAction:       {
            type:       "swapGuests",
            guestAId:   gA.id,
            guestAName: gA.name,
            tableAId:   tidA,
            tableAName: tableMap[tidA]?.name || "?",
            guestBId:   gB.id,
            guestBName: gB.name,
            tableBId:   tidB,
            tableBName: tableMap[tidB]?.name || "?",
          },
          score:          4,
          confidence:     "medium",
          violationDelta: 0,
        });
        break;
      }
    }
  }

  // ── 10. Side balance swap ─────────────────────────────────────────────────
  // Swap a bride guest from a bride-heavy table with a groom guest from a groom-heavy table.
  if (assigned.length >= 8) {
    const brideHeavy = [];
    const groomHeavy = [];

    tables.forEach(t => {
      const tg = tableGuests(t.id);
      if (tg.length < 4) return;
      const bc = tg.filter(g => g.side === "bride").length;
      const gc = tg.filter(g => g.side === "groom").length;
      if (!bc || !gc) return; // single-side table — not a balance issue
      const ratio = bc / tg.length;
      if (ratio >= 0.75) brideHeavy.push(t);
      else if (ratio <= 0.25) groomHeavy.push(t);
    });

    if (brideHeavy.length > 0 && groomHeavy.length > 0) {
      const tBride = brideHeavy[0];
      const tGroom = groomHeavy[0];

      if (!isTableLocked(tBride.id) && !isTableLocked(tGroom.id)) {
        const brideCandidates = tableGuests(tBride.id).filter(g => g.side === "bride" && !isGuestLocked(g.id));
        const groomCandidates = tableGuests(tGroom.id).filter(g => g.side === "groom" && !isGuestLocked(g.id));

        let foundPair = null;
        outer2: for (const gA of brideCandidates) {
          for (const gB of groomCandidates) {
            const cntA   = gA.count || 1;
            const cntB   = gB.count || 1;
            const spaceA = tableSpace(tBride.id) + cntA;
            const spaceB = tableSpace(tGroom.id) + cntB;
            if (spaceA < cntB || spaceB < cntA) continue;
            if (swapViolatesApart(gA, tBride.id, gB, tGroom.id, tableGuests, apartPairs)) continue;
            if (swapBreaksTogether(gA, tBride.id, gB, tGroom.id, seating, togetherPairs)) continue;
            foundPair = { gA, gB };
            break outer2;
          }
        }

        if (foundPair) {
          const { gA, gB } = foundPair;
          suggestions.push({
            id:                `side_swap_${gA.id}_${gB.id}`,
            type:              "swap_guests",
            severity:          "info",
            section:           "fixes",
            explanation:       `החליפו ${gA.name} מ${tBride.name} עם ${gB.name} מ${tGroom.name} לאיזון צדדים`,
            whyMatters:        `${tBride.name} מטה ל${brideLabel} ו${tGroom.name} מטה ל${groomLabel} — החלפה תאזן את האווירה`,
            impact:            `${tBride.name} ו${tGroom.name} יהיו מאוזנים יותר בין הצדדים`,
            recommendedAction: `החליפו בין ${gA.name} (${brideLabel}) ל${gB.name} (${groomLabel})`,
            canApply:          true,
            applyAction:       {
              type:       "swapGuests",
              guestAId:   gA.id,
              guestAName: gA.name,
              tableAId:   tBride.id,
              tableAName: tBride.name,
              guestBId:   gB.id,
              guestBName: gB.name,
              tableBId:   tGroom.id,
              tableBName: tGroom.name,
            },
            score:          3,
            confidence:     "low",
            violationDelta: 0,
          });
        }
      }
    }
  }

  // ── 11. Side imbalance per table ──────────────────────────────────────────
  if (assigned.length > 0) {
    let imbalanceCount = 0;
    tables.forEach(t => {
      if (imbalanceCount >= 2) return;
      const tg = tableGuests(t.id);
      if (tg.length < 6) return;

      const bc = tg.filter(g => g.side === "bride").length;
      const gc = tg.filter(g => g.side === "groom").length;
      if (!bc || !gc) return;

      const dominantPct = Math.max(bc, gc) / tg.length;
      if (dominantPct < 0.8) return;

      // The event's own side labels — "משפחת האם" at a bar mitzvah, not a
      // hard-coded "כלה" (סב34e). Each label is a full phrase ("צד כלה"), so it
      // takes the מ- prefix as it stands.
      const dominant = bc > gc ? brideLabel : groomLabel;
      const minority = bc > gc ? groomLabel : brideLabel;
      const minSide  = Math.min(bc, gc);
      imbalanceCount++;
      suggestions.push({
        id:                `imbalance_${t.id}`,
        type:              "side_imbalance",
        severity:          "info",
        section:           "opportunities",
        explanation:       `${t.name}: ${Math.round(dominantPct * 100)}% מ${dominant}`,
        whyMatters:        minSide === 1
          ? `אורח אחד מ${minority} עלול להרגיש "חיצוני" בשולחן זה`
          : `${minSide} אורחים מ${minority} עלולים להרגיש "חיצוניים" בשולחן זה`,
        impact:            `חוסר איזון בין ${dominant} ל${minority} בשולחן אחד`,
        recommendedAction: minSide === 1
          ? `שקלו להושיב את האורח מ${minority} עם בני ביתו בשולחן אחר`
          : `שקלו לשבץ את ${minSide} האורחים מ${minority} עם בני ביתם בשולחן אחר`,
        canApply:          false,
        applyAction:       null,
        score:             2,
        confidence:        "low",
        violationDelta:    0,
      });
    });
  }

  // ── 12. Quality score summary ─────────────────────────────────────────────
  if (qualityScore !== null && qualityScore < 80 && assigned.length > 0) {
    const criticalCount = suggestions.filter(s => s.section === "critical").length;
    suggestions.push({
      id:                "quality_score",
      type:              "quality_score",
      severity:          qualityScore < 60 ? "warning" : "info",
      section:           "opportunities",
      explanation:       `ציון איכות ההושבה: ${qualityScore}/100`,
      whyMatters:        qualityScore < 60
        ? "הסידור הנוכחי מכיל כמה בעיות שמשפיעות על חוויית האורחים"
        : `הסידור סביר — ${criticalCount === 1 ? "נושא קריטי אחד לטיפול" : criticalCount > 0 ? criticalCount + " נושאים קריטיים לטיפול" : "שיפורים קטנים ניתן לבצע"}`,
      impact:            qualityScore < 60
        ? "טיפול בבעיות הקריטיות ישפר משמעותית את חוויית האורחים"
        : "שיפורים קטנים יעלו את הציון ל-80 ומעלה",
      recommendedAction: 'טפלו בבעיות הקריטיות תחילה, לאחר מכן הפעילו "חשבו מחדש"',
      canApply:          false,
      applyAction:       null,
      score:             0,
      confidence:        "medium",
      violationDelta:    0,
    });
  }

  // Sort by section (critical → fixes → opportunities), then by severity within section
  const sectionOrder  = { critical: 0, fixes: 1, opportunities: 2 };
  const severityOrder = { critical: 0, warning: 1, info: 2 };

  suggestions.sort((a, b) => {
    const secDiff = (sectionOrder[a.section] ?? 1) - (sectionOrder[b.section] ?? 1);
    if (secDiff !== 0) return secDiff;
    return (severityOrder[a.severity] ?? 2) - (severityOrder[b.severity] ?? 2);
  });

  return suggestions;
}
