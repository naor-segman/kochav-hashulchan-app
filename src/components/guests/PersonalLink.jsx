/* A guest's personal link, on the host's side (138).
 *
 *   <ViewChip status="viewed" />          "צפה בהזמנה" / "לא פתח"
 *   <PersonalLinkActions … />             copy the link · send it in WhatsApp
 *   <ReplacePersonalLink … />             "החליפו קישור" — a new link, the old one dead
 *
 * The token is minted on the first copy or send (src/utils/guestLink.js).
 * "לא פתח" needs more: a recorded send (linkSentAt — the WhatsApp button here
 * stamps it, a copy does not, since a copied link may never be pasted). A
 * copied link that IS opened still shows "צפה בהזמנה".
 *
 * Both actions go through the caller's share gate: a guest-mode host has no
 * cloud copy, and a link to it resolves to nothing. */
import { useState } from "react";
import { ensureGuestLinkToken, newGuestLinkToken, isLinkToken, VIEW_LABEL } from "../../utils/guestLink.js";
import { personalInviteUrl, personalInviteMessage, markInvitationSent, replacePersonalLink } from "../../utils/personalInvite.js";
import { whatsappLink } from "../../data/messageSequence.js";
import { fmtDateTime } from "../../utils/dateFormat.js";
import Icon from "../ui/Icon.jsx";
import base from "../../styles/screenBase.module.css";
import styles from "./PersonalLink.module.css";

export function ViewChip({ status, view }) {
  if (!status) return null;
  const when = status === "viewed" && view?.lastViewedAt ? fmtDateTime(view.lastViewedAt) : "";
  return (
    <span
      className={[status === "viewed" ? base.tagSeated : base.tagUnseated, styles.chip].join(" ")}
      data-view={status}
      title={when ? `נפתח לאחרונה ${when}` : undefined}
    >
      {VIEW_LABEL[status]}
    </span>
  );
}

export function PersonalLinkActions({ ev, guest, patchEvent, showToast, guard, compact = false }) {
  const origin = window.location.origin;
  const withToken = () => ({ ...guest, linkToken: ensureGuestLinkToken(guest, patchEvent) });

  const copy = () => guard("הקישור האישי", async () => {
    const url = personalInviteUrl(ev, withToken(), origin);
    if (!url) { showToast("אין עדיין דף לשלוח — פרסמו הזמנה או אישור הגעה", "err"); return; }
    try {
      await navigator.clipboard.writeText(url);
      showToast(`הקישור האישי של ${guest.name} הועתק ✓`);
    } catch {
      showToast("לא ניתן להעתיק במכשיר הזה", "err");
    }
  });

  const canWa = !!whatsappLink(guest.phone, "");
  const send = () => guard("הקישור האישי", () => {
    const url = whatsappLink(guest.phone, personalInviteMessage(ev, withToken(), origin));
    if (!url) return;
    window.open(url, "_blank", "noopener");
    markInvitationSent(patchEvent, guest.id);
  });

  return (
    <span className={[styles.actions, compact ? styles.compact : ""].filter(Boolean).join(" ")}>
      <button type="button" className={[base.btnSm, base.btnGhost].join(" ")}
        aria-label={`העתיקו קישור אישי: ${guest.name}`} onClick={copy}>
        {/* In a list the row already says whose link it is (138). */}
        {compact ? "העתיקו" : "העתיקו קישור אישי"}
      </button>
      {canWa && (
        <button type="button" className={[base.btnSm, base.btnGhost].join(" ")}
          aria-label={`שלחו קישור אישי בוואטסאפ: ${guest.name}`} onClick={send}>
          {compact ? "וואטסאפ" : "שלחו בוואטסאפ"}
        </button>
      )}
    </span>
  );
}

/**
 * "החליפו קישור" for one guest (owner 13.12) — the link went to the wrong
 * person, or was forwarded. Same confirm as the shared table's and the door's
 * "החליפו קישור" (CollabReviewScreen, EntranceScreen), same "ברגע שהשינוי
 * יישמר": the old link stops greeting when the new token reaches the server.
 *
 * Only for a guest who HAS a link — there is nothing to replace before the
 * first copy or send mints one. The old token is dropped, not aliased
 * (replaceGuestLinkToken), and the send is forgotten: the new link has not
 * been sent — so the old link's opens stop reading "צפה בהזמנה" and the
 * messages screen offers the invitation again (replacePersonalLink). After it, one line says what the old link does now — it stays
 * until the editor is closed, since a toast is gone before it is read.
 */
export function ReplacePersonalLink({ guest, patchEvent, confirm, showToast }) {
  const [replaced, setReplaced] = useState(false);
  if (!isLinkToken(guest?.linkToken)) return null;

  const replace = async () => {
    const ok = await confirm(
      `להחליף את הקישור האישי של "${guest.name}"?\n\n`
      + "הקישור הקודם יפסיק לפנות בשם ברגע שהשינוי יישמר: הוא ייפתח כמו ההזמנה הכללית, בלי השם ובלי טופס ממולא, "
      + "ותשובה דרכו לא תיכנס לבד לשורה הזאת. תצטרכו לשלוח את הקישור החדש.",
      { danger: true, confirmLabel: "החליפו את הקישור" },
    );
    if (!ok) return;
    const token = newGuestLinkToken();
    const at = Date.now();
    patchEvent(e => replacePersonalLink(e, guest.id, token, at));
    setReplaced(true);
    showToast("נוצר קישור אישי חדש ✓");
  };

  return (
    <>
      <button type="button" className={[base.btnSm, base.btnGhost].join(" ")}
        aria-label={`החליפו קישור אישי: ${guest.name}`} onClick={replace}>
        <Icon name="refresh" size={15} /> החליפו קישור
      </button>
      {replaced && (
        <span className={base.fieldHint} role="status" data-replaced="">
          הקישור הקודם פותח עכשיו את ההזמנה הכללית, בלי השם. שלחו את הקישור החדש.
        </span>
      )}
    </>
  );
}
