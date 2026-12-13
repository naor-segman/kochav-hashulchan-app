/* A guest's personal link, on the host's side (138).
 *
 *   <ViewChip status="viewed" />          "צפה בהזמנה" / "לא פתח"
 *   <PersonalLinkActions … />             copy the link · send it in WhatsApp
 *
 * The token is minted on the first copy or send (src/utils/guestLink.js).
 * "לא פתח" needs more: a recorded send (linkSentAt — the WhatsApp button here
 * stamps it, a copy does not, since a copied link may never be pasted). A
 * copied link that IS opened still shows "צפה בהזמנה".
 *
 * Both actions go through the caller's share gate: a guest-mode host has no
 * cloud copy, and a link to it resolves to nothing. */
import { ensureGuestLinkToken, VIEW_LABEL } from "../../utils/guestLink.js";
import { personalInviteUrl, personalInviteMessage, markInvitationSent } from "../../utils/personalInvite.js";
import { whatsappLink } from "../../data/messageSequence.js";
import { fmtDateTime } from "../../utils/dateFormat.js";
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
