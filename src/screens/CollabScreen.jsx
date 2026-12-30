import { useState, useEffect, useRef, useCallback } from "react";
import { useParams, Link } from "react-router-dom";
import {
  fetchCollabEvent, fetchCollabGuests,
  upsertCollabGuest, deleteCollabGuest, UNREACHABLE_TEXT, INVALID_LINK_TEXT,
} from "../utils/publicTokens.js";
import { GROUP_OPTIONS } from "../data/constants.js";
import { uid } from "../utils/uid.js";
import { getSideLabels } from "../utils/eventHelpers.js";
import { hostsLabel } from "../utils/hostsLabel.js";
import { collabRowMissing, exportCollabTableToExcel } from "../utils/exportHelpers.js";
import { COMPANION_NAME_HINT, missingCompanionSeats } from "../utils/guestForm.js";
import styles from "./CollabScreen.module.css";
import Icon from "../components/ui/Icon.jsx";
import { COMPANY } from "../data/company.js";
import { useGuestTitle, DEAD_LINK_TAB, OFFLINE_TAB } from "../hooks/useGuestTitle.js";
import { collabGroupOptions } from "../utils/guestRoutes.js";
import GuestPrivacyNote from "../components/guest/GuestPrivacyNote.jsx";
import ContactsPicker from "../components/guests/ContactsPicker.jsx";
import { collabDraftKey, clearContactsDraft } from "../utils/contactsDraft.js";
import { guestWriteError } from "../utils/publicTokens.js";
import { useConfirm } from "../components/ui/useConfirm.jsx";
import { useGuestRetry } from "../hooks/useGuestRetry.js";
import GuestRetry from "../components/guest/GuestRetry.jsx";

// DEV mock so the page can be designed without a live token.
const MOCK = { cloudId: null, name: "חתונת נועה וטל", type: "חתונה", brideName: "נועה", groomName: "טל", coupleType: "bride-groom", sideLabels: null };

// A row syncs to the guest list only when every field the seating system needs
// is present. Count always defaults to 1, so it's never "missing".
// The predicate itself lives next to the export that prints it as a status
// column — one definition of "complete", not one per screen.
//
// WHAT "SAVED" MEANS HERE, now that a seat with no name is incomplete (12.8):
// this table auto-saves 600ms after a keystroke, and there is no save button to
// refuse. Blocking the write would mean a relative types a name, the row is
// rejected mid-word, and their typing is the thing at risk — on the one screen
// in the product where the data cannot be reconstructed. So the row is ALWAYS
// saved to the shared table, and "incomplete" is a state it can sit in, exactly
// like a row with no phone has always been able to. What incompleteness costs
// is the sync into the host's guest list — enforced in useCollabSync via this
// same predicate, so the badge and the behaviour cannot disagree.
const isComplete = (r) => collabRowMissing(r).length === 0;

/* The shared table stores a group name of at most 60 characters (the
 * collab_guests CHECK); the host's app let a custom group be longer. Picked
 * here, it was clipped on the way in and reached the host's list as a SECOND,
 * truncated group nobody created (106). A name the table cannot hold is not
 * offered. (The host side should cap new group names at 60 too — not in this
 * file.) */
const GROUP_MAX = 60;
const storableGroups = (groups) =>
  (Array.isArray(groups) ? groups : []).filter(g => typeof g === "string" && [...g.trim()].length <= GROUP_MAX);

/* 192 G-02 — typing whose save failed is kept ON THE DEVICE, per link, until
 * the table takes it. It lived only in React state: the page said "מה
 * שהקלדתם נשמר כאן", and a reload showed the old value — the typing gone. It
 * was never sent again either, even with the connection back.
 *
 * Each entry is { row, known, fail? }: `known` says the table already had the
 * row when it was stashed, so a row another relative deleted meanwhile is not
 * brought back from the dead on the next load. `fail` is why its last save
 * failed ({ msg, retryAt, tries }, see saveFailure), kept so a reload does not
 * blame a row the table REFUSED on the connection and start its try count
 * over (192 r3). */
const unsavedKey = (token) => "collab_unsaved:" + token;
function readUnsaved(token) {
  try {
    const o = JSON.parse(localStorage.getItem(unsavedKey(token)) || "{}");
    return o && typeof o === "object" && !Array.isArray(o) ? o : {};
  } catch { return {}; }
}
function writeUnsaved(token, map) {
  try {
    if (Object.keys(map).length) localStorage.setItem(unsavedKey(token), JSON.stringify(map));
    else localStorage.removeItem(unsavedKey(token));
  } catch { /* storage refused — the row is still held on screen */ }
}

/* 192 r3 — typing that never reached the table before the link closed was
 * kept on the device for good: every later visit to the dead link listed the
 * guest's name and phone, and nothing ever cleared it. The closed page now
 * offers to clear it, and it clears itself LOST_DAYS after this device first
 * found the link closed. The clock starts at that first sight — not at the
 * typing — so a stash on a live link is never dropped by it, and a link that
 * opens again stops it. */
const LOST_DAYS = 30;
const closedKey = (token) => "collab_closed:" + token;
function forgetLost(token) {
  try { localStorage.removeItem(unsavedKey(token)); localStorage.removeItem(closedKey(token)); }
  catch { /* nothing more to do */ }
}
/** Notes when this device first saw the link closed; true once that is LOST_DAYS ago. */
function lostExpired(token, now = Date.now()) {
  try {
    const since = Number(localStorage.getItem(closedKey(token)));
    if (!since) { localStorage.setItem(closedKey(token), String(now)); return false; }
    return now - since >= LOST_DAYS * 86_400_000;
  } catch { return false; }
}

/* 192 G-04 — what this device folded, per link, so a reload does not open
 * every row of a long list again. `seen` is every row this device has shown:
 * a COMPLETE row it has never seen (a fresh load of someone else's list, rows
 * others added since) starts folded — a family list of 25 open rows was
 * 14,000px of phone. A row that still needs something starts open, because
 * that is the row someone has to type into — but only while there are a few
 * of them. A list still being filled in is mostly such rows, and opened all
 * at once it was the same 14,798px the finding measured (192 r3): past
 * OPEN_INCOMPLETE_MAX they start folded too, each still saying what it is
 * missing, one tap from its fields. */
