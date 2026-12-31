import { SYNC_STATUS } from "./cloudSync.js";
import { cloudHoldsEventData } from "./storage.js";
import { cloudPublished } from "./syncBase.js";

/* Where THIS event's data is, said in the header (audit 192 SY-05, M-01).
 *
 * The header chip used to read the one account-wide `syncStatus`, which the
 * hydration sets to SYNCED after any successful load. So an event whose create
 * had failed — never in the cloud, cloudId null — sat under "נשמר בענן" on the
 * desktop, and on a phone the chip was not drawn at all. The owner's report
 * was exactly that: the phone and the computer show different data, and
 * nothing on either says why.
 *
 * The event carries the proof itself (storage.js cloudHoldsEventData):
 * a cloudId, and `syncedVersion === version` — nothing edited since the last
 * successful write. The account-wide status only says what is happening NOW
 * (a write in flight, the last write failed).
 *
 * `refused`: this event's last write was refused on permission and is not
 * retried (useEvents refusedIds) — it must not read "יישמרו בעוד רגע".
 *
 * `key` picks the look (synced · saving · pending · device · error), `text` is
 * the chip's words, `label` the full sentence for the accessible name, the
 * tooltip and the tap-to-explain on a phone.
 *
 * Every `label` OPENS with its `text` (192 r3, WCAG 2.5.3 label in name): a
 * voice-control user says the words they see — "שגיאה בשמירה" — and the chip
 * was named "השמירה בענן נכשלה…", so nothing answered.
 */
export function eventSaveState({ signedIn, cloudPaused = false, syncStatus, refused = false, event }) {
  if (!signedIn) {
    return { key: "device", text: "רק בדפדפן הזה",
             label: "רק בדפדפן הזה — לא מחוברים לחשבון, והאירוע שמור רק כאן. כניסה לחשבון שומרת אותו בענן." };
  }
  if (cloudPaused) {
    return { key: "error", text: "לא מחובר — נשמר רק כאן",
             label: "לא מחובר — נשמר רק כאן: החיבור לחשבון נותק, והשינויים נשמרים רק במכשיר הזה עד שתתחברו שוב." };
  }
  if (cloudHoldsEventData(event)) {
    return { key: "synced", text: "נשמר בענן", label: "נשמר בענן — האירוע זהה בכל מכשיר שמחובר לחשבון." };
  }
  // The server refused THIS event's last write on permission (useEvents
  // refusedIds) and it is not sent again: whatever the account status says
  // now — another event saving, or saved — this one is on this device only
  // (192 leftover). Before the in-flight check: none of it is this event's.
  if (refused) {
    return { key: "error", text: "שגיאה בשמירה",
             label: "שגיאה בשמירה — השרת לא מאשר לשמור את האירוע הזה בענן. השינויים שמורים רק במכשיר הזה, ובמכשיר אחר הם לא יופיעו." };
  }
  if (syncStatus === SYNC_STATUS.SYNCING) {
    return { key: "saving", text: "שומרים…", label: "שומרים את השינויים בענן…" };
  }
  if (syncStatus === SYNC_STATUS.ERROR) {
    return { key: "error", text: "שגיאה בשמירה",
             label: "שגיאה בשמירה — השמירה בענן נכשלה. השינויים שמורים במכשיר הזה, ובמכשיר אחר הם עוד לא יופיעו." };
  }
  if (!event?.cloudId) {
    return { key: "error", text: "עוד לא בענן",
             label: "עוד לא בענן — האירוע שמור רק במכשיר הזה, ובמכשיר אחר הוא עוד לא יופיע." };
  }
  return { key: "pending", text: "ממתין לשמירה", label: "ממתין לשמירה — יש שינויים שעוד לא נשמרו בענן, והם יישמרו בעוד רגע." };
}

/** A screen's own "saved" line, under the same state as the chip (107): null
 *  when "נשמר" is the whole truth — the cloud holds it, or there is no account
 *  and this browser is where it lives — else the words that are true meanwhile.
 *  Without this the setup form said "הפרטים נשמרו ✓" under a header that said
 *  "שגיאה בשמירה". */
export function notInCloudYet(save) {
  if (!save || save.key === "synced" || save.key === "device") return null;
  return save.key === "error"
    ? "נשמר במכשיר הזה בלבד, עוד לא בענן"
    : "נשמר במכשיר, ונשלח עכשיו לענן";
}

/** What guests get from a page's link NOW (107, 31.12): the editors said
 *  "האתר מפורסם ✓" at the tap, while the link still answered "בהכנה" — and,
 *  when the write failed, went on saying it.
 *    off · live          the switch is where the cloud has it
 *    opening · closing   switched, the write is on its way
 *    openFailed · closeFailed   switched, and the write did not go through
 *  `on` is the switch on this device; `page` is "site" or an announcement's
 *  key. No account: the switch alone (the screens say the rest themselves). */
export function publishState({ event, page, on, save }) {
  const settled = on ? "live" : "off";
  if (!save || save.key === "synced" || save.key === "device") return settled;
  // Never in the cloud: nothing is open. A base that does not say: as before.
  const cloud = event?.cloudId ? cloudPublished(event.syncBase, page) : false;
  if (cloud === null || cloud === !!on) return settled;
  if (save.key === "error") return on ? "openFailed" : "closeFailed";
  return on ? "opening" : "closing";
}
