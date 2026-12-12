import { useState, useEffect, useCallback } from "react";
import { fetchCollabGuestsOwner, subscribeCollabGuests } from "../utils/publicTokens.js";
import { isSupabaseConfigured } from "../lib/supabase.js";
import { getSideLabels } from "../utils/eventHelpers.js";
import { exportCollabTableToExcel, collabRowMissing } from "../utils/exportHelpers.js";
import { rotateEventToken } from "../utils/eventHelpers.js";
import Banner from "../components/feedback/Banner.jsx";
import Loading from "../components/feedback/Loading.jsx";
import PageHeader from "../components/ui/PageHeader.jsx";
import QrCode from "../components/ui/QrCode.jsx";
import StatPill from "../components/ui/StatPill.jsx";
import base from "../styles/screenBase.module.css";
import styles from "./CollabReviewScreen.module.css";
import Icon from "../components/ui/Icon.jsx";
import { useShareGate } from "../components/share/useShareGate.jsx";
import { useConfirm } from "../components/ui/useConfirm.jsx";
import AccountNeeded from "../components/share/AccountNeeded.jsx";


// The shared collaborative table hub. Family members fill the live table via the
// link; complete rows sync into the guest list automatically (useCollabSync), so
// there is no manual import here — just share, watch, and export.
export default function CollabReviewScreen({ activeEvent: ev, patchEvent, go, showToast }) {
  const { confirm, dialog } = useConfirm();
  // Sharing is the moment guest mode stops being free. A guest event has no
  // cloud row, so the link resolves to nothing for everyone it is sent to —
  // withholding it is honest; showing it and letting it be copied is not.
  const { guard, copyGuard, gate, isGuest } = useShareGate();
  const [rows, setRows] = useState([]);
  const [loadState, setLoadState] = useState("loading"); // loading | ready | offline

  const load = useCallback(async () => {
    if (!isSupabaseConfigured || !ev.cloudId) { setLoadState("offline"); return; }
    try { setRows(await fetchCollabGuestsOwner(ev.cloudId)); setLoadState("ready"); }
    catch { setLoadState("offline"); }
  }, [ev.cloudId]);

  useEffect(() => { load(); }, [load]);

  // Live counts update as the family edits the table.
  useEffect(() => {
    if (!isSupabaseConfigured || !ev.cloudId) return;
    const unsub = subscribeCollabGuests(ev.cloudId, (payload) => {
      setRows((prev) => {
        if (payload.eventType === "DELETE") return prev.filter((r) => r.id !== payload.old?.id);
        const row = payload.new; if (!row) return prev;
        return prev.some((r) => r.id === row.id) ? prev.map((r) => (r.id === row.id ? row : r)) : [...prev, row];
      });
    });
    return unsub;
  }, [ev.cloudId]);

  const collabLink   = ev.tokens?.collab ? window.location.origin + "/collab/" + ev.tokens.collab : null;
  const collabActive = ev.collabActive !== false;
  /* Guest mode: the token is minted locally, so a link was shown — with "הקישור
     פעיל" and a green switch — for a table that opens nothing; the "not synced"
     note sat at the bottom, off the first phone screen (192 DP-07). Without an
     account the screen now says that first, and offers it. */
  const needsAccount = isSupabaseConfigured && isGuest;
  // Signed in, but the event has not reached the cloud yet (it will by
  // itself): the link exists and is not live yet, so it does not say "פעיל".
  const notLiveYet   = isSupabaseConfigured && !isGuest && !ev.cloudId;
  const sides = getSideLabels(ev);
  // One definition of "complete", shared with the table screen and the export.
  // There were three hand-maintained copies of this predicate.
  const completeCount = rows.filter(r => collabRowMissing(r).length === 0).length;

  // Both halves of this feature go through one builder now, so they can no
  // longer drift into exporting different datasets under the same label — this
  // screen and the shared table were writing DIFFERENT data to the same
  // filename and the same sheet name, on top of each other in one Downloads
  // folder, and neither of them included the companion names the shared table
  // exists to collect. This screen is about the SHARED TABLE, so that is what
  // it hands you; the full guest list has its own export in the guest manager.
  // xlsx is still loaded on demand inside the helper.
  // A failure was silent: the promise rejected into nothing and the button
  // simply did nothing (89, 1.10) — xlsx loads on demand, so a dropped
  // connection is the usual cause.
  const downloadExcel = async () => {
    try {
      await exportCollabTableToExcel(rows, { eventName: ev.name, sideLabels: sides });
    } catch {
      showToast("ההורדה לא הצליחה — בדקו את החיבור ונסו שוב", "err");
    }
  };

  return (
    <div className={base.page}>
      <PageHeader
        title="טבלה שיתופית"
        mark="collab"
        sub={`שתפו קישור אחד עם ${ev.type === "אירוע עסקי" ? "הצוות" : "המשפחה"} — כולם ממלאים את אותה טבלה יחד, בזמן אמת. כל רשומה מלאה נכנסת אוטומטית לרשימת האורחים.`}
      />

      {needsAccount && (
        <AccountNeeded
          tour="collab.offline"
          title="הטבלה השיתופית עובדת עם חשבון"
          text="מי שמקבל את הקישור ממלא את הטבלה מהטלפון שלו, והשורות נשמרות בחשבון שלכם. בלי חשבון הקישור לא נפתח אצל אף אחד."
        />
      )}

      {notLiveYet && (
        <div data-tour="collab.pending">
          <Banner variant="warn">
            האירוע עוד לא נשמר בחשבון שלכם — זה קורה לבד כשיש חיבור. עד אז הקישור לא נפתח אצל מי שתשלחו לו.
          </Banner>
        </div>
      )}

      {needsAccount ? null : collabLink ? (
        <div data-tour="collab.link" className={base.card}>
          {/* The link is a full-control capability — whoever holds it can read
              every phone number, edit, delete and export. It is minted once and
              never changes, so a forward in a family group is permanent. The
              switch is how it gets taken back: same link, on or off. Enforced
              in the token RPCs, not here — a toggle that only hides a button
              would be decoration. */}
          <div data-tour="collab.switch" className={styles.linkSwitch}>
            <div className={styles.linkSwitchText}>
              <span className={styles.linkSwitchTitle}>
                {!collabActive ? "הקישור סגור" : notLiveYet ? "הקישור יעבוד אחרי השמירה בחשבון" : "הקישור פעיל"}
              </span>
              <span className={styles.linkSwitchHint}>
                {!collabActive
                  ? "אותו קישור יפסיק לענות לכולם. אפשר להחזיר אותו בכל רגע."
                  : notLiveYet
                    ? "אחרי השמירה, כל מי שיש לו את הקישור יוכל למלא ולערוך את הטבלה"
                    : "כל מי שיש לו את הקישור יכול למלא ולערוך את הטבלה"}
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={collabActive}
              aria-label="קישור הטבלה השיתופית פעיל"
              className={[styles.switch, collabActive ? styles.switchOn : ""].filter(Boolean).join(" ")}
              onClick={() => {
                patchEvent({ collabActive: !collabActive });
                showToast(collabActive ? "הקישור נסגר" : "הקישור פעיל שוב ✓");
              }}
            >
              <span className={styles.switchKnob} />
            </button>
          </div>

          {/* Said in terms of what the person on the other end will do with it,
              not in terms of what the feature is called. */}
          <p className={base.fieldHint}>
            שלחו את הקישור הזה בוואטסאפ. כל מי שפותח אותו מוסיף את המוזמנים שלו לאותה טבלה,
            בלי הרשמה ובלי סיסמה — וכל שורה שהושלמה מופיעה ברשימת האורחים שלכם מיד:
          </p>
          <div className={styles.linkRow}>
            <input className={base.input} readOnly value={collabLink} dir="ltr" aria-label="קישור לטבלה השיתופית"
              onCopy={copyGuard("הקישור לטבלה השיתופית")} />
            <button className={base.btnSm} onClick={() => guard("הקישור לטבלה השיתופית", async () => {
              try { await navigator.clipboard.writeText(collabLink); showToast("הקישור הועתק ✓"); }
              catch { showToast("העתיקו ידנית", "err"); }
            })}>העתיקו</button>
            <QrCode url={collabLink} label="טבלה שיתופית" filename="qr-collab" gate={run => guard("הקישור לטבלה השיתופית", run)} />
          </div>
          {/* The switch above closes the door; this changes the lock.
              Until now the shared-table link was a FULL grant that could never
              be taken back — whoever held it could read every phone number,
              edit, delete and export, and one forward to the wrong WhatsApp
              group was permanent. */}
          <p className={[base.fieldHint, styles.rotateHint].join(" ")}>
            שלחתם את הקישור למקום הלא נכון? אפשר להחליף אותו בקישור חדש — הישן יפסיק לעבוד ברגע שהשינוי יישמר.
          </p>
          <div data-tour="collab.actions" className={[base.actionBar, styles.actions].join(" ")}>
            <button className={base.btnPrimary} onClick={() => guard("הקישור לטבלה השיתופית",
              () => window.open(collabLink, "_blank", "noopener,noreferrer"))}>
              פתחו את הטבלה <Icon name="arrowLeft" size={15} />
            </button>
            <button
              className={base.btnSecondary}
              onClick={async () => {
                // Says what is lost, not just what happens. Whoever already has
                // the old link — including relatives mid-typing — stops at
                // once, and the rows they already saved stay.
                const ok = await confirm(
                  "להחליף את הקישור לטבלה השיתופית?\n\n"
                  + "הקישור הנוכחי יפסיק לעבוד ברגע שהשינוי יישמר, וכל מי שקיבל אותו לא יוכל להיכנס יותר. "
                  + "השורות שכבר מולאו נשארות. תצטרכו לשלוח את הקישור החדש מחדש.",
                  { danger: true, confirmLabel: "החליפו את הקישור" },
                );
                if (!ok) return;
                patchEvent(e => rotateEventToken(e, "collab"));
                showToast("נוצר קישור חדש — הישן כבר לא עובד ✓");
              }}
            >
              <Icon name="refresh" size={15} /> החליפו קישור
            </button>
            {/* Disabled on `rows`, not on `ev.guests`. Every stat on this screen
                counts rows, so a table full of INCOMPLETE rows read
                "5 רשומות · 0 מלאות" with the download greyed out — dead exactly
                when the host most wants to see what the family typed. */}
            <button className={base.btnSecondary} onClick={downloadExcel} disabled={rows.length === 0}><Icon name="download" /> הורדת הטבלה לאקסל</button>
          </div>
        </div>
      ) : (
        <Banner variant="warn">הקישור ייווצר אוטומטית — שמרו את האירוע והתחברו לחשבון כדי לסנכרן לענן.</Banner>
      )}

      {/* Said at the top now (needsAccount / notLiveYet). What is left here:
          no cloud configured at all, or a signed-in read that failed. */}
      {/* No tour step here: a failed load is not something to explain, and
          the "collab.offline" step speaks to a host with no account. */}
      {loadState === "offline" && !needsAccount && !notLiveYet && (
        <Banner variant="warn">
          {isSupabaseConfigured
            ? "לא הצלחנו לטעון את הטבלה — בדקו את החיבור ופתחו את המסך שוב."
            : "סנכרון ענן אינו מוגדר בסביבה זו."}
        </Banner>
      )}

      {/* A placeholder while the rows load: the tour waits for it (124), and
          the slot no longer jumps from nothing to a card. */}
      {loadState === "loading" && <Loading rows={2} label="טוען את הטבלה…" />}

      {loadState === "ready" && (
        <div data-tour="collab.status" className={base.card}>
          <div className={base.pills}>
            <StatPill n={rows.length} label="רשומות בטבלה" primary />
            <StatPill n={completeCount} label="מלאות ומסונכרנות" color="var(--green)" />
            {rows.length - completeCount > 0 && (
              <StatPill n={rows.length - completeCount} label="ממתינות להשלמה" color="var(--warn)" />
            )}
          </div>
          <p className={[base.fieldHint, styles.statusHint].join(" ")}>
            הרשומות המלאות כבר ברשימת האורחים שלכם — הכל מתעדכן אוטומטית בשני הכיוונים.
          </p>
          {/* The host is the one who has to chase whatever is missing, so the
              screen has to say what "ממתינה להשלמה" actually means — otherwise
              a row that stalled on an unnamed seat looks identical to a row
              that stalled on a phone number, and the host asks for the wrong
              thing. The exported sheet spells out the specific field per row. */}
          {rows.length - completeCount > 0 && (
            <p className={base.fieldHint}>
              רשומה ממתינה כשחסר בה שם, טלפון, צד, קבוצה — או שם לאחד המקומות שהוזמנו.
              בלי שם, הכיסא הזה לא ניתן להושבה ולא ניתן לזיהוי בכניסה.
            </p>
          )}
          <div className={styles.toGuests}>
            <button className={base.btnSecondary} onClick={() => go("guests")}><Icon name="arrowLeft" size={15} /> לרשימת האורחים</button>
          </div>
        </div>
      )}
      {gate}
      {dialog}
    </div>
  );
}