const OPEN_INCOMPLETE_MAX = 3;
const foldKey = (token) => "collab_fold:" + token;
function readFold(token) {
  try {
    const o = JSON.parse(localStorage.getItem(foldKey(token)) || "null");
    if (!o || !Array.isArray(o.folded) || !Array.isArray(o.seen)) return null;
    return { folded: new Set(o.folded), seen: new Set(o.seen) };
  } catch { return null; }
}
function writeFold(token, folded, seen) {
  try { localStorage.setItem(foldKey(token), JSON.stringify({ folded: [...folded], seen: [...seen] })); }
  catch { /* folding is a convenience */ }
}
function initialFolded(rows, saved) {
  const ids = new Set(rows.map(r => r.id));
  const out = new Set();
  const unseen = rows.filter(r => !saved?.seen.has(r.id));
  const openIncomplete = unseen.filter(r => !isComplete(r)).length <= OPEN_INCOMPLETE_MAX;
  for (const r of rows) {
    if (saved?.seen.has(r.id)) { if (saved.folded.has(r.id)) out.add(r.id); }
    else if (isComplete(r) || !openIncomplete) out.add(r.id);
  }
  return new Set([...out].filter(id => ids.has(id)));
}

/* Why a save failed, and whether trying again can help (192 G-14). A closed
 * link was reported as a connection problem — "נסו לערוך שוב כשהחיבור
 * יחזור" — about a link no connection would ever reopen. The server's own
 * reason decides.
 *
 * Only a request that never reached the table is the line, and only that is
 * sent again whenever the table answers. Anything else is the table refusing
 * the row for a reason this page does not know (a database error): it was
 * sent again every poll, for ever, and blamed on the connection (192 round
 * 2). It is tried a few more times a minute apart, then left for the person
 * to change, and says so. `tries` counts these refusals in a row. */
//
// "במכשיר הזה", not "בטלפון הזה": the same lines show on a laptop, where a
// relative was told their typing was kept "on this phone" (192 r3). The
// contacts picker on this page says "נשמרת במכשיר" for the same thing.
const KEPT_HERE = "מה שהקלדתם שמור במכשיר הזה.";
const AUTO_RETRY_TEXT = `לא נשמר עדיין — נשלח שוב לבד כשהחיבור יחזור. ${KEPT_HERE}`;
const REFUSED_RETRY_TEXT = `הטבלה לא קיבלה את השורה — ננסה שוב בעוד דקה. ${KEPT_HERE}`;
const REFUSED_TEXT = `הטבלה לא מקבלת את השורה הזו. נסו לשנות אותה, ואם זה חוזר — שלחו את הפרטים לבעלי האירוע. ${KEPT_HERE}`;
const REFUSED_TRIES = 3;
const isConnectionError = (err) => {
  const m = String(err?.message || err || "").toLowerCase();
  return err instanceof TypeError || err?.name === "AbortError" || err?.name === "TimeoutError"
    || /failed to fetch|network|load failed|fetch failed|timed? ?out|offline/.test(m);
};
/* A failure read back from the device on load (192 r3). A row with no record
 * of why — stashed before this was kept, or by a save still in flight when the
 * page closed — is treated as the connection, as before. Anything else comes
 * back as it was: the table's refusal keeps its words, its try count and its
 * minute's wait; one the person was told to change is still not sent by
 * itself. */
function restoredFailure(fail) {
  if (!fail || typeof fail !== "object" || typeof fail.msg !== "string" || !fail.msg) return { msg: AUTO_RETRY_TEXT, retryAt: 0 };
  const retryAt = fail.retryAt === null ? null : Number.isFinite(fail.retryAt) ? fail.retryAt : 0;
  const tries = Number.isInteger(fail.tries) && fail.tries > 0 ? fail.tries : undefined;
  return { msg: fail.msg, retryAt, ...(tries ? { tries } : {}) };
}
function saveFailure(err, prev) {
  const m = String(err?.message || err || "").toLowerCase();
  if (/rate limited/.test(m)) return { msg: guestWriteError(err, AUTO_RETRY_TEXT), retryAt: Date.now() + 60_000 };
  // "records full" (30.12): the event's package is full — sending it again
  // cannot help until the hosts make room, so it waits for the person.
  if (/invalid (album )?token|limit reached|records full|name required/.test(m)) return { msg: guestWriteError(err, AUTO_RETRY_TEXT), retryAt: null };
  if (isConnectionError(err)) return { msg: AUTO_RETRY_TEXT, retryAt: 0 };
  const tries = (prev?.tries || 0) + 1;
  return tries >= REFUSED_TRIES
    ? { msg: REFUSED_TEXT, retryAt: null, tries }
    : { msg: REFUSED_RETRY_TEXT, retryAt: Date.now() + 60_000, tries };
}

export default function CollabScreen() {
  const { token } = useParams();
  const [ev, setEv] = useState(null);
  const [state, setState] = useState("loading"); // loading | ready | notfound
  const [rows, setRows] = useState([]);
  useGuestTitle(ev ? `רשימת האורחים · ${ev.name || ""}` : state === "unreachable" ? OFFLINE_TAB : state === "notfound" && DEAD_LINK_TAB);
  // Rows whose last save failed — kept held so the poll can't revert them.
  // id → { msg, retryAt }: what to say, and when it may be sent again by
  // itself (0 = whenever the table answers, null = not by itself).
  const [failed, setFailed] = useState(() => new Map());
  const [deleteFailed, setDeleteFailed] = useState(null);   // the row's name, or null
  // Rows folded down to their name line (owner, 7.12 — 155: "ברשימות ארוכות
  // זה ממש ממש ארוך"). Per device, not shared: one relative folding the list
  // must not fold it for the others. Kept on the device per link, and
  // complete rows this device has not seen start folded (192 G-04) — see
  // initialFolded. A row added or polled in while the page is open is open.
  const [folded, setFolded] = useState(() => new Set());
  const seenRows = useRef(new Set());
  const [excelFailed, setExcelFailed]   = useState(false);
  const [me, setMe] = useState(() => { try { return localStorage.getItem("collab_me") || ""; } catch { return ""; } });
  // 152 — guests from this person's phone contacts. They say which side they
  // are on ONCE (kept on this device, per link) and every contact they pick
  // lands on that side.
  const [contactsOpen, setContactsOpen] = useState(false);
  const [mySide, setMySide] = useState(() => { try { return localStorage.getItem("collab_side:" + token) || ""; } catch { return ""; } });
  const [myGroup, setMyGroup] = useState("");
  const [whoOpen, setWhoOpen] = useState(false);   // "change" pressed on the side/group line
  const contactsRef = useRef(null);
  const contactsToggle = useRef(null);
  // Where focus goes once the contacts panel has re-rendered (192 r3): the
  // control that was pressed is gone, and without this it fell to <body>.
  //   "contacts" — the side/group question answered: into the picker
  //   "who"      — "שינוי" pressed: the chosen side, in the footer
  //   "change"   — side/group changed in the footer: back to its "שינוי"
  //   "toggle"   — the panel closed: back to "מאנשי הקשר בטלפון"
  const focusNext = useRef(null);
  const dropped = useRef(new Set());    // rows deleted while a contacts batch is still writing
  const { confirm, dialog } = useConfirm();
  const [attempt, retryLoad] = useGuestRetry(state === "unreachable");

  const editing   = useRef(new Set());  // row ids being edited locally right now
  const timers    = useRef(new Map());  // id -> debounce timeout
  const serverIds = useRef(new Set());  // ids the server has ever returned
  const edits     = useRef(new Map());  // id -> edit counter, to know which save is the latest
  // The latest of each, for the poll and the 'online' listener, which outlive
  // the render that set them up.
  const rowsRef   = useRef([]);
  const failedRef = useRef(failed);
  const evRef     = useRef(null);
  const meRef     = useRef(me);
  const retryRef  = useRef(() => {});
  const [retryNudge, setRetryNudge] = useState(0);
  // 192 G-03 — the row "+ הוסיפו שורה" just added, to bring into view and
  // type into. On a phone it landed below the fold with focus left on the
  // button: nothing visibly happened, so relatives tapped again and again.
  const newRowId = useRef(null);
  const loadIds = useRef(null);         // the table's rows at load, for the first resend
  // Rows whose held edit was dropped because another relative deleted the row
  // while it waited — said, with what was typed, instead of re-creating it.
  const [deletedElsewhere, setDeletedElsewhere] = useState([]);
  const goneIds = useRef(new Set());
  // The closed page's list of unsaved typing, cleared by the person or by age (192 r3).
  const [lostCleared, setLostCleared] = useState(false);
  useEffect(() => { rowsRef.current = rows; failedRef.current = failed; meRef.current = me; });

  // Merge a freshly-polled full list into local state without clobbering rows
  // the user is currently editing or a locally-added row not yet saved.
  const mergePolled = useCallback((list) => {
    list.forEach(r => serverIds.current.add(r.id));
    const byId = new Map(list.map(r => [r.id, r]));
    setRows(prev => {
      const seen = new Set();
      const next = [];
      prev.forEach(r => {
        seen.add(r.id);
        if (editing.current.has(r.id)) { next.push(r); return; } // don't clobber typing
        const fresh = byId.get(r.id);
        // A server row that carries no companions array is a server that does
        // not know about companions — not a row whose names were cleared. It
        // has happened for real: a migration replaced the list RPC with a
        // pre-companions copy, the poll came back without the field, and eight
        // hand-typed names vanished from the screen. Silence is never an
        // instruction to delete.
        //
        // The flip side is deliberate and is the SAME rule the owner's app now
        // obeys (see pickCompanions in useCollabSync.js): an array that IS
        // present — including an empty one — is the table's answer and wins, so
        // a relative deleting the names actually deletes them. The two halves
        // used to disagree about exactly this value: `[]` blanked eight inputs
        // here and was ignored there, and the owner's app then pushed its eight
        // back over the deletion.
        if (fresh) {
          const merged = { ...r, ...fresh };
          // The server trims what it stores. Its copy of "דנה " is "דנה", and
          // written back into the field while the relative is mid-word the next
          // keystroke glued the words: "דנהכהן" (fifth review 30.9). A value
          // that differs only by outer spaces is the same value — keep ours.
          for (const k of ["name", "phone", "guest_group", "notes"]) {
            if (typeof r[k] === "string" && typeof fresh[k] === "string" && r[k].trim() === fresh[k].trim()) merged[k] = r[k];
          }
          if (!Array.isArray(fresh.companions) && Array.isArray(r.companions)) {
            merged.companions = r.companions;
          }
          next.push(merged); return;                              // updated remotely
        }
        if (!serverIds.current.has(r.id)) next.push(r);           // local, not yet saved → keep
        // else: server knew it and it's gone now → deleted remotely → drop
      });
      list.forEach(r => { if (!seen.has(r.id)) next.push(r); });  // new remote rows
      return next;
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    let poll = null;
    let check = null;           // one look at the table; true when it answered
    // A dead link: start (or check) the clock on the typing it still holds (192 r3).
    const linkClosed = () => {
      if (Object.keys(readUnsaved(token)).length && lostExpired(token)) { forgetLost(token); setLostCleared(true); }
      setState("notfound");
    };
    (async () => {
      let data, list;
      try {
        data = await fetchCollabEvent(token);
        // Fetched BEFORE the table is shown. A failed first read used to come
        // back as [] and render an empty list — and a relative looking at an
        // empty list adds everyone again (28.9 audit).
        list = data ? await fetchCollabGuests(token) : [];
      } catch {
        if (!cancelled) setState("unreachable");
        return;
      }
      if (cancelled) return;
      if (data) {
        try { localStorage.removeItem(closedKey(token)); } catch { /* ignore */ }
        evRef.current = data;
        setEv(data); setState("ready");
        list.forEach(r => serverIds.current.add(r.id));
        // Typing this device could not save last time (192 G-02), laid back
        // over the table's copy and sent again as soon as the page is up.
        const stash = readUnsaved(token);
        const byId = new Map(list.map(r => [r.id, r]));
        const restored = new Map();
        let merged = list;
        for (const [id, entry] of Object.entries(stash)) {
          const row = entry?.row;
          if (!row || typeof row !== "object" || row.id !== id) { delete stash[id]; continue; }
          if (byId.has(id)) {
            merged = merged.map(r => (r.id === id ? { ...r, ...row } : r));
          } else if (!entry.known) {
            merged = [row, ...merged];
          } else {
            delete stash[id];                       // another relative deleted it meanwhile
            continue;
          }
          editing.current.add(id);
          restored.set(id, restoredFailure(entry.fail));
        }
        writeUnsaved(token, stash);
        setRows(merged);
        const savedFold = readFold(token);
        setFolded(initialFolded(merged, savedFold));
        seenRows.current = new Set([...(savedFold?.seen || []), ...merged.map(r => r.id)]);
        if (restored.size) {
          failedRef.current = restored;
          setFailed(restored);
          loadIds.current = new Set(list.map(r => r.id));
          setRetryNudge(n => n + 1);               // sent once this render has landed
        }
        // Poll for others' changes (anon has no direct table read for security,
        // so Realtime isn't available — the token RPC is the safe channel).
        if (data.cloudId) {
          check = async () => {
            try {
              const fresh = await fetchCollabGuests(token);
              if (cancelled || !Array.isArray(fresh)) return true;
              // A closed or changed link answers with an empty list, not an
              // error — and merged, it emptied the table in front of the family,
              // who were then told to check their connection when they added a
              // row (fifth review 30.9). An empty answer where there were rows
              // is checked against the link itself.
              if (fresh.length === 0 && serverIds.current.size > 0) {
                const still = await fetchCollabEvent(token);
                if (cancelled) return true;
                if (!still) { clearInterval(poll); linkClosed(); return true; }
              }
              mergePolled(fresh);
              // The table answered, so the line is back: anything still
              // waiting goes again (192 G-02) — checked against THIS answer,
              // so a row another relative deleted meanwhile is not re-created.
              retryRef.current(new Set(fresh.map(r => r.id)));
              return true;
            } catch { return false; /* a failed poll changes nothing; the next one retries */ }
          };
          poll = setInterval(check, 3000);
        }
      } else if (import.meta.env.DEV) {             // dev only (106)
        setEv(MOCK); setState("ready");
      } else {
        linkClosed();
      }
    })();
    const pending = timers.current;
    // Back online: look at the table at once rather than at the next poll.
    // If it does not answer yet, only rows it never had are sent; a row it
    // had waits for an answer that says it is still there.
    const onOnline = async () => {
      if (check && await check()) return;
      if (!cancelled) retryRef.current(null);
    };
    window.addEventListener("online", onOnline);
    return () => {
      cancelled = true; if (poll) clearInterval(poll); pending.forEach(clearTimeout);
      window.removeEventListener("online", onOnline);
    };
  }, [token, mergePolled, attempt]);

  // Persist a row (debounced). Nameless drafts stay local until they get a name,
  // so clicking "add" doesn't spam the shared table with empty rows.
  //
  // Invariant this depends on: the row we hold must already carry whatever
  // companion names the server has, because upsertCollabGuest always sends a
  // companions array — there is no way to say "leave that column alone". The
  // list RPC is what supplies them (restored in migration
  // 20260811010000_collab_companions_restore.sql); against a database still
  // running the pre-restore RPC, the names are simply not sent to us and the
  // first edit of any field writes an empty list over them.
  //
  // Declared above the early returns and reading the event through a ref, so
  // the poll and the 'online' listener can send a held row again (192 G-02).
  const stashRow = (row) => {
    const stash = readUnsaved(token);
    const fail = stash[row.id]?.fail;
    stash[row.id] = { row, known: serverIds.current.has(row.id), ...(fail ? { fail } : {}) };
    writeUnsaved(token, stash);
  };
  // Why the row's save failed, kept with the typing (192 r3).
  const stashFailure = (id, f) => {
    const stash = readUnsaved(token);
    if (!stash[id]) return;
    stash[id] = { ...stash[id], fail: { msg: f.msg, retryAt: f.retryAt, ...(f.tries ? { tries: f.tries } : {}) } };
    writeUnsaved(token, stash);
  };
  const forgetRow = (id) => {
    const stash = readUnsaved(token);
    if (id in stash) { delete stash[id]; writeUnsaved(token, stash); }
  };
  // The ref is updated AT ONCE, not at the next render: the poll and the
  // 'online' listener read it to decide what to send, and a refusal counted
  // a render late let the next poll send the row again regardless.
  const updateFailed = (fn) => {
    const next = fn(failedRef.current);
    if (next === failedRef.current) return;
    failedRef.current = next;
    setFailed(next);
  };
  const markFailed = (id, err) => updateFailed(prev => {
    const f = saveFailure(err, prev.get(id));
    stashFailure(id, f);
    return new Map(prev).set(id, f);
  });
  const clearFailed = (id) => updateFailed(prev => {
    if (!prev.has(id)) return prev;
    const stash = readUnsaved(token);
    if (stash[id]?.fail) { stash[id] = { ...stash[id] }; delete stash[id].fail; writeUnsaved(token, stash); }
    const n = new Map(prev); n.delete(id); return n;
  });
  const scheduleWrite = (row) => {
    const t = timers.current;
    if (t.has(row.id)) clearTimeout(t.get(row.id));
    if (!(row.name || "").trim() || !evRef.current?.cloudId) return;
    stashRow(row);
    const gen = edits.current.get(row.id) || 0;
    t.set(row.id, setTimeout(async () => {
      t.delete(row.id);
      try {
        await upsertCollabGuest(token, { ...row, updated_by: meRef.current || null });
        // Released only if this save is the LATEST edit and no newer one is
        // waiting. A slow save finishing after the next keystroke released the
        // row, the poll wrote the older copy into the field, and the letters
        // typed in between were lost for good (fifth review 30.9).
        if ((edits.current.get(row.id) || 0) === gen && !t.has(row.id)) {
          editing.current.delete(row.id);
          forgetRow(row.id);
        }
        clearFailed(row.id);
      } catch (err) {
        // Do NOT release the row. Clearing `editing` on failure let the 3s poll
        // overwrite the user's typing with the stale server value — they'd
        // watch a phone number they had just corrected snap back, with no error
        // shown anywhere. Keep it held, kept on the device, and say why.
        markFailed(row.id, err);
      }
    }, 600));
  };
  // Every held row the reason allows, sent again: on 'online', after each
  // poll the table answered, and once on load for typing restored from the
  // device. A row with a newer edit already on its way is left to it.
  //
  // `tableIds` is what the table holds right now (null: not known — it did
  // not answer). A row the table HAD and no longer has was deleted by another
  // relative while this edit waited; sending it re-created the guest, and it
  // came back into the hosts' list (192 round 2). It is dropped and said
  // instead. With no answer, such a row waits for one.
  const retryFailed = (tableIds) => {
    const now = Date.now();
    const gone = [];
    for (const [id, f] of failedRef.current) {
      if (goneIds.current.has(id)) continue;     // already dropped; the state has not caught up
      const row = rowsRef.current.find(r => r.id === id);
      if (serverIds.current.has(id)) {
        if (!tableIds) continue;
        if (!tableIds.has(id)) { if (row) gone.push(row); continue; }
      }
      if (f.retryAt === null || now < f.retryAt || timers.current.has(id)) continue;
      if (row) scheduleWrite(row);
    }
    if (!gone.length) return;
    const ids = new Set(gone.map(r => r.id));
    for (const id of ids) {
      goneIds.current.add(id);
      if (timers.current.has(id)) { clearTimeout(timers.current.get(id)); timers.current.delete(id); }
      editing.current.delete(id);
      forgetRow(id);
    }
    setRows(prev => prev.filter(r => !ids.has(r.id)));
    updateFailed(prev => { const n = new Map(prev); ids.forEach(id => n.delete(id)); return n; });
    setDeletedElsewhere(prev => [...prev, ...gone.filter(r => (r.name || "").trim())]);
  };
  useEffect(() => { retryRef.current = retryFailed; });
  // After the refs above are current — effects run in the order declared.
  useEffect(() => { if (retryNudge) retryRef.current(loadIds.current); }, [retryNudge]);
  useEffect(() => {
    const want = focusNext.current;
    if (!want) return;
    focusNext.current = null;
    if (want === "toggle") { contactsToggle.current?.focus(); return; }
    const box = contactsRef.current;
    if (!box) return;
    const el = want === "change" ? box.querySelector("[data-who-change]")
      : want === "who" ? (box.querySelector('[data-who-side][aria-pressed="true"]') || box.querySelector("[data-who-side]"))
      : box.querySelector("button:not([disabled]), input:not([type=hidden]), select");
    el?.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (!newRowId.current) return;
    const input = document.getElementById(`collab-name-${newRowId.current}`);
    if (!input) return;
    newRowId.current = null;
    input.focus({ preventScroll: true });
    input.closest("[data-row]")?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  });

  // Every state is the page's one <main> (38a).
  if (state === "loading")  return <main className={styles.state}><span className={styles.star} aria-hidden="true">✦</span><p role="status">טוען…</p></main>;
  // The RPCs return nothing both when the token is wrong AND when the host has
  // switched the link off, and from here the two are indistinguishable — so the
  // copy has to cover both without guessing which one happened.
  if (state === "notfound") {
    // Typing that never reached the table before the link closed (192 G-14).
    // The page used to swap to this screen and the typing was simply gone;
    // now it is listed, so it can be sent to the host another way.
    const lost = lostCleared ? [] : (failed.size
      ? rows.filter(r => failed.has(r.id))
      : Object.values(readUnsaved(token)).map(e => e?.row).filter(Boolean)
    ).filter(r => (r.name || "").trim());
    const clearLost = async () => {
      const ok = await confirm(
        "למחוק מהמכשיר הזה את מה שהקלדתם ולא נשמר?\nאחרי המחיקה לא יהיה אפשר לראות את זה שוב.",
        { danger: true, confirmLabel: "מחיקה" },
      );
      if (!ok) return;
      forgetLost(token);
      setLostCleared(true);
    };
    return (
      <main className={styles.state}>
        <span className={styles.star} aria-hidden="true"><Icon name="alert" size={26} /></span>
        <h1 className={styles.stateTitle}>{INVALID_LINK_TEXT.title}</h1>
        <p className={styles.stateHint}>{INVALID_LINK_TEXT.body}</p>
        {lost.length > 0 && (
          <div className={styles.lost}>
            <h2 className={styles.lostTitle}>מה שהקלדתם ולא הספיק להישמר — שלחו לבעלי האירוע:</h2>
            <ul className={styles.lostList}>
              {lost.map(r => (
                <li key={r.id}>
                  {r.name.trim()}{(r.phone || "").trim() && <> · <bdi dir="ltr">{r.phone.trim()}</bdi></>}
                </li>
              ))}
            </ul>
            <p className={styles.lostNote}>זה שמור רק במכשיר הזה, ויימחק ממנו לבד אחרי {LOST_DAYS} יום.</p>
            <button type="button" className={styles.lostClear} onClick={clearLost}>מחקו מהמכשיר</button>
          </div>
        )}
        <Link to="/" className={styles.homeLink}>לדף הבית</Link>
        {dialog}
      </main>
    );
  }

  if (state === "unreachable") return (
    <main className={styles.state}>
      <span className={styles.star} aria-hidden="true"><Icon name="alert" size={26} /></span>
      <h1 className={styles.stateTitle}>{UNREACHABLE_TEXT.title}</h1>
      <p className={styles.stateHint}>{UNREACHABLE_TEXT.body}</p>
      <GuestRetry onRetry={() => { setState("loading"); retryLoad(); }} />
    </main>
  );

  const sides = getSideLabels(ev);

  const editRow = (id, patch) => {
    editing.current.add(id);
    edits.current.set(id, (edits.current.get(id) || 0) + 1);
    setRows(prev => {
      const next = prev.map(r => (r.id === id ? { ...r, ...patch } : r));
      scheduleWrite(next.find(r => r.id === id));
      return next;
    });
  };

  // Set one companion name at a position, keeping the array sized to count-1.
  const editCompanion = (row, idx, value) => {
    const comp = Array.isArray(row.companions) ? [...row.companions] : [];
    while (comp.length <= idx) comp.push("");
    comp[idx] = value;
    editRow(row.id, { companions: comp.slice(0, Math.max(0, (row.guests_count || 1) - 1)) });
  };

  const addRow = () => {
    // Side starts UNSET, like group. It defaulted to "bride", so every row the
    // groom's family added without touching the select was filed on the
    // bride's side — complete, synced, and wrong (89 #8). Side is a required
    // field (collabRowMissing), so an unset one says "חסר: צד" until chosen.
    const row = { id: uid(), name: "", phone: "", side: "", guest_group: "", guests_count: 1, companions: [], notes: "" };
    setRows(prev => [row, ...prev]);
    newRowId.current = row.id;
  };

  /* 192 G-01: one tap on the X, eight pixels from the name field, deleted the
   * row at once — and the host's app then removes that guest from the guest
   * list, their seat and every rule that names them. Any relative holding the
   * link could erase a seated guest with a stray thumb. A row the table already
   * holds is asked about first; an empty draft nobody saved is just dropped. */
  const askRemove = async (row) => {
    const name = (row.name || "").trim();
    if (serverIds.current.has(row.id) || name) {
      // Only a COMPLETE row is surely in the hosts' list — useCollabSync
      // applies nothing else, and drops a delete of a row it never applied.
      // Said flatly about a named draft, the warning was not true (192
      // round 2); an incomplete row may still have been complete earlier,
      // so for it the sentence is conditional.
      const reach = isComplete(row)
        ? `השורה תימחק גם מרשימת האורחים של ${hostsLabel(ev)}, כולל המקום שנקבע לה בהושבה.`
        : `אם השורה כבר נכנסה לרשימת האורחים של ${hostsLabel(ev)}, היא תימחק גם משם.`;
      const ok = await confirm(
        `למחוק את ${name || "השורה"} מהטבלה?\n${reach}`,
        { danger: true, confirmLabel: "מחיקה" },
      );
      if (!ok) return;
    }
    removeRow(row.id);
  };

  const removeRow = async (id) => {
    // Whether the row had typing not yet saved — a pending write, or a save
    // that failed and is held. If the delete fails, that typing is still the
    // relative's and still has to reach the table.
    const hadPending = timers.current.has(id);
    const wasHeld    = editing.current.has(id);
    if (hadPending) { clearTimeout(timers.current.get(id)); timers.current.delete(id); }
    editing.current.delete(id);
    dropped.current.add(id);
    const gone = rows.find(r => r.id === id);
    setRows(prev => prev.filter(r => r.id !== id));
    if (!ev.cloudId) { forgetRow(id); return; }
    try {
      await deleteCollabGuest(token, id);
      setDeleteFailed(null);
      forgetRow(id);
      clearFailed(id);
    } catch {
      // A failed delete used to be silent: the row vanished and came back on
      // the next 3-second poll, with no word why (second review, סב36). Put it
      // back now and say so.
      //
      // NOT held as "editing" unless it had unsaved typing (71c): nothing ever
      // released that hold — no edit was pending to finish — so the row froze,
      // and the poll could never again show what another relative changed in
      // it. With unsaved typing, the write is rescheduled and releases the row
      // itself once it lands.
      if (gone) {
        setRows(prev => (prev.some(r => r.id === id) ? prev : [gone, ...prev]));
        if (wasHeld) editing.current.add(id);
        if (hadPending) scheduleWrite(gone);
      }
      setDeleteFailed(gone?.name?.trim() || "השורה");
    }
  };

  const chooseSide = (s) => { setMySide(s); try { localStorage.setItem("collab_side:" + token, s); } catch { /* ignore */ } };
  // Both answered: the choice closes, and the control that was pressed goes
  // with it. Asked before the contacts, focus moves into them; changed from
  // the footer, it goes back to that footer's "שינוי" — not to the picker's
  // first button ("להתחיל מחדש"), off screen above it.
  const whoDone = () => { focusNext.current = whoOpen ? "change" : "contacts"; setWhoOpen(false); };
  const openWho = () => { focusNext.current = "who"; setWhoOpen(true); };
  const closeContacts = () => { focusNext.current = "toggle"; setContactsOpen(false); };

  // Contacts picked on this phone → rows of the shared table. Written one
  // after another, not 200 requests at once. A row the person edits or deletes
  // while the batch is still writing is left to that edit / delete.
  const addFromContacts = async (picked) => {
    const fresh = picked.map(r => ({
      id: uid(), name: r.name, phone: r.phone, side: mySide, guest_group: myGroup,
      guests_count: r.count || 1, companions: r.companions || [], notes: r.notes || "",
    }));
    fresh.forEach(r => editing.current.add(r.id));
    setRows(prev => [...fresh, ...prev]);
    clearContactsDraft(collabDraftKey(token));
    setContactsOpen(false);
    if (!ev.cloudId) return;
    for (const row of fresh) {
      if ((edits.current.get(row.id) || 0) > 0 || dropped.current.has(row.id)) continue;
      stashRow(row);
      try {
        await upsertCollabGuest(token, { ...row, updated_by: me || null });
        if (!edits.current.get(row.id) && !timers.current.has(row.id)) { editing.current.delete(row.id); forgetRow(row.id); }
      } catch (err) {
        markFailed(row.id, err);
      }
    }
  };

  const saveMe = (v) => { setMe(v); try { localStorage.setItem("collab_me", v); } catch { /* ignore */ } };

  // Shared with the host's hub so the two cannot drift into exporting different
  // things under the same label. xlsx itself is still loaded on demand inside
  // the helper: a static import made the 416KB spreadsheet writer a hard
  // dependency of this page, which relatives open on their phones to type in
  // names.
  //
  // The spreadsheet writer is a separate chunk, fetched on the tap — on a
  // phone with a bad line that fetch fails, and the button did nothing at all,
  // with an unhandled rejection behind it (89). Say so.
  const downloadExcel = async () => {
    setExcelFailed(false);
    try {
      await exportCollabTableToExcel(rows, { eventName: ev.name, sideLabels: sides });
    } catch {
      setExcelFailed(true);
    }
  };

  const completeCount = rows.filter(isComplete).length;

  const allFolded = rows.length > 0 && rows.every(r => folded.has(r.id));
  // Every fold the person makes is kept on this device (192 G-04).
  const keepFold = (next) => {
    rows.forEach(r => seenRows.current.add(r.id));
    writeFold(token, next, seenRows.current);
    return next;
  };
  const foldAll = () => setFolded(keepFold(allFolded ? new Set() : new Set(rows.map(r => r.id))));
  const foldRow = id => {
    const next = new Set(folded);
    if (next.has(id)) next.delete(id); else next.add(id);
    setFolded(keepFold(next));
  };

  // Side and group, for the contacts: asked before them, or again on "שינוי".
  const whoPicker = (
    <div className={styles.whoRow}>
      <div className={styles.sidePick} role="group" aria-label="מאיזה צד אתם">
        {["bride", "groom"].map(s => (
          <button key={s} type="button" aria-pressed={mySide === s} data-who-side
            className={[styles.sideBtn, mySide === s ? styles.sideOn : ""].filter(Boolean).join(" ")}
            onClick={() => { chooseSide(s); if (myGroup) whoDone(); }}>{sides[s]}</button>
        ))}
      </div>
      <select className={[styles.input, styles.whoGroup].join(" ")} aria-label="הקבוצה של מי שתבחרו" value={myGroup}
        onChange={e => { setMyGroup(e.target.value); if (mySide) whoDone(); }}>
        <option value="" disabled>קבוצה</option>
        {collabGroupOptions(GROUP_OPTIONS, storableGroups(ev.customGroups), myGroup).map(g => <option key={g} value={g}>{g}</option>)}
      </select>
    </div>
  );

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <span className={styles.headerMark}>✦</span>
        <span className={styles.headerName}>{ev.name || "רשימת אורחים משותפת"}</span>
      </header>

      <div className={styles.wrapWide}>
        {/* The page's one landmark (38a) — inside the column so the footer
            stays outside it. Unstyled; the column lays out as before. */}
        <main>
        <div className={styles.card}>
          <h1 className={styles.title}>טבלת האורחים השיתופית</h1>
          {/* One sentence, not three (192 G-04): on a phone the intro card
              alone pushed the first row below the screen. */}
          <p className={styles.sub}>
            כולם עורכים יחד, בזמן אמת. שורה מלאה נכנסת לבד לרשימה של {hostsLabel(ev)}.
          </p>

          <label className={styles.meRow}>
            <span className={styles.meLabel}>השם שלכם (לא חובה)</span>
            <input className={styles.input} value={me} placeholder="כדי שידעו מי הוסיף"
              onChange={e => saveMe(e.target.value)} />
          </label>

          <div className={styles.toolbar}>
            <button className={styles.btn} onClick={addRow}>+ הוסיפו שורה</button>
            <button ref={contactsToggle} className={styles.btnGhost} onClick={() => setContactsOpen(o => !o)} aria-expanded={contactsOpen}>
              <Icon name="phone" /> מאנשי הקשר בטלפון
            </button>
          </div>
          {contactsOpen && (
            <div className={styles.contacts} ref={contactsRef}>
              {/* 192 r3 — which side and group, asked BEFORE the contacts.
                  In the picker's sticky footer (G-15) the question, both
                  sides, the group and "בחרו כאן…" took 299px of a 568px
                  screen until answered — over half of it, while the person
                  was ticking names. Asked first, it is never far from the
                  button it would have unlocked (the button is never locked
                  by it), and the footer only ever holds one line about it. */}
              {!mySide || !myGroup ? (
                <div className={styles.contactsWho} role="group" aria-labelledby="collab-who-q">
                  <span id="collab-who-q" className={styles.whoLabel}>קודם, מאיזה צד אתם ולאיזו קבוצה?</span>
                  <span className={styles.whoHint}>כל מי שתבחרו מאנשי הקשר יתווסף לשם. אפשר לשנות אחר כך.</span>
                  {whoPicker}
                  <button type="button" className={styles.whoCancel} onClick={closeContacts}>ביטול</button>
                </div>
              ) : (
                <ContactsPicker
                  draftKey={collabDraftKey(token)}
                  existingGuests={rows.map(r => ({ name: (r.name || "").trim(), phone: r.phone }))}
                  continueLabel="הוסיפו לטבלה"
                  onCancel={closeContacts}
                  onPicked={addFromContacts}
                  // One line, with a way to change it (G-15); "שינוי" opens
                  // the choice in place, by the person's own hand.
                  footerExtra={!whoOpen ? (
                    <div className={styles.whoLine}>
                      <span>יתווספו ל{sides[mySide]} · {myGroup}</span>
                      <button type="button" className={styles.whoChange} data-who-change onClick={openWho}>שינוי</button>
                    </div>
                  ) : (
                    <div className={styles.contactsWho}>
                      <span className={styles.whoLabel}>מאיזה צד אתם ולאיזו קבוצה?</span>
                      {whoPicker}
                    </div>
                  )}
                />
              )}
            </div>
          )}
          {excelFailed && (
            <p className={styles.saveWarn} role="alert">ההורדה לא הצליחה — בדקו את החיבור ונסו שוב.</p>
          )}
          <GuestPrivacyNote text="מה שתוסיפו גלוי לכל מי שיש לו את הקישור לטבלה, ועובר לבעלי האירוע." />
          <div className={styles.counts}>
            {/* "מלאות", not "מלאות ומסונכרנות": the line wrapped to two on a
                phone, and the intro just above already says a complete row
                goes into the hosts' list by itself (192 r3, G-04). */}
            {rows.length} רשומות · <span className={styles.ok}>{completeCount} מלאות</span>
            {rows.length - completeCount > 0 && <> · <span className={styles.warn}>{rows.length - completeCount} חסרות פרטים</span></>}
          </div>
          {/* The list's own tools, on one line under the counts (192 G-04):
              folding, and the download — a secondary action, so not a third
              full-width button above the rows. The label says WHICH list you
              get: a plain "הורדה לאקסל" is also the guest manager's button,
              which hands you a different file. */}
          <div className={styles.listTools}>
            {rows.length > 1 && (
              <button type="button" className={styles.foldAll} onClick={foldAll}>
                <Icon name={allFolded ? "chevronDown" : "chevronUp"} size={16} />
                {/* Short, so it shares a line with the download on a phone (192 r3). */}
                {allFolded ? "פתחו הכול" : "קפלו הכול"}
              </button>
            )}
            <button type="button" className={styles.linkBtn} onClick={downloadExcel} disabled={rows.length === 0}>
              {/* On a 320px phone "הורדת" is dropped so the line holds both
                  tools; what you get — this table, as Excel — stays (192 r3). */}
              <Icon name="download" size={16} />
              {/* One flex item, so the words keep their space and one underline. */}
              <span><span className={styles.narrowHide}>הורדת</span> הטבלה לאקסל</span>
            </button>
          </div>
        </div>

        {rows.length === 0 && (
          <div className={styles.card}><p className={styles.emptyHint}>עדיין אין אורחים. לחצו "הוסיפו שורה" כדי להתחיל.</p></div>
        )}

        {deleteFailed && (
          <p className={styles.saveWarn} role="alert">
            המחיקה של {deleteFailed} לא נשמרה — בדקו חיבור ונסו שוב.
          </p>
        )}
        {deletedElsewhere.length > 0 && (
          <div className={styles.saveWarn} role="status">
            <p className={styles.goneText}>
              {/* Agreement follows the count all the way through: "השינויים
                  … הם לא נשלחו" for several rows (192 r3). */}
              {deletedElsewhere.length === 1
                ? "שורה נמחקה מהטבלה על ידי מישהו אחר בזמן שהשינוי שלכם בה חיכה לחיבור, ולכן הוא לא נשלח:"
                : "שורות נמחקו מהטבלה על ידי מישהו אחר בזמן שהשינויים שלכם בהן חיכו לחיבור, ולכן הם לא נשלחו:"}
            </p>
            <ul className={styles.goneList}>
              {deletedElsewhere.map(r => (
                <li key={r.id}>
                  {r.name.trim()}{(r.phone || "").trim() && <> · <bdi dir="ltr">{r.phone.trim()}</bdi></>}
                </li>
              ))}
            </ul>
            <button type="button" className={styles.goneOk} onClick={() => setDeletedElsewhere([])}>הבנתי</button>
          </div>
        )}
        <div className={styles.rowsList}>
          {rows.map(r => {
            const miss = collabRowMissing(r);
            const complete = miss.length === 0;
            const isFolded = folded.has(r.id);
            const seats = r.guests_count || 1;
            const bodyId = `collab-row-${r.id}`;
            return (
              <div key={r.id} data-row={r.id} className={[styles.guestCard, complete ? styles.cardOk : styles.cardWarn].join(" ")}>
                <div className={styles.cardTop}>
                  <button type="button" className={styles.fold} onClick={() => foldRow(r.id)}
                    aria-expanded={!isFolded} aria-controls={bodyId}
                    aria-label={`הפרטים של ${r.name?.trim() || "השורה"}`}>
                    <Icon name={isFolded ? "chevronDown" : "chevronUp"} size={16} />
                  </button>
                  <input id={`collab-name-${r.id}`} className={[styles.input, styles.nameInput].join(" ")} value={r.name || ""} placeholder="שם מלא" aria-label="שם מלא"
                    onChange={e => editRow(r.id, { name: e.target.value })} />
                </div>
                {failed.has(r.id) && (
                  <p className={styles.saveWarn} role="status">{failed.get(r.id).msg}</p>
                )}


                {/* `hidden`, not unmounted: aria-controls keeps pointing at
                    something, and nothing typed is lost by folding. */}
                <div id={bodyId} className={styles.cardBody} hidden={isFolded}>
                <input className={[styles.input, styles.phoneInput].join(" ")} value={r.phone || ""} placeholder="טלפון" aria-label="טלפון" dir="ltr" inputMode="tel"
                  onChange={e => editRow(r.id, { phone: e.target.value })} />

                <div className={styles.fields3}>
                  <select className={styles.input} aria-label="צד" value={r.side || ""} onChange={e => editRow(r.id, { side: e.target.value })}>
                    <option value="" disabled>צד</option>
                    <option value="bride">{sides.bride}</option>
                    <option value="groom">{sides.groom}</option>
                  </select>
                  <select className={styles.input} aria-label="קבוצה" value={r.guest_group || ""} onChange={e => editRow(r.id, { guest_group: e.target.value })}>
                    <option value="" disabled>קבוצה</option>
                    {collabGroupOptions(GROUP_OPTIONS, storableGroups(ev.customGroups), r.guest_group).map(g => <option key={g} value={g}>{g}</option>)}
                  </select>
                  <select className={styles.input} aria-label="מספר מקומות" value={r.guests_count || 1} onChange={e => {
                    const n = Number(e.target.value);
                    editRow(r.id, { guests_count: n, companions: (r.companions || []).slice(0, Math.max(0, n - 1)) });
                  }}>
                    {/* Up to the row's own count when the host set more than 20
                        (their form allows 50): a row of 25 showed "1 מקום" beside
                        24 companion boxes (second review, סב36). */}
                    {Array.from({ length: Math.max(20, Number(r.guests_count) || 1) }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n} {n === 1 ? "מקום" : "מקומות"}</option>)}
                  </select>
                </div>

                {(r.guests_count || 1) > 1 && (
                  <div className={styles.companions}>
                    {/* The label has to say WHO these people are. "שמות
                        המלווים" told a first-time reader nothing — and the
                        reason to bother is worth far more than the word
                        "רשות": names are what make the seating work. */}
                    <span className={styles.companionsLabel}>
                      {(r.guests_count || 1) - 1 === 1
                        ? <>מי האדם שמצטרף {r.name?.trim() ? "ל" + r.name.trim() : "לשורה הזו"}?</>
                        : <>מי {(r.guests_count || 1) - 1} האנשים שמצטרפים {r.name?.trim() ? "ל" + r.name.trim() : "לשורה הזו"}?</>}
                    </span>
                    {/* Was "אפשר לדלג". It is no longer possible to skip and
                        still have the row count, so the copy says what to type
                        instead of what is forbidden — a relationship word is a
                        real answer, and it is a far better one than a chair
                        with nobody on it. */}
                    <span className={styles.companionsWhy}>
                      {COMPANION_NAME_HINT}. שם על כל מקום הוא מה שמאפשר להושיב אותם נכון,
                      ובכניסה לזהות אותם בלי לחפש.
                    </span>
                    {Array.from({ length: (r.guests_count || 1) - 1 }, (_, i) => (
                      <input
                        key={i}
                        className={[styles.input, styles.companionInput].join(" ")}
                        value={(r.companions && r.companions[i]) || ""}
                        placeholder={`שם ${i + 1} — או ״בעל״ / ״חבר״`}
                        aria-label={`שם המצטרף ${i + 1}`}
                        onChange={e => editCompanion(r, i, e.target.value)}
                      />
                    ))}
                  </div>
                )}

                {/* The field the host has had all along and the family did not.
                    Free text, one line: allergies, accessibility, "יושבים עם
                    הסבים". It syncs into the guest's own הערות. */}
                <input
                  className={[styles.input, styles.notesInput].join(" ")}
                  value={r.notes || ""}
                  maxLength={500}
                  placeholder="הערות — אלרגיה, נגישות, ״יושבים עם הסבים״ (לא חובה)"
                  aria-label="הערות"
                  onChange={e => editRow(r.id, { notes: e.target.value })}
                />
                </div>

                {/* The status, and at the far end of the card's last line the
                    delete — away from the name field it used to sit beside
                    (192 G-01), and asked about before anything is removed. */}
                <div className={styles.cardFoot}>
                {/* The status takes the line's width and wraps INSIDE it, so
                    the delete stays beside it: as a wrapping row the button
                    dropped onto a line of its own under every "חסר: …" chip,
                    and each incomplete card grew by 60px, open or folded
                    (192 G-04, round 2). */}
                <div className={styles.footStatus}>
                {/* Folded, the row is its name, one line of what it holds,
                    and whether it saved — enough to find someone in a long
                    list without scrolling through every field. A complete
                    folded row says "saved" with the tick in that same line,
                    so it costs one line under the name, not two (192 G-04). */}
                {isFolded && (
                  <p className={styles.foldedLine}>
                    {complete && <span className={styles.foldedOk}><Icon name="check" size={13} /><span className={styles.srOnly}>מלאה — מסונכרנת לרשימה. </span></span>}
                    {[`${seats} ${seats === 1 ? "מקום" : "מקומות"}`,
                      r.side ? sides[r.side] : "",
                      r.guest_group || ""].filter(Boolean).join(" · ")}
                  </p>
                )}
                {complete
                  ? (!isFolded && <div className={styles.rowOk}><Icon name="check" size={13} /> מלאה — מסונכרנת לרשימה</div>)
                  : (
                    <div className={styles.rowWarn}>
                      {/* Folded, the chip is what is missing and no more: the
                          consequence is said in full on the open card, and
                          on a folded list of incomplete rows it wrapped every
                          card to three lines (192 r3, G-04). */}
                      <Icon name="alert" size={13} /> חסר: {miss.join(", ")}{!isFolded && " — לא תסתנכרן עד שיושלם"}
                      {/* Never a scolding, always an instruction: the one case
                          where a person can be genuinely stuck is not knowing
                          the name, so say what to write. */}
                      {!isFolded && missingCompanionSeats(r.companions, r.guests_count).length > 0 && (
                        <span className={styles.rowWarnHint}>{COMPANION_NAME_HINT}</span>
                      )}
                    </div>
                  )}
                </div>
                  <button type="button" className={styles.del} onClick={() => askRemove(r)}
                    aria-label={`מחיקת השורה של ${r.name?.trim() || "שורה ריקה"}`}>
                    <Icon name="trash" size={15} /> <span className={styles.delText}>מחיקה</span>
                  </button>
                </div>
                {r.updated_by && <div className={styles.byLine}>עודכן ע"י {r.updated_by}</div>}
              </div>
            );
          })}
        </div>
        </main>

        {dialog}
        <footer className={styles.footer}>
          <Link to="/" className={styles.footerLink}><span aria-hidden="true">✦</span> נבנה עם {COMPANY.name}</Link>
        </footer>
      </div>
    </div>
  );
}
